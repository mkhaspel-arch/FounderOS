package voice

import "encoding/json"

// Module reuses the agents module so no extra entry is added to platform.Modules.
const Module = "agents"

// Gemini Live Live Interactions API defaults (v1beta).
const (
	DefaultModel    = "gemini-live-1"
	DuplexModel     = "gemini-live-duplex-1"
	DefaultVoice    = "Fola"
	DefaultLanguage = "en-US"
	DefaultBaseURL  = "https://generativelanguage.googleapis.com/v1beta"
	MaxOfferSDPSize = 128 * 1024
	MaxToolResult   = 6000
)

// VoiceOption is a preset Gemini Live voice exposed in the UI selector.
type VoiceOption struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// PresetVoices lists curated Gemini Live preset voices (default Fola first).
var PresetVoices = []VoiceOption{
	{ID: "Fola", Label: "Fola (Default)"},
	{ID: "Aoede", Label: "Aoede"},
	{ID: "Charon", Label: "Charon"},
	{ID: "Fenrir", Label: "Fenrir"},
	{ID: "Kore", Label: "Kore"},
	{ID: "Puck", Label: "Puck"},
	{ID: "Leda", Label: "Leda"},
	{ID: "Orus", Label: "Orus"},
	{ID: "Zephyr", Label: "Zephyr"},
}

// ModelOption describes a selectable Gemini Live model.
type ModelOption struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// SupportedModels lists the Live Interactions models supported by FounderOS voice.
var SupportedModels = []ModelOption{
	{ID: DefaultModel, Label: "Gemini Live 1 (Turn-based)"},
	{ID: DuplexModel, Label: "Gemini Live Duplex 1 (Preview)"},
}

// ConfigResponse is GET /api/v1/fos/voice/config.
type ConfigResponse struct {
	Configured   bool          `json:"configured"`
	Fake         bool          `json:"fake"`
	Model        string        `json:"model"`
	Models       []ModelOption `json:"models"`
	DefaultVoice string        `json:"default_voice"`
	Voices       []VoiceOption `json:"voices"`
	Detail       *string       `json:"detail,omitempty"`
}

// CreateSessionRequest is POST /api/v1/fos/voice/sessions.
type CreateSessionRequest struct {
	OfferSDP string `json:"offer_sdp"`
	Model    string `json:"model,omitempty"`
	Voice    string `json:"voice,omitempty"`
	Language string `json:"language,omitempty"`
	ThreadID string `json:"thread_id,omitempty"`
	Route    string `json:"route,omitempty"`
	Title    string `json:"title,omitempty"`
}

// CreateSessionResponse is the response from POST /api/v1/fos/voice/sessions.
type CreateSessionResponse struct {
	InteractionID string `json:"interaction_id"`
	AnswerSDP     string `json:"answer_sdp"`
	Model         string `json:"model"`
	Voice         string `json:"voice"`
}

// ReconnectRequest is POST /api/v1/fos/voice/sessions/:id/reconnect.
type ReconnectRequest struct {
	OfferSDP string `json:"offer_sdp"`
}

// ReconnectResponse is the response from POST /api/v1/fos/voice/sessions/:id/reconnect.
type ReconnectResponse struct {
	InteractionID string `json:"interaction_id"`
	AnswerSDP     string `json:"answer_sdp"`
}

// ToolRequest is POST /api/v1/fos/voice/tool.
type ToolRequest struct {
	CallID    string          `json:"call_id,omitempty"`
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments,omitempty"`
	ThreadID  string          `json:"thread_id,omitempty"`
	Route     string          `json:"route,omitempty"`
	Title     string          `json:"title,omitempty"`
}

// ToolResponse is the response from POST /api/v1/fos/voice/tool.
type ToolResponse struct {
	CallID  string `json:"call_id,omitempty"`
	Name    string `json:"name"`
	IsError bool   `json:"is_error"`
	Result  any    `json:"result"`
	Summary string `json:"summary,omitempty"`
}
