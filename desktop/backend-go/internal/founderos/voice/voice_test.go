package voice_test

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/google/uuid"
	"github.com/rhl/businessos-backend/internal/founderos"
	"github.com/rhl/businessos-backend/internal/founderos/platform"
	"github.com/rhl/businessos-backend/internal/founderos/voice"
)

func newTestDeps(t *testing.T, fakes string) *platform.Deps {
	t.Helper()
	cfg := platform.ConfigFrom(func(k string) string {
		if k == "FOS_FAKES" {
			return fakes
		}
		return ""
	})
	cfg.StorageDir = t.TempDir()
	return founderos.Build(cfg, nil, nil)
}

func TestConfigHonesty(t *testing.T) {
	t.Run("unconfigured", func(t *testing.T) {
		d := newTestDeps(t, "")
		svc := voice.From(d)
		svc.SetEnv(func(string) string { return "" })
		cfg := svc.Config(context.Background())
		if cfg.Configured || cfg.Fake {
			t.Fatalf("expected unconfigured non-fake, got %+v", cfg)
		}
		if cfg.Model != voice.DefaultModel || cfg.DefaultVoice != voice.DefaultVoice {
			t.Fatalf("unexpected defaults: %+v", cfg)
		}
	})

	t.Run("configured with GEMINI_API_KEY", func(t *testing.T) {
		d := newTestDeps(t, "")
		svc := voice.From(d)
		svc.SetEnv(func(k string) string {
			if k == "GEMINI_API_KEY" {
				return "test-key"
			}
			return ""
		})
		cfg := svc.Config(context.Background())
		if !cfg.Configured || cfg.Fake {
			t.Fatalf("expected configured, got %+v", cfg)
		}
	})

	t.Run("disabled when llm fake is active", func(t *testing.T) {
		d := newTestDeps(t, "llm")
		svc := voice.From(d)
		svc.SetEnv(func(k string) string {
			if k == "GEMINI_API_KEY" {
				return "test-key"
			}
			return ""
		})
		cfg := svc.Config(context.Background())
		if cfg.Configured || !cfg.Fake {
			t.Fatalf("expected fake and not configured, got %+v", cfg)
		}
	})
}

