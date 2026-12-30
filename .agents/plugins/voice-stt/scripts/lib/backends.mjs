import { execFile as execFileCb } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  convertAudioToWavFile,
  decodeAudioToMonoFloat32,
  findExecutable,
  findFfmpeg,
  loadAudioInput,
} from './audio.mjs';
import { AUTO_MODEL_PREFERENCE, getCatalogModel, GGUF_MODEL_CATALOG } from './catalog.mjs';
import { findDownloadedModel, listCustomGgufFiles, resolveModelsDir } from './downloads.mjs';

const execFileAsync = promisify(execFileCb);

const DEFAULT_FOUNDEROS_API_URL = 'http://127.0.0.1:8801';
const DEFAULT_OPENAI_ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions';
const DEFAULT_WHISPER_CHUNK_SECONDS = 30;
const WHISPER_NATIVE_EXTS = new Set(['wav', 'mp3', 'ogg', 'flac']);

let cachedTranscribeModulePromise = null;
let cachedTranscribeEntry = null;
let loadedOrcaState = null;

function redactSecret(text, secret) {
  if (!text) return '';
  let out = String(text);
  if (secret) {
    out = out.split(secret).join('[redacted]');
  }
  return out;
}

function resolveTranscribeCppEntry(env = process.env) {
  const home = env.HOME || os.homedir();
  const candidates = [];
  if (env.TRANSCRIBE_CPP_PATH && env.TRANSCRIBE_CPP_PATH.trim() !== '') {
    const raw = env.TRANSCRIBE_CPP_PATH.trim();
    candidates.push(raw.endsWith('.js') ? raw : path.join(raw, 'dist', 'index.js'));
  }
  candidates.push(
    path.join(home, 'stablyai', 'orca', 'node_modules', 'transcribe-cpp', 'dist', 'index.js'),
    '/home/antigravity/stablyai/orca/node_modules/transcribe-cpp/dist/index.js',
  );
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return null;
}

async function loadTranscribeCpp(env = process.env) {
  const entry = resolveTranscribeCppEntry(env);
  if (cachedTranscribeModulePromise && cachedTranscribeEntry === entry) {
    return cachedTranscribeModulePromise;
  }
  cachedTranscribeEntry = entry;
  cachedTranscribeModulePromise = (async () => {
    const mod = entry ? await import(pathToFileURL(entry).href) : await import('transcribe-cpp');
    // Redirect native ggml diagnostics to stderr BEFORE initialize() so stdout stays pure JSON-RPC.
    if (typeof mod.setLogHandler === 'function') {
      mod.setLogHandler((level, message) => {
        if (message) {
          process.stderr.write(`[transcribe-cpp:${level}] ${message}\n`);
        }
      });
    }
    await mod.initialize();
    return { mod, entry: entry || 'transcribe-cpp' };
  })();

  try {
    return await cachedTranscribeModulePromise;
  } catch (err) {
    cachedTranscribeModulePromise = null;
    cachedTranscribeEntry = null;
    throw err;
  }
}

export async function probeTranscribeCpp(env = process.env) {
  try {
    const { mod, entry } = await loadTranscribeCpp(env);
    const versionInfo = typeof mod.version === 'function' ? mod.version() : null;
    const backends =
      typeof mod.getAvailableBackendsAsync === 'function'
        ? await mod.getAvailableBackendsAsync()
        : [];
    return {
      available: true,
      entry,
      version: versionInfo?.version ?? null,
      commit: versionInfo?.commit ?? null,
      backends: backends.map((b) => ({
        name: b.name,
        kind: b.kind,
        device_type: b.deviceType,
        description: b.description,
      })),
    };
  } catch (err) {
    return {
      available: false,
      entry: resolveTranscribeCppEntry(env),
      error: err instanceof Error ? err.message : String(err),
      backends: [],
    };
  }
}

export function disposeAll() {
  if (loadedOrcaState) {
    try {
      loadedOrcaState.session?.dispose?.();
    } catch {
      // ignore
    }
    try {
      loadedOrcaState.model?.dispose?.();
    } catch {
      // ignore
    }
    loadedOrcaState = null;
  }
}

