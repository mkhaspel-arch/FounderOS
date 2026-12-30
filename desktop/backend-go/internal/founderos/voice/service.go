package voice

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/rhl/businessos-backend/internal/founderos/agents"
	"github.com/rhl/businessos-backend/internal/founderos/brain"
	"github.com/rhl/businessos-backend/internal/founderos/platform"
	"github.com/rhl/businessos-backend/internal/founderos/settings"
)

var interactionIDPattern = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,200}$`)

// Service proxies Gemini Live WebRTC signaling and dispatches allow-listed
// FounderOS voice tool calls under the caller's workspace scope.
type Service struct {
	d       *platform.Deps
	mu      sync.RWMutex
	env     func(string) string
	baseURL string
	hc      *http.Client
}

type svcKey struct{}

// From returns the voice service attached to d, creating it on first use.
func From(d *platform.Deps) *Service {
	if v, ok := d.Lookup(svcKey{}); ok {
		return v.(*Service)
	}
	s := &Service{
		d:       d,
		env:     os.Getenv,
		baseURL: DefaultBaseURL,
		hc:      platform.OutboundClient("llm", 25*time.Second),
	}
	d.Provide(svcKey{}, s)
	return s
}

// SetEnv replaces the environment lookup (used in unit tests).
func (s *Service) SetEnv(fn func(string) string) {
	s.mu.Lock()
	s.env = fn
	s.mu.Unlock()
}

// SetBaseURL overrides the Gemini API base URL (used in unit tests).
func (s *Service) SetBaseURL(u string) {
	s.mu.Lock()
	s.baseURL = strings.TrimRight(strings.TrimSpace(u), "/")
	s.mu.Unlock()
}

// SetHTTPClient replaces the outbound client, always keeping the "llm" guard
// (or preserving an in-process test transport).
func (s *Service) SetHTTPClient(hc *http.Client) {
	s.mu.Lock()
	s.hc = platform.OutboundWrap("llm", hc)
	s.mu.Unlock()
}

func (s *Service) getenv(k string) string {
	s.mu.RLock()
	fn := s.env
	s.mu.RUnlock()
	if fn == nil {
		return ""
	}
	return strings.TrimSpace(fn(k))
}

func (s *Service) apiKey() string {
	if k := s.getenv("GEMINI_API_KEY"); k != "" {
		return k
	}
	return s.getenv("GOOGLE_API_KEY")
}

func (s *Service) endpoint() string {
	s.mu.RLock()
	u := s.baseURL
	s.mu.RUnlock()
	if u == "" {
		return DefaultBaseURL
	}
	return strings.TrimRight(u, "/")
}

func (s *Service) client() *http.Client {
	s.mu.RLock()
	hc := s.hc
	s.mu.RUnlock()
	return hc
}

func (s *Service) isFake(ctx context.Context) bool {
	if s.d == nil || s.d.Clients == nil {
		return true
	}
	return s.d.Clients.UseFake(ctx, "llm")
}

// Config reports honest Gemini Live voice configuration state.
func (s *Service) Config(ctx context.Context) ConfigResponse {
	resp := ConfigResponse{
		Model:        DefaultModel,
		Models:       SupportedModels,
		DefaultVoice: DefaultVoice,
		Voices:       PresetVoices,
	}
	if s.isFake(ctx) {
		detail := "Live voice is disabled while fakes or demo mode are active."
		resp.Fake = true
		resp.Detail = &detail
		return resp
	}
	if s.apiKey() == "" {
		detail := "Set GEMINI_API_KEY on the FounderOS server to enable Gemini Live voice."
		resp.Detail = &detail
		return resp
	}
	resp.Configured = true
	return resp
}

func (s *Service) requireLive(ctx context.Context) (string, error) {
	if s.isFake(ctx) {
		return "", &platform.Error{
			Status:  http.StatusServiceUnavailable,
			Code:    "voice_unavailable_in_demo",
			Message: "Live voice is disabled while fakes or demo mode are active.",
		}
	}
	key := s.apiKey()
	if key == "" {
		return "", &platform.Error{
			Status:  http.StatusServiceUnavailable,
			Code:    "not_configured",
			Message: "Set GEMINI_API_KEY on the FounderOS server to enable Gemini Live voice.",
		}
	}
	return key, nil
}

func normalizeSDP(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	return strings.ReplaceAll(strings.ReplaceAll(trimmed, "\r\n", "\n"), "\n", "\r\n") + "\r\n"
}

func validateOfferSDP(raw string) (string, error) {
	sdp := normalizeSDP(raw)
	if sdp == "" {
		return "", platform.BadRequest("invalid_offer_sdp", "offer_sdp is required.")
	}
	if len(sdp) > MaxOfferSDPSize {
		return "", platform.BadRequest("invalid_offer_sdp", "offer_sdp is too large.")
	}
	return sdp, nil
}

func normalizeModel(raw string) (string, error) {
	m := strings.TrimSpace(raw)
	if m == "" {
		return DefaultModel, nil
	}
	if m == DefaultModel || m == DuplexModel {
		return m, nil
	}
	return "", platform.BadRequest("invalid_model", "model must be gemini-live-1 or gemini-live-duplex-1.")
}

func normalizeVoice(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return DefaultVoice, nil
	}
	if utf8.RuneCountInString(v) > 64 {
		return "", platform.BadRequest("invalid_voice", "voice must be 64 characters or fewer.")
	}
	return v, nil
}

func normalizeLanguage(raw string) (string, error) {
	lang := strings.TrimSpace(raw)
	if lang == "" {
		return DefaultLanguage, nil
	}
	if utf8.RuneCountInString(lang) > 32 {
		return "", platform.BadRequest("invalid_language", "language must be 32 characters or fewer.")
	}
	return lang, nil
}

// CreateSession creates a v1beta Live Interaction with store=false and proxies
// the browser's WebRTC SDP offer so no Gemini API key ever leaves the backend.
func (s *Service) CreateSession(ctx context.Context, req CreateSessionRequest) (CreateSessionResponse, error) {
	offerSDP, err := validateOfferSDP(req.OfferSDP)
	if err != nil {
		return CreateSessionResponse{}, err
	}
	model, err := normalizeModel(req.Model)
	if err != nil {
		return CreateSessionResponse{}, err
	}
	voiceName, err := normalizeVoice(req.Voice)
	if err != nil {
		return CreateSessionResponse{}, err
	}
	language, err := normalizeLanguage(req.Language)
	if err != nil {
		return CreateSessionResponse{}, err
	}
	key, err := s.requireLive(ctx)
	if err != nil {
		return CreateSessionResponse{}, err
	}

	sysInstruction := s.buildSystemInstruction(ctx, req.Route, req.Title)

	createPayload := map[string]any{
		"model":              model,
		"store":              false,
		"system_instruction": sysInstruction,
		"tools":              toolDeclarations(),
		"generation_config": map[string]any{
			"thinking_level": "low",
			"speech_config": []map[string]string{
				{
					"voice":    voiceName,
					"language": language,
				},
			},
		},
	}

	var created struct {
		ID string `json:"id"`
	}
	if err := s.postJSON(ctx, key, s.endpoint()+"/interactions", createPayload, &created); err != nil {
		return CreateSessionResponse{}, err
	}
	interactionID := strings.TrimSpace(created.ID)
	if interactionID == "" || !interactionIDPattern.MatchString(interactionID) {
		return CreateSessionResponse{}, &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_upstream_error",
			Message: "Gemini Live returned an invalid interaction ID.",
		}
	}

	answerSDP, err := s.exchangeSDP(ctx, key, interactionID, offerSDP)
	if err != nil {
		return CreateSessionResponse{}, err
	}

	return CreateSessionResponse{
		InteractionID: interactionID,
		AnswerSDP:     answerSDP,
		Model:         model,
		Voice:         voiceName,
	}, nil
}

// ReconnectSession exchanges a fresh WebRTC offer SDP against an existing
// Gemini Live interaction ID after interaction.requires_reconnection.
func (s *Service) ReconnectSession(ctx context.Context, interactionID string, req ReconnectRequest) (ReconnectResponse, error) {
	id := strings.TrimSpace(interactionID)
	if id == "" || strings.Contains(id, "..") || !interactionIDPattern.MatchString(id) {
		return ReconnectResponse{}, platform.BadRequest("invalid_interaction_id", "Invalid voice session ID.")
	}
	offerSDP, err := validateOfferSDP(req.OfferSDP)
	if err != nil {
		return ReconnectResponse{}, err
	}
	key, err := s.requireLive(ctx)
	if err != nil {
		return ReconnectResponse{}, err
	}

	answerSDP, err := s.exchangeSDP(ctx, key, id, offerSDP)
	if err != nil {
		return ReconnectResponse{}, err
	}

	return ReconnectResponse{
		InteractionID: id,
		AnswerSDP:     answerSDP,
	}, nil
}

func (s *Service) exchangeSDP(ctx context.Context, key, interactionID, offerSDP string) (string, error) {
	var resp struct {
		AnswerSDP string `json:"answer_sdp"`
		AnswerAlt string `json:"answerSdp"`
	}
	url := fmt.Sprintf("%s/interactions/%s:webrtc", s.endpoint(), interactionID)
	if err := s.postJSON(ctx, key, url, map[string]string{"offer_sdp": offerSDP}, &resp); err != nil {
		return "", err
	}
	answer := normalizeSDP(resp.AnswerSDP)
	if answer == "" {
		answer = normalizeSDP(resp.AnswerAlt)
	}
	if answer == "" {
		return "", &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_upstream_error",
			Message: "Gemini Live did not return an SDP answer.",
		}
	}
	return answer, nil
}

func (s *Service) postJSON(ctx context.Context, key, url string, payload any, out any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", key)

	res, err := s.client().Do(req)
	if err != nil {
		if errors.Is(err, platform.ErrDemoEgress) {
			return &platform.Error{
				Status:  http.StatusServiceUnavailable,
				Code:    "voice_unavailable_in_demo",
				Message: "Live voice is disabled while fakes or demo mode are active.",
			}
		}
		return &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_upstream_error",
			Message: "Could not reach Gemini Live.",
		}
	}
	defer res.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if err != nil {
		return &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_upstream_error",
			Message: "Could not read Gemini Live response.",
		}
	}

	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return mapUpstreamError(res.StatusCode, raw, key)
	}

	if err := json.Unmarshal(raw, out); err != nil {
		return &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_upstream_error",
			Message: "Gemini Live returned malformed JSON.",
		}
	}
	return nil
}

func mapUpstreamError(status int, raw []byte, secret string) error {
	msg := extractUpstreamMessage(raw)
	if secret != "" && msg != "" {
		msg = strings.ReplaceAll(msg, secret, "[redacted]")
	}
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_auth_failed",
			Message: firstNonEmpty(msg, "Gemini Live rejected the configured server API key."),
		}
	case http.StatusTooManyRequests:
		return &platform.Error{
			Status:  http.StatusTooManyRequests,
			Code:    "voice_rate_limited",
			Message: firstNonEmpty(msg, "Gemini Live rate limit reached. Try again in a moment."),
		}
	case http.StatusBadRequest:
		return &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_invalid_request",
			Message: firstNonEmpty(msg, "Gemini Live rejected the voice session request."),
		}
	default:
		return &platform.Error{
			Status:  http.StatusBadGateway,
			Code:    "voice_upstream_error",
			Message: firstNonEmpty(msg, fmt.Sprintf("Gemini Live returned HTTP %d.", status)),
		}
	}
}

func extractUpstreamMessage(raw []byte) string {
	var parsed struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return ""
	}
	msg := strings.TrimSpace(parsed.Error.Message)
	if msg == "" {
		msg = strings.TrimSpace(parsed.Message)
	}
	return clipText(msg, 300)
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}

func clipText(s string, max int) string {
	if max <= 0 || utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	if max <= 3 {
		return string(r[:max])
	}
	return string(r[:max-3]) + "..."
}

func (s *Service) buildSystemInstruction(ctx context.Context, route, title string) string {
	var b strings.Builder
	b.WriteString("You are the live voice assistant inside FounderOS. Speak naturally, concisely, and directly in plain spoken sentences with no markdown bullets, headings, or asterisks.\n")
	b.WriteString("When the user asks about workspace facts, notes, agents, or tasks, or wants you to delegate or create work, call the matching tool before answering. Never fabricate tool results or claim an action succeeded before receiving the function_result.\n")
	b.WriteString("When you queue work with ask_conductor, tell the user it was queued and offer to check the result with check_agent_run once it finishes.\n")
	b.WriteString("Respect entity boundaries and operational guardrails strictly (for example, never conflate distinct legal entities or draft formal legal opinions).\n")

	if route = strings.TrimSpace(route); route != "" {
		fmt.Fprintf(&b, "\nCurrent screen: %s", clipText(route, 200))
		if title = strings.TrimSpace(title); title != "" {
			fmt.Fprintf(&b, " (%s)", clipText(title, 120))
		}
		b.WriteByte('\n')
	}

	if s.d != nil && s.d.DB != nil {
		if prof, err := settings.From(s.d).GetProfile(ctx); err == nil {
			b.WriteString("\nWorkspace profile:\n")
			if prof.Name != "" {
				fmt.Fprintf(&b, "- Name: %s\n", clipText(prof.Name, 160))
			}
			if prof.Tagline != nil && *prof.Tagline != "" {
				fmt.Fprintf(&b, "- Tagline: %s\n", clipText(*prof.Tagline, 160))
			}
			if prof.Description != nil && *prof.Description != "" {
				fmt.Fprintf(&b, "- Description: %s\n", clipText(*prof.Description, 600))
			}
			if bp := prof.BusinessProfile; bp != nil {
				if bp.Summary != "" {
					fmt.Fprintf(&b, "- Summary: %s\n", clipText(bp.Summary, 600))
				}
				if bp.Industry != "" {
					fmt.Fprintf(&b, "- Industry: %s\n", clipText(bp.Industry, 120))
				}
				if len(bp.Offers) > 0 {
					fmt.Fprintf(&b, "- Offers: %s\n", clipText(strings.Join(bp.Offers, ", "), 300))
				}
				if bp.Audience != "" {
					fmt.Fprintf(&b, "- Audience: %s\n", clipText(bp.Audience, 200))
				}
			}
		}
		if roster, _, err := agents.From(s.d).ListAgents(ctx, agents.AgentFilter{}, platform.Page{Limit: 25}); err == nil && len(roster) > 0 {
			b.WriteString("\nActive agents:\n")
			for _, a := range roster {
				if a.Status == agents.StateArchived {
					continue
				}
				fmt.Fprintf(&b, "- %s (slug: %s): %s\n", a.Name, a.Slug, clipText(a.Role, 120))
			}
		}
	}

	return clipText(b.String(), 6000)
}

func toolDeclarations() []map[string]any {
	return []map[string]any{
		{
			"type":        "function",
			"name":        "ask_conductor",
			"description": "Queue a message or delegation request to the FounderOS Conductor or a specific agent (via agent_slug, e.g. chief-of-staff) in the workspace thread. Returns thread_id and run_id so you can check progress with check_agent_run.",
			"parameters": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"message": map[string]any{
						"type":        "string",
						"description": "The instruction or question to send.",
					},
					"agent_slug": map[string]any{
						"type":        "string",
						"description": "Optional agent slug to route directly to (for example chief-of-staff).",
					},
					"thread_id": map[string]any{
						"type":        "string",
						"description": "Optional thread UUID; defaults to the active thread or workspace team thread.",
					},
				},
				"required": []string{"message"},
			},
		},
		{
			"type":        "function",
			"name":        "check_agent_run",
			"description": "Check the status of a FounderOS agent run by run_id and retrieve the completed reply text when available.",
			"parameters": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"run_id": map[string]any{
						"type":        "string",
						"description": "The UUID of the run returned by ask_conductor.",
					},
				},
				"required": []string{"run_id"},
			},
		},
		{
			"type":        "function",
			"name":        "ask_brain",
			"description": "Ask FounderOS Brain a natural-language question over saved notes and workspace knowledge. Falls back to keyword/semantic search if full RAG answering is unavailable.",
			"parameters": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"question": map[string]any{
						"type":        "string",
						"description": "The question to answer from Brain.",
					},
				},
				"required": []string{"question"},
			},
		},
		{
			"type":        "function",
			"name":        "search_brain",
			"description": "Search FounderOS Brain for notes, rules, or documents matching a query.",
			"parameters": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{
						"type":        "string",
						"description": "Search keywords or topic.",
					},
					"limit": map[string]any{
						"type":        "integer",
						"description": "Maximum number of results to return (default 6, max 12).",
					},
				},
				"required": []string{"query"},
			},
		},
		{
			"type":        "function",
			"name":        "list_agents_and_tasks",
			"description": "List the workspace's active agents and current tasks.",
			"parameters": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"status": map[string]any{
						"type":        "string",
						"description": "Optional task status filter: open, doing, blocked, or done.",
					},
				},
			},
		},
		{
			"type":        "function",
			"name":        "create_task",
			"description": "Create a task in FounderOS for the signed-in user or assign one to an agent (manager role required for agent tasks).",
			"parameters": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"title": map[string]any{
						"type":        "string",
						"description": "Concise task title.",
					},
					"detail": map[string]any{
						"type":        "string",
						"description": "Optional task detail or acceptance criteria.",
					},
					"priority": map[string]any{
						"type":        "string",
						"description": "Optional priority: low, normal, or high.",
					},
					"horizon": map[string]any{
						"type":        "string",
						"description": "Optional horizon: week, month, or quarter.",
					},
					"agent_slug": map[string]any{
						"type":        "string",
						"description": "Optional agent slug to assign the task to (requires manager role).",
					},
				},
				"required": []string{"title"},
			},
		},
	}
}

// ExecuteTool executes one of the 6 allow-listed voice tools under the caller's
// authenticated workspace context.
func (s *Service) ExecuteTool(ctx context.Context, req ToolRequest) (ToolResponse, error) {
	name := strings.TrimSpace(req.Name)
	var args map[string]any
	if len(bytes.TrimSpace(req.Arguments)) > 0 {
		if err := json.Unmarshal(req.Arguments, &args); err != nil {
			return ToolResponse{}, platform.BadRequest("invalid_arguments", "Tool arguments must be a JSON object.")
		}
	}
	if args == nil {
		args = map[string]any{}
	}

	var (
		res     any
		summary string
		err     error
	)
	switch name {
	case "ask_conductor":
		res, summary, err = s.toolAskConductor(ctx, req, args)
	case "check_agent_run":
		res, summary, err = s.toolCheckAgentRun(ctx, args)
	case "ask_brain":
		res, summary, err = s.toolAskBrain(ctx, args)
	case "search_brain":
		res, summary, err = s.toolSearchBrain(ctx, args)
	case "list_agents_and_tasks":
		res, summary, err = s.toolListAgentsAndTasks(ctx, args)
	case "create_task":
		res, summary, err = s.toolCreateTask(ctx, args)
	default:
		return ToolResponse{}, platform.BadRequest("unknown_voice_tool", "Unknown voice tool: "+clipText(name, 64))
	}

	if err != nil {
		var pe *platform.Error
		if errors.As(err, &pe) && (pe.Code == "unknown_voice_tool" || pe.Status == http.StatusUnauthorized || pe.Status == http.StatusForbidden) {
			return ToolResponse{}, err
		}
		return ToolResponse{
			CallID:  req.CallID,
			Name:    name,
			IsError: true,
			Result:  map[string]any{"error": clipText(err.Error(), 300)},
			Summary: clipText(err.Error(), 120),
		}, nil
	}

	return ToolResponse{
		CallID:  req.CallID,
		Name:    name,
		IsError: false,
		Result:  capResultSize(res),
		Summary: clipText(summary, 140),
	}, nil
}

func (s *Service) toolAskConductor(ctx context.Context, req ToolRequest, args map[string]any) (any, string, error) {
	msg := stringArg(args, "message")
	if msg == "" {
		return nil, "", errors.New("message is required")
	}
	if slug := strings.TrimPrefix(stringArg(args, "agent_slug"), "@"); slug != "" && !strings.HasPrefix(msg, "@") {
		msg = "@" + slug + " " + msg
	}

	ag := agents.From(s.d)
	threadIDRaw := firstNonEmpty(stringArg(args, "thread_id"), strings.TrimSpace(req.ThreadID))
	var threadID uuid.UUID
	if threadIDRaw != "" {
		parsed, err := uuid.Parse(threadIDRaw)
		if err != nil {
			return nil, "", errors.New("invalid thread_id")
		}
		threadID = parsed
	} else {
		team, err := ag.TeamThread(ctx)
		if err != nil {
			return nil, "", err
		}
		threadID = team.ID
	}

	var screen *agents.ScreenContext
	if strings.TrimSpace(req.Route) != "" || strings.TrimSpace(req.Title) != "" {
		screen = &agents.ScreenContext{
			Route: strings.TrimSpace(req.Route),
			Title: strings.TrimSpace(req.Title),
		}
	}

	out, err := ag.PostMessage(ctx, threadID, agents.PostInput{
		Content:       msg,
		ScreenContext: screen,
	})
	if err != nil {
		return nil, "", err
	}
	runID := ""
	if out.RunID != nil {
		runID = out.RunID.String()
	}
	res := map[string]any{
		"thread_id":  threadID.String(),
		"message_id": out.Message.ID.String(),
		"run_id":     runID,
		"status":     "queued",
	}
	return res, "Queued with Conductor", nil
}

func (s *Service) toolCheckAgentRun(ctx context.Context, args map[string]any) (any, string, error) {
	rawID := stringArg(args, "run_id")
	runID, err := uuid.Parse(rawID)
	if err != nil {
		return nil, "", errors.New("valid run_id UUID is required")
	}
	ag := agents.From(s.d)
	detail, err := ag.RunDetail(ctx, runID)
	if err != nil {
		return nil, "", err
	}
	out := map[string]any{
		"run_id":  detail.ID.String(),
		"status":  detail.Status,
		"summary": clipText(detail.Summary, 600),
	}
	if detail.ErrorMessage != nil && *detail.ErrorMessage != "" {
		out["error_message"] = clipText(*detail.ErrorMessage, 300)
	}
	if detail.ThreadID != nil && (detail.Status == agents.RunDone || detail.Status == agents.RunFailed || detail.Status == agents.RunWaitingApproval) {
		if msgs, _, mErr := ag.Messages(ctx, *detail.ThreadID, 0, 20); mErr == nil {
			for i := len(msgs) - 1; i >= 0; i-- {
				m := msgs[i]
				if detail.ReplyMessageID != nil && m.ID == *detail.ReplyMessageID {
					out["reply"] = clipText(m.Content, 3000)
					break
				}
				if m.RunID != nil && *m.RunID == detail.ID && m.Role == "assistant" {
					out["reply"] = clipText(m.Content, 3000)
					break
				}
			}
		}
	}
	return out, "Run status: " + detail.Status, nil
}

func (s *Service) toolAskBrain(ctx context.Context, args map[string]any) (any, string, error) {
	question := stringArg(args, "question")
	if question == "" {
		return nil, "", errors.New("question is required")
	}
	br := brain.From(s.d)
	ask, err := br.AskNow(ctx, question)
	if err == nil {
		sources := make([]map[string]string, 0, len(ask.Sources))
		for i, src := range ask.Sources {
			if i >= 6 {
				break
			}
			sources = append(sources, map[string]string{
				"title": clipText(src.Title, 120),
				"uri":   src.URI,
			})
		}
		return map[string]any{
			"mode":    "ask",
			"answer":  clipText(ask.Answer, 3500),
			"sources": sources,
		}, "Answered from Brain", nil
	}
	var pe *platform.Error
	if errors.As(err, &pe) && pe.Status == http.StatusServiceUnavailable {
		searchRes, sErr := br.Search(ctx, question, 6)
		if sErr != nil {
			return nil, "", err
		}
		items := formatCitations(searchRes.Results)
		return map[string]any{
			"mode":         "search_fallback",
			"keyword_only": searchRes.KeywordOnly,
			"results":      items,
			"note":         "Brain Ask LLM is not configured; returning matching Brain notes instead.",
		}, fmt.Sprintf("Found %d Brain note(s)", len(items)), nil
	}
	return nil, "", err
}

func (s *Service) toolSearchBrain(ctx context.Context, args map[string]any) (any, string, error) {
	query := stringArg(args, "query")
	if query == "" {
		return nil, "", errors.New("query is required")
	}
	limit := intArg(args, "limit", 6)
	if limit < 1 {
		limit = 6
	}
	if limit > 12 {
		limit = 12
	}
	res, err := brain.From(s.d).Search(ctx, query, limit)
	if err != nil {
		return nil, "", err
	}
	items := formatCitations(res.Results)
	return map[string]any{
		"query":        res.Query,
		"total":        res.Total,
		"keyword_only": res.KeywordOnly,
		"results":      items,
	}, fmt.Sprintf("Found %d Brain result(s)", len(items)), nil
}

func formatCitations(in []brain.Citation) []map[string]any {
	out := make([]map[string]any, 0, len(in))
	for i, c := range in {
		if i >= 12 {
			break
		}
		out = append(out, map[string]any{
			"title":    clipText(c.Title, 140),
			"uri":      c.URI,
			"abstract": clipText(c.L0Abstract, 320),
		})
	}
	return out
}

func (s *Service) toolListAgentsAndTasks(ctx context.Context, args map[string]any) (any, string, error) {
	ag := agents.From(s.d)
	roster, _, err := ag.ListAgents(ctx, agents.AgentFilter{}, platform.Page{Limit: 30})
	if err != nil {
		return nil, "", err
	}
	status := stringArg(args, "status")
	tasks, _, err := ag.ListTasks(ctx, agents.TaskFilter{Status: status}, platform.Page{Limit: 25})
	if err != nil {
		return nil, "", err
	}
	agentRows := make([]map[string]any, 0, len(roster))
	for _, a := range roster {
		agentRows = append(agentRows, map[string]any{
			"id":     a.ID.String(),
			"slug":   a.Slug,
			"name":   a.Name,
			"role":   clipText(a.Role, 120),
			"tier":   a.Tier,
			"status": a.Status,
		})
	}
	taskRows := make([]map[string]any, 0, len(tasks))
	for _, t := range tasks {
		taskRows = append(taskRows, map[string]any{
			"id":         t.ID.String(),
			"title":      clipText(t.Title, 140),
			"status":     t.Status,
			"priority":   t.Priority,
			"owner_kind": t.OwnerKind,
		})
	}
	return map[string]any{
		"agents": agentRows,
		"tasks":  taskRows,
	}, fmt.Sprintf("%d agents, %d tasks", len(agentRows), len(taskRows)), nil
}

func (s *Service) toolCreateTask(ctx context.Context, args map[string]any) (any, string, error) {
	title := stringArg(args, "title")
	if title == "" {
		return nil, "", errors.New("title is required")
	}
	ag := agents.From(s.d)
	in := agents.TaskInput{
		Title: &title,
	}
	if detail := stringArg(args, "detail"); detail != "" {
		in.Detail = &detail
	}
	if prio := stringArg(args, "priority"); prio != "" {
		in.Priority = &prio
	}
	if horizon := stringArg(args, "horizon"); horizon != "" {
		in.Horizon = &horizon
	}
	if slug := strings.TrimPrefix(stringArg(args, "agent_slug"), "@"); slug != "" {
		roster, _, err := ag.ListAgents(ctx, agents.AgentFilter{}, platform.Page{Limit: 50})
		if err != nil {
			return nil, "", err
		}
		var found *uuid.UUID
		for _, a := range roster {
			if strings.EqualFold(a.Slug, slug) || strings.EqualFold(a.Name, slug) {
				id := a.ID
				found = &id
				break
			}
		}
		if found == nil {
			return nil, "", fmt.Errorf("agent %q not found", slug)
		}
		owner := agents.OwnerAgent
		in.OwnerKind = &owner
		in.AgentID = found
	} else {
		owner := agents.OwnerMe
		in.OwnerKind = &owner
	}
	task, err := ag.CreateTask(ctx, in)
	if err != nil {
		return nil, "", err
	}
	return map[string]any{
		"id":         task.ID.String(),
		"title":      task.Title,
		"status":     task.Status,
		"priority":   task.Priority,
		"owner_kind": task.OwnerKind,
	}, "Created task: " + clipText(task.Title, 80), nil
}

func stringArg(args map[string]any, key string) string {
	v, ok := args[key]
	if !ok || v == nil {
		return ""
	}
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(s)
}

func intArg(args map[string]any, key string, def int) int {
	v, ok := args[key]
	if !ok || v == nil {
		return def
	}
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	default:
		return def
	}
}

func capResultSize(v any) any {
	raw, err := json.Marshal(v)
	if err != nil || len(raw) <= MaxToolResult {
		return v
	}
	return map[string]any{
		"truncated": true,
		"preview":   clipText(string(raw), MaxToolResult),
	}
}
