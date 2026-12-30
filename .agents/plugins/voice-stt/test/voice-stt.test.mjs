import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  decodeAudioToMonoFloat32,
  decodeWavBuffer,
  loadAudioInput,
  resampleToRate,
} from '../scripts/lib/audio.mjs';
import { getStatus, transcribeAudio } from '../scripts/lib/backends.mjs';
import { getCatalogModel, GGUF_MODEL_CATALOG } from '../scripts/lib/catalog.mjs';
import { downloadModel } from '../scripts/lib/downloads.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(TEST_DIR, '..');
const SERVER_PATH = path.join(PLUGIN_DIR, 'scripts', 'server.mjs');
const SAMPLE_MP3 = '/home/antigravity/stablyai/orca/resources/notification-sounds/blip.mp3';

function makeChunk(id, payload) {
  const header = Buffer.alloc(8);
  header.write(id, 0, 4, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  const pad = payload.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
  return Buffer.concat([header, payload, pad]);
}

function buildWav({ formatTag = 1, channels = 1, sampleRate = 16000, bitsPerSample = 16, extraChunks = [], frames }) {
  const fmt = Buffer.alloc(16);
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  fmt.writeUInt16LE(formatTag, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * blockAlign, 8);
  fmt.writeUInt16LE(blockAlign, 12);
  fmt.writeUInt16LE(bitsPerSample, 14);

  const data = Buffer.alloc(frames.length * blockAlign);
  for (let i = 0; i < frames.length; i += 1) {
    for (let ch = 0; ch < channels; ch += 1) {
      const sample = frames[i][ch];
      const offset = i * blockAlign + ch * bytesPerSample;
      if (formatTag === 1 && bitsPerSample === 16) {
        data.writeInt16LE(Math.round(sample * 32767), offset);
      } else if (formatTag === 1 && bitsPerSample === 24) {
        const val = Math.round(sample * 8388607);
        data[offset] = val & 0xff;
        data[offset + 1] = (val >> 8) & 0xff;
        data[offset + 2] = (val >> 16) & 0xff;
      } else if (formatTag === 3 && bitsPerSample === 32) {
        data.writeFloatLE(sample, offset);
      } else {
        throw new Error('unsupported test wav params');
      }
    }
  }

  const body = Buffer.concat([
    Buffer.from('WAVE', 'ascii'),
    ...extraChunks,
    makeChunk('fmt ', fmt),
    makeChunk('data', data),
  ]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 4, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

function webStreamFromBuffer(buf) {
  return new ReadableStream({
    start(controller) {
      const mid = Math.max(1, Math.floor(buf.length / 2));
      controller.enqueue(buf.subarray(0, mid));
      if (mid < buf.length) controller.enqueue(buf.subarray(mid));
      controller.close();
    },
  });
}

test('WAV decoder handles PCM16 mono, PCM24 stereo downmix, IEEE float32 with JUNK/LIST chunks, and resampling', () => {
  // PCM 16-bit mono
  const wav16 = buildWav({
    formatTag: 1,
    channels: 1,
    sampleRate: 16000,
    bitsPerSample: 16,
    frames: [[0], [0.5], [-0.5], [1.0]],
  });
  const dec16 = decodeWavBuffer(wav16);
  assert.equal(dec16.sampleRate, 16000);
  assert.equal(dec16.channels, 1);
  assert.equal(dec16.samples.length, 4);
  assert.ok(Math.abs(dec16.samples[1] - 0.5) < 0.001);
  assert.ok(Math.abs(dec16.samples[2] + 0.5) < 0.001);

  // PCM 24-bit stereo downmix
  const wav24 = buildWav({
    formatTag: 1,
    channels: 2,
    sampleRate: 16000,
    bitsPerSample: 24,
    frames: [
      [0.5, -0.5],
      [0.8, 0.2],
    ],
  });
  const dec24 = decodeWavBuffer(wav24);
  assert.equal(dec24.channels, 2);
  assert.equal(dec24.samples.length, 2);
  assert.ok(Math.abs(dec24.samples[0]) < 0.001);
  assert.ok(Math.abs(dec24.samples[1] - 0.5) < 0.001);

  // IEEE float32 with odd-length JUNK and LIST chunks
  const wavFloat = buildWav({
    formatTag: 3,
    channels: 1,
    sampleRate: 48000,
    bitsPerSample: 32,
    extraChunks: [
      makeChunk('JUNK', Buffer.from('abc')), // odd length tests word alignment
      makeChunk('LIST', Buffer.from('INFOtest')),
    ],
    frames: Array.from({ length: 48 }, (_, i) => [Math.sin((i / 48) * Math.PI * 2) * 0.5]),
  });
  const decFloat = decodeWavBuffer(wavFloat);
  assert.equal(decFloat.sampleRate, 48000);
  assert.equal(decFloat.samples.length, 48);
  const resampled = resampleToRate(decFloat.samples, 48000, 16000);
  assert.equal(resampled.length, 16);
  assert.ok(Math.abs(resampled[4] - 0.5) < 0.05);
});

test('decodeAudioToMonoFloat32 decodes mp3 via ffmpeg and explains when ffmpeg is missing', async () => {
  assert.ok(fs.existsSync(SAMPLE_MP3), `Missing sample mp3: ${SAMPLE_MP3}`);
  const mp3Bytes = fs.readFileSync(SAMPLE_MP3);

  // Missing ffmpeg error message
  await assert.rejects(
    () => decodeAudioToMonoFloat32(mp3Bytes, 'blip.mp3', 16000, { env: { PATH: '', FFMPEG_PATH: '' } }),
    /ffmpeg is not installed/i,
  );

  // Real ffmpeg decoding
  const decoded = await decodeAudioToMonoFloat32(mp3Bytes, 'blip.mp3', 16000);
  assert.equal(decoded.decoder, 'ffmpeg');
  assert.equal(decoded.sampleRate, 16000);
  assert.ok(decoded.samples instanceof Float32Array);
  assert.ok(decoded.samples.length > 0);
  assert.ok(decoded.durationS > 0);
});

test('loadAudioInput validates mutual exclusivity and strips data URI prefix', () => {
  assert.throws(() => loadAudioInput({}), /exactly one/i);
  assert.throws(() => loadAudioInput({ audio_path: 'a.wav', audio_base64: 'AAAA' }), /exactly one/i);

  const loaded = loadAudioInput({
    audio_base64: `data:audio/wav;base64,${Buffer.from('RIFF1234WAVE').toString('base64')}`,
  });
  assert.equal(loaded.ext, 'wav');
  assert.equal(loaded.mimeType, 'audio/wav');
  assert.equal(loaded.bytes.toString('ascii'), 'RIFF1234WAVE');
});

test('catalog and downloader verify SHA-256, reuse cache, strip HF_TOKEN on redirect, and clean up .part files', async () => {
  assert.equal(GGUF_MODEL_CATALOG.length, 8);
  const model = getCatalogModel('whisper-tiny');
  assert.ok(model);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-stt-dl-'));
  const origSize = model.sizeBytes;
  const origSha = model.sha256;
  const payload = Buffer.from('mock-gguf-payload-bytes');
  const payloadSha = crypto.createHash('sha256').update(payload).digest('hex');

  try {
    // 1. Corruption rejection + .part cleanup
    const badFetch = async () =>
      new Response(webStreamFromBuffer(Buffer.from('corrupt-bytes')), { status: 200 });
    await assert.rejects(
      () =>
        downloadModel('whisper-tiny', {
          env: { VOICE_STT_MODELS_DIR: tmpDir },
          fetchImpl: badFetch,
          urlOverride: 'https://huggingface.co/test/model.gguf',
        }),
      /Size mismatch|SHA-256 mismatch/,
    );
    const modelDir = path.join(tmpDir, 'whisper-tiny');
    const leftover = fs.existsSync(modelDir) ? fs.readdirSync(modelDir) : [];
    assert.equal(leftover.length, 0, `expected no leftover .part files, got ${leftover}`);

    // 2. Valid streaming download with safe HF redirect auth handling
    model.sizeBytes = payload.length;
    model.sha256 = payloadSha;

    const seenAuth = [];
    const mockFetch = async (url, init) => {
      seenAuth.push({ url, auth: init?.headers?.Authorization ?? null });
      if (url.includes('huggingface.co')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.example.invalid/whisper-tiny-Q8_0.gguf' },
        });
      }
      return new Response(webStreamFromBuffer(payload), { status: 200 });
    };

    const dl1 = await downloadModel('whisper-tiny', {
      env: { VOICE_STT_MODELS_DIR: tmpDir, HF_TOKEN: 'hf_test_secret_token' },
      fetchImpl: mockFetch,
    });
    assert.equal(dl1.verified, true);
    assert.equal(dl1.already_downloaded, false);
    assert.equal(dl1.sha256, payloadSha);
    assert.equal(fs.existsSync(dl1.path), true);
    assert.equal(seenAuth[0].auth, 'Bearer hf_test_secret_token');
    assert.equal(seenAuth[1].auth, null, 'HF_TOKEN must not be forwarded to CDN redirect host');

    // 3. Cached re-use skips network fetch
    const dl2 = await downloadModel('whisper-tiny', {
      env: { VOICE_STT_MODELS_DIR: tmpDir },
      fetchImpl: async () => {
        throw new Error('fetch should not be called when cached');
      },
    });
    assert.equal(dl2.already_downloaded, true);
    assert.equal(dl2.verified, true);
    assert.equal(dl2.path, dl1.path);
  } finally {
    model.sizeBytes = origSize;
    model.sha256 = origSha;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('whisper_cpp backend runs WHISPER_CLI_PATH with WHISPER_MODEL_PATH', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-stt-wcpp-'));
  try {
    const modelPath = path.join(tmpDir, 'ggml-tiny.bin');
    fs.writeFileSync(modelPath, 'fake-ggml');
    const cliPath = path.join(tmpDir, 'mock-whisper-cli');
    fs.writeFileSync(
      cliPath,
      `#!/usr/bin/env bash
out=""
lang=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -of) out="$2"; shift 2 ;;
    -l) lang="$2"; shift 2 ;;
    *) shift ;;
  esac
done
printf "mock whisper transcript (%s)\n" "\${lang:-auto}" > "\${out}.txt"
`,
    );
    fs.chmodSync(cliPath, 0o755);

    const wav = buildWav({ frames: [[0], [0.1], [-0.1]] });
    const res = await transcribeAudio(
      {
        audio_base64: wav.toString('base64'),
        filename: 'test.wav',
        backend: 'whisper_cpp',
        language: 'en',
      },
      {
        env: {
          HOME: tmpDir,
          PATH: process.env.PATH,
          WHISPER_CLI_PATH: cliPath,
          WHISPER_MODEL_PATH: modelPath,
        },
      },
    );
    assert.equal(res.backend, 'whisper_cpp');
    assert.equal(res.text, 'mock whisper transcript (en)');
    assert.equal(res.cli_path, cliPath);
    assert.equal(res.model_path, modelPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('founderos_api backend probes status and posts multipart audio with session cookie/token', async () => {
  const captured = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    captured.push({
      method: req.method,
      url: req.url,
      cookie: req.headers.cookie || null,
      auth: req.headers.authorization || null,
      contentType: req.headers['content-type'] || '',
      body,
    });

    if (req.url === '/api/v1/transcribe/status') {
      if (!req.headers.cookie) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not authenticated' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ available: true, whisper_path: '/bin/whisper-cli', model_path: '/m/ggml.bin' }));
      return;
    }

    if (req.url?.startsWith('/api/v1/transcribe')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ text: 'hello from founderos', duration: 1.5, language: 'en', word_count: 3, words_per_minute: 120 }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpEmpty = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-stt-fos-'));

  try {
    // 401 detection when no cookie/token
    const unauthStatus = await getStatus({
      env: { HOME: tmpEmpty, PATH: '', FOUNDEROS_API_URL: baseUrl, VOICE_STT_MODELS_DIR: tmpEmpty },
    });
    assert.equal(unauthStatus.backends.founderos_api.auth_required, true);
    assert.match(unauthStatus.backends.founderos_api.hint, /FOS_SIGN_IN=1/);

    // Authenticated via FOUNDEROS_SESSION_COOKIE
    const authStatus = await getStatus({
      env: {
        HOME: tmpEmpty,
        PATH: '',
        FOUNDEROS_API_URL: baseUrl,
        FOUNDEROS_SESSION_COOKIE: 'cookie-val-123',
        VOICE_STT_MODELS_DIR: tmpEmpty,
      },
    });
    assert.equal(authStatus.backends.founderos_api.available, true);
    assert.equal(captured.at(-1).cookie, 'better-auth.session_token=cookie-val-123');

    // Transcribe via FOUNDEROS_SESSION_TOKEN
    const wav = buildWav({ frames: [[0], [0.2]] });
    const tx = await transcribeAudio(
      {
        audio_base64: wav.toString('base64'),
        filename: 'note.wav',
        backend: 'founderos_api',
        save: true,
        context_id: 'ctx-1',
      },
      {
        env: {
          FOUNDEROS_API_URL: baseUrl,
          FOUNDEROS_SESSION_TOKEN: 'tok-xyz',
        },
      },
    );
    assert.equal(tx.backend, 'founderos_api');
    assert.equal(tx.text, 'hello from founderos');
    const postReq = captured.at(-1);
    assert.equal(postReq.url, '/api/v1/transcribe?save=true&context_id=ctx-1');
    assert.equal(postReq.cookie, 'better-auth.session_token=tok-xyz');
    assert.equal(postReq.auth, 'Bearer tok-xyz');
    assert.match(postReq.body, /name="audio"; filename="note\.wav"/);
  } finally {
    server.close();
    fs.rmSync(tmpEmpty, { recursive: true, force: true });
  }
});

test('openai_compatible backend posts multipart audio and redacts API keys in errors', async () => {
  const secretKey = 'sk-test-super-secret-value-12345';
  let mode = 'ok';
  let lastReq = null;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    lastReq = {
      url: req.url,
      auth: req.headers.authorization || null,
      body: Buffer.concat(chunks).toString('utf8'),
    };
    if (mode === 'error') {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(`upstream rejected key ${secretKey}`);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        text: 'openai compatible transcript',
        language: 'en',
        duration: 2.0,
        segments: [{ text: 'openai compatible transcript', start: 0, end: 2.0 }],
      }),
    );
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const env = {
    STT_OPENAI_COMPATIBLE_BASE_URL: baseUrl,
    STT_OPENAI_COMPATIBLE_MODEL: 'custom-whisper-large',
    STT_OPENAI_COMPATIBLE_API_KEY: secretKey,
  };

  try {
    const wav = buildWav({ frames: [[0], [0.2]] });
    const res = await transcribeAudio(
      {
        audio_base64: wav.toString('base64'),
        filename: 'clip.wav',
        backend: 'openai_compatible',
        language: 'en',
      },
      { env },
    );
    assert.equal(res.backend, 'openai_compatible');
    assert.equal(res.model, 'custom-whisper-large');
    assert.equal(res.text, 'openai compatible transcript');
    assert.equal(lastReq.url, '/v1/audio/transcriptions');
    assert.equal(lastReq.auth, `Bearer ${secretKey}`);
    assert.match(lastReq.body, /custom-whisper-large/);

    mode = 'error';
    await assert.rejects(
      () =>
        transcribeAudio(
          { audio_base64: wav.toString('base64'), filename: 'clip.wav', backend: 'openai_compatible' },
          { env },
        ),
      (err) => {
        assert.ok(!err.message.includes(secretKey), 'API key must be redacted from error message');
        assert.ok(err.message.includes('[redacted]'));
        return true;
      },
    );
  } finally {
    server.close();
  }
});

test('MCP stdio server handles initialize, tools/list, stt_status, and stt_list_models cleanly', async () => {
  const child = spawn(process.execPath, [SERVER_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stderrLines = [];
  child.stderr.on('data', (chunk) => stderrLines.push(chunk.toString('utf8')));

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  rl.on('line', (line) => {
    const parsed = JSON.parse(line);
    const resolver = pending.get(parsed.id);
    if (resolver) {
      pending.delete(parsed.id);
      resolver(parsed);
    }
  });

  const send = (msg) => {
    child.stdin.write(`${JSON.stringify(msg)}\n`);
  };
  const request = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 10000);
      pending.set(id, (resp) => {
        clearTimeout(timer);
        resolve(resp);
      });
      send({ jsonrpc: '2.0', id, method, params });
    });

  try {
    const init = await request(1, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' },
    });
    assert.equal(init.result.serverInfo.name, 'voice-stt');
    assert.equal(init.result.protocolVersion, '2025-03-26');

    send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    const list = await request(2, 'tools/list');
    const names = list.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['stt_download_model', 'stt_list_models', 'stt_status', 'stt_transcribe']);

    const statusResp = await request(3, 'tools/call', {
      name: 'stt_status',
      arguments: { probe_remote: false },
    });
    assert.equal(statusResp.result.isError, false);
    const statusJson = JSON.parse(statusResp.result.content[0].text);
    assert.equal(statusJson.backends.orca_gguf.runtime_available, true);
    assert.equal(statusJson.backends.orca_gguf.runtime_version, '0.6.0');

    const modelsResp = await request(4, 'tools/call', {
      name: 'stt_list_models',
      arguments: {},
    });
    assert.equal(modelsResp.result.isError, false);
    const modelsJson = JSON.parse(modelsResp.result.content[0].text);
    assert.equal(modelsJson.models.length >= 8, true);
    assert.ok(modelsJson.models.some((m) => m.id === 'whisper-tiny'));
  } finally {
    rl.close();
    child.stdin.end();
    await new Promise((resolve) => child.once('exit', resolve));
  }
});
