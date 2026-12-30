package studio

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/rhl/businessos-backend/internal/founderos/platform"
	"github.com/rhl/businessos-backend/internal/founderos/storage"
	"github.com/rhl/businessos-backend/internal/integrations"
)

const (
	driveV3Base   = "https://www.googleapis.com/drive/v3"
	driveV3Upload = "https://www.googleapis.com/upload/drive/v3"
)

// oauthDrive implements both studio.DriveSource and storage.DriveResolver
// using the workspace's Google OAuth tokens (M10 / upstream integrations).
type oauthDrive struct {
	d          *platform.Deps
	hc         *http.Client
	baseURL    string
	uploadBase string
	tokenFn    func(ctx context.Context, ws uuid.UUID) (string, error)
}

func newOAuthDrive(d *platform.Deps) *oauthDrive {
	od := &oauthDrive{
		d:          d,
		hc:         platform.OutboundClient("drive", 30*time.Second),
		baseURL:    driveV3Base,
		uploadBase: driveV3Upload,
	}
	od.tokenFn = od.defaultTokenFor
	return od
}

// DriveReady reports whether the workspace currently has a Google OAuth token
// with Drive scope connected.
func DriveReady(ctx context.Context, d *platform.Deps) bool {
	if s := From(d); s != nil {
		return s.driveReal != nil && s.driveReal.Configured(ctx)
	}
	od := newOAuthDrive(d)
	return od.Configured(ctx)
}

func hasDriveScope(scopes []string) bool {
	for _, sc := range scopes {
		if strings.Contains(sc, "drive.readonly") || strings.Contains(sc, "drive.file") || sc == "https://www.googleapis.com/auth/drive" {
			return true
		}
	}
	return false
}

