// SP Audio Studio — app logic (ES module).
// Recorder (MediaRecorder) + file player + trim & WAV export.
// All audio stays on the device; clips live only in this tab.
import {
  encodeWavBlob,
  applyFades,
  normalisePeak,
  samplesForTime,
  formatTime,
  formatBytes,
} from './modules/wav.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

// ---------- settings (the ONLY thing saved to localStorage) ----------
const SETTINGS_KEY = 'sp-audio-studio-settings';
const settings = Object.assign(
  { volume: 0.8, speed: 1, fadeIn: true, fadeOut: true, fadeInSec: 1, fadeOutSec: 1, normalise: false },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'),
);
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* private mode: ignore */ }
}

// ---------- shared state ----------
let audioCtx = null;
let decodedBuffer = null; // AudioBuffer of the uploaded file
let currentFileName = '';
let historyItems = [];
let historySeq = 0;

function getAudioCtx() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function showNotice(message, kind = 'info') {
  const n = $('#notice');
  n.textContent = message;
  n.className = 'notice ' + kind;
  n.hidden = false;
  n.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------- 1 · Voice recorder ----------
const recBtn = $('#recBtn');
const stopBtn = $('#stopBtn');
const recTimerEl = $('#recTimer');
const recStatus = $('#recStatus');
const recFormat = $('#recFormat');
const recResult = $('#recResult');
const recPlayback = $('#recPlayback');
const recDownload = $('#recDownload');
const levelCanvas = $('#levelCanvas');

let mediaRecorder = null;
let micStream = null;
let recChunks = [];
let recStartMs = 0;
let recTimerId = null;
let meterRaf = null;
let analyser = null;

const REC_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/wav',
];
function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const m of REC_MIME_CANDIDATES) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { /* ignore */ }
  }
  return '';
}
function mimeToExt(mime) {
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('wav')) return 'wav';
  return 'webm';
}

if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
  recBtn.disabled = true;
  recStatus.textContent = 'This browser does not support microphone recording. The file tools below still work.';
} else {
  recBtn.addEventListener('click', startRecording);
}
stopBtn.addEventListener('click', stopRecording);

function drawMeterIdle() {
  const ctx = levelCanvas.getContext('2d');
  const w = levelCanvas.width, h = levelCanvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#e8492f';
  const mid = h / 2;
  for (let x = 0; x < w; x += 6) ctx.fillRect(x, mid - 1, 4, 2);
}

