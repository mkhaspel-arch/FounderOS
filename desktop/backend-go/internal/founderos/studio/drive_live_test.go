package studio

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rhl/businessos-backend/internal/founderos/storage"
)

func TestHasDriveScope(t *testing.T) {
	if hasDriveScope([]string{"openid", "https://www.googleapis.com/auth/gmail.readonly"}) {
		t.Fatal("expected false for gmail-only scopes")
	}
	for _, s := range []string{
		"https://www.googleapis.com/auth/drive.readonly",
		"https://www.googleapis.com/auth/drive.file",
		"https://www.googleapis.com/auth/drive",
	} {
		if !hasDriveScope([]string{s}) {
			t.Fatalf("expected true for %s", s)
		}
	}
}

func TestOAuthDriveListStatOpen(t *testing.T) {
	var gotRange string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-tok" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch {
		case r.URL.Path == "/files":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"files": []map[string]any{
					{
						"id":          "file123",
						"name":        "clip.mp4",
						"mimeType":    "video/mp4",
						"size":        "10",
						"md5Checksum": "abc",
						"createdTime": "2026-12-29T12:00:00Z",
					},
				},
			})
		case r.URL.Path == "/files/file123" && r.URL.Query().Get("alt") == "media":
			gotRange = r.Header.Get("Range")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write([]byte("0123"))
		case r.URL.Path == "/files/file123":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"mimeType":     "video/mp4",
				"size":         "10",
				"modifiedTime": "2026-12-29T12:00:00Z",
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	od := &oauthDrive{
		hc:         srv.Client(),
		baseURL:    srv.URL,
		uploadBase: srv.URL,
		tokenFn:    func(context.Context, uuid.UUID) (string, error) { return "test-tok", nil },
	}
	ws := uuid.New()
	files, err := od.List(context.Background(), ws, "folder1")
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(files) != 1 || files[0].ID != "file123" || files[0].Size != 10 {
		t.Fatalf("unexpected files: %+v", files)
	}
	rc, obj, err := od.Open(context.Background(), ws, "file123", &storage.Range{Start: 0, End: 3})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer rc.Close()
	data, _ := io.ReadAll(rc)
	if string(data) != "0123" || obj.Size != 10 || gotRange != "bytes=0-3" {
		t.Fatalf("got data=%q obj=%+v range=%q", string(data), obj, gotRange)
	}
	id, err := od.Upload(context.Background(), ws, "folder1", "out.mp4", strings.NewReader("video-bytes"))
	_ = id
	// Upload hits /files?uploadType=multipart; server returns 404 or JSON depending on route
	if err == nil {
		t.Fatalf("expected error on unmocked upload endpoint")
	}
}
