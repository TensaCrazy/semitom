// Helpers puros de teoria musical e codificação WAV.
// Sem dependência de DOM/Web Audio: dá para testar com Node.

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const NOTE_NAMES_PT = ["Dó", "Dó#", "Ré", "Ré#", "Mi", "Fá", "Fá#", "Sol", "Sol#", "Lá", "Lá#", "Si"];

const INTERVALS_UP = [
  "Tom original",
  "Segunda menor",
  "Segunda maior (um tom)",
  "Terça menor",
  "Terça maior",
  "Quarta justa",
  "Trítono",
  "Quinta justa",
  "Sexta menor",
  "Sexta maior",
  "Sétima menor",
  "Sétima maior",
  "Oitava",
];

export function clampSemitones(value) {
  return Math.max(-12, Math.min(12, Math.round(value)));
}

/** Nome do intervalo para um deslocamento em semitons (-12..12). */
export function intervalName(semitones) {
  const s = clampSemitones(semitones);
  if (s === 0) return INTERVALS_UP[0];
  const base = INTERVALS_UP[Math.abs(s)];
  return s > 0 ? `${base} acima` : `${base} abaixo`;
}

/** Formata o deslocamento: 0, +2, -3. */
export function formatShift(semitones) {
  const s = clampSemitones(semitones);
  if (s === 0) return "0";
  return s > 0 ? `+${s}` : `${s}`;
}

/** Nota resultante ao transpor `fromIndex` (0=C) por `semitones`. */
export function transposeNote(fromIndex, semitones) {
  const idx = ((fromIndex + semitones) % 12 + 12) % 12;
  return idx;
}

/**
 * Menor deslocamento (em semitons, -6..+6) para ir de uma nota a outra.
 * Em empate (trítono), escolhe para cima (+6).
 */
export function shortestShift(fromIndex, toIndex) {
  let diff = ((toIndex - fromIndex) % 12 + 12) % 12;
  if (diff > 6) diff -= 12;
  return diff;
}

/** Razão de frequência de um deslocamento em semitons (pode ser fracionário). */
export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}

/** Formata segundos como m:ss (ou h:mm:ss). */
export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/**
 * Calcula picos (min/max) de um AudioBuffer-like para desenhar a forma de onda.
 * Aceita qualquer objeto com numberOfChannels, length e getChannelData(i).
 */
export function computePeaks(buffer, buckets = 240) {
  const peaks = new Float32Array(buckets * 2);
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  const samplesPerBucket = Math.max(1, Math.floor(buffer.length / buckets));
  for (let b = 0; b < buckets; b++) {
    let min = 1;
    let max = -1;
    const start = b * samplesPerBucket;
    const end = Math.min(buffer.length, start + samplesPerBucket);
    // Amostragem com passo para arquivos longos não travarem a interface.
    const step = Math.max(1, Math.floor((end - start) / 400));
    for (let i = start; i < end; i += step) {
      for (let c = 0; c < channels.length; c++) {
        const v = channels[c][i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (min > max) { min = 0; max = 0; }
    peaks[b * 2] = min;
    peaks[b * 2 + 1] = max;
  }
  return peaks;
}

/**
 * Codifica um AudioBuffer-like como WAV PCM 16-bit interleaved.
 * Retorna um Blob quando disponível, senão um Uint8Array.
 */
export function encodeWav(buffer) {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // tamanho do chunk fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits por amostra
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  const channelData = [];
  for (let c = 0; c < numChannels; c++) channelData.push(buffer.getChannelData(c));

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      let sample = channelData[c][i];
      sample = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  if (typeof Blob !== "undefined") {
    return new Blob([out], { type: "audio/wav" });
  }
  return out;
}

/** Nome de arquivo seguro a partir do nome da faixa. */
export function safeFileName(name) {
  const cleaned = String(name || "musica")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "musica";
}
