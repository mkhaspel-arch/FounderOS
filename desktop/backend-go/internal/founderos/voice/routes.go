package voice

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/rhl/businessos-backend/internal/founderos/platform"
)

type handlers struct{ s *Service }

// Register mounts /api/v1/fos/voice/* routes under the authenticated workspace group.
func Register(r *gin.RouterGroup, d *platform.Deps) {
	s := From(d)
	h := &handlers{s: s}
	g := r.Group("/voice")
	d.Routes.Route(g, platform.R{
		Method: http.MethodGet,
		Path:   "/config",
		Perm:   "voice.config.read",
		Module: Module,
		Min:    platform.RoleMember,
		Class:  platform.ClassRead,
	}, h.config)
	d.Routes.Route(g, platform.R{
		Method: http.MethodPost,
		Path:   "/sessions",
		Perm:   "voice.session.create",
		Module: Module,
		Min:    platform.RoleMember,
		Class:  platform.ClassSpend,
	}, h.createSession)
	d.Routes.Route(g, platform.R{
		Method: http.MethodPost,
		Path:   "/sessions/:id/reconnect",
		Perm:   "voice.session.reconnect",
		Module: Module,
		Min:    platform.RoleMember,
		Class:  platform.ClassWrite,
	}, h.reconnectSession)
	d.Routes.Route(g, platform.R{
		Method: http.MethodPost,
		Path:   "/tool",
		Perm:   "voice.tool.execute",
		Module: Module,
		Min:    platform.RoleMember,
		Class:  platform.ClassWrite,
	}, h.executeTool)
}

func (h *handlers) config(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, h.s.Config(c.Request.Context()))
}

func (h *handlers) createSession(c *gin.Context) {
	var in CreateSessionRequest
	if err := c.ShouldBindJSON(&in); err != nil {
		platform.Fail(c, platform.BadRequest("invalid_body", "The body must be JSON with offer_sdp."))
		return
	}
	out, err := h.s.CreateSession(c.Request.Context(), in)
	if err != nil {
		platform.Fail(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, out)
}

func (h *handlers) reconnectSession(c *gin.Context) {
	var in ReconnectRequest
	if err := c.ShouldBindJSON(&in); err != nil {
		platform.Fail(c, platform.BadRequest("invalid_body", "The body must be JSON with offer_sdp."))
		return
	}
	out, err := h.s.ReconnectSession(c.Request.Context(), c.Param("id"), in)
	if err != nil {
		platform.Fail(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, out)
}

func (h *handlers) executeTool(c *gin.Context) {
	var in ToolRequest
	if err := c.ShouldBindJSON(&in); err != nil {
		platform.Fail(c, platform.BadRequest("invalid_body", "The body must be JSON with name and optional arguments."))
		return
	}
	out, err := h.s.ExecuteTool(c.Request.Context(), in)
	if err != nil {
		platform.Fail(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, out)
}
