// Semitom — transpositor musical no navegador.
// Reprodução: AudioBufferSourceNode -> SoundTouchNode (pitch sem mudar o tempo)
//              -> GainNode (volume) -> AnalyserNode -> destino.
// O áudio nunca sai do aparelho: decodificação e processamento são locais.

import { SoundTouchNode } from "./vendor/soundtouch/SoundTouchNode.js";
import { processOffline } from "./vendor/soundtouch/processOffline.js";
import {
  NOTE_NAMES,
  NOTE_NAMES_PT,
  clampSemitones,
  intervalName,
  formatShift,
  transposeNote,
  shortestShift,
  formatTime,
  computePeaks,
  encodeWav,
  safeFileName,
} from "./js/music.js";

const PROCESSOR_URL = new URL("./vendor/soundtouch/soundtouch-processor.js", import.meta.url).href;

const $ = (id) => document.getElementById(id);
const els = {
  fileInput: $("fileInput"),
  importBtn: $("importBtn"),
  demoBtn: $("demoBtn"),
  dropOverlay: $("dropOverlay"),
  trackTitle: $("trackTitle"),
  trackSub: $("trackSub"),
  chipFormat: $("chipFormat"),
  chipDuration: $("chipDuration"),
  chipShift: $("chipShift"),
  waveform: $("waveform"),
  spectrum: $("spectrum"),
  timeCurrent: $("timeCurrent"),
  timeTotal: $("timeTotal"),
  loopLabel: $("loopLabel"),
  playBtn: $("playBtn"),
  prevBtn: $("prevBtn"),
  nextBtn: $("nextBtn"),
  backBtn: $("backBtn"),
  fwdBtn: $("fwdBtn"),
  repeatBtn: $("repeatBtn"),
  loopABtn: $("loopABtn"),
  loopBBtn: $("loopBBtn"),
  loopClearBtn: $("loopClearBtn"),
  muteBtn: $("muteBtn"),
  volumeSlider: $("volumeSlider"),
  volumeLabel: $("volumeLabel"),
  shiftDownBtn: $("shiftDownBtn"),
  shiftUpBtn: $("shiftUpBtn"),
  shiftValue: $("shiftValue"),
  shiftInterval: $("shiftInterval"),
  shiftSlider: $("shiftSlider"),
  keyFrom: $("keyFrom"),
  keyTo: $("keyTo"),
  keyApplyBtn: $("keyApplyBtn"),
  keyResult: $("keyResult"),
  centsSlider: $("centsSlider"),
  centsLabel: $("centsLabel"),
  exportBtn: $("exportBtn"),
  queueList: $("queueList"),
  queueEmpty: $("queueEmpty"),
  clearQueueBtn: $("clearQueueBtn"),
  mobileBar: $("mobileBar"),
  mobilePlayBtn: $("mobilePlayBtn"),
  mobileTitle: $("mobileTitle"),
  mobileShift: $("mobileShift"),
  mobileDownBtn: $("mobileDownBtn"),
  mobileUpBtn: $("mobileUpBtn"),
  toast: $("toast"),
};

const state = {
  ctx: null,
  stNode: null,
  gain: null,
  analyser: null,
  transposeAvailable: false,
  queue: [], // { id, name, format, file?, buffer?, duration? }
  currentIndex: -1,
  source: null,
  sourceToken: 0,
  playing: false,
  startedAt: 0, // ctx.currentTime quando a fonte atual começou
  startOffset: 0, // posição (s) na faixa quando a fonte começou
  pausedAt: 0,
  semitones: 0,
  cents: 0,
  volume: 0.85,
  muted: false,
  repeat: false,
  loopA: null,
  loopB: null,
  peaks: null,
  raf: null,
  toastTimer: null,
};

const totalShift = () => state.semitones + state.cents / 100;
const currentTrack = () => state.queue[state.currentIndex] || null;
const duration = () => currentTrack()?.buffer?.duration || 0;

// ---------------------------------------------------------------- utilidades
function toast(message, ms = 4200) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

