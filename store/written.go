package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
)

// Written is what a note says: everything the writing service gives back. A note
// from before migration 22 has only Summary and Actions, and no Title.
type Written struct {
	Title     string // "Nouveau site web avec Marc"
	Caller    string // the caller's name, if they said it
	Summary   string
	Decisions []Decision
	Topics    []Topic
	Actions   []Action
}

// Decision is one thing that was settled: what it's about, and what was decided.
type Decision struct {
	About string `json:"about"`
	Text  string `json:"text"`
}

// Topic is one part of a conversation, from Start (seconds) to the next topic.
type Topic struct {
	Start float64 `json:"start"`
	Title string  `json:"title"`
}

// Action is one thing to do. Due is a day, "2026-12-19", a day and a time,
// "2026-12-19T10:00" (as people said it, so the owner's own time), or "".
type Action struct {
	Text string `json:"text"`
	Due  string `json:"due,omitempty"`
	Done bool   `json:"done,omitempty"`
}

// UnmarshalJSON also reads the plain sentences notes kept before migration 22.
func (a *Action) UnmarshalJSON(b []byte) error {
	if len(b) > 0 && b[0] == '"' {
		*a = Action{}
		return json.Unmarshal(b, &a.Text)
	}
	type plain Action
	return json.Unmarshal(b, (*plain)(a))
}

// DueTime reads Due; timed says whether it has an hour.
func (a Action) DueTime() (t time.Time, timed, ok bool) {
	if t, err := time.ParseInLocation("2006-01-02T15:04", a.Due, time.Local); err == nil {
		return t, true, true
	}
	t, err := time.ParseInLocation(time.DateOnly, a.Due, time.Local)
	return t, false, err == nil
}

// Open counts what's left to do.
func (n Note) Open() int {
	open := 0
	for _, a := range n.Actions {
		if !a.Done {
			open++
		}
	}
	return open
}

// What a note can hold, whatever the service sends back.
const (
	maxNoteTitle     = 120
	maxNoteName      = 60
	maxNoteSummary   = 20000
	maxNoteActions   = 30
	maxNoteAction    = 1000
	maxNoteDecisions = 20
	maxNoteTopics    = 30
)

func cut(s string, max int) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > max {
		return string(r[:max])
	}
	return s
}

// oneLine is for what shows on a single line: a title, a name.
func oneLine(s string, max int) string { return cut(strings.Join(strings.Fields(s), " "), max) }

// tidy keeps what a page can hold, drops what's empty, and a date that isn't one.
// seconds is the recording's length: a topic can't start after it.
func (w Written) tidy(seconds int64) Written {
	out := Written{Title: oneLine(w.Title, maxNoteTitle), Caller: oneLine(w.Caller, maxNoteName), Summary: cut(w.Summary, maxNoteSummary)}
	for _, d := range w.Decisions {
		d = Decision{About: oneLine(d.About, maxNoteName), Text: cut(d.Text, maxNoteAction)}
		if d.Text != "" && len(out.Decisions) < maxNoteDecisions {
			out.Decisions = append(out.Decisions, d)
		}
	}
	for _, t := range w.Topics {
		t.Title = oneLine(t.Title, maxNoteTitle)
		if t.Title != "" && t.Start >= 0 && t.Start <= float64(seconds) && len(out.Topics) < maxNoteTopics {
			out.Topics = append(out.Topics, t)
		}
	}
	slices.SortStableFunc(out.Topics, func(a, b Topic) int {
		switch {
		case a.Start < b.Start:
			return -1
		case a.Start > b.Start:
			return 1
		}
		return 0
	})
	for _, a := range w.Actions {
		a = Action{Text: cut(a.Text, maxNoteAction), Due: a.Due}
		if _, _, ok := a.DueTime(); !ok {
			a.Due = ""
		}
		if a.Text != "" && len(out.Actions) < maxNoteActions {
			out.Actions = append(out.Actions, a)
		}
	}
	return out
}

// toJSON is how a list is kept; an empty one is "".
func toJSON[T any](list []T) (string, error) {
	if len(list) == 0 {
		return "", nil
	}
	b, err := json.Marshal(list)
	return string(b), err
}

