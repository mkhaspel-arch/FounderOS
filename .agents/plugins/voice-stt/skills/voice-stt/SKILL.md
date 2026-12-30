---
name: voice-stt
description: Use the voice-stt MCP tools to inspect speech-to-text backends, list or download pinned Orca GGUF models, and transcribe local or base64 audio via Orca transcribe-cpp, FounderOS whisper.cpp, FounderOS API, or OpenAI-compatible endpoints.
---

# Voice STT Plugin

The `voice-stt` plugin exposes a local stdio MCP server with four tools:

1. **`stt_status`**: Inspect available backends, active selection, `transcribe-cpp` runtime details, `ffmpeg` availability, downloaded GGUF models, local `whisper.cpp` discovery, and optional FounderOS API / OpenAI-compatible readiness (never returns raw secrets).
   - Optional param: `probe_remote` (`boolean`, default `true`) to probe the FounderOS API status endpoint.
2. **`stt_list_models`**: List the 8 pinned Orca GGUF models (and any custom `.gguf` files in the models directory) with sizes, SHA-256 digests, languages/streaming flags, and download status.
   - Optional param: `downloaded_only` (`boolean`, default `false`).
3. **`stt_download_model`**: Download and SHA-256-verify a pinned Orca GGUF model into `~/.cache/voice-stt/models/<model_id>/` (or `VOICE_STT_MODELS_DIR`).
   - Required param: `model_id` (e.g., `"whisper-tiny"` ~46 MB or `"parakeet-tdt-0.6b-v3-int8"` ~740 MB).
   - Optional param: `force` (`boolean`, default `false`).
4. **`stt_transcribe`**: Transcribe audio provided via either `audio_path` or `audio_base64` (mutually exclusive).
   - Optional params: `filename`, `backend` (`"auto" | "orca_gguf" | "whisper_cpp" | "founderos_api" | "openai_compatible"`), `model_id`, `language`, `prompt`, `timestamps` (`"none" | "auto" | "segment" | "word" | "token"`), `save` (`boolean`, FounderOS API only), `context_id`, `project_id`, `conversation_id`.

## Backends (auto priority order)

1. **`orca_gguf`** — Local `transcribe-cpp` 0.6.0 runtime with downloaded GGUF model (`whisper-tiny`, `parakeet-tdt-0.6b-v3-int8`, etc.). Set `TRANSCRIBE_CPP_PATH`, `VOICE_STT_MODELS_DIR`, or `VOICE_STT_MODEL` to override defaults.
2. **`whisper_cpp`** — Local `whisper-cli` / `whisper.cpp` + `ggml-*.bin` model. Override via `WHISPER_CLI_PATH` and `WHISPER_MODEL_PATH`.
3. **`founderos_api`** — Running FounderOS backend (`FOUNDEROS_API_URL`, default `http://127.0.0.1:8801`). If `FOS_SIGN_IN=1`, set `FOUNDEROS_SESSION_COOKIE` or `FOUNDEROS_SESSION_TOKEN`.
4. **`openai_compatible`** — Set `STT_OPENAI_COMPATIBLE_BASE_URL` (plus optional `STT_OPENAI_COMPATIBLE_MODEL`, `STT_OPENAI_COMPATIBLE_API_KEY`) or `OPENAI_API_KEY`.

## Audio format notes

- PCM (8/16/24/32-bit LE) and IEEE float (32/64-bit LE) `.wav` files are decoded natively in Node.js with automatic resampling to the model's native sample rate (16 kHz).
- Compressed formats (`.mp3`, `.m4a`, `.ogg`, `.flac`, `.webm`) and exotic WAV encodings use `ffmpeg` when available (`FFMPEG_PATH` or `PATH`).
- Keep model files outside the repository (default `~/.cache/voice-stt/models/`).