function setRangeFill(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const pct = ((Number(input.value) - min) / (max - min)) * 100;
  input.style.setProperty("--fill", `${pct}%`);
}

function savePrefs() {
  try {
    localStorage.setItem("semitom-prefs", JSON.stringify({
      semitones: state.semitones,
      cents: state.cents,
      volume: state.volume,
      keyFrom: els.keyFrom.value,
      keyTo: els.keyTo.value,
    }));
  } catch { /* armazenamento indisponível: segue sem salvar */ }
}

function loadPrefs() {
  try {
    const prefs = JSON.parse(localStorage.getItem("semitom-prefs") || "null");
    if (!prefs) return;
    if (Number.isFinite(prefs.semitones)) state.semitones = clampSemitones(prefs.semitones);
    if (Number.isFinite(prefs.cents)) state.cents = Math.max(-50, Math.min(50, prefs.cents));
    if (Number.isFinite(prefs.volume)) state.volume = Math.max(0, Math.min(1, prefs.volume));
    if (prefs.keyFrom !== undefined) els.keyFrom.value = prefs.keyFrom;
    if (prefs.keyTo !== undefined) els.keyTo.value = prefs.keyTo;
  } catch { /* ignora preferências inválidas */ }
}

// ---------------------------------------------------------------- áudio: setup
async function ensureAudio() {
  if (state.ctx) {
    if (state.ctx.state === "suspended") await state.ctx.resume();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    toast("Este navegador não suporta Web Audio. Tente o Chrome, Edge, Firefox ou Safari atualizado.");
    throw new Error("Web Audio indisponível");
  }
  state.ctx = new AudioCtx();
  state.gain = state.ctx.createGain();
  state.gain.gain.value = state.muted ? 0 : state.volume;
  state.analyser = state.ctx.createAnalyser();
  state.analyser.fftSize = 128;
  state.gain.connect(state.analyser);
  state.analyser.connect(state.ctx.destination);

  if (state.ctx.audioWorklet) {
    try {
      await SoundTouchNode.register(state.ctx, PROCESSOR_URL);
      state.stNode = new SoundTouchNode({ context: state.ctx, outputChannelCount: 2 });
      state.stNode.playbackRate.value = 1; // tempo sempre 1x: só o tom muda
      state.stNode.pitch.value = 1;
      state.stNode.pitchSemitones.value = totalShift();
      state.stNode.connect(state.gain);
      state.transposeAvailable = true;
    } catch (err) {
      console.warn("AudioWorklet do SoundTouch falhou; reproduzindo sem transposição.", err);
      state.transposeAvailable = false;
      toast("Seu navegador não liberou o processamento de tom. A música toca no tom original.");
    }
  } else {
    state.transposeAvailable = false;
    toast("Seu navegador não suporta AudioWorklet. A música toca no tom original.");
  }
  updateTransposeUI();
}

function applyShiftToNode() {
  if (!state.stNode) return;
  const now = state.ctx.currentTime;
  const param = state.stNode.pitchSemitones;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(totalShift(), now + 0.06);
}

// ---------------------------------------------------------------- reprodução
function stopSource() {
  state.sourceToken++;
  if (state.source) {
    try { state.source.onended = null; state.source.stop(); } catch { /* já parou */ }
    try { state.source.disconnect(); } catch { /* ok */ }
    state.source = null;
  }
}

function startSource(offset) {
  const track = currentTrack();
  if (!track?.buffer) return;
  stopSource();
  const token = state.sourceToken;
  const source = state.ctx.createBufferSource();
  source.buffer = track.buffer;
  source.playbackRate.value = 1;
  if (state.stNode) source.connect(state.stNode);
  else source.connect(state.gain);
  source.onended = () => {
    if (token !== state.sourceToken) return; // parada manual (seek/pause)
    handleTrackEnded();
  };
  state.source = source;
  state.startedAt = state.ctx.currentTime;
  state.startOffset = offset;
  source.start(0, offset);
}