func fromJSON[T any](raw string, list *[]T) error {
	if raw == "" {
		return nil
	}
	return json.Unmarshal([]byte(raw), list)
}

// FinishNote keeps what the service wrote.
func (s *Store) FinishNote(id int64, w Written) error {
	var seconds int64
	var before string
	if err := s.db.QueryRow("SELECT seconds, next_actions FROM note WHERE id = ?", id).Scan(&seconds, &before); errors.Is(err, sql.ErrNoRows) {
		return nil // deleted in the meantime
	} else if err != nil {
		return err
	}
	w = w.tidy(seconds)
	// Written again: what was done and still reads the same stays done.
	var old []Action
	if err := fromJSON(before, &old); err != nil {
		return err
	}
	for i, a := range w.Actions {
		w.Actions[i].Done = slices.ContainsFunc(old, func(o Action) bool { return o.Done && o.Text == a.Text })
	}
	decisions, err := toJSON(w.Decisions)
	if err != nil {
		return err
	}
	topics, err := toJSON(w.Topics)
	if err != nil {
		return err
	}
	actions, err := toJSON(w.Actions)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`UPDATE note SET status = 'done', reason = '', title = ?, caller = ?, summary = ?, decisions = ?, topics = ?,
			next_actions = ?, done_at = datetime('now') WHERE id = ? AND status = 'working'`,
		w.Title, w.Caller, w.Summary, decisions, topics, actions, id)
	return err
}

// TickAction marks one of a note's actions done, or not. action is its place in
// the note's list; text must be what the owner's page showed there, in case the
// note was written again since. While it's being written again nothing is ticked:
// its actions are about to change.
func (s *Store) TickAction(accountID, id int64, action int, text string, done bool) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	n, err := scanNote(tx.QueryRow("SELECT "+noteColumns+" FROM note WHERE id = ? AND account_id = ? AND deleted_at IS NULL", id, accountID))
	if err != nil {
		return notFound(err)
	}
	if n.Busy() || action < 0 || action >= len(n.Actions) || n.Actions[action].Text != text {
		return ErrNotFound
	}
	n.Actions[action].Done = done
	raw, err := toJSON(n.Actions)
	if err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE note SET next_actions = ? WHERE id = ?", raw, id); err != nil {
		return err
	}
	return tx.Commit()
}

// CanRewrite says whether a note can be written again from its transcript: one
// from before notes had titles, or one whose summary never came. A note gets it once,
// even if that fails too, so nobody can spend the service's money by pressing again
// and again.
func (n Note) CanRewrite() bool {
	return len(n.Transcript) > 0 && n.Title == "" && !n.Rewritten && !n.Busy()
}

var ErrCantRewrite = errors.New("this note can't be written again")

// RewriteNote puts a note back in the queue, in the account's language of now. Its
// transcript is kept, so it costs a summary and none of the month's hours; its old
// words stay until the new ones are in. Its private links stop: they were made for
// the old words. With "Take notes" off nothing is written (ErrNotesOff).
func (s *Store) RewriteNote(accountID, id int64) error {
	n, err := s.NoteByID(accountID, id)
	if err != nil {
		return err
	}
	if !n.CanRewrite() {
		return ErrCantRewrite
	}
	if on, err := s.TakeNotes(accountID); err != nil {
		return err
	} else if !on {
		return ErrNotesOff
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE note SET status = 'waiting', reason = '', tries = 0, rewritten = 1, next_try = datetime('now'),
			language = (SELECT language FROM account WHERE id = note.account_id)
		WHERE id = ? AND status NOT IN ('waiting', 'working') AND title = '' AND rewritten = 0 AND audio = '' AND deleted_at IS NULL`, id)
	if err != nil {
		return err
	}
	if changed, _ := res.RowsAffected(); changed == 0 {
		return ErrCantRewrite
	}
	if _, err := tx.Exec("DELETE FROM note_share WHERE note_id = ?", id); err != nil {
		return err
	}
	return tx.Commit()
}
