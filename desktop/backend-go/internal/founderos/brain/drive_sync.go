package brain

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/rhl/businessos-backend/internal/founderos/links"
	"github.com/rhl/businessos-backend/internal/founderos/oe"
	"github.com/rhl/businessos-backend/internal/founderos/platform"
	"github.com/rhl/businessos-backend/internal/integrations"
	"github.com/rhl/businessos-backend/internal/integrations/google"
)

const (
	driveSyncInitialDelay = 18 * time.Second
	driveSyncInterval     = 15 * time.Minute
	driveSyncMaxFiles     = 50
	driveMaxTextBytes     = 2 * 1024 * 1024
	driveBodyMaxRunes     = 12000
	driveHTTPTimeout      = 30 * time.Second
	driveAPIBase          = "https://www.googleapis.com/drive/v3"
)

var driveExportMime = map[string]string{
	"application/vnd.google-apps.document":     "text/markdown",
	"application/vnd.google-apps.spreadsheet":  "text/csv",
	"application/vnd.google-apps.presentation": "text/plain",
}

// StartDriveSync launches a background loop that pulls text/Workspace files
// from Google Drive for connected workspace members and ingests them
// idempotently into OptimalEngine Brain.
//
// Controlled by GOOGLE_DRIVE_BRAIN_SCOPE (default "starred" to keep personal
// and brokered client files out of Brain by default):
//   - "off" / "none": disabled
//   - "starred":      starred = true and trashed = false
//   - "folder:<id>":  '<id>' in parents and trashed = false
//   - "my_drive":     trashed = false
func (s *Service) StartDriveSync(ctx context.Context) {
	if s == nil || s.d == nil {
		return
	}
	scope := strings.TrimSpace(os.Getenv("GOOGLE_DRIVE_BRAIN_SCOPE"))
	if scope == "" {
		scope = "starred"
	}
	query, enabled := driveQueryForScope(scope)
	if !enabled {
		s.d.Log.Info("gdrive_brain_sync: disabled", "scope", scope)
		return
	}
	go func() {
		seen := &driveSeenCache{m: map[string]string{}}
		timer := time.NewTimer(driveSyncInitialDelay)
		defer timer.Stop()

		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}

		s.runDriveSyncPass(ctx, query, seen)

		ticker := time.NewTicker(driveSyncInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.runDriveSyncPass(ctx, query, seen)
			}
		}
	}()
}

// driveQueryForScope returns the Drive v3 `q` filter for GOOGLE_DRIVE_BRAIN_SCOPE.
func driveQueryForScope(raw string) (string, bool) {
	s := strings.TrimSpace(raw)
	low := strings.ToLower(s)
	switch {
	case low == "off" || low == "none":
		return "", false
	case low == "" || low == "starred":
		return "starred = true and trashed = false", true
	case low == "my_drive":
		return "trashed = false", true
	case strings.HasPrefix(low, "folder:"):
		id := strings.TrimSpace(s[len("folder:"):])
		id = strings.ReplaceAll(id, "'", "")
		if id == "" {
			return "", false
		}
		return fmt.Sprintf("'%s' in parents and trashed = false", id), true
	default:
		return "starred = true and trashed = false", true
	}
}

func driveHasScope(scopes []string) bool {
	for _, sc := range scopes {
		if strings.Contains(sc, "drive.readonly") || sc == "https://www.googleapis.com/auth/drive" {
			return true
		}
	}
	return false
}

type driveSeenCache struct {
	mu sync.Mutex
	m  map[string]string
}

func (c *driveSeenCache) unchanged(key, stamp string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	prev, ok := c.m[key]
	return ok && prev == stamp
}

func (c *driveSeenCache) mark(key, stamp string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.m[key] = stamp
}

func (s *Service) googleDriveProvider() integrations.Provider {
	if p, ok := integrations.Get("google"); ok {
		return p
	}
	if up := s.d.UpstreamDB(); up != nil {
		return google.NewProvider(up, []string{"calendar", "gmail", "drive"})
	}
	return nil
}

