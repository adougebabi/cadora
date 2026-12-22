// Package chatmodel picks the chat model for a project's PM and for the helper work (summaries, failure
// explanations): the API engine instance the PM bot uses, with its fallback instance behind it. It reads the
// instance on every call, so editing, switching off or replacing an instance takes effect on the next message.
package chatmodel

import (
	"strings"
	"time"

	"cadora/internal/provider"
	"cadora/internal/store"
)

type Resolver struct {
	Store *store.Store
}

// PM returns the model behind the project's PM. With no instance at all it is the rule-based mock, so the
// product works end to end without a key; with instances but none usable it is a model that fails with what
// to fix.
func (r *Resolver) PM(projectID string) provider.Provider {
	return r.pm(projectID, true)
}

// PMForAutomation uses the primary model so unattended turns record the first model failure.
func (r *Resolver) PMForAutomation(projectID string) provider.Provider {
	return r.pm(projectID, false)
}

func (r *Resolver) pm(projectID string, interactive bool) provider.Provider {
	primary, fallback, err := r.Store.PMEngines(projectID)
	if err != nil {
		return provider.Unavailable{Label: "PM", Reason: "读不到 PM 的引擎设置：" + err.Error()}
	}
	if primary == "" {
		if interactive && !r.Store.HasAPIInstances() {
			return provider.Mock{Delay: 25 * time.Millisecond}
		}
		return provider.Unavailable{Label: "未选模型", Reason: "PM 还没选模型。到 PM 的 bot 卡片里选一个 API 引擎实例。"}
	}
	p := r.instance(primary, "PM")
	if interactive && fallback != "" && fallback != primary {
		if b := r.instance(fallback, "PM 的备用引擎"); !isUnavailable(b) {
			return &provider.Fallback{Primary: p, Backup: b}
		}
	}
	return p
}

// Assist returns the helper model, or nil when each project's PM model does that work.
func (r *Resolver) Assist() provider.Provider {
	cfg, err := r.Store.AssistConfig()
	if err != nil || cfg.Engine == "" {
		return nil
	}
	p := r.instance(cfg.Engine, "辅助模型")
	if isUnavailable(p) {
		return nil // a helper that cannot run hands its work back to PM's model
	}
	return p
}

// AssistName is the helper instance's name ("" when PM's model does the work).
func (r *Resolver) AssistName() (key, name string) {
	cfg, err := r.Store.AssistConfig()
	if err != nil || cfg.Engine == "" {
		return "", ""
	}
	if m, err := r.Store.ChatModelByKey(cfg.Engine); err == nil {
		return cfg.Engine, m.Name
	}
	return cfg.Engine, ""
}

// instance turns an engine key into a client, or an Unavailable saying what is wrong (who names the user).
func (r *Resolver) instance(key, who string) provider.Provider {
	m, err := r.Store.ChatModelByKey(key)
	if err != nil {
		return provider.Unavailable{Label: key, Reason: who + "用的 API 引擎实例已不存在，到 PM 的 bot 卡片里重新选一个。"}
	}
	if !m.Enabled {
		return provider.Unavailable{Label: m.Name, Reason: who + "用的 API 引擎「" + m.Name + "」已停用。到「设置 → 引擎」打开它，或给 PM 换一个。"}
	}
	if len(m.Missing) > 0 {
		return provider.Unavailable{Label: m.Name, Reason: who + "用的 API 引擎「" + m.Name + "」还缺 " + strings.Join(m.Missing, "、") + "，到「设置 → 引擎」补上。"}
	}
	return provider.FromConfig(provider.Config{Protocol: m.Protocol, BaseURL: m.BaseURL, Key: m.APIKey, Model: m.Model,
		PriceIn: m.PriceIn, PriceOut: m.PriceOut, Vision: m.Vision, Thinking: m.Thinking})
}

func isUnavailable(p provider.Provider) bool {
	_, ok := p.(provider.Unavailable)
	return ok
}