function currentPosition() {
  if (!currentTrack()?.buffer) return 0;
  if (!state.playing) return state.pausedAt;
  const pos = state.startOffset + (state.ctx.currentTime - state.startedAt);
  return Math.min(pos, duration());
}

async function play() {
  const track = currentTrack();
  if (!track) {
    toast("Importe uma música primeiro — ou toque em “Ouvir exemplo”.");
    return;
  }
  await ensureAudio();
  if (!track.buffer) await decodeTrack(track);
  if (!track.buffer) return;
  if (state.pausedAt >= duration() - 0.05) state.pausedAt = 0;
  startSource(state.pausedAt);
  state.playing = true;
  updatePlayUI();
  startProgressLoop();
  updateMediaSession();
}

function pause() {
  if (!state.playing) return;
  state.pausedAt = currentPosition();
  stopSource();
  state.playing = false;
  updatePlayUI();
}

function seek(seconds) {
  const dur = duration();
  if (!dur) return;
  const target = Math.max(0, Math.min(dur - 0.01, seconds));
  if (state.playing) {
    startSource(target);
  } else {
    state.pausedAt = target;
  }
  drawWaveform();
  updateTimeUI();
}

function handleTrackEnded() {
  if (state.repeat) {
    state.pausedAt = 0;
    startSource(0);
    return;
  }
  if (state.currentIndex < state.queue.length - 1) {
    selectTrack(state.currentIndex + 1, { autoplay: true });
    return;
  }
  state.playing = false;
  state.pausedAt = 0;
  updatePlayUI();
  drawWaveform();
  updateTimeUI();
}

// ---------------------------------------------------------------- faixas
async function decodeTrack(track) {
  if (track.buffer) return track.buffer;
  await ensureAudio();
  try {
    const arrayBuffer = track.file ? await track.file.arrayBuffer() : track.arrayBuffer;
    track.buffer = await state.ctx.decodeAudioData(arrayBuffer);
    track.duration = track.buffer.duration;
    return track.buffer;
  } catch (err) {
    console.warn("Falha ao decodificar", track.name, err);
    toast(`Não consegui abrir “${track.name}”. O formato pode não ser suportado neste navegador. Tente MP3, WAV ou M4A.`);
    return null;
  }
}

async function selectTrack(index, { autoplay = false } = {}) {
  const track = state.queue[index];
  if (!track) return;
  pause();
  state.currentIndex = index;
  state.pausedAt = 0;
  state.loopA = null;
  state.loopB = null;
  updateLoopUI();
  renderQueue();
  updateTrackUI();
  await ensureAudio();
  const buffer = await decodeTrack(track);
  if (!buffer) return;
  state.peaks = computePeaks(buffer, 260);
  updateTrackUI();
  renderQueue();
  drawWaveform();
  updateTimeUI();
  els.exportBtn.disabled = !state.transposeAvailable;
  if (autoplay) await play();
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|oga|flac|webm|opus|aiff?)$/i.test(f.name));
  if (!files.length) {
    toast("Nenhum arquivo de áudio reconhecido. Envie MP3, WAV, M4A, OGG ou FLAC.");
    return;
  }
  const wasEmpty = state.queue.length === 0;
  for (const file of files) {
    const ext = (file.name.split(".").pop() || "").toUpperCase();
    state.queue.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name.replace(/\.[a-z0-9]{2,5}$/i, ""),
      format: ext || "ÁUDIO",
      file,
      buffer: null,
      duration: null,
    });
  }
  renderQueue();
  toast(files.length === 1 ? "Música adicionada." : `${files.length} músicas adicionadas.`);
  if (wasEmpty) await selectTrack(0, { autoplay: false });
}

