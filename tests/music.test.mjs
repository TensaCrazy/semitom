// Testes dos helpers puros (rodar com: node tests/music.test.mjs)
import assert from "node:assert/strict";
import {
  clampSemitones,
  intervalName,
  formatShift,
  transposeNote,
  shortestShift,
  semitonesToRatio,
  formatTime,
  computePeaks,
  encodeWav,
  safeFileName,
} from "../js/music.js";

let passed = 0;
const pending = [];
const check = (name, fn) => {
  pending.push(Promise.resolve().then(fn).then(() => { passed++; console.log(`ok - ${name}`); }));
};

check("clampSemitones limita a -12..12", () => {
  assert.equal(clampSemitones(20), 12);
  assert.equal(clampSemitones(-20), -12);
  assert.equal(clampSemitones(2.4), 2);
});

check("intervalName nomeia intervalos", () => {
  assert.equal(intervalName(0), "Tom original");
  assert.equal(intervalName(2), "Segunda maior (um tom) acima");
  assert.equal(intervalName(-5), "Quarta justa abaixo");
  assert.equal(intervalName(12), "Oitava acima");
});

check("formatShift formata sinal", () => {
  assert.equal(formatShift(0), "0");
  assert.equal(formatShift(3), "+3");
  assert.equal(formatShift(-3), "-3");
});

check("transposeNote gira a oitava", () => {
  assert.equal(transposeNote(0, 2), 2); // C -> D
  assert.equal(transposeNote(0, -1), 11); // C -> B
  assert.equal(transposeNote(9, 3), 0); // A -> C
});

check("shortestShift escolhe o caminho curto", () => {
  assert.equal(shortestShift(0, 7), -5); // C -> G descendo 5
  assert.equal(shortestShift(0, 2), 2); // C -> D
  assert.equal(shortestShift(0, 6), 6); // trítono sobe
  assert.equal(shortestShift(4, 0), -4); // E -> C
});

check("semitonesToRatio: +12 dobra a frequência", () => {
  assert.ok(Math.abs(semitonesToRatio(12) - 2) < 1e-12);
  assert.ok(Math.abs(semitonesToRatio(-12) - 0.5) < 1e-12);
  assert.ok(Math.abs(semitonesToRatio(0) - 1) < 1e-12);
  assert.ok(Math.abs(semitonesToRatio(1) - 1.0594631) < 1e-6);
});

check("formatTime formata m:ss", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(65), "1:05");
  assert.equal(formatTime(3661), "1:01:01");
});

check("computePeaks encontra min/max", () => {
  const data = new Float32Array(1000).map((_, i) => Math.sin(i / 10));
  const fake = { numberOfChannels: 1, length: 1000, getChannelData: () => data };
  const peaks = computePeaks(fake, 10);
  assert.equal(peaks.length, 20);
  assert.ok(peaks[1] > 0.9, "pico positivo perto de 1");
  assert.ok(peaks[0] < -0.9, "pico negativo perto de -1");
});

check("encodeWav gera cabeçalho RIFF válido", async () => {
  const sr = 44100;
  const len = sr; // 1 segundo
  const ch = new Float32Array(len).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5);
  const fake = { numberOfChannels: 1, sampleRate: sr, length: len, getChannelData: () => ch };
  const wav = encodeWav(fake);
  const bytes = wav instanceof Uint8Array ? wav : new Uint8Array(await wav.arrayBuffer());
  assert.ok(bytes.length > 44, "WAV tem conteúdo além do cabeçalho");
  const view = new DataView(bytes.buffer);
  const tag = (o, n) => String.fromCharCode(...bytes.slice(o, o + n));
  assert.equal(tag(0, 4), "RIFF");
  assert.equal(tag(8, 4), "WAVE");
  assert.equal(view.getUint32(24, true), sr);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(bytes.length, 44 + len * 2);
});

check("safeFileName limpa nomes", () => {
  assert.equal(safeFileName("minha música.mp3"), "minha música");
  assert.equal(safeFileName("a/b:c*.wav"), "a-b-c-");
  assert.equal(safeFileName(""), "musica");
});

await Promise.all(pending);
console.log(`\n${passed} testes passaram.`);
