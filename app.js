'use strict';

const db = supabase.createClient(CONFIG.url, CONFIG.key);
const $ = (id) => document.getElementById(id);
const shown = new Set();           // ekrandaki mesaj id'leri (çift gösterimi önler)
let userId = null;
let channel = null;
let recorder = null;

function showError(message) {
  $('status').textContent = message || '';
  $('status').hidden = !message;
}

// ---------- Oturum ----------
db.auth.onAuthStateChange((_event, session) => {
  // Supabase çağrıları bu geri çağrının dışında yapılmalı (kilitlenmeyi önler).
  setTimeout(() => applySession(session), 0);
});

function applySession(session) {
  const nextId = session?.user.id ?? null;
  $('login').hidden = !!nextId;
  $('chat').hidden = !nextId;
  if (nextId === userId) return;
  userId = nextId;

  if (channel) { db.removeChannel(channel); channel = null; }
  shown.clear();
  $('list').replaceChildren();
  if (!userId) return;

  channel = db.channel('messages')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => addMessage(payload.new))
    .subscribe((state) => { if (state === 'SUBSCRIBED') loadMessages(); });
  loadMessages();
}

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').textContent = '';
  const { error } = await db.auth.signInWithPassword({
    email: $('email').value.trim(),
    password: $('password').value,
  });
  if (error) $('loginError').textContent = 'Giriş başarısız: ' + error.message;
});

$('logout').addEventListener('click', () => db.auth.signOut());

// ---------- Mesajları okuma ----------
async function loadMessages() {
  const { data, error } = await db.from('messages')
    .select('*').order('id', { ascending: false }).limit(200);
  if (error) return showError('Mesajlar alınamadı: ' + error.message);
  showError('');
  data.reverse().forEach(addMessage);
}

function addMessage(m) {
  if (shown.has(m.id)) return;
  shown.add(m.id);

  const li = document.createElement('li');
  li.dataset.id = m.id;
  if (m.sender === userId) li.className = 'me';

  if (m.kind === 'text') {
    li.append(m.body);                       // metin düğümü: HTML enjeksiyonu olmaz
  } else {
    const el = document.createElement(m.kind === 'image' ? 'img' : 'audio');
    if (m.kind === 'audio') el.controls = true;
    db.storage.from('media').createSignedUrl(m.path, 3600).then(({ data, error }) => {
      if (error) li.prepend('Dosya açılamadı');
      else el.src = data.signedUrl;
    });
    el.onload = scrollToEnd;
    li.append(el);
  }

  const time = document.createElement('time');
  time.textContent = new Date(m.created_at).toLocaleString('tr-TR',
    { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  li.append(time);

  // id sırasına göre yerleştir
  const after = [...$('list').children].find((c) => Number(c.dataset.id) > m.id);
  $('list').insertBefore(li, after || null);
  scrollToEnd();
}

function scrollToEnd() { $('list').scrollTop = $('list').scrollHeight; }

// Telefon uykudan dönünce kaçan mesajları al
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && userId) loadMessages();
});

// ---------- Gönderme ----------
async function insertMessage(row) {
  const { data, error } = await db.from('messages').insert(row).select().single();
  if (error) { showError('Gönderilemedi: ' + error.message); return false; }
  showError('');
  addMessage(data);
  return true;
}

async function sendFile(kind, blob, ext) {
  const path = `${userId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from('media')
    .upload(path, blob, { contentType: blob.type });
  if (error) return showError('Yüklenemedi: ' + error.message);
  await insertMessage({ kind, path });
}

$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = $('text').value.trim();
  if (!body) return;
  $('send').disabled = true;
  if (await insertMessage({ kind: 'text', body })) $('text').value = '';
  $('send').disabled = false;
});

// Fotoğrafı yüklemeden önce küçült (depolama ve mobil veri tasarrufu)
async function compressImage(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((resolve, reject) => canvas.toBlob(
    (b) => (b ? resolve(b) : reject(new Error('dönüştürme hatası'))), 'image/jpeg', 0.8));
}

$('photo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { await sendFile('image', await compressImage(file), 'jpg'); }
  catch (err) { showError('Fotoğraf işlenemedi: ' + err.message); }
});

// Sesli mesaj: bir dokunuş başlatır, ikinci dokunuş durdurup gönderir
$('mic').addEventListener('click', async () => {
  if (recorder) return recorder.stop();
  $('mic').disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
    const limit = setTimeout(() => recorder?.stop(), 3 * 60 * 1000);
    recorder.ondataavailable = (ev) => chunks.push(ev.data);
    recorder.onstop = () => {
      clearTimeout(limit);
      stream.getTracks().forEach((t) => t.stop());   // mikrofonu serbest bırak
      const type = recorder.mimeType;
      recorder = null;
      $('mic').classList.remove('recording');
      $('mic').textContent = '🎤';
      sendFile('audio', new Blob(chunks, { type }), type.includes('mp4') ? 'm4a' : 'webm');
    };
    recorder.start();
    $('mic').classList.add('recording');
    $('mic').textContent = '■';
  } catch (err) {
    recorder = null;
    showError('Mikrofon açılamadı: ' + err.message);
  }
  $('mic').disabled = false;
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