// Exemplo gerado no próprio navegador: progressão Am–F–C–G com arpejo e baixo.
async function addDemoTrack() {
  await ensureAudio();
  const sampleRate = state.ctx.sampleRate;
  const seconds = 16;
  const offline = new OfflineAudioContext(2, sampleRate * seconds, sampleRate);
  const chords = [
    { name: "Am", notes: [220.0, 261.63, 329.63], bass: 110.0 },
    { name: "F", notes: [174.61, 220.0, 261.63], bass: 87.31 },
    { name: "C", notes: [196.0, 261.63, 329.63], bass: 130.81 },
    { name: "G", notes: [196.0, 246.94, 293.66], bass: 98.0 },
  ];
  const master = offline.createGain();
  master.gain.value = 0.5;
  master.connect(offline.destination);

  chords.forEach((chord, ci) => {
    const t0 = ci * 4;
    // Baixo
    const bass = offline.createOscillator();
    bass.type = "triangle";
    bass.frequency.value = chord.bass;
    const bassGain = offline.createGain();
    bassGain.gain.setValueAtTime(0.0, t0);
    bassGain.gain.linearRampToValueAtTime(0.5, t0 + 0.05);
    bassGain.gain.setValueAtTime(0.5, t0 + 3.6);
    bassGain.gain.linearRampToValueAtTime(0.0, t0 + 4);
    bass.connect(bassGain).connect(master);
    bass.start(t0); bass.stop(t0 + 4);
    // Arpejo
    for (let step = 0; step < 8; step++) {
      const note = chord.notes[step % chord.notes.length] * (step >= 6 ? 2 : 1);
      const t = t0 + step * 0.5;
      const osc = offline.createOscillator();
      osc.type = "sine";
      osc.frequency.value = note;
      const g = offline.createGain();
      g.gain.setValueAtTime(0.0, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
      osc.connect(g).connect(master);
      osc.start(t); osc.stop(t + 0.5);
    }
  });

  const buffer = await offline.startRendering();
  const existing = state.queue.findIndex((t) => t.demo);
  const track = {
    id: "demo",
    name: "Exemplo — progressão Am · F · C · G",
    format: "DEMO",
    buffer,
    duration: buffer.duration,
    demo: true,
  };
  if (existing >= 0) state.queue[existing] = track;
  else state.queue.push(track);
  await selectTrack(state.queue.indexOf(track), { autoplay: true });
  toast("Exemplo tocando. Use + e − para ouvir a tonalidade mudar sem a velocidade mudar.");
}

// ---------------------------------------------------------------- interface
function updatePlayUI() {
  els.playBtn.textContent = state.playing ? "⏸" : "▶";
  els.playBtn.setAttribute("aria-label", state.playing ? "Pausar" : "Tocar");
  els.mobilePlayBtn.textContent = state.playing ? "⏸" : "▶";
  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState = state.playing ? "playing" : "paused";
  }
}

function updateTrackUI() {
  const track = currentTrack();
  if (!track) {
    els.trackTitle.textContent = "Nenhuma música carregada";
    els.trackSub.textContent = "Importe um áudio do seu aparelho ou ouça o exemplo para testar a transposição.";
    els.chipFormat.textContent = "—";
    els.chipDuration.textContent = "0:00";
    els.mobileBar.hidden = true;
    return;
  }
  els.trackTitle.textContent = track.name;
  els.trackSub.textContent = track.buffer
    ? "Transponha com + e − enquanto toca. A velocidade e a duração continuam as mesmas."
    : "Carregando…";
  els.chipFormat.textContent = track.format;
  els.chipDuration.textContent = formatTime(track.duration || duration());
  els.timeTotal.textContent = formatTime(track.duration || duration());
  els.mobileTitle.textContent = track.name;
  els.mobileBar.hidden = false;
}

function updateTimeUI() {
  const pos = currentPosition();
  const dur = duration();
  els.timeCurrent.textContent = formatTime(pos);
  els.timeTotal.textContent = formatTime(dur);
  els.waveform.setAttribute("aria-valuenow", dur ? String(Math.round((pos / dur) * 100)) : "0");
}

