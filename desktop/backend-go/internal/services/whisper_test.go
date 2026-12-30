package services

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestWhisperServiceEnvOverridesAndTranscribe(t *testing.T) {
	tmpDir := t.TempDir()

	modelPath := filepath.Join(tmpDir, "ggml-test.bin")
	if err := os.WriteFile(modelPath, []byte("fake-model"), 0o600); err != nil {
		t.Fatalf("write model: %v", err)
	}

	cliPath := filepath.Join(tmpDir, "mock-whisper-cli")
	script := `#!/usr/bin/env bash
set -euo pipefail
out=""
model=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -of) out="$2"; shift 2 ;;
    -m) model="$2"; shift 2 ;;
    *) shift ;;
  esac
done
printf "hello from %s\n" "$(basename "$model")" > "${out}.txt"
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write mock cli: %v", err)
	}

	t.Setenv("WHISPER_CLI_PATH", cliPath)
	t.Setenv("WHISPER_MODEL_PATH", modelPath)

	svc := NewWhisperService()
	if !svc.IsAvailable() {
		t.Fatalf("expected whisper service to be available with env overrides, status=%v", svc.GetStatus())
	}

	status := svc.GetStatus()
	if status["whisper_path"] != cliPath {
		t.Fatalf("expected whisper_path=%q, got %v", cliPath, status["whisper_path"])
	}
	if status["model_path"] != modelPath {
		t.Fatalf("expected model_path=%q, got %v", modelPath, status["model_path"])
	}

	res, err := svc.Transcribe(context.Background(), bytes.NewReader([]byte("RIFFmockWAVE")), "wav")
	if err != nil {
		t.Fatalf("Transcribe failed: %v", err)
	}
	want := "hello from ggml-test.bin"
	if res.Text != want {
		t.Fatalf("expected text %q, got %q", want, res.Text)
	}
}

func TestWhisperServiceUnavailableWithoutPaths(t *testing.T) {
	tmpDir := t.TempDir()
	t.Setenv("HOME", tmpDir)
	t.Setenv("PATH", "")
	t.Setenv("WHISPER_CLI_PATH", "")
	t.Setenv("WHISPER_MODEL_PATH", "")

	svc := NewWhisperService()
	if svc.IsAvailable() {
		t.Fatalf("expected whisper service to be unavailable, status=%v", svc.GetStatus())
	}
	if _, err := svc.Transcribe(context.Background(), bytes.NewReader([]byte("x")), "wav"); err == nil {
		t.Fatalf("expected error when transcribing with unavailable service")
	}
}