function drawMeterLoop() {
  const ctx = levelCanvas.getContext('2d');
  const w = levelCanvas.width, h = levelCanvas.height;
  const data = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(data);
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#e8492f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  const step = Math.max(1, Math.floor(data.length / w));
  for (let x = 0; x < w; x++) {
    const v = data[x * step] / 128 - 1; // -1..1
    const y = h / 2 + v * (h / 2 - 4);
    if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  meterRaf = requestAnimationFrame(drawMeterLoop);
}

async function startRecording() {
  recResult.hidden = true;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    recStatus.textContent = 'Microphone access was denied or no microphone was found. Check the browser permission and try again — the file tools below still work without a microphone.';
    showNotice('Microphone access was denied. Allow microphone permission in the browser address bar, then try again.', 'error');
    return;
  }
  const mime = pickMimeType();
  try {
    mediaRecorder = mime ? new MediaRecorder(micStream, { mimeType: mime }) : new MediaRecorder(micStream);
  } catch (err) {
    recStatus.textContent = 'Recording could not start in this browser (' + err.message + ').';
    micStream.getTracks().forEach((t) => t.stop());
    return;
  }
  recChunks = [];
  mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  mediaRecorder.onstop = finishRecording;
  mediaRecorder.start(250);

  // Live level meter.
  const ctx = getAudioCtx();
  if (ctx) {
    const source = ctx.createMediaStreamSource(micStream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
  }
  drawMeterLoop();

  recStartMs = Date.now();
  recTimerEl.textContent = '0:00';
  recTimerId = setInterval(() => {
    recTimerEl.textContent = formatTime((Date.now() - recStartMs) / 1000);
  }, 250);
  recStatus.textContent = 'Recording… speak now. The waveform above shows your live microphone level.';
  recFormat.textContent = 'Recording as ' + (mediaRecorder.mimeType || 'the browser default format') + ' — the exact format is shown honestly after you stop.';
  recBtn.disabled = true;
  stopBtn.disabled = false;
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  if (recTimerId) { clearInterval(recTimerId); recTimerId = null; }
  if (meterRaf) { cancelAnimationFrame(meterRaf); meterRaf = null; }
  drawMeterIdle();
  recBtn.disabled = false;
  stopBtn.disabled = true;
  recStatus.textContent = 'Finishing the recording…';
}

function finishRecording() {
  const mime = (mediaRecorder && mediaRecorder.mimeType) || 'audio/webm';
  const blob = new Blob(recChunks, { type: mime });
  const seconds = (Date.now() - recStartMs) / 1000;
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const fileName = 'sp-audio-recording-' + stamp + '.' + mimeToExt(mime);

  recPlayback.src = url;
  recDownload.href = url;
  recDownload.download = fileName;
  recDownload.textContent = 'Download recording (' + formatBytes(blob.size) + ', ' + mimeToExt(mime).toUpperCase() + ')';
  recFormat.textContent = 'Recorded as ' + mime + ' — this is the format your browser supports. Length ' + formatTime(seconds) + ', size ' + formatBytes(blob.size) + '.';
  recResult.hidden = false;
  recStatus.textContent = 'Recording saved in this tab. Play it above or download it — it was never uploaded anywhere.';
  addToHistory({ name: fileName, kind: 'recording', blob, url, duration: seconds, size: blob.size });
  showNotice('Recording finished: ' + formatTime(seconds) + ', ' + formatBytes(blob.size) + '.', 'ok');
}

// ---------- 2 · Audio file tools ----------
const dropzone = $('#dropzone');
const fileInput = $('#fileInput');
const fileInfo = $('#fileInfo');
const player = $('#player');
const playPauseBtn = $('#playPauseBtn');
const seekSlider = $('#seekSlider');
const curTimeEl = $('#curTime');
const totalTimeEl = $('#totalTime');
const volumeSlider = $('#volumeSlider');
const volumeLabel = $('#volumeLabel');
const speedSelect = $('#speedSelect');
const fileWave = $('#fileWave');
const trimSection = $('#trimSection');

const ACCEPTED_EXT = ['mp3', 'wav', 'ogg', 'oga', 'webm', 'm4a', 'flac', 'aac'];
let playStartPosition = 0; // currentTime when playback (re)started — for fade-in
let fadeIntervalId = null;

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
['dragenter', 'dragover'].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('drag'); }));
['dragleave', 'drop'].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('drag'); }));
dropzone.addEventListener('drop', (e) => {
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) loadFile(f);
});
fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) loadFile(fileInput.files[0]);
});

volumeSlider.value = Math.round(settings.volume * 100);
volumeLabel.textContent = volumeSlider.value + '%';
player.volume = settings.volume;
speedSelect.value = String(settings.speed);
player.playbackRate = settings.speed;

volumeSlider.addEventListener('input', () => {
  settings.volume = volumeSlider.value / 100;
  volumeLabel.textContent = volumeSlider.value + '%';
  player.volume = settings.volume;
  saveSettings();
});
speedSelect.addEventListener('change', () => {
  settings.speed = parseFloat(speedSelect.value);
  player.playbackRate = settings.speed;
  saveSettings();
});
playPauseBtn.addEventListener('click', () => {
  if (!player.src) { showNotice('Open an audio file first, then press Play.', 'info'); return; }
  if (player.paused) player.play(); else player.pause();
});
player.addEventListener('play', () => {
  playPauseBtn.textContent = 'Pause';
  playStartPosition = player.currentTime;
  startFadeInterval();
});
player.addEventListener('pause', () => {
  playPauseBtn.textContent = 'Play';
  stopFadeInterval();
  player.volume = settings.volume; // restore base volume while paused
});
player.addEventListener('ended', () => {
  playPauseBtn.textContent = 'Play';
  stopFadeInterval();
  player.volume = settings.volume;
  seekSlider.value = 0;
  curTimeEl.textContent = '0:00';
});
player.addEventListener('seeked', () => {
  // Do not re-trigger a fade-in after a seek.
  playStartPosition = player.currentTime - settings.fadeInSec;
});
player.addEventListener('timeupdate', () => {
  curTimeEl.textContent = formatTime(player.currentTime);
  if (!seekDragging) seekSlider.value = player.currentTime;
  drawWaveform(player.currentTime);
});
player.addEventListener('loadedmetadata', () => {
  totalTimeEl.textContent = formatTime(player.duration);
  seekSlider.max = player.duration;
});