function listDownloadedCatalogModels(env = process.env) {
  const downloaded = [];
  for (const model of GGUF_MODEL_CATALOG) {
    const modelPath = findDownloadedModel(model.id, env);
    if (modelPath) {
      downloaded.push({ id: model.id, label: model.label, path: modelPath, size_bytes: model.sizeBytes });
    }
  }
  return downloaded;
}

export function listModels({ env = process.env, downloadedOnly = false } = {}) {
  const models = GGUF_MODEL_CATALOG.map((m) => {
    const modelPath = findDownloadedModel(m.id, env);
    return {
      id: m.id,
      label: m.label,
      type: m.type,
      language: m.language,
      filename: m.filename,
      repository: m.repository,
      revision: m.revision,
      size_bytes: m.sizeBytes,
      sha256: m.sha256,
      sample_rate: m.sampleRate,
      streaming: m.streaming,
      recommended: m.recommended,
      licence: m.licence,
      downloaded: Boolean(modelPath),
      path: modelPath,
      custom: false,
    };
  });
  const custom = listCustomGgufFiles(env);
  const combined = [...models, ...custom];
  return {
    models_dir: resolveModelsDir(env),
    models: downloadedOnly ? combined.filter((m) => m.downloaded) : combined,
  };
}

function resolveOrcaModel(requestedModelId, env = process.env) {
  const candidate = requestedModelId?.trim() || env.VOICE_STT_MODEL?.trim() || null;
  if (candidate) {
    if (candidate.endsWith('.gguf') && fs.existsSync(candidate)) {
      return { id: path.resolve(candidate), path: path.resolve(candidate) };
    }
    const catalog = getCatalogModel(candidate);
    if (!catalog) {
      throw new Error(
        `Model "${candidate}" is not a known catalog ID or existing .gguf path. Use stt_list_models to inspect available IDs.`,
      );
    }
    const modelPath = findDownloadedModel(catalog.id, env);
    if (!modelPath) {
      throw new Error(
        `Model "${catalog.id}" is not downloaded yet. Call stt_download_model with model_id: "${catalog.id}".`,
      );
    }
    return { id: catalog.id, path: modelPath };
  }

  for (const id of AUTO_MODEL_PREFERENCE) {
    const modelPath = findDownloadedModel(id, env);
    if (modelPath) {
      return { id, path: modelPath };
    }
  }
  const custom = listCustomGgufFiles(env);
  if (custom.length > 0) {
    return { id: custom[0].id, path: custom[0].path };
  }
  throw new Error(
    'No local Orca GGUF model is downloaded. Call stt_download_model with model_id: "whisper-tiny" (~46 MB) or "parakeet-tdt-0.6b-v3-int8" (~740 MB).',
  );
}

function mapLanguageForModel(requestedLang, modelCapabilities) {
  if (!requestedLang) return undefined;
  const normalized = requestedLang.trim().toLowerCase();
  if (!normalized || normalized === 'auto') return undefined;
  const languages = modelCapabilities?.languages ?? [];
  if (languages.length === 0) return normalized;
  const exact = languages.find((code) => code.toLowerCase() === normalized);
  if (exact) return exact;
  const prefixed = languages.find((code) => code.toLowerCase().startsWith(`${normalized}-`));
  if (prefixed) return prefixed;
  return normalized;
}

async function getOrLoadOrcaModel(mod, modelPath) {
  if (loadedOrcaState && loadedOrcaState.modelPath === modelPath) {
    return loadedOrcaState;
  }
  disposeAll();
  const model = await mod.TranscribeModel.load(modelPath);
  const threads = Math.max(1, Math.min(os.cpus().length || 2, 8));
  const session = model.createSession({ nThreads: threads });
  loadedOrcaState = { modelPath, model, session };
  return loadedOrcaState;
}