func (o *oauthDrive) defaultTokenFor(ctx context.Context, ws uuid.UUID) (string, error) {
	if o == nil || o.d == nil || o.d.DB == nil {
		return "", storage.ErrNotConfigured
	}
	p, ok := integrations.Get("google")
	if !ok || p == nil {
		return "", storage.ErrNotConfigured
	}
	if sc, has := platform.ScopeFrom(ctx); has && sc.UserID != "" {
		if tok, err := p.GetToken(ctx, sc.UserID); err == nil && tok != nil && tok.AccessToken != "" && hasDriveScope(tok.Scopes) {
			return tok.AccessToken, nil
		}
	}
	if ws == uuid.Nil {
		return "", storage.ErrNotConfigured
	}
	var userIDs []string
	jctx := platform.JobScope(ctx, ws, "fos-studio-drive")
	err := o.d.Tx(jctx, func(ctx context.Context, tx pgx.Tx) error {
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
	if err != nil {
		return "", storage.ErrNotConfigured
	}
	for _, uid := range userIDs {
		tok, err := p.GetToken(ctx, uid)
		if err == nil && tok != nil && tok.AccessToken != "" && hasDriveScope(tok.Scopes) {
			return tok.AccessToken, nil
		}
	}
	return "", storage.ErrNotConfigured
}

func (o *oauthDrive) Configured(ctx context.Context) bool {
	if o == nil {
		return false
	}
	sc, _ := platform.ScopeFrom(ctx)
	_, err := o.tokenFn(ctx, sc.WorkspaceID)
	return err == nil
}

type driveListResponse struct {
	NextPageToken string `json:"nextPageToken"`
	Files         []struct {
		ID           string `json:"id"`
		Name         string `json:"name"`
		MimeType     string `json:"mimeType"`
		Size         string `json:"size"`
		MD5Checksum  string `json:"md5Checksum"`
		CreatedTime  string `json:"createdTime"`
		ModifiedTime string `json:"modifiedTime"`
	} `json:"files"`
}

func (o *oauthDrive) List(ctx context.Context, ws uuid.UUID, folder string) ([]DriveFile, error) {
	token, err := o.tokenFn(ctx, ws)
	if err != nil {
		return nil, platform.NotConfigured("Google Drive", "/connections#googledrive")
	}
	safeFolder := strings.ReplaceAll(strings.TrimSpace(folder), "'", "")
	var out []DriveFile
	pageToken := ""
	for page := 0; page < 5; page++ {
		q := url.Values{}
		q.Set("q", fmt.Sprintf("'%s' in parents and trashed = false", safeFolder))
		q.Set("fields", "nextPageToken,files(id,name,mimeType,size,md5Checksum,createdTime,modifiedTime)")
		q.Set("pageSize", "1000")
		q.Set("supportsAllDrives", "true")
		q.Set("includeItemsFromAllDrives", "true")
		if pageToken != "" {
			q.Set("pageToken", pageToken)
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, o.baseURL+"/files?"+q.Encode(), nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := o.hc.Do(req)
		if err != nil {
			return nil, platform.UpstreamFailed("Google Drive", err)
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		resp.Body.Close()
		if readErr != nil {
			return nil, platform.UpstreamFailed("Google Drive", readErr)
		}
		if resp.StatusCode >= 300 {
			return nil, platform.UpstreamFailed("Google Drive", fmt.Errorf("list files HTTP %d: %s", resp.StatusCode, clip(string(body), 240)))
		}
		var parsed driveListResponse
		if err := json.Unmarshal(body, &parsed); err != nil {
			return nil, platform.UpstreamFailed("Google Drive", err)
		}
		for _, f := range parsed.Files {
			sz, _ := strconv.ParseInt(f.Size, 10, 64)
			ct, _ := time.Parse(time.RFC3339, f.CreatedTime)
			if ct.IsZero() {
				ct, _ = time.Parse(time.RFC3339, f.ModifiedTime)
			}
			out = append(out, DriveFile{
				ID:          f.ID,
				Name:        f.Name,
				Folder:      folder,
				MimeType:    f.MimeType,
				Size:        sz,
				MD5:         f.MD5Checksum,
				CreatedTime: ct,
			})
		}
		if parsed.NextPageToken == "" {
			break
		}
		pageToken = parsed.NextPageToken
	}
	return out, nil
}

func (o *oauthDrive) Upload(ctx context.Context, ws uuid.UUID, folder, name string, r io.Reader) (string, error) {
	token, err := o.tokenFn(ctx, ws)
	if err != nil {
		return "", platform.NotConfigured("Google Drive", "/connections#googledrive")
	}
	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	contentType := "multipart/related; boundary=" + mw.Boundary()

	go func() {
		var werr error
		defer func() {
			_ = mw.Close()
			if werr != nil {
				_ = pw.CloseWithError(werr)
			} else {
				_ = pw.Close()
			}
		}()

		metaHdr := make(textproto.MIMEHeader)
		metaHdr.Set("Content-Type", "application/json; charset=UTF-8")
		mp, err := mw.CreatePart(metaHdr)
		if err != nil {
			werr = err
			return
		}
		meta := map[string]any{"name": name}
		if strings.TrimSpace(folder) != "" {
			meta["parents"] = []string{folder}
		}
		if err := json.NewEncoder(mp).Encode(meta); err != nil {
			werr = err
			return
		}

		dataHdr := make(textproto.MIMEHeader)
		dataHdr.Set("Content-Type", "application/octet-stream")
		dp, err := mw.CreatePart(dataHdr)
		if err != nil {
			werr = err
			return
		}
		if _, err := io.Copy(dp, r); err != nil {
			werr = err
			return
		}
	}()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.uploadBase+"/files?uploadType=multipart&supportsAllDrives=true&fields=id", pr)
	if err != nil {
		_ = pr.Close()
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", contentType)
	resp, err := o.hc.Do(req)
	if err != nil {
		return "", platform.UpstreamFailed("Google Drive", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode >= 300 {
		return "", platform.UpstreamFailed("Google Drive", fmt.Errorf("upload HTTP %d: %s", resp.StatusCode, clip(string(body), 240)))
	}
	var out struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(body, &out); err != nil || out.ID == "" {
		return "", platform.UpstreamFailed("Google Drive", fmt.Errorf("upload returned no file id"))
	}
	return out.ID, nil
}

func (o *oauthDrive) Stat(ctx context.Context, ws uuid.UUID, fileID string) (storage.Object, error) {
	token, err := o.tokenFn(ctx, ws)
	if err != nil {
		return storage.Object{}, storage.ErrNotConfigured
	}
	return o.statWithToken(ctx, token, fileID)
}

func (o *oauthDrive) statWithToken(ctx context.Context, token, fileID string) (storage.Object, error) {
	u := fmt.Sprintf("%s/files/%s?fields=id,name,mimeType,size,modifiedTime&supportsAllDrives=true", o.baseURL, url.PathEscape(fileID))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return storage.Object{}, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := o.hc.Do(req)
	if err != nil {
		return storage.Object{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return storage.Object{}, storage.ErrNotFound
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode >= 300 {
		return storage.Object{}, fmt.Errorf("drive stat HTTP %d: %s", resp.StatusCode, clip(string(body), 200))
	}
	var meta struct {
		MimeType     string `json:"mimeType"`
		Size         string `json:"size"`
		ModifiedTime string `json:"modifiedTime"`
	}
	if err := json.Unmarshal(body, &meta); err != nil {
		return storage.Object{}, err
	}
	sz, _ := strconv.ParseInt(meta.Size, 10, 64)
	mt, _ := time.Parse(time.RFC3339, meta.ModifiedTime)
	return storage.Object{
		Key:         fileID,
		Size:        sz,
		ContentType: meta.MimeType,
		ModTime:     mt,
	}, nil
}

func (o *oauthDrive) Open(ctx context.Context, ws uuid.UUID, fileID string, rng *storage.Range) (io.ReadCloser, storage.Object, error) {
	token, err := o.tokenFn(ctx, ws)
	if err != nil {
		return nil, storage.Object{}, storage.ErrNotConfigured
	}
	obj, err := o.statWithToken(ctx, token, fileID)
	if err != nil {
		return nil, storage.Object{}, err
	}
	u := fmt.Sprintf("%s/files/%s?alt=media&supportsAllDrives=true", o.baseURL, url.PathEscape(fileID))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, storage.Object{}, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if rng != nil {
		if rng.End >= rng.Start && rng.End >= 0 {
			req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", rng.Start, rng.End))
		} else {
			req.Header.Set("Range", fmt.Sprintf("bytes=%d-", rng.Start))
		}
	}
	resp, err := o.hc.Do(req)
	if err != nil {
		return nil, storage.Object{}, err
	}
	if resp.StatusCode == http.StatusNotFound {
		resp.Body.Close()
		return nil, storage.Object{}, storage.ErrNotFound
	}
	if resp.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		resp.Body.Close()
		return nil, storage.Object{}, storage.ErrRangeNotSatisfy
	}
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		resp.Body.Close()
		return nil, storage.Object{}, fmt.Errorf("drive open HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	return resp.Body, obj, nil
}