let seekDragging = false;
seekSlider.addEventListener('pointerdown', () => { seekDragging = true; });
seekSlider.addEventListener('pointerup', () => { seekDragging = false; });
seekSlider.addEventListener('input', () => {
  if (player.src) {
    player.currentTime = parseFloat(seekSlider.value);
    curTimeEl.textContent = formatTime(player.currentTime);
  }
});

// Fade in / fade out on playback (volume ramps, updated 10× per second).
function applyPlaybackVolume() {
  let factor = 1;
  if (settings.fadeIn && player.duration) {
    factor *= Math.min(1, Math.max(0, (player.currentTime - playStartPosition) / Math.max(0.1, settings.fadeInSec)));
  }
  if (settings.fadeOut && player.duration) {
    const remaining = player.duration - player.currentTime;
    if (remaining < settings.fadeOutSec) factor *= Math.max(0, remaining / Math.max(0.1, settings.fadeOutSec));
  }
  player.volume = settings.volume * factor;
}
function startFadeInterval() {
  stopFadeInterval();
  if (settings.fadeIn || settings.fadeOut) fadeIntervalId = setInterval(applyPlaybackVolume, 100);
}
function stopFadeInterval() {
  if (fadeIntervalId) { clearInterval(fadeIntervalId); fadeIntervalId = null; }
}

async function loadFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!file.type.startsWith('audio/') && !ACCEPTED_EXT.includes(ext)) {
    showNotice('That does not look like an audio file. Try MP3, WAV, OGG, WebM or M4A.', 'error');
    return;
  }
  currentFileName = file.name;
  const url = URL.createObjectURL(file);
  player.src = url;
  playPauseBtn.textContent = 'Play';
  seekSlider.value = 0;
  curTimeEl.textContent = '0:00';

  const ctx = getAudioCtx();
  if (!ctx) {
    showNotice('Your browser does not support the Web Audio API, so the waveform and trimming are unavailable — but the file can still play above.', 'error');
    return;
  }
  let buffer;
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch (err) {
    showNotice('This audio file could not be decoded by your browser (' + (err.message || 'unknown error') + '). Try a WAV or MP3 version of the file.', 'error');
    return;
  }
  decodedBuffer = buffer;
  totalTimeEl.textContent = formatTime(buffer.duration);
  seekSlider.max = buffer.duration;

  const rows = [
    ['File name', file.name],
    ['Type', file.type || ext.toUpperCase()],
    ['Size', formatBytes(file.size)],
    ['Duration', formatTime(buffer.duration)],
    ['Sample rate', buffer.sampleRate.toLocaleString() + ' Hz'],
    ['Channels', buffer.numberOfChannels === 1 ? 'Mono' : buffer.numberOfChannels === 2 ? 'Stereo' : buffer.numberOfChannels + ' channels'],
  ];
  fileInfo.innerHTML = rows.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + escapeHtml(v) + '</dd></div>').join('');
  drawWaveform(0);
  initTrimControls(buffer.duration);
  trimSection.hidden = false;
  showNotice('Loaded "' + file.name + '" — ' + formatTime(buffer.duration) + ', ' + formatBytes(file.size) + '. You can now play it, trim it and export a WAV.', 'ok');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function drawWaveform(progressSec) {
  const ctx2d = fileWave.getContext('2d');
  const w = fileWave.width, h = fileWave.height;
  ctx2d.clearRect(0, 0, w, h);
  if (!decodedBuffer) {
    ctx2d.fillStyle = '#a49ec2';
    ctx2d.font = '14px sans-serif';
    ctx2d.textAlign = 'center';
    ctx2d.fillText('Open an audio file to see its waveform', w / 2, h / 2);
    return;
  }
  const data = decodedBuffer.getChannelData(0);
  const cols = Math.floor(w / 3);
  const perCol = Math.max(1, Math.floor(data.length / cols));
  ctx2d.fillStyle = '#e8492f';
  for (let c = 0; c < cols; c++) {
    let peak = 0;
    const start = c * perCol;
    for (let i = start; i < Math.min(start + perCol, data.length); i += 4) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
    const barH = Math.max(2, peak * (h - 8));
    ctx2d.fillRect(c * 3, (h - barH) / 2, 2, barH);
  }
  if (progressSec > 0 && decodedBuffer.duration) {
    const x = (progressSec / decodedBuffer.duration) * w;
    ctx2d.fillStyle = '#ffb020';
    ctx2d.fillRect(x - 1, 0, 2, h);
  }
}