function updateTransposeUI() {
  const s = state.semitones;
  els.shiftValue.textContent = formatShift(s);
  els.shiftInterval.textContent = state.transposeAvailable || !state.ctx
    ? intervalName(s)
    : "Transposição indisponível neste navegador";
  els.shiftSlider.value = String(s);
  setRangeFill(els.shiftSlider);
  els.centsSlider.value = String(state.cents);
  setRangeFill(els.centsSlider);
  els.centsLabel.textContent = `${state.cents > 0 ? "+" : ""}${state.cents} cents`;
  els.chipShift.textContent = s === 0 && state.cents === 0
    ? "Tom original"
    : `${formatShift(s)} semitom${Math.abs(s) === 1 ? "" : "s"}${state.cents ? ` ${state.cents > 0 ? "+" : ""}${state.cents}¢` : ""}`;
  els.mobileShift.textContent = s === 0 ? "Tom original" : `${formatShift(s)} semitons`;
  updateKeyResult();
  applyShiftToNode();
  savePrefs();
}

function updateKeyResult() {
  const from = Number(els.keyFrom.value);
  const to = Number(els.keyTo.value);
  const needed = shortestShift(from, to);
  const currentResult = transposeNote(from, state.semitones);
  els.keyResult.innerHTML =
    `De <strong>${NOTE_NAMES[from]}</strong> para <strong>${NOTE_NAMES[to]}</strong>: ` +
    `<strong>${formatShift(needed)} semitom${Math.abs(needed) === 1 ? "" : "s"}</strong>. ` +
    `Com o ajuste atual, ${NOTE_NAMES[from]} vira <strong>${NOTE_NAMES[currentResult]}</strong>.`;
}

function updateLoopUI() {
  const hasAB = state.loopA !== null && state.loopB !== null;
  els.loopABtn.classList.toggle("active", state.loopA !== null);
  els.loopBBtn.classList.toggle("active", hasAB);
  els.loopABtn.textContent = state.loopA !== null ? `A · ${formatTime(state.loopA)}` : "A";
  els.loopBBtn.textContent = state.loopB !== null ? `B · ${formatTime(state.loopB)}` : "B";
  els.loopClearBtn.hidden = state.loopA === null;
  els.loopLabel.hidden = !hasAB;
  if (hasAB) els.loopLabel.textContent = `Repetindo ${formatTime(state.loopA)} – ${formatTime(state.loopB)}`;
  drawWaveform();
}

function renderQueue() {
  els.queueList.innerHTML = "";
  els.queueEmpty.hidden = state.queue.length > 0;
  els.clearQueueBtn.hidden = state.queue.length === 0;
  state.queue.forEach((track, index) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "queue-item" + (index === state.currentIndex ? " playing" : "");
    btn.innerHTML = `
      <span class="q-index">${index === state.currentIndex ? "♪" : index + 1}</span>
      <span class="q-name"></span>
      <span class="q-dur">${track.duration ? formatTime(track.duration) : ""}</span>
      <span class="q-remove" role="button" aria-label="Remover faixa" title="Remover">×</span>`;
    btn.querySelector(".q-name").textContent = track.name;
    btn.addEventListener("click", (event) => {
      if (event.target.classList.contains("q-remove")) {
        removeTrack(index);
        return;
      }
      if (index === state.currentIndex) {
        state.playing ? pause() : play();
      } else {
        selectTrack(index, { autoplay: true });
      }
    });
    li.appendChild(btn);
    els.queueList.appendChild(li);
  });
}

function removeTrack(index) {
  const wasCurrent = index === state.currentIndex;
  state.queue.splice(index, 1);
  if (wasCurrent) {
    pause();
    state.currentIndex = -1;
    state.peaks = null;
    state.pausedAt = 0;
    if (state.queue.length) {
      selectTrack(Math.min(index, state.queue.length - 1));
    } else {
      updateTrackUI();
      drawWaveform();
      updateTimeUI();
      els.exportBtn.disabled = true;
    }
  } else if (index < state.currentIndex) {
    state.currentIndex--;
  }
  renderQueue();
}

