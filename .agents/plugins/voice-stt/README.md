# Voice STT Antigravity Plugin

Zero-dependency Node.js (>= 22) stdio MCP server packaged as a FounderOS Antigravity plugin.

## Tools

| Tool | Purpose |
| --- | --- |
| `stt_status` | Report active backend, backend availability, `transcribe-cpp` runtime, `ffmpeg` status, and downloaded models |
| `stt_list_models` | List pinned Orca GGUF catalog entries and any custom local `.gguf` files |
| `stt_download_model` | Stream, SHA-256 verify, and atomically store a pinned GGUF model outside the repo |
| `stt_transcribe` | Transcribe an `audio_path` or `audio_base64` input via `auto` or an explicit backend |

## Backends

1. **Local Orca GGUF (`orca_gguf`)**: Uses `transcribe-cpp` (default search includes `~/stablyai/orca/node_modules/transcribe-cpp/dist/index.js`) with pinned HuggingFace GGUF models cached in `~/.cache/voice-stt/models/`.
   - Env: `TRANSCRIBE_CPP_PATH`, `VOICE_STT_MODELS_DIR`, `VOICE_STT_MODEL`, `HF_TOKEN` (optional for HF rate limits).
   - Call `stt_download_model` with `model_id: "whisper-tiny"` (~46 MB) or `"parakeet-tdt-0.6b-v3-int8"` (~740 MB).
2. **Local FounderOS `whisper.cpp` (`whisper_cpp`)**: Runs `whisper-cli` (or `whisper.cpp` binary) with a `ggml-*.bin` model.
   - Env: `WHISPER_CLI_PATH`, `WHISPER_MODEL_PATH`.
3. **Running FounderOS API (`founderos_api`)**: Calls `GET /api/v1/transcribe/status` and `POST /api/v1/transcribe`.
   - Env: `FOUNDEROS_API_URL` (default `http://127.0.0.1:8801`), `FOUNDEROS_SESSION_COOKIE` or `FOUNDEROS_SESSION_TOKEN` (when `FOS_SIGN_IN=1`).
4. **OpenAI-compatible / Cloud (`openai_compatible`)**: Calls `POST <base>/audio/transcriptions` (or OpenAI's `/v1/audio/transcriptions`).
   - Env: `STT_OPENAI_COMPATIBLE_BASE_URL`, `STT_OPENAI_COMPATIBLE_MODEL` (default `whisper-1`), `STT_OPENAI_COMPATIBLE_API_KEY`, or `OPENAI_API_KEY`.

## Audio Formats

- Native Node.js decoder supports RIFF/WAVE PCM (8/16/24/32-bit LE), IEEE float (32/64-bit LE), and `WAVE_FORMAT_EXTENSIBLE`, including multi-channel downmix and linear resampling to 16 kHz.
- `.mp3`, `.m4a`, `.ogg`, `.flac`, `.webm`, and non-PCM WAV codecs use `ffmpeg` (`FFMPEG_PATH` or `PATH`).

## Tests

```bash
node --test .agents/plugins/voice-stt/test/voice-stt.test.mjs
```

## Reloading in Antigravity

Antigravity discovers workspace plugins and MCP servers at session start. After committing and pushing `.agents/plugins/voice-stt/`, start a new conversation (or run `/mcp` in Antigravity CLI) for `voice-stt` tools to load.
