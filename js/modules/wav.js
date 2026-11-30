// SP Audio Studio — pure audio maths + WAV encoding.
// No DOM, no browser APIs here, so this module is unit-testable in Node.
// All functions are deterministic: same input, same output.

export function samplesForTime(seconds, sampleRate) {
  return Math.max(0, Math.round(seconds * sampleRate));
}

export function formatTime(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  return m + ':' + String(s).padStart(2, '0');
}

export function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

// Linear fade in / fade out applied to copies of the channel arrays.
// gain starts at 0 on the very first sample and reaches 1 after fadeInSec;
// fade-out gain reaches (near) 0 on the very last sample.
export function applyFades(channelData, sampleRate, fadeInSec, fadeOutSec) {
  const length = channelData[0] ? channelData[0].length : 0;
  const fadeInSamples = Math.min(length, Math.max(0, Math.round(fadeInSec * sampleRate)));
  const fadeOutSamples = Math.min(length, Math.max(0, Math.round(fadeOutSec * sampleRate)));
  return channelData.map((channel) => {
    const out = new Float32Array(channel);
    for (let i = 0; i < fadeInSamples; i++) {
      out[i] *= i / fadeInSamples;
    }
    for (let i = 0; i < fadeOutSamples; i++) {
      const idx = length - 1 - i;
      out[idx] *= i / fadeOutSamples;
    }
    return out;
  });
}

// Scale every channel so the loudest sample equals targetPeak (default 0.89,
// i.e. about -1 dBFS, safely below digital clipping). Silence stays silent.
export function normalisePeak(channelData, targetPeak = 0.89) {
  let peak = 0;
  for (const channel of channelData) {
    for (let i = 0; i < channel.length; i++) {
      const v = Math.abs(channel[i]);
      if (v > peak) peak = v;
    }
  }
  if (peak === 0 || peak >= targetPeak) {
    // Nothing to do: silence, or already at/above the target (never amplify
    // above the target — that would risk clipping).
    if (peak === 0) return channelData.map((c) => new Float32Array(c));
    return channelData.map((c) => new Float32Array(c));
  }
  const gain = targetPeak / peak;
  return channelData.map((channel) => {
    const out = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i++) out[i] = channel[i] * gain;
    return out;
  });
}

function writeString(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

function floatTo16BitPCM(view, offset, input) {
  for (let i = 0; i < input.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
}

// Encode 16-bit PCM WAV. channelData: array of Float32Array, all the same
// length, values in [-1, 1]. Returns an ArrayBuffer (44-byte header + data).
export function encodeWavBuffer({ sampleRate, channelData }) {
  const numChannels = channelData.length;
  const numSamples = channelData[0] ? channelData[0].length : 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // audio format: PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  // Interleave channels, sample by sample.
  const interleaved = new Float32Array(numSamples * numChannels);
  for (let i = 0; i < numSamples; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      interleaved[i * numChannels + ch] = channelData[ch][i];
    }
  }
  floatTo16BitPCM(view, 44, interleaved);
  return buffer;
}

// Browser convenience wrapper: returns a Blob ready for download.
export function encodeWavBlob(options) {
  return new Blob([encodeWavBuffer(options)], { type: 'audio/wav' });
}