async function transcribeWithOrcaGguf(input, params, deps) {
  const env = deps.env ?? process.env;
  const resolved = resolveOrcaModel(params.model_id, env);
  const { mod } = await loadTranscribeCpp(env);
  const { model, session } = await getOrLoadOrcaModel(mod, resolved.path);
  const caps = model.capabilities ?? {};
  const nativeRate = caps.nativeSampleRate || 16000;
  const decoded = await decodeAudioToMonoFloat32(input.bytes, input.filename, nativeRate, { env });

  const options = {
    timestamps: params.timestamps || 'none',
  };
  const mappedLang = mapLanguageForModel(params.language, caps);
  if (mappedLang) options.language = mappedLang;
  if (params.prompt && model.supports?.('context_prompt')) {
    options.prompt = params.prompt;
  }

  const maxAudioMs =
    session.limits?.effectiveMaxAudioMs ||
    caps.maxAudioMs ||
    DEFAULT_WHISPER_CHUNK_SECONDS * 1000;
  const chunkLimitSamples = Math.max(
    nativeRate,
    Math.floor((maxAudioMs / 1000) * nativeRate),
  );
  const shouldChunk =
    decoded.samples.length > chunkLimitSamples && !model.supports?.('long_form');

  const chunks = [];
  if (shouldChunk) {
    for (let offset = 0; offset < decoded.samples.length; offset += chunkLimitSamples) {
      chunks.push(decoded.samples.subarray(offset, Math.min(decoded.samples.length, offset + chunkLimitSamples)));
    }
  } else {
    chunks.push(decoded.samples);
  }

  const textParts = [];
  const allSegments = [];
  let detectedLanguage = '';
  let truncated = false;
  let aborted = false;
  const totalTimings = { loadMs: 0, melMs: 0, encodeMs: 0, decodeMs: 0 };

  let elapsedMs = 0;
  for (const chunk of chunks) {
    let result;
    try {
      result = await session.run(chunk, options);
    } catch (err) {
      if (mod.OutputTruncated && err instanceof mod.OutputTruncated) {
        truncated = true;
        result = err.partialResult ?? { text: '', language: '', segments: [], timings: {} };
      } else {
        throw err;
      }
    }
    const piece = (result.text || '').trim();
    if (piece) textParts.push(piece);
    if (!detectedLanguage && result.language) detectedLanguage = result.language;
    if (result.truncated) truncated = true;
    if (result.aborted) aborted = true;
    if (Array.isArray(result.segments)) {
      for (const seg of result.segments) {
        allSegments.push({
          text: seg.text,
          t0_ms: Math.round((seg.t0Ms ?? 0) + elapsedMs),
          t1_ms: Math.round((seg.t1Ms ?? 0) + elapsedMs),
          speaker_id: seg.speakerId ?? 0,
        });
      }
    }
    if (result.timings) {
      totalTimings.loadMs = Math.max(totalTimings.loadMs, result.timings.loadMs ?? 0);
      totalTimings.melMs += result.timings.melMs ?? 0;
      totalTimings.encodeMs += result.timings.encodeMs ?? 0;
      totalTimings.decodeMs += result.timings.decodeMs ?? 0;
    }
    elapsedMs += (chunk.length / nativeRate) * 1000;
  }

  return {
    backend: 'orca_gguf',
    model_id: resolved.id,
    model_path: resolved.path,
    text: textParts.join(' ').trim(),
    language: detectedLanguage || mappedLang || null,
    duration_s: Number(decoded.durationS.toFixed(3)),
    decoder: decoded.decoder,
    chunks: chunks.length,
    aborted,
    truncated,
    segments: allSegments,
    timings: {
      load_ms: Math.round(totalTimings.loadMs),
      mel_ms: Math.round(totalTimings.melMs),
      encode_ms: Math.round(totalTimings.encodeMs),
      decode_ms: Math.round(totalTimings.decodeMs),
    },
  };
}

