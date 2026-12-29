package cadoraissue

import (
	"cadora/internal/ghissue"
	"cadora/internal/model"
)

// Error codes of a reviewed record that only lacks a usable GitHub credential.
const (
	codeNotConfigured  = "NOT_CONFIGURED"
	codeReauthRequired = "REAUTH_REQUIRED"
)

// ManualLink is what a person needs to submit a saved record on GitHub themselves.
type ManualLink struct {
	URL       string
	Truncated bool   // the link carries only the start of Body
	Body      string // the full text, with the feedback number and the hidden marker
}

// Present converts a stored record to its public state: a reviewed record that failed only for want of a
// credential is waiting to be submitted by hand ("manual"). The database keeps state=failed.
func Present(x model.CadoraIssue) model.CadoraIssue {
	if x.State != "failed" || !x.Reviewed {
		return x
	}
	switch x.ErrorCode {
	case codeNotConfigured:
		x.State, x.Error = "manual", ""
	case codeReauthRequired:
		x.State = "manual" // the error stays, as the hint to connect again
	}
	return x
}

// Manual returns the manual submission link of a stored record (not one converted by Present), or nil when
// it may not have one: only reviewed content may reach the public repository. The link has no labels,
// because GitHub answers 404 to people who may not set them.
func Manual(x model.CadoraIssue) *ManualLink {
	if x.State != "failed" || !x.Reviewed || x.ErrorCode == "REVIEW_UNAVAILABLE" || x.ErrorCode == "CONTENT_BLOCKED" {
		return nil
	}
	body := WithID(x.Body, x.ID)
	link, truncated := ghissue.ManualURL(x.Repo, x.Title, body, nil)
	return &ManualLink{URL: link, Truncated: truncated, Body: body}
}