// ---------- 3 · Trim & export ----------
const trimStart = $('#trimStart');
const trimEnd = $('#trimEnd');
const trimStartRange = $('#trimStartRange');
const trimEndRange = $('#trimEndRange');
const trimLength = $('#trimLength');
const fadeInCheck = $('#fadeInCheck');
const fadeOutCheck = $('#fadeOutCheck');
const fadeInSecInput = $('#fadeInSec');
const fadeOutSecInput = $('#fadeOutSec');
const normaliseCheck = $('#normaliseCheck');
const exportBtn = $('#exportBtn');
const resetTrimBtn = $('#resetTrimBtn');
const trimResult = $('#trimResult');

fadeInCheck.checked = settings.fadeIn;
fadeOutCheck.checked = settings.fadeOut;
fadeInSecInput.value = settings.fadeInSec;
fadeOutSecInput.value = settings.fadeOutSec;
normaliseCheck.checked = settings.normalise;
fadeInSecInput.disabled = !settings.fadeIn;
fadeOutSecInput.disabled = !settings.fadeOut;

fadeInCheck.addEventListener('change', () => { settings.fadeIn = fadeInCheck.checked; fadeInSecInput.disabled = !settings.fadeIn; saveSettings(); });
fadeOutCheck.addEventListener('change', () => { settings.fadeOut = fadeOutCheck.checked; fadeOutSecInput.disabled = !settings.fadeOut; saveSettings(); });
fadeInSecInput.addEventListener('change', () => { settings.fadeInSec = clampNum(parseFloat(fadeInSecInput.value), 0, 10, 1); fadeInSecInput.value = settings.fadeInSec; saveSettings(); });
fadeOutSecInput.addEventListener('change', () => { settings.fadeOutSec = clampNum(parseFloat(fadeOutSecInput.value), 0, 10, 1); fadeOutSecInput.value = settings.fadeOutSec; saveSettings(); });
normaliseCheck.addEventListener('change', () => { settings.normalise = normaliseCheck.checked; saveSettings(); });