export function discoverWhisperCpp(env = process.env) {
  const home = env.HOME || os.homedir();
  const binaryCandidates = [];
  if (env.WHISPER_CLI_PATH && env.WHISPER_CLI_PATH.trim() !== '') {
    const found = findExecutable(env.WHISPER_CLI_PATH.trim(), env);
    binaryCandidates.push(found || null);
  } else {
    const namesAndPaths = [
      '/opt/homebrew/bin/whisper-cli',
      '/usr/local/bin/whisper-cli',
      '/usr/bin/whisper-cli',
      'whisper-cli',
      '/usr/local/bin/whisper-cpp',
      '/opt/homebrew/bin/whisper-cpp',
      'whisper-cpp',
      path.join(home, '.local', 'bin', 'whisper-cli'),
      path.join(home, '.local', 'bin', 'whisper'),
      path.join(home, 'whisper.cpp', 'build', 'bin', 'whisper-cli'),
      path.join(home, 'whisper.cpp', 'main'),
    ];
    for (const candidate of namesAndPaths) {
      const found = findExecutable(candidate, env);
      if (found) {
        binaryCandidates.push(found);
        break;
      }
    }
  }
  const cliPath = binaryCandidates.find(Boolean) ?? null;

  let modelPath = null;
  if (env.WHISPER_MODEL_PATH && env.WHISPER_MODEL_PATH.trim() !== '') {
    const explicit = path.resolve(env.WHISPER_MODEL_PATH.trim());
    if (fs.existsSync(explicit) && fs.statSync(explicit).isFile()) {
      modelPath = explicit;
    }
  } else {
    const modelDirs = [
      path.join(home, '.cache', 'whisper'),
      path.join(home, 'whisper.cpp', 'models'),
      path.join(home, 'Library', 'Application Support', 'com.osvoice.desktop', 'transcription-models'),
      '/usr/local/share/whisper',
    ];
    const preferredNames = [
      'ggml-large-v3-turbo.bin',
      'ggml-medium.bin',
      'ggml-small.bin',
      'ggml-base.en.bin',
      'ggml-base.bin',
      'ggml-tiny.bin',
    ];
    for (const dir of modelDirs) {
      if (modelPath) break;
      for (const name of preferredNames) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          modelPath = candidate;
          break;
        }
      }
      if (modelPath) break;
      try {
        const entries = fs.readdirSync(dir);
        const match = entries.find((e) => /^ggml-.*\.bin$/.test(e));
        if (match) {
          modelPath = path.join(dir, match);
          break;
        }
      } catch {
        // ignore missing dir
      }
    }
  }

  return {
    available: Boolean(cliPath && modelPath),
    cli_path: cliPath,
    model_path: modelPath,
  };
}