// ---------------------------------------------------------------- forma de onda
function drawWaveform() {
  const canvas = els.waveform;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
    canvas.width = width * dpr;
    canvas.height = height * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const dur = duration();
  const progress = dur ? currentPosition() / dur : 0;

  // Trecho A–B
  if (dur && state.loopA !== null && state.loopB !== null) {
    ctx.fillStyle = "rgba(46, 230, 168, 0.13)";
    ctx.fillRect((state.loopA / dur) * width, 0, ((state.loopB - state.loopA) / dur) * width, height);
  }

  if (!state.peaks) {
    ctx.fillStyle = "rgba(157, 178, 195, 0.5)";
    ctx.font = "14px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("A forma de onda aparece aqui", width / 2, height / 2 + 5);
    return;
  }

  const buckets = state.peaks.length / 2;
  const barWidth = width / buckets;
  const mid = height / 2;
  for (let b = 0; b < buckets; b++) {
    const min = state.peaks[b * 2];
    const max = state.peaks[b * 2 + 1];
    const played = b / buckets <= progress;
    ctx.fillStyle = played ? "#2ee6a8" : "rgba(157, 178, 195, 0.55)";
    const x = b * barWidth;
    const yTop = mid - Math.abs(max) * (mid - 4);
    const yBottom = mid + Math.abs(min) * (mid - 4);
    ctx.fillRect(x, yTop, Math.max(1, barWidth - 1), Math.max(2, yBottom - yTop));
  }

  // Linha da posição atual
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(progress * width - 1, 0, 2, height);
}

function drawSpectrum() {
  const canvas = els.spectrum;
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  if (!state.analyser || !state.playing) return;
  const data = new Uint8Array(state.analyser.frequencyBinCount);
  state.analyser.getByteFrequencyData(data);
  const bars = 36;
  const barWidth = width / bars;
  ctx.fillStyle = "rgba(46, 230, 168, 0.85)";
  for (let i = 0; i < bars; i++) {
    const value = data[Math.floor((i / bars) * data.length * 0.7)] / 255;
    const h = Math.max(2, value * height);
    ctx.fillRect(i * barWidth + 1, height - h, barWidth - 2, h);
  }
}