function clampNum(v, min, max, fallback) {
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function initTrimControls(duration) {
  trimStart.max = duration;
  trimEnd.max = duration;
  trimStartRange.max = duration;
  trimEndRange.max = duration;
  trimStart.step = 0.1;
  trimEnd.step = 0.1;
  trimStartRange.step = 0.1;
  trimEndRange.step = 0.1;
  trimStart.value = 0;
  trimEnd.value = duration.toFixed(1);
  trimStartRange.value = 0;
  trimEndRange.value = duration.toFixed(1);
  updateTrimLength();
  exportBtn.disabled = false;
}

function updateTrimLength() {
  const s = clampNum(parseFloat(trimStart.value), 0, decodedBuffer ? decodedBuffer.duration : 0, 0);
  const e = clampNum(parseFloat(trimEnd.value), 0, decodedBuffer ? decodedBuffer.duration : 0, 0);
  trimLength.textContent = e > s ? formatTime(e - s) : '—';
  trimStartRange.value = s;
  trimEndRange.value = e;
}
trimStart.addEventListener('input', () => { updateTrimLength(); });
trimEnd.addEventListener('input', () => { updateTrimLength(); });
trimStartRange.addEventListener('input', () => { trimStart.value = trimStartRange.value; updateTrimLength(); });
trimEndRange.addEventListener('input', () => { trimEnd.value = trimEndRange.value; updateTrimLength(); });

resetTrimBtn.addEventListener('click', () => {
  if (decodedBuffer) initTrimControls(decodedBuffer.duration);
});

exportBtn.addEventListener('click', () => {
  if (!decodedBuffer) return;
  const duration = decodedBuffer.duration;
  const start = clampNum(parseFloat(trimStart.value), 0, duration, 0);
  const end = clampNum(parseFloat(trimEnd.value), 0, duration, duration);
  if (!(end > start)) {
    showNotice('The end time must be after the start time. Adjust the trim times and try again.', 'error');
    return;
  }
  const startSample = samplesForTime(start, decodedBuffer.sampleRate);
  const endSample = samplesForTime(end, decodedBuffer.sampleRate);
  let channels = [];
  for (let ch = 0; ch < decodedBuffer.numberOfChannels; ch++) {
    channels.push(decodedBuffer.getChannelData(ch).slice(startSample, endSample));
  }
  const fadeInSec = settings.fadeIn ? settings.fadeInSec : 0;
  const fadeOutSec = settings.fadeOut ? settings.fadeOutSec : 0;
  if (fadeInSec > 0 || fadeOutSec > 0) channels = applyFades(channels, decodedBuffer.sampleRate, fadeInSec, fadeOutSec);
  if (settings.normalise) channels = normalisePeak(channels, 0.89);

  const blob = encodeWavBlob({ sampleRate: decodedBuffer.sampleRate, channelData: channels });
  const url = URL.createObjectURL(blob);
  const base = currentFileName.replace(/\.[^.]+$/, '');
  const fileName = base + '-trimmed.wav';
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();

  const clipSeconds = (endSample - startSample) / decodedBuffer.sampleRate;
  trimResult.innerHTML = '<strong>Exported ' + escapeHtml(fileName) + '</strong> — ' + formatTime(clipSeconds) + ', ' + formatBytes(blob.size) + ', 16-bit WAV at ' + decodedBuffer.sampleRate.toLocaleString() + ' Hz' +
    (settings.normalise ? ', normalised to −1 dBFS' : '') + '.';
  addToHistory({ name: fileName, kind: 'trim', blob, url, duration: clipSeconds, size: blob.size });
  showNotice('Trimmed clip exported as WAV (' + formatBytes(blob.size) + '). It is also in your clip history below.', 'ok');
});

// ---------- 4 · Clip history (in-session only) ----------
const historyList = $('#historyList');
const historyEmpty = $('#historyEmpty');
const historyNote = $('#historyNote');
historyNote.textContent = 'Clips live only in this tab — they are not saved to localStorage and they disappear when you close the tab. Only your settings (volume, speed, fade and normalise choices) are remembered on this device.';

function addToHistory(item) {
  item.id = ++historySeq;
  historyItems.unshift(item);
  renderHistory();
}

function renderHistory() {
  historyEmpty.hidden = historyItems.length > 0;
  historyList.innerHTML = '';
  for (const item of historyItems) {
    const el = document.createElement('article');
    el.className = 'history-item';
    el.innerHTML =
      '<header><h3>' + escapeHtml(item.name) + '</h3>' +
      '<span class="badge' + (item.kind === 'trim' ? ' trim' : '') + '">' + (item.kind === 'trim' ? 'Trimmed clip' : 'Recording') + '</span></header>' +
      '<p class="meta">' + formatTime(item.duration) + ' · ' + formatBytes(item.size) + ' · added just now</p>';
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = item.url;
    el.appendChild(audio);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const dl = document.createElement('a');
    dl.className = 'btn btn-small';
    dl.href = item.url;
    dl.download = item.name;
    dl.textContent = 'Download';
    const rm = document.createElement('button');
    rm.className = 'btn btn-ghost btn-small';
    rm.type = 'button';
    rm.textContent = 'Remove';
    rm.addEventListener('click', () => {
      URL.revokeObjectURL(item.url);
      historyItems = historyItems.filter((h) => h.id !== item.id);
      renderHistory();
    });
    actions.appendChild(dl);
    actions.appendChild(rm);
    el.appendChild(actions);
    historyList.appendChild(el);
  }
}

// ---------- init ----------
drawMeterIdle();
drawWaveform(0);
renderHistory();
