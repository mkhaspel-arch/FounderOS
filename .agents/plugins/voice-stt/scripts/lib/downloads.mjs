import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { getCatalogModel, getModelDownloadUrl, GGUF_MODEL_CATALOG } from './catalog.mjs';

export function resolveModelsDir(env = process.env) {
  if (env.VOICE_STT_MODELS_DIR && env.VOICE_STT_MODELS_DIR.trim() !== '') {
    return path.resolve(env.VOICE_STT_MODELS_DIR.trim());
  }
  const home = env.HOME || os.homedir();
  return path.join(home, '.cache', 'voice-stt', 'models');
}

export function getModelSearchDirs(env = process.env) {
  const home = env.HOME || os.homedir();
  const candidates = [
    resolveModelsDir(env),
    env.PLUGIN_DATA ? path.join(env.PLUGIN_DATA, 'models') : null,
    path.join(home, '.config', 'orca', 'speech-models'),
    path.join(home, '.local', 'share', 'orca', 'speech-models'),
    path.join(home, 'Library', 'Application Support', 'orca', 'speech-models'),
    path.join(home, 'Library', 'Application Support', 'stablyai-orca', 'speech-models'),
  ];
  const seen = new Set();
  const dirs = [];
  for (const dir of candidates) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      dirs.push(resolved);
    }
  }
  return dirs;
}

function fileMatchesSize(filePath, expectedSize) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    return expectedSize == null || stat.size === expectedSize;
  } catch {
    return false;
  }
}

export function findDownloadedModel(modelId, env = process.env) {
  const model = getCatalogModel(modelId);
  if (!model) return null;
  for (const dir of getModelSearchDirs(env)) {
    const nested = path.join(dir, model.id, model.filename);
    if (fileMatchesSize(nested, model.sizeBytes)) {
      return nested;
    }
    const flat = path.join(dir, model.filename);
    if (fileMatchesSize(flat, model.sizeBytes)) {
      return flat;
    }
  }
  return null;
}

export function listCustomGgufFiles(env = process.env) {
  const knownNames = new Set(GGUF_MODEL_CATALOG.map((m) => m.filename));
  const found = [];
  const seenPaths = new Set();

  const scanDir = (dir, depth = 0) => {
    if (depth > 2) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.gguf') && !knownNames.has(entry.name)) {
        if (!seenPaths.has(full)) {
          seenPaths.add(full);
          try {
            const stat = fs.statSync(full);
            found.push({
              id: full,
              label: path.basename(full, '.gguf'),
              filename: entry.name,
              path: full,
              size_bytes: stat.size,
              downloaded: true,
              custom: true,
            });
          } catch {
            // ignore unreadable file
          }
        }
      }
    }
  };

  for (const dir of getModelSearchDirs(env)) {
    scanDir(dir, 0);
  }
  return found;
}

export async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function isHuggingFaceHost(urlString) {
  try {
    const { hostname } = new URL(urlString);
    return hostname === 'huggingface.co' || hostname.endsWith('.huggingface.co');
  } catch {
    return false;
  }
}

async function fetchWithSafeHfAuth(urlString, { env, fetchImpl, maxRedirects = 5 }) {
  let currentUrl = urlString;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const headers = {};
    // Only attach HF_TOKEN to huggingface.co hosts so it is never leaked to CDN redirects.
    if (env.HF_TOKEN && isHuggingFaceHost(currentUrl)) {
      headers.Authorization = `Bearer ${env.HF_TOKEN}`;
    }
    const res = await fetchImpl(currentUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`Redirect (${res.status}) missing Location header while downloading model.`);
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error(`Too many redirects while downloading ${urlString}.`);
}

export async function downloadModel(
  modelId,
  { env = process.env, force = false, fetchImpl = fetch, urlOverride = null } = {},
) {
  const model = getCatalogModel(modelId);
  if (!model) {
    const validIds = GGUF_MODEL_CATALOG.map((m) => m.id).join(', ');
    throw new Error(`Unknown model_id "${modelId}". Valid IDs: ${validIds}`);
  }

  const modelsDir = resolveModelsDir(env);
  const targetDir = path.join(modelsDir, model.id);
  const targetPath = path.join(targetDir, model.filename);

  if (!force) {
    const existingPath = findDownloadedModel(model.id, env);
    if (existingPath) {
      const existingHash = await sha256File(existingPath);
      if (existingHash === model.sha256) {
        const stat = fs.statSync(existingPath);
        return {
          model_id: model.id,
          label: model.label,
          path: existingPath,
          size_bytes: stat.size,
          sha256: existingHash,
          verified: true,
          already_downloaded: true,
        };
      }
    }
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const partPath = `${targetPath}.part.${process.pid}.${Date.now()}`;
  const downloadUrl = urlOverride || getModelDownloadUrl(model);

  try {
    const res = await fetchWithSafeHfAuth(downloadUrl, { env, fetchImpl });
    if (!res.ok) {
      throw new Error(`Failed to download ${model.id}: HTTP ${res.status} ${res.statusText}`);
    }
    if (!res.body) {
      throw new Error(`Download response for ${model.id} has no body.`);
    }

    const hash = crypto.createHash('sha256');
    let bytesWritten = 0;
    const out = fs.createWriteStream(partPath);
    const bodyStream = Readable.fromWeb(res.body);

    await new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        out.destroy();
        reject(err);
      };
      bodyStream.on('data', (chunk) => {
        bytesWritten += chunk.length;
        hash.update(chunk);
      });
      bodyStream.on('error', fail);
      out.on('error', fail);
      out.on('finish', () => {
        if (settled) return;
        settled = true;
        resolve();
      });
      bodyStream.pipe(out);
    });

    const actualSha = hash.digest('hex');
    if (bytesWritten !== model.sizeBytes) {
      throw new Error(
        `Size mismatch for ${model.id}: expected ${model.sizeBytes} bytes, got ${bytesWritten} bytes.`,
      );
    }
    if (actualSha !== model.sha256) {
      throw new Error(
        `SHA-256 mismatch for ${model.id}: expected ${model.sha256}, got ${actualSha}.`,
      );
    }

    fs.renameSync(partPath, targetPath);
    return {
      model_id: model.id,
      label: model.label,
      path: targetPath,
      size_bytes: bytesWritten,
      sha256: actualSha,
      verified: true,
      already_downloaded: false,
    };
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) {
        fs.unlinkSync(partPath);
      }
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}