func (s *Service) runDriveSyncPass(ctx context.Context, query string, seen *driveSeenCache) {
	if s.d.DB == nil {
		return
	}
	gp := s.googleDriveProvider()
	if gp == nil {
		return
	}
	wsIDs, err := platform.WorkspaceIDsFiltered(ctx, s.d.DB, platform.SkipDemo)
	if err != nil {
		s.d.Log.Warn("gdrive_brain_sync: list workspaces failed", "err", err)
		return
	}
	for _, ws := range wsIDs {
		if ctx.Err() != nil {
			return
		}
		s.syncDriveWorkspace(ctx, gp, ws, query, seen)
	}
}

func (s *Service) syncDriveWorkspace(ctx context.Context, gp integrations.Provider, ws uuid.UUID, query string, seen *driveSeenCache) {
	wctx := platform.JobScope(ctx, ws, "fos-gdrive-sync")

	var userIDs []string
	err := s.d.Tx(wctx, func(ctx context.Context, tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT fos_connection_members('google')`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				return err
			}
			userIDs = append(userIDs, id)
		}
		return rows.Err()
	})
	if err != nil || len(userIDs) == 0 {
		return
	}

	l := links.From(s.d)
	if l == nil {
		return
	}
	api, oeWS, err := l.OE(wctx)
	if err != nil {
		s.d.Log.Warn("gdrive_brain_sync: oe link unavailable", "workspace", ws, "err", err)
		return
	}

	var synced, skipped, errs int
	hc := &http.Client{Timeout: driveHTTPTimeout}
	for _, userID := range userIDs {
		if ctx.Err() != nil {
			return
		}
		tok, err := gp.GetToken(ctx, userID)
		if err != nil || tok == nil || tok.AccessToken == "" {
			continue
		}
		if !driveHasScope(tok.Scopes) {
			// User has Gmail/Calendar connected without Drive scope yet; stay quiet until they reconnect.
			continue
		}
		sy, sk, er := s.syncDriveFilesForToken(wctx, hc, tok.AccessToken, query, api, oeWS, ws, seen)
		synced += sy
		skipped += sk
		errs += er
	}

	if synced > 0 {
		s.forget(ws)
	}
	if synced > 0 || errs > 0 {
		s.d.Log.Info("gdrive_brain_sync: pass complete",
			"workspace", ws,
			"synced", synced,
			"skipped", skipped,
			"errors", errs,
		)
	}
}

type gdriveFileMeta struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	MimeType     string `json:"mimeType"`
	ModifiedTime string `json:"modifiedTime"`
	Size         string `json:"size"`
}

func driveGetBytes(ctx context.Context, hc *http.Client, token, rawURL string, limit int64) ([]byte, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := hc.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, resp.StatusCode, fmt.Errorf("drive HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit))
	return data, resp.StatusCode, err
}

func (s *Service) syncDriveFilesForToken(ctx context.Context, hc *http.Client, token, query string, api oe.API, oeWS string, ws uuid.UUID, seen *driveSeenCache) (synced, skipped, errs int) {
	q := url.Values{}
	q.Set("q", query)
	q.Set("pageSize", strconv.Itoa(driveSyncMaxFiles))
	q.Set("orderBy", "modifiedTime desc")
	q.Set("fields", "files(id,name,mimeType,modifiedTime,size)")
	q.Set("supportsAllDrives", "true")
	q.Set("includeItemsFromAllDrives", "true")

	raw, _, err := driveGetBytes(ctx, hc, token, driveAPIBase+"/files?"+q.Encode(), driveMaxTextBytes)
	if err != nil {
		s.d.Log.Warn("gdrive_brain_sync: list files failed", "workspace", ws, "err", err)
		return 0, 0, 1
	}
	var list struct {
		Files []gdriveFileMeta `json:"files"`
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		s.d.Log.Warn("gdrive_brain_sync: parse list failed", "workspace", ws, "err", err)
		return 0, 0, 1
	}

	for _, f := range list.Files {
		if ctx.Err() != nil {
			break
		}
		if f.ID == "" {
			skipped++
			continue
		}
		exportMime, isGoogleDoc := driveExportMime[f.MimeType]
		isTextBlob := strings.HasPrefix(f.MimeType, "text/") || f.MimeType == "application/json" || f.MimeType == "application/xml"
		if !isGoogleDoc && !isTextBlob {
			skipped++
			continue
		}
		if !isGoogleDoc && f.Size != "" {
			if sz, err := strconv.ParseInt(f.Size, 10, 64); err == nil && sz > driveMaxTextBytes {
				skipped++
				continue
			}
		}

		sourceID := "gdrive:" + f.ID
		stamp := driveFirstNonEmpty(f.ModifiedTime, "1")
		cacheKey := ws.String() + ":" + sourceID
		if seen.unchanged(cacheKey, stamp) {
			skipped++
			continue
		}

		var bodyBytes []byte
		if isGoogleDoc {
			dlURL := fmt.Sprintf("%s/files/%s/export?mimeType=%s", driveAPIBase, url.PathEscape(f.ID), url.QueryEscape(exportMime))
			bodyBytes, _, err = driveGetBytes(ctx, hc, token, dlURL, driveMaxTextBytes)
			if err != nil && exportMime == "text/markdown" {
				fallbackURL := fmt.Sprintf("%s/files/%s/export?mimeType=%s", driveAPIBase, url.PathEscape(f.ID), url.QueryEscape("text/plain"))
				bodyBytes, _, err = driveGetBytes(ctx, hc, token, fallbackURL, driveMaxTextBytes)
			}
		} else {
			dlURL := fmt.Sprintf("%s/files/%s?alt=media&supportsAllDrives=true", driveAPIBase, url.PathEscape(f.ID))
			bodyBytes, _, err = driveGetBytes(ctx, hc, token, dlURL, driveMaxTextBytes)
		}
		if err != nil {
			s.d.Log.Warn("gdrive_brain_sync: read file failed", "workspace", ws, "file_id", f.ID, "err", err)
			errs++
			continue
		}

		text := strings.TrimSpace(string(bodyBytes))
		if text == "" {
			skipped++
			continue
		}
		text = clip(text, driveBodyMaxRunes)

		var b strings.Builder
		b.WriteString("# ")
		b.WriteString(f.Name)
		b.WriteString("\n\n")
		b.WriteString("- **Source:** Google Drive\n")
		if f.MimeType != "" {
			b.WriteString("- **Type:** ")
			b.WriteString(f.MimeType)
			b.WriteString("\n")
		}
		if f.ModifiedTime != "" {
			b.WriteString("- **Modified:** ")
			b.WriteString(f.ModifiedTime)
			b.WriteString("\n")
		}
		b.WriteString("\n")
		b.WriteString(text)

		ingestCtx, cancel := context.WithTimeout(ctx, IngestTimeout)
		_, err = api.Ingest(ingestCtx, oeWS, oe.IngestInput{
			Title:      clip("Drive: "+f.Name, 280),
			Text:       b.String(),
			Genre:      "document",
			Node:       "google-drive",
			SourceID:   sourceID,
			OccurredAt: driveNormalizeISO(f.ModifiedTime),
		})
		cancel()
		if err != nil {
			s.d.Log.Warn("gdrive_brain_sync: ingest failed", "workspace", ws, "file_id", f.ID, "err", err)
			errs++
			continue
		}
		seen.mark(cacheKey, stamp)
		synced++
	}
	return synced, skipped, errs
}

func driveFirstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func driveNormalizeISO(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t.UTC().Format(time.RFC3339)
	}
	if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
		return t.UTC().Format(time.RFC3339)
	}
	return ""
}
