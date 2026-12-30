#!/usr/bin/env node
/**
 * voice-stt MCP server entrypoint.
 * IMPORTANT: stdout is reserved exclusively for JSON-RPC messages.
 */
console.log = (...args) => {
  console.error(...args);
};

import { disposeAll, getStatus, listModels, transcribeAudio } from './lib/backends.mjs';
import { GGUF_MODEL_CATALOG } from './lib/catalog.mjs';
import { downloadModel } from './lib/downloads.mjs';
import { startMcpStdioServer } from './lib/mcp-stdio.mjs';

const VALID_MODEL_IDS = GGUF_MODEL_CATALOG.map((m) => m.id);

const TOOLS = [
  {
    name: 'stt_status',
    description:
      'Inspect voice-stt backend readiness: active backend, Orca transcribe-cpp runtime & downloaded GGUF models, ffmpeg availability, local whisper.cpp discovery, FounderOS API status, and OpenAI-compatible configuration.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        probe_remote: {
          type: 'boolean',
          description: 'Whether to probe the running FounderOS API /api/v1/transcribe/status endpoint (default true).',
        },
      },
    },
  },
  {
    name: 'stt_list_models',
    description:
      'List pinned Orca GGUF speech-to-text models (with exact sizes, SHA-256 checksums, and download status) plus any custom .gguf files found in the local models directory.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        downloaded_only: {
          type: 'boolean',
          description: 'Return only models already present on disk.',
        },
      },
    },
  },
  {
    name: 'stt_download_model',
    description:
      'Download and SHA-256-verify a pinned Orca GGUF model outside the repository (default ~/.cache/voice-stt/models/<model_id>/).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['model_id'],
      properties: {
        model_id: {
          type: 'string',
          enum: VALID_MODEL_IDS,
          description: 'Catalog model ID, e.g. "whisper-tiny" (~46 MB) or "parakeet-tdt-0.6b-v3-int8" (~740 MB).',
        },
        force: {
          type: 'boolean',
          description: 'Re-download even if a verified copy is already cached.',
        },
      },
    },
  },
  {
    name: 'stt_transcribe',
    description:
      'Transcribe an audio file or base64 audio payload using auto backend selection or an explicit backend (orca_gguf, whisper_cpp, founderos_api, openai_compatible).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        audio_path: {
          type: 'string',
          description: 'Absolute or relative path to a local audio file (mutually exclusive with audio_base64).',
        },
        audio_base64: {
          type: 'string',
          description: 'Base64-encoded audio bytes or data URI (mutually exclusive with audio_path).',
        },
        filename: {
          type: 'string',
          description: 'Optional filename hint (used to infer audio format/extension for base64 inputs).',
        },
        backend: {
          type: 'string',
          enum: ['auto', 'orca_gguf', 'whisper_cpp', 'founderos_api', 'openai_compatible'],
          description: 'Backend selection (default "auto").',
        },
        model_id: {
          type: 'string',
          description: 'Optional GGUF catalog ID, absolute .gguf path, or OpenAI-compatible model name.',
        },
        language: {
          type: 'string',
          description: 'Optional ISO language code (e.g. "en") or "auto".',
        },
        prompt: {
          type: 'string',
          description: 'Optional context prompt or vocabulary hint.',
        },
        timestamps: {
          type: 'string',
          enum: ['none', 'auto', 'segment', 'word', 'token'],
          description: 'Timestamp granularity for orca_gguf (default "none").',
        },
        save: {
          type: 'boolean',
          description: 'When using founderos_api, save the transcript as a voice note.',
        },
        context_id: {
          type: 'string',
          description: 'Optional context UUID when save=true with founderos_api.',
        },
        project_id: {
          type: 'string',
          description: 'Optional project UUID when save=true with founderos_api.',
        },
        conversation_id: {
          type: 'string',
          description: 'Optional conversation UUID when save=true with founderos_api.',
        },
      },
    },
  },
];

async function callTool(name, args) {
  switch (name) {
    case 'stt_status':
      return getStatus({ probeRemote: args?.probe_remote !== false });
    case 'stt_list_models':
      return listModels({ downloadedOnly: Boolean(args?.downloaded_only) });
    case 'stt_download_model':
      return downloadModel(args?.model_id, { force: Boolean(args?.force) });
    case 'stt_transcribe':
      return transcribeAudio(args);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const server = startMcpStdioServer({
  serverInfo: {
    name: 'voice-stt',
    version: '1.0.0',
  },
  tools: TOOLS,
  callTool,
  onShutdown: () => disposeAll(),
});

const handleSignal = () => {
  server.shutdown();
  process.exit(0);
};
process.on('SIGINT', handleSignal);
process.on('SIGTERM', handleSignal);