function startProgressLoop() {
  cancelAnimationFrame(state.raf);
  const tick = () => {
    if (state.playing) {
      const pos = currentPosition();
      if (state.loopA !== null && state.loopB !== null && pos >= state.loopB) {
        startSource(state.loopA);
      }
      drawWaveform();
      updateTimeUI();
      drawSpectrum();
      state.raf = requestAnimationFrame(tick);
    } else {
      drawSpectrum();
    }
  };
  state.raf = requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- exportação
async function exportWav() {
  const track = currentTrack();
  if (!track?.buffer) return;
  if (!state.transposeAvailable) {
    toast("A exportação precisa do processamento de tom, indisponível neste navegador.");
    return;
  }
  els.exportBtn.disabled = true;
  els.exportBtn.textContent = "Gerando arquivo…";
  try {
    const rendered = await processOffline({
      input: track.buffer,
      processorUrl: PROCESSOR_URL,
      pitch: 1,
      pitchSemitones: totalShift(),
      playbackRate: 1,
    });
    const blob = encodeWav(rendered);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const shiftLabel = state.semitones === 0 ? "tom-original" : `${formatShift(state.semitones)}-semitons`;
    a.href = url;
    a.download = `${safeFileName(track.name)} (${shiftLabel}).wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(`Pronto: versão em ${formatShift(state.semitones)} semitons baixada, com a mesma duração (${formatTime(rendered.duration)}).`);
  } catch (err) {
    console.warn("Falha na exportação", err);
    toast("Não consegui gerar o arquivo. Tente de novo; se persistir, teste com um arquivo menor.");
  } finally {
    els.exportBtn.disabled = false;
    els.exportBtn.textContent = "Baixar versão transposta (WAV)";
  }
}

// ---------------------------------------------------------------- Media Session
function updateMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const track = currentTrack();
  if (!track) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.name,
    artist: `Semitom · ${formatShift(state.semitones)} semitons`,
    album: "Transpositor Musical",
  });
  navigator.mediaSession.setActionHandler("play", () => play());
  navigator.mediaSession.setActionHandler("pause", () => pause());
  navigator.mediaSession.setActionHandler("previoustrack", () => {
    if (state.currentIndex > 0) selectTrack(state.currentIndex - 1, { autoplay: true });
  });
  navigator.mediaSession.setActionHandler("nexttrack", () => {
    if (state.currentIndex < state.queue.length - 1) selectTrack(state.currentIndex + 1, { autoplay: true });
  });
  navigator.mediaSession.setActionHandler("seekto", (details) => {
    if (details.seekTime !== undefined) seek(details.seekTime);
  });
}

// ---------------------------------------------------------------- eventos
function setSemitones(value) {
  state.semitones = clampSemitones(value);
  updateTransposeUI();
  updateMediaSession();
}

function bindEvents() {
  els.importBtn.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", () => {
    if (els.fileInput.files.length) addFiles(els.fileInput.files);
    els.fileInput.value = "";
  });
  els.demoBtn.addEventListener("click", () => addDemoTrack());

  els.playBtn.addEventListener("click", () => (state.playing ? pause() : play()));
  els.mobilePlayBtn.addEventListener("click", () => (state.playing ? pause() : play()));
  els.backBtn.addEventListener("click", () => seek(currentPosition() - 10));
  els.fwdBtn.addEventListener("click", () => seek(currentPosition() + 10));
  els.prevBtn.addEventListener("click", () => {
    if (currentPosition() > 3) seek(0);
    else if (state.currentIndex > 0) selectTrack(state.currentIndex - 1, { autoplay: state.playing });
  });
  els.nextBtn.addEventListener("click", () => {
    if (state.currentIndex < state.queue.length - 1) selectTrack(state.currentIndex + 1, { autoplay: state.playing });
  });

  els.repeatBtn.addEventListener("click", () => {
    state.repeat = !state.repeat;
    els.repeatBtn.setAttribute("aria-pressed", String(state.repeat));
    els.repeatBtn.classList.toggle("active", state.repeat);
  });
  els.loopABtn.addEventListener("click", () => {
    state.loopA = currentPosition();
    if (state.loopB !== null && state.loopB <= state.loopA) state.loopB = null;
    updateLoopUI();
  });
  els.loopBBtn.addEventListener("click", () => {
    const pos = currentPosition();
    if (state.loopA === null) {
      state.loopA = 0;
      state.loopB = pos;
    } else if (pos > state.loopA) {
      state.loopB = pos;
    } else {
      toast("O ponto B precisa ficar depois do ponto A.");
      return;
    }
    updateLoopUI();
    toast(`Trecho ${formatTime(state.loopA)} – ${formatTime(state.loopB)} em repetição.`);
  });
  els.loopClearBtn.addEventListener("click", () => {
    state.loopA = null;
    state.loopB = null;
    updateLoopUI();
  });

  els.volumeSlider.addEventListener("input", () => {
    state.volume = Number(els.volumeSlider.value) / 100;
    state.muted = false;
    applyVolume();
  });
  els.muteBtn.addEventListener("click", () => {
    state.muted = !state.muted;
    applyVolume();
  });

  els.shiftDownBtn.addEventListener("click", () => setSemitones(state.semitones - 1));
  els.shiftUpBtn.addEventListener("click", () => setSemitones(state.semitones + 1));
  els.mobileDownBtn.addEventListener("click", () => setSemitones(state.semitones - 1));
  els.mobileUpBtn.addEventListener("click", () => setSemitones(state.semitones + 1));
  els.shiftSlider.addEventListener("input", () => setSemitones(Number(els.shiftSlider.value)));
  document.querySelectorAll("[data-shift]").forEach((btn) => {
    btn.addEventListener("click", () => setSemitones(Number(btn.dataset.shift)));
  });

  els.keyFrom.addEventListener("change", () => { updateKeyResult(); savePrefs(); });
  els.keyTo.addEventListener("change", () => { updateKeyResult(); savePrefs(); });
  els.keyApplyBtn.addEventListener("click", () => {
    setSemitones(shortestShift(Number(els.keyFrom.value), Number(els.keyTo.value)));
    toast(`Transposto de ${NOTE_NAMES[Number(els.keyFrom.value)]} para ${NOTE_NAMES[Number(els.keyTo.value)]} (${formatShift(state.semitones)} semitons).`);
  });

  els.centsSlider.addEventListener("input", () => {
    state.cents = Number(els.centsSlider.value);
    updateTransposeUI();
  });

  els.exportBtn.addEventListener("click", exportWav);
  els.clearQueueBtn.addEventListener("click", () => {
    pause();
    state.queue = [];
    state.currentIndex = -1;
    state.peaks = null;
    state.pausedAt = 0;
    renderQueue();
    updateTrackUI();
    drawWaveform();
    updateTimeUI();
    els.exportBtn.disabled = true;
  });

  // Busca na forma de onda (clique e arrasto)
  let seeking = false;
  const seekFromEvent = (event) => {
    const rect = els.waveform.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    seek(ratio * duration());
  };
  els.waveform.addEventListener("pointerdown", (event) => {
    if (!duration()) return;
    seeking = true;
    els.waveform.setPointerCapture(event.pointerId);
    seekFromEvent(event);
  });
  els.waveform.addEventListener("pointermove", (event) => { if (seeking) seekFromEvent(event); });
  els.waveform.addEventListener("pointerup", () => { seeking = false; });
  els.waveform.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") { seek(currentPosition() + 5); event.preventDefault(); }
    if (event.key === "ArrowLeft") { seek(currentPosition() - 5); event.preventDefault(); }
  });

  // Arrastar e soltar arquivos
  let dragDepth = 0;
  window.addEventListener("dragenter", (event) => {
    event.preventDefault();
    dragDepth++;
    els.dropOverlay.hidden = false;
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.hidden = true;
  });
  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    dragDepth = 0;
    els.dropOverlay.hidden = true;
    if (event.dataTransfer?.files?.length) addFiles(event.dataTransfer.files);
  });

  // Atalhos de teclado
  window.addEventListener("keydown", (event) => {
    const tag = event.target.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (event.code === "Space") {
      event.preventDefault();
      state.playing ? pause() : play();
    } else if (event.key === "ArrowRight") seek(currentPosition() + 10);
    else if (event.key === "ArrowLeft") seek(currentPosition() - 10);
    else if (event.key === "[") setSemitones(state.semitones - 1);
    else if (event.key === "]") setSemitones(state.semitones + 1);
    else if (event.key.toLowerCase() === "m") { state.muted = !state.muted; applyVolume(); }
  });

  window.addEventListener("resize", () => drawWaveform());
}

function applyVolume() {
  const value = state.muted ? 0 : state.volume;
  if (state.gain) {
    state.gain.gain.setTargetAtTime(value, state.ctx.currentTime, 0.02);
  }
  els.volumeSlider.value = String(Math.round((state.muted ? 0 : state.volume) * 100));
  setRangeFill(els.volumeSlider);
  els.volumeLabel.textContent = `${Math.round(value * 100)}%`;
  els.muteBtn.textContent = state.muted || state.volume === 0 ? "🔇" : state.volume < 0.5 ? "🔉" : "🔊";
  savePrefs();
}

// ---------------------------------------------------------------- início
function fillKeySelects() {
  NOTE_NAMES.forEach((name, i) => {
    const optFrom = document.createElement("option");
    optFrom.value = String(i);
    optFrom.textContent = `${name} (${NOTE_NAMES_PT[i]})`;
    els.keyFrom.appendChild(optFrom);
    const optTo = document.createElement("option");
    optTo.value = String(i);
    optTo.textContent = `${name} (${NOTE_NAMES_PT[i]})`;
    els.keyTo.appendChild(optTo);
  });
  els.keyFrom.value = "0"; // C
  els.keyTo.value = "0";
}

function init() {
  fillKeySelects();
  loadPrefs();
  bindEvents();
  applyVolume();
  updateTransposeUI();
  updateTrackUI();
  renderQueue();
  drawWaveform();
  updateTimeUI();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(() => { /* PWA é opcional */ });
  }
}

init();
