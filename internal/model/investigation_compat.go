package model

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strings"
)

// Bots are asked to write evidence and journey.steps in report.json as lists of objects, and sometimes write
// plain text instead. The text is kept rather than losing the whole investigation; everything else that does
// not fit the structure is still an error.

// InvestigationEvidenceList also reads a single text as a list of one.
type InvestigationEvidenceList []InvestigationEvidence

func (l *InvestigationEvidenceList) UnmarshalJSON(raw []byte) error {
	return unmarshalList(raw, (*[]InvestigationEvidence)(l))
}

// JourneyStepList also reads a single text as a list of one.
type JourneyStepList []JourneyStep

func (l *JourneyStepList) UnmarshalJSON(raw []byte) error {
	return unmarshalList(raw, (*[]JourneyStep)(l))
}

// evidencePath is a text that is nothing but the path of an evidence file.
var evidencePath = regexp.MustCompile(`^(/\S*/|\./)?evidence/[^\s：，（]+$`)

// UnmarshalJSON reads a plain text as the file it names, or else as the note.
func (e *InvestigationEvidence) UnmarshalJSON(raw []byte) error {
	if s, ok, err := plainText(raw); err != nil {
		return err
	} else if ok {
		if evidencePath.MatchString(s) {
			*e = InvestigationEvidence{File: s}
		} else {
			*e = InvestigationEvidence{Note: s}
		}
		return nil
	}
	type object InvestigationEvidence
	return json.Unmarshal(raw, (*object)(e))
}

// UnmarshalJSON reads a plain text as what was done. Its status stays empty: a text does not say the step
// passed, so a walk is never counted as passed on it (store.journeyVerdict).
func (st *JourneyStep) UnmarshalJSON(raw []byte) error {
	if s, ok, err := plainText(raw); err != nil {
		return err
	} else if ok {
		*st = JourneyStep{Step: s}
		return nil
	}
	type object JourneyStep
	return json.Unmarshal(raw, (*object)(st))
}

func unmarshalList[T any](raw []byte, list *[]T) error {
	s, ok, err := plainText(raw)
	if err != nil {
		return err
	}
	if !ok {
		return json.Unmarshal(raw, list)
	}
	*list = []T{}
	if s == "" {
		return nil
	}
	var one T
	if err := json.Unmarshal(raw, &one); err != nil {
		return err
	}
	*list = append(*list, one)
	return nil
}

// plainText is the trimmed text when raw is a JSON string.
func plainText(raw []byte) (string, bool, error) {
	if !bytes.HasPrefix(bytes.TrimSpace(raw), []byte(`"`)) {
		return "", false, nil
	}
	var s string
	err := json.Unmarshal(raw, &s)
	return strings.TrimSpace(s), err == nil, err
}