async function transcribeWithWhisperCpp(input, params, deps) {
  const env = deps.env ?? process.env;
  const execFileFn = deps.execFileImpl ?? execFileAsync;
  const info = discoverWhisperCpp(env);
  if (!info.cli_path || !info.model_path) {
    throw new Error(
      'Local whisper.cpp is not configured. Install whisper-cli and a ggml-*.bin model, or set WHISPER_CLI_PATH and WHISPER_MODEL_PATH.',
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-stt-whisper-'));
  try {
    let audioFile = path.join(tmpDir, `input.${input.ext || 'wav'}`);
    if (WHISPER_NATIVE_EXTS.has((input.ext || '').toLowerCase())) {
      fs.writeFileSync(audioFile, input.bytes);
    } else {
      audioFile = path.join(tmpDir, 'input.wav');
      await convertAudioToWavFile(input.bytes, input.filename, audioFile, { env });
    }

    const outPrefix = path.join(tmpDir, 'transcript');
    const outTxt = `${outPrefix}.txt`;
    const args = ['-m', info.model_path, '-f', audioFile, '-otxt', '-of', outPrefix];
    if (params.language && params.language.trim() !== '' && params.language !== 'auto') {
      args.push('-l', params.language.trim());
    }
    if (params.prompt && params.prompt.trim() !== '') {
      args.push('--prompt', params.prompt.trim());
    }

    const startMs = Date.now();
    const { stdout } = await execFileFn(info.cli_path, args, {
      timeout: 5 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const elapsedMs = Date.now() - startMs;

    let text = '';
    if (fs.existsSync(outTxt)) {
      text = fs.readFileSync(outTxt, 'utf8').trim();
    } else if (stdout) {
      text = String(stdout).trim();
    }

    return {
      backend: 'whisper_cpp',
      cli_path: info.cli_path,
      model_path: info.model_path,
      text,
      language: params.language && params.language !== 'auto' ? params.language : null,
      elapsed_ms: elapsedMs,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
  }
}

export function buildFounderosAuthHeaders(env = process.env) {
  const headers = {};
  const cookie = env.FOUNDEROS_SESSION_COOKIE?.trim();
  const token = env.FOUNDEROS_SESSION_TOKEN?.trim();
  if (cookie) {
    headers.Cookie = cookie.includes('=')
      ? cookie
      : `better-auth.session_token=${cookie}`;
  } else if (token) {
    headers.Cookie = `better-auth.session_token=${token}`;
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function getFounderosBaseUrl(env = process.env) {
  return (env.FOUNDEROS_API_URL?.trim() || DEFAULT_FOUNDEROS_API_URL).replace(/\/+$/, '');
}

async function probeFounderosApi(env = process.env, fetchImpl = fetch) {
  const baseUrl = getFounderosBaseUrl(env);
  const authConfigured = Boolean(
    env.FOUNDEROS_SESSION_COOKIE?.trim() || env.FOUNDEROS_SESSION_TOKEN?.trim(),
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetchImpl(`${baseUrl}/api/v1/transcribe/status`, {
      method: 'GET',
      headers: buildFounderosAuthHeaders(env),
      signal: controller.signal,
    });
    if (res.status === 401) {
      return {
        reachable: true,
        available: false,
        auth_required: true,
        auth_configured: authConfigured,
        base_url: baseUrl,
        hint: 'FounderOS returned 401. Set FOUNDEROS_SESSION_COOKIE or FOUNDEROS_SESSION_TOKEN when FOS_SIGN_IN=1.',
      };
    }
    if (!res.ok) {
      return {
        reachable: true,
        available: false,
        auth_configured: authConfigured,
        base_url: baseUrl,
        status: res.status,
      };
    }
    const body = await res.json().catch(() => ({}));
    return {
      reachable: true,
      available: Boolean(body.available),
      auth_configured: authConfigured,
      base_url: baseUrl,
      whisper_path: body.whisper_path || null,
      model_path: body.model_path || null,
    };
  } catch (err) {
    return {
      reachable: false,
      available: false,
      auth_configured: authConfigured,
      base_url: baseUrl,
      error: err?.name === 'AbortError' ? 'Timed out probing FounderOS API.' : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeWithFounderosApi(input, params, deps) {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const baseUrl = getFounderosBaseUrl(env);
  const url = new URL(`${baseUrl}/api/v1/transcribe`);
  if (params.save) url.searchParams.set('save', 'true');
  if (params.context_id) url.searchParams.set('context_id', params.context_id);
  if (params.project_id) url.searchParams.set('project_id', params.project_id);
  if (params.conversation_id) url.searchParams.set('conversation_id', params.conversation_id);

  const form = new FormData();
  form.append(
    'audio',
    new Blob([input.bytes], { type: input.mimeType }),
    input.filename,
  );

  const secretForRedaction = env.FOUNDEROS_SESSION_COOKIE || env.FOUNDEROS_SESSION_TOKEN || '';
  const res = await fetchImpl(url.toString(), {
    method: 'POST',
    headers: buildFounderosAuthHeaders(env),
    body: form,
  });
  if (!res.ok) {
    const errText = redactSecret(await res.text().catch(() => ''), secretForRedaction).slice(0, 300);
    if (res.status === 401) {
      throw new Error(
        `FounderOS API returned 401 Unauthorized. Set FOUNDEROS_SESSION_COOKIE or FOUNDEROS_SESSION_TOKEN (when FOS_SIGN_IN=1).`,
      );
    }
    throw new Error(`FounderOS API transcription failed (${res.status}): ${errText}`);
  }
  const body = await res.json();
  return {
    backend: 'founderos_api',
    base_url: baseUrl,
    text: (body.text ?? '').trim(),
    language: body.language || null,
    duration_s: body.duration ?? null,
    word_count: body.word_count ?? null,
    words_per_minute: body.words_per_minute ?? null,
    voice_note_id: body.voice_note_id ?? null,
  };
}

export function getOpenAiCompatibleConfig(env = process.env) {
  const rawBase = env.STT_OPENAI_COMPATIBLE_BASE_URL?.trim();
  const hasOpenAiKey = Boolean(env.OPENAI_API_KEY?.trim());
  const configured = Boolean(rawBase || hasOpenAiKey);
  if (!configured) {
    return {
      available: false,
      configured: false,
      endpoint: null,
      model: env.STT_OPENAI_COMPATIBLE_MODEL?.trim() || 'whisper-1',
      api_key_configured: false,
      mode: null,
    };
  }
  let endpoint = DEFAULT_OPENAI_ENDPOINT;
  let mode = 'openai';
  if (rawBase) {
    const normalized = rawBase.replace(/\/+$/, '');
    endpoint = normalized.endsWith('/audio/transcriptions')
      ? normalized
      : `${normalized}/audio/transcriptions`;
    mode = 'openai-compatible';
  }
  const apiKey = env.STT_OPENAI_COMPATIBLE_API_KEY?.trim() || env.OPENAI_API_KEY?.trim() || '';
  return {
    available: true,
    configured: true,
    endpoint,
    model: env.STT_OPENAI_COMPATIBLE_MODEL?.trim() || 'whisper-1',
    api_key_configured: Boolean(apiKey),
    mode,
  };
}

async function transcribeWithOpenAiCompatible(input, params, deps) {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const cfg = getOpenAiCompatibleConfig(env);
  if (!cfg.configured || !cfg.endpoint) {
    throw new Error(
      'OpenAI-compatible backend is not configured. Set STT_OPENAI_COMPATIBLE_BASE_URL (with optional STT_OPENAI_COMPATIBLE_MODEL / STT_OPENAI_COMPATIBLE_API_KEY) or OPENAI_API_KEY.',
    );
  }
  const apiKey = env.STT_OPENAI_COMPATIBLE_API_KEY?.trim() || env.OPENAI_API_KEY?.trim() || '';
  const model = params.model_id?.trim() || cfg.model;

  const sendRequest = async (responseFormat) => {
    const form = new FormData();
    form.append('file', new Blob([input.bytes], { type: input.mimeType }), input.filename);
    form.append('model', model);
    form.append('response_format', responseFormat);
    if (params.language && params.language.trim() !== '' && params.language !== 'auto') {
      form.append('language', params.language.trim());
    }
    if (params.prompt && params.prompt.trim() !== '') {
      form.append('prompt', params.prompt.trim());
    }
    const headers = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    return fetchImpl(cfg.endpoint, {
      method: 'POST',
      headers,
      body: form,
    });
  };

  let res = await sendRequest('verbose_json');
  if (res.status === 400) {
    // Some OpenAI-compatible servers reject verbose_json; retry with plain json.
    res = await sendRequest('json');
  }
  if (!res.ok) {
    const errText = redactSecret(await res.text().catch(() => ''), apiKey).slice(0, 300);
    throw new Error(`OpenAI-compatible transcription failed (${res.status}): ${errText}`);
  }
  const body = await res.json();
  return {
    backend: 'openai_compatible',
    endpoint: cfg.endpoint,
    model,
    text: (body.text ?? '').trim(),
    language: body.language || null,
    duration_s: body.duration ?? null,
    segments: Array.isArray(body.segments)
      ? body.segments.map((s) => ({
          text: s.text,
          t0_ms: Math.round((s.start ?? 0) * 1000),
          t1_ms: Math.round((s.end ?? 0) * 1000),
        }))
      : [],
  };
}

export async function getStatus({ env = process.env, probeRemote = true, fetchImpl = fetch } = {}) {
  const ffmpeg = findFfmpeg(env);
  const orcaRuntime = await probeTranscribeCpp(env);
  const downloadedModels = listDownloadedCatalogModels(env);
  const customModels = listCustomGgufFiles(env);
  const allLocalModels = [...downloadedModels, ...customModels];
  const orcaAvailable = orcaRuntime.available && allLocalModels.length > 0;

  const whisperCpp = discoverWhisperCpp(env);
  const founderos = probeRemote
    ? await probeFounderosApi(env, fetchImpl)
    : {
        reachable: null,
        available: false,
        auth_configured: Boolean(
          env.FOUNDEROS_SESSION_COOKIE?.trim() || env.FOUNDEROS_SESSION_TOKEN?.trim(),
        ),
        base_url: getFounderosBaseUrl(env),
      };
  const openaiCompatible = getOpenAiCompatibleConfig(env);

  let activeBackend = null;
  if (orcaAvailable) activeBackend = 'orca_gguf';
  else if (whisperCpp.available) activeBackend = 'whisper_cpp';
  else if (founderos.available) activeBackend = 'founderos_api';
  else if (openaiCompatible.available) activeBackend = 'openai_compatible';

  return {
    active_backend: activeBackend,
    ffmpeg,
    models_dir: resolveModelsDir(env),
    backends: {
      orca_gguf: {
        available: orcaAvailable,
        runtime_available: orcaRuntime.available,
        runtime_version: orcaRuntime.version ?? null,
        runtime_commit: orcaRuntime.commit ?? null,
        runtime_entry: orcaRuntime.entry ?? null,
        compute_backends: orcaRuntime.backends,
        downloaded_models: allLocalModels,
        ...(orcaRuntime.error ? { error: orcaRuntime.error } : {}),
      },
      whisper_cpp: whisperCpp,
      founderos_api: founderos,
      openai_compatible: openaiCompatible,
    },
    ...(activeBackend === null
      ? {
          setup_hints: [
            'Local Orca GGUF: Call stt_download_model with model_id: "whisper-tiny" (~46 MB) or "parakeet-tdt-0.6b-v3-int8" (~740 MB).',
            'Local FounderOS whisper.cpp: Install whisper-cli + ggml-*.bin (or set WHISPER_CLI_PATH / WHISPER_MODEL_PATH).',
            'Running FounderOS API: Start FounderOS on http://127.0.0.1:8801 (or set FOUNDEROS_API_URL, plus FOUNDEROS_SESSION_COOKIE/FOUNDEROS_SESSION_TOKEN if FOS_SIGN_IN=1).',
            'OpenAI-compatible / cloud: Set STT_OPENAI_COMPATIBLE_BASE_URL (optional STT_OPENAI_COMPATIBLE_MODEL / STT_OPENAI_COMPATIBLE_API_KEY) or OPENAI_API_KEY.',
          ],
        }
      : {}),
  };
}

export async function transcribeAudio(params = {}, deps = {}) {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const input = loadAudioInput(params);
  const requestedBackend = (params.backend || 'auto').trim().toLowerCase();

  const runBackend = async (name) => {
    switch (name) {
      case 'orca_gguf':
        return transcribeWithOrcaGguf(input, params, { ...deps, env });
      case 'whisper_cpp':
        return transcribeWithWhisperCpp(input, params, { ...deps, env });
      case 'founderos_api':
        return transcribeWithFounderosApi(input, params, { ...deps, env, fetchImpl });
      case 'openai_compatible':
        return transcribeWithOpenAiCompatible(input, params, { ...deps, env, fetchImpl });
      default:
        throw new Error(
          `Unknown backend "${name}". Choose one of: auto, orca_gguf, whisper_cpp, founderos_api, openai_compatible.`,
        );
    }
  };

  if (requestedBackend !== 'auto') {
    return runBackend(requestedBackend);
  }

  const status = await getStatus({ env, probeRemote: true, fetchImpl });
  if (!status.active_backend) {
    throw new Error(
      'No transcription backend is ready. Call stt_download_model (e.g. "whisper-tiny"), configure WHISPER_CLI_PATH/WHISPER_MODEL_PATH, start FounderOS API on :8801, or set STT_OPENAI_COMPATIBLE_BASE_URL / OPENAI_API_KEY.',
    );
  }
  return runBackend(status.active_backend);
}