func TestCreateAndReconnectSession(t *testing.T) {
	var createCalls, webrtcCalls atomic.Int32
	var gotKey string
	var gotCreate map[string]any
	var gotOffer string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotKey = r.Header.Get("x-goog-api-key")
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1beta/interactions":
			createCalls.Add(1)
			_ = json.Unmarshal(body, &gotCreate)
			_, _ = w.Write([]byte(`{"id":"int_test_123"}`))
		case "/v1beta/interactions/int_test_123:webrtc":
			webrtcCalls.Add(1)
			var payload map[string]string
			_ = json.Unmarshal(body, &payload)
			gotOffer = payload["offer_sdp"]
			_, _ = w.Write([]byte(`{"answer_sdp":"v=0\r\nanswer"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	d := newTestDeps(t, "")
	svc := voice.From(d)
	svc.SetEnv(func(k string) string {
		if k == "GEMINI_API_KEY" {
			return "secret-gemini-key"
		}
		return ""
	})
	svc.SetBaseURL(srv.URL + "/v1beta")
	svc.SetHTTPClient(srv.Client())

	out, err := svc.CreateSession(context.Background(), voice.CreateSessionRequest{
		OfferSDP: "v=0\r\noffer",
		Voice:    "Kore",
		Model:    voice.DuplexModel,
		Route:    "/work",
		Title:    "Work",
	})
	if err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	if out.InteractionID != "int_test_123" || out.AnswerSDP != "v=0\r\nanswer\r\n" || out.Voice != "Kore" || out.Model != voice.DuplexModel {
		t.Fatalf("unexpected response: %+v", out)
	}
	if gotKey != "secret-gemini-key" {
		t.Fatalf("expected x-goog-api-key header to be forwarded, got %q", gotKey)
	}
	if gotCreate["store"] != false {
		t.Fatalf("expected store=false, got %v", gotCreate["store"])
	}
	gc, _ := gotCreate["generation_config"].(map[string]any)
	if gc["thinking_level"] != "low" {
		t.Fatalf("expected lowercase thinking_level=low, got %v", gc["thinking_level"])
	}
	sc, ok := gc["speech_config"].([]any)
	if !ok || len(sc) != 1 {
		t.Fatalf("expected speech_config array of length 1, got %#v", gc["speech_config"])
	}
	tools, ok := gotCreate["tools"].([]any)
	if !ok || len(tools) != 6 {
		t.Fatalf("expected 6 declared voice tools, got %#v", gotCreate["tools"])
	}
	if gotOffer != "v=0\r\noffer\r\n" {
		t.Fatalf("unexpected offer_sdp sent to :webrtc: %q", gotOffer)
	}

	re, err := svc.ReconnectSession(context.Background(), "int_test_123", voice.ReconnectRequest{OfferSDP: "v=0\r\nre-offer"})
	if err != nil {
		t.Fatalf("ReconnectSession failed: %v", err)
	}
	if re.InteractionID != "int_test_123" || gotOffer != "v=0\r\nre-offer\r\n" {
		t.Fatalf("unexpected reconnect response: %+v", re)
	}
	if createCalls.Load() != 1 || webrtcCalls.Load() != 2 {
		t.Fatalf("unexpected call counts: create=%d webrtc=%d", createCalls.Load(), webrtcCalls.Load())
	}

	if _, err := svc.ReconnectSession(context.Background(), "../bad", voice.ReconnectRequest{OfferSDP: "v=0"}); err == nil {
		t.Fatal("expected path traversal interaction id to be rejected")
	}
}

func TestDemoScopeRefusesExternalCalls(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	cfg := platform.ConfigFrom(func(string) string { return "" })
	cfg.StorageDir = t.TempDir()
	d := platform.NewDeps(cfg, nil, nil, slog.Default())
	d.Clients.MustRegister("llm", platform.ClientSpec{
		Real: func() any { return "real" },
		Fake: func() any { return "fake" },
	})
	svc := voice.From(d)
	svc.SetEnv(func(k string) string {
		if k == "GEMINI_API_KEY" {
			return "secret-key"
		}
		return ""
	})
	svc.SetBaseURL(srv.URL)
	svc.SetHTTPClient(srv.Client())

	demoCtx := platform.WithScope(context.Background(), platform.Scope{WorkspaceID: uuid.New(), Demo: true})
	if _, err := svc.CreateSession(demoCtx, voice.CreateSessionRequest{OfferSDP: "v=0"}); err == nil {
		t.Fatal("expected demo scope CreateSession to fail")
	}
	if _, err := svc.ReconnectSession(demoCtx, "int_1", voice.ReconnectRequest{OfferSDP: "v=0"}); err == nil {
		t.Fatal("expected demo scope ReconnectSession to fail")
	}
	if hits.Load() != 0 {
		t.Fatalf("demo scope dialed external server %d times", hits.Load())
	}
}

func TestExecuteToolRejectsUnknown(t *testing.T) {
	d := newTestDeps(t, "")
	svc := voice.From(d)
	_, err := svc.ExecuteTool(context.Background(), voice.ToolRequest{
		CallID: "c1",
		Name:   "delete_everything",
	})
	if err == nil || !strings.Contains(err.Error(), "Unknown voice tool") {
		t.Fatalf("expected unknown_voice_tool error, got %v", err)
	}
}

func TestSDPNormalizationPreservesTrailingCRLF(t *testing.T) {
	cases := []struct {
		name      string
		offerIn   string
		offerWant string
		answerIn  string
		ansWant   string
	}{
		{
			name:      "crlf terminated offer and answer",
			offerIn:   "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n",
			offerWant: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n",
			answerIn:  "v=0\r\ns=-\r\n",
			ansWant:   "v=0\r\ns=-\r\n",
		},
		{
			name:      "lf only offer and answer normalized to crlf",
			offerIn:   "v=0\no=- 1 2 IN IP4 127.0.0.1\n",
			offerWant: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n",
			answerIn:  "v=0\ns=-\n",
			ansWant:   "v=0\r\ns=-\r\n",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var gotOffer string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, _ := io.ReadAll(r.Body)
				w.Header().Set("Content-Type", "application/json")
				switch r.URL.Path {
				case "/v1beta/interactions":
					_, _ = w.Write([]byte(`{"id":"int_crlf_test"}`))
				case "/v1beta/interactions/int_crlf_test:webrtc":
					var payload map[string]string
					_ = json.Unmarshal(body, &payload)
					gotOffer = payload["offer_sdp"]
					_ = json.NewEncoder(w).Encode(map[string]string{"answer_sdp": tc.answerIn})
				default:
					http.NotFound(w, r)
				}
			}))
			defer srv.Close()

			d := newTestDeps(t, "")
			svc := voice.From(d)
			svc.SetEnv(func(k string) string {
				if k == "GEMINI_API_KEY" {
					return "secret-gemini-key"
				}
				return ""
			})
			svc.SetBaseURL(srv.URL + "/v1beta")
			svc.SetHTTPClient(srv.Client())

			out, err := svc.CreateSession(context.Background(), voice.CreateSessionRequest{OfferSDP: tc.offerIn})
			if err != nil {
				t.Fatalf("CreateSession failed: %v", err)
			}
			if gotOffer != tc.offerWant {
				t.Fatalf("offer_sdp mismatch: got %q want %q", gotOffer, tc.offerWant)
			}
			if out.AnswerSDP != tc.ansWant {
				t.Fatalf("answer_sdp mismatch: got %q want %q", out.AnswerSDP, tc.ansWant)
			}
		})
	}
}
