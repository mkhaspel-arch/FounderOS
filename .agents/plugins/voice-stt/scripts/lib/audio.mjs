import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MIME_BY_EXT = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  webm: 'audio/webm',
  aac: 'audio/aac',
};

const EXT_BY_MIME = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/webm': 'webm',
  'audio/aac': 'aac',
};

// Standard WAVE_FORMAT_EXTENSIBLE SubFormat GUID bytes (little-endian layout).
const GUID_TAIL = Buffer.from([
  0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
]);

function isExecutableFile(filePath) {
  try {
    if (!filePath) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findExecutable(nameOrPath, env = process.env) {
  if (!nameOrPath) return null;
  if (nameOrPath.includes(path.sep)) {
    return isExecutableFile(nameOrPath) ? nameOrPath : null;
  }
  const pathEnv = env.PATH ?? '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, nameOrPath);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function findFfmpeg(env = process.env) {
  if (env.FFMPEG_PATH) {
    const explicit = isExecutableFile(env.FFMPEG_PATH)
      ? env.FFMPEG_PATH
      : findExecutable(env.FFMPEG_PATH, env);
    if (explicit) {
      return { available: true, path: explicit };
    }
    return { available: false, path: null };
  }
  const found = findExecutable('ffmpeg', env);
  return { available: Boolean(found), path: found };
}

export function resampleToRate(samples, inputSampleRate, outputSampleRate) {
  if (
    samples.length === 0 ||
    !Number.isFinite(inputSampleRate) ||
    !Number.isFinite(outputSampleRate) ||
    inputSampleRate <= 0 ||
    outputSampleRate <= 0 ||
    inputSampleRate === outputSampleRate
  ) {
    return samples;
  }

  const outputLength = Math.max(
    1,
    Math.round((samples.length * outputSampleRate) / inputSampleRate),
  );
  const output = new Float32Array(outputLength);
  const ratio = inputSampleRate / outputSampleRate;
  for (let i = 0; i < outputLength; i += 1) {
    const sourceIndex = i * ratio;
    const left = Math.floor(sourceIndex);
    const right = Math.min(left + 1, samples.length - 1);
    const weight = sourceIndex - left;
    output[i] = samples[left] * (1 - weight) + samples[right] * weight;
  }
  return output;
}

export function isWavBuffer(bytes) {
  return (
    bytes &&
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WAVE'
  );
}

/**
 * Decode a RIFF/WAVE buffer (PCM 8/16/24/32-bit LE, IEEE float 32/64-bit LE,
 * or WAVE_FORMAT_EXTENSIBLE) to mono Float32Array samples.
 * Walks chunks properly to handle arbitrary metadata chunks (JUNK, LIST, bext, fact).
 */
export function decodeWavBuffer(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (!isWavBuffer(buffer)) {
    throw new Error('Input is not a valid RIFF/WAVE file.');
  }

  let formatTag = null;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let validBitsPerSample = 0;
  let dataStart = -1;
  let dataLength = 0;

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = Math.min(buffer.length, payloadStart + chunkSize);

    if (chunkId === 'fmt ') {
      if (payloadEnd - payloadStart < 16) {
        throw new Error('Truncated WAV fmt chunk.');
      }
      formatTag = buffer.readUInt16LE(payloadStart);
      channels = buffer.readUInt16LE(payloadStart + 2);
      sampleRate = buffer.readUInt32LE(payloadStart + 4);
      bitsPerSample = buffer.readUInt16LE(payloadStart + 14);
      validBitsPerSample = bitsPerSample;

      if (formatTag === 65534) {
        // WAVE_FORMAT_EXTENSIBLE
        if (payloadEnd - payloadStart < 40) {
          throw new Error('Truncated WAVE_FORMAT_EXTENSIBLE fmt chunk.');
        }
        const cbSize = buffer.readUInt16LE(payloadStart + 16);
        if (cbSize < 22) {
          throw new Error('Invalid WAVE_FORMAT_EXTENSIBLE extension size.');
        }
        validBitsPerSample = buffer.readUInt16LE(payloadStart + 18) || bitsPerSample;
        const subFormat = buffer.subarray(payloadStart + 24, payloadStart + 40);
        const tailMatches = subFormat.subarray(4, 16).equals(GUID_TAIL);
        const subTag = subFormat.readUInt32LE(0);
        if (!tailMatches || (subTag !== 1 && subTag !== 3)) {
          throw new Error(`Unsupported WAVE_FORMAT_EXTENSIBLE SubFormat tag: ${subTag}.`);
        }
        formatTag = subTag;
      }
    } else if (chunkId === 'data') {
      dataStart = payloadStart;
      dataLength = payloadEnd - payloadStart;
      if (formatTag !== null) {
        break;
      }
    }

    // RIFF chunks are padded to even byte boundaries.
    const paddedSize = chunkSize + (chunkSize & 1);
    const nextOffset = payloadStart + paddedSize;
    if (nextOffset <= offset) {
      break;
    }
    offset = nextOffset;
  }

  if (formatTag === null || dataStart < 0) {
    throw new Error('WAV file is missing required fmt or data chunk.');
  }
  if (channels <= 0 || sampleRate <= 0) {
    throw new Error(`Invalid WAV audio parameters (channels=${channels}, sampleRate=${sampleRate}).`);
  }
  if (formatTag !== 1 && formatTag !== 3) {
    throw new Error(`Unsupported WAV format tag ${formatTag} (only PCM=1 and IEEE float=3 supported natively).`);
  }

  const bytesPerSample = Math.floor(bitsPerSample / 8);
  if (bytesPerSample <= 0 || bitsPerSample % 8 !== 0) {
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}.`);
  }
  if (formatTag === 1 && ![8, 16, 24, 32].includes(bitsPerSample)) {
    throw new Error(`Unsupported PCM bit depth: ${bitsPerSample}.`);
  }
  if (formatTag === 3 && ![32, 64].includes(bitsPerSample)) {
    throw new Error(`Unsupported IEEE float bit depth: ${bitsPerSample}.`);
  }

  const frameBytes = bytesPerSample * channels;
  const frameCount = Math.floor(dataLength / frameBytes);
  const samples = new Float32Array(frameCount);
  const maxSignedScale =
    formatTag === 1 && bitsPerSample === 24
      ? 8388608
      : formatTag === 1 && bitsPerSample === 32
        ? 2147483648
        : 32768;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const frameOffset = dataStart + frame * frameBytes;
    let sum = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      const sampleOffset = frameOffset + ch * bytesPerSample;
      let val = 0;
      if (formatTag === 1) {
        if (bitsPerSample === 8) {
          val = (buffer.readUInt8(sampleOffset) - 128) / 128;
        } else if (bitsPerSample === 16) {
          val = buffer.readInt16LE(sampleOffset) / maxSignedScale;
        } else if (bitsPerSample === 24) {
          let int24 =
            buffer[sampleOffset] |
            (buffer[sampleOffset + 1] << 8) |
            (buffer[sampleOffset + 2] << 16);
          if (int24 & 0x800000) int24 |= ~0xffffff;
          val = int24 / maxSignedScale;
        } else {
          val = buffer.readInt32LE(sampleOffset) / maxSignedScale;
        }
      } else if (bitsPerSample === 32) {
        val = buffer.readFloatLE(sampleOffset);
      } else {
        val = buffer.readDoubleLE(sampleOffset);
      }
      sum += val;
    }
    const mono = sum / channels;
    samples[frame] = Number.isFinite(mono) ? Math.max(-1, Math.min(1, mono)) : 0;
  }

  return {
    samples,
    sampleRate,
    channels,
    bitsPerSample: validBitsPerSample,
    formatTag,
    durationS: frameCount / sampleRate,
  };
}

function runFfmpeg(ffmpegPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdoutChunks = [];
    const stderrChunks = [];

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
        reject(new Error(`ffmpeg exited with code ${code}${stderr ? `: ${stderr.slice(0, 400)}` : ''}`));
        return;
      }
      resolve(Buffer.concat(stdoutChunks));
    });
  });
}

function makeTempAudioPath(prefix, ext) {
  const safeExt = (ext || 'bin').replace(/[^a-zA-Z0-9]/g, '') || 'bin';
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return path.join(os.tmpdir(), `${prefix}-${suffix}.${safeExt}`);
}

export function guessExtFromFilename(filename) {
  const ext = path.extname(filename || '').replace(/^\./, '').toLowerCase();
  return ext || 'wav';
}

export function guessMimeType(ext) {
  return MIME_BY_EXT[ext?.toLowerCase()] || 'application/octet-stream';
}

export async function decodeAudioToMonoFloat32(
  inputBytes,
  filename = 'audio.wav',
  targetSampleRate = 16000,
  opts = {},
) {
  const bytes = Buffer.isBuffer(inputBytes) ? inputBytes : Buffer.from(inputBytes);
  const env = opts.env ?? process.env;

  if (isWavBuffer(bytes)) {
    try {
      const decoded = decodeWavBuffer(bytes);
      const samples = resampleToRate(decoded.samples, decoded.sampleRate, targetSampleRate);
      return {
        samples,
        sampleRate: targetSampleRate,
        sourceSampleRate: decoded.sampleRate,
        channels: decoded.channels,
        durationS: samples.length / targetSampleRate,
        decoder: 'native-wav',
      };
    } catch (wavErr) {
      const ff = findFfmpeg(env);
      if (!ff.available) {
        throw new Error(
          `Failed to decode WAV natively (${wavErr.message}). Install ffmpeg to decode non-PCM/float WAV and compressed formats (.mp3/.m4a/.ogg/.flac/.webm).`,
        );
      }
    }
  }

  const ff = findFfmpeg(env);
  if (!ff.available || !ff.path) {
    throw new Error(
      'ffmpeg is not installed on this machine, so local transcription accepts PCM/float .wav directly. Install ffmpeg (or set FFMPEG_PATH) to decode .mp3/.m4a/.ogg/.flac/.webm.',
    );
  }

  const ext = guessExtFromFilename(filename);
  const tmpInput = makeTempAudioPath('voice-stt-in', ext);
  try {
    fs.writeFileSync(tmpInput, bytes);
    const pcmBytes = await runFfmpeg(ff.path, [
      '-v',
      'error',
      '-i',
      tmpInput,
      '-f',
      'f32le',
      '-acodec',
      'pcm_f32le',
      '-ac',
      '1',
      '-ar',
      String(targetSampleRate),
      'pipe:1',
    ]);
    // Copy into a fresh 4-byte-aligned ArrayBuffer before constructing Float32Array.
    const alignedByteLength = pcmBytes.byteLength - (pcmBytes.byteLength % 4);
    const alignedBuffer = new ArrayBuffer(alignedByteLength);
    new Uint8Array(alignedBuffer).set(pcmBytes.subarray(0, alignedByteLength));
    const samples = new Float32Array(alignedBuffer);
    return {
      samples,
      sampleRate: targetSampleRate,
      sourceSampleRate: targetSampleRate,
      channels: 1,
      durationS: samples.length / targetSampleRate,
      decoder: 'ffmpeg',
    };
  } finally {
    try {
      fs.unlinkSync(tmpInput);
    } catch {
      // ignore cleanup failures
    }
  }
}

export async function convertAudioToWavFile(
  inputBytes,
  filename = 'audio.bin',
  outWavPath,
  opts = {},
) {
  const bytes = Buffer.isBuffer(inputBytes) ? inputBytes : Buffer.from(inputBytes);
  const env = opts.env ?? process.env;
  const ff = findFfmpeg(env);
  if (!ff.available || !ff.path) {
    throw new Error(
      'ffmpeg is required to transcode non-WAV/MP3/OGG/FLAC audio for whisper.cpp. Install ffmpeg (or set FFMPEG_PATH).',
    );
  }
  const ext = guessExtFromFilename(filename);
  const tmpInput = makeTempAudioPath('voice-stt-whisper-in', ext);
  try {
    fs.writeFileSync(tmpInput, bytes);
    await runFfmpeg(ff.path, [
      '-v',
      'error',
      '-i',
      tmpInput,
      '-ar',
      '16000',
      '-ac',
      '1',
      '-y',
      outWavPath,
    ]);
    return outWavPath;
  } finally {
    try {
      fs.unlinkSync(tmpInput);
    } catch {
      // ignore cleanup failures
    }
  }
}

export function loadAudioInput({ audio_path, audio_base64, filename } = {}) {
  const hasPath = typeof audio_path === 'string' && audio_path.trim() !== '';
  const hasBase64 = typeof audio_base64 === 'string' && audio_base64.trim() !== '';

  if (hasPath === hasBase64) {
    throw new Error('Provide exactly one of audio_path or audio_base64.');
  }

  if (hasPath) {
    const resolved = path.resolve(audio_path.trim());
    if (!fs.existsSync(resolved)) {
      throw new Error(`Audio file not found: ${resolved}`);
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error(`Audio path is not a file: ${resolved}`);
    }
    const bytes = fs.readFileSync(resolved);
    const resolvedName = filename?.trim() || path.basename(resolved);
    const ext = guessExtFromFilename(resolvedName);
    return {
      bytes,
      filename: resolvedName,
      ext,
      mimeType: guessMimeType(ext),
      sourcePath: resolved,
    };
  }

  let raw = audio_base64.trim();
  let mimeFromUri = null;
  const dataUriMatch = raw.match(/^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/s);
  if (dataUriMatch) {
    mimeFromUri = dataUriMatch[1].trim().toLowerCase();
    raw = dataUriMatch[2].trim();
  }
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length === 0) {
    throw new Error('Decoded audio_base64 payload is empty.');
  }

  let resolvedName = filename?.trim();
  if (!resolvedName) {
    const inferredExt =
      (mimeFromUri && EXT_BY_MIME[mimeFromUri]) || (isWavBuffer(bytes) ? 'wav' : 'bin');
    resolvedName = `audio.${inferredExt}`;
  }
  const ext = guessExtFromFilename(resolvedName);
  return {
    bytes,
    filename: resolvedName,
    ext,
    mimeType: mimeFromUri || guessMimeType(ext),
    sourcePath: null,
  };
}
