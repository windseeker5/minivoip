package store

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

// written makes a finished note.
func written(t *testing.T, s *Store, line string, w Written) int64 {
	t.Helper()
	id, err := s.AddNote(line, NoteCall, "notes/a.webm", "audio/webm", 600)
	if err != nil {
		t.Fatal(err)
	}
	n, ok, err := s.ClaimNote()
	if !ok || err != nil || n.ID != id {
		t.Fatalf("claim: %+v %v %v", n, ok, err)
	}
	if err := s.SaveTranscript(n, []NoteLine{{Speaker: SpeakerCaller, Start: 1, Text: "Bonjour"}}, 600, 1200); err != nil {
		t.Fatal(err)
	}
	if err := s.FinishNote(id, w); err != nil {
		t.Fatal(err)
	}
	return id
}

// What the service sends is kept tidy: topics in order and within the recording,
// dates that are dates, nothing empty.
func TestWrittenNoteIsTidy(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	id := written(t, s, "joes", Written{
		Title: " Nouveau site\n web ", Caller: "Marc", Summary: "Ok",
		Decisions: []Decision{{About: "Prix", Text: "29 $"}, {About: "Rien", Text: " "}},
		Topics:    []Topic{{Start: 300, Title: "Prix"}, {Start: 0, Title: "Accueil"}, {Start: 9999, Title: "Après la fin"}, {Start: -1, Title: "Avant"}},
		Actions: []Action{{Text: "Appeler", Due: "2026-12-22T10:00"}, {Text: "Écrire", Due: "2026-12-23"}, {Text: "Payer", Due: "demain"},
			{Text: "", Due: "2026-12-23"}},
	})
	n, err := s.NoteByID(u.AccountID, id)
	if err != nil {
		t.Fatal(err)
	}
	if n.Title != "Nouveau site web" || n.Caller != "Marc" || len(n.Decisions) != 1 {
		t.Errorf("%+v", n.Written)
	}
	if len(n.Topics) != 2 || n.Topics[0].Title != "Accueil" || n.Topics[1].Title != "Prix" {
		t.Errorf("topics: %+v", n.Topics)
	}
	if len(n.Actions) != 3 || n.Actions[2].Due != "" {
		t.Fatalf("actions: %+v", n.Actions)
	}
	if at, timed, ok := n.Actions[0].DueTime(); !ok || !timed || at.Hour() != 10 || at.Day() != 22 {
		t.Errorf("due: %v %v %v", at, timed, ok)
	}
	if _, timed, ok := n.Actions[1].DueTime(); !ok || timed {
		t.Error("a day isn't an hour")
	}
}

// Notes from before migration 22 kept their actions as plain sentences.
func TestOldNotesStillRead(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	id := written(t, s, "joes", Written{Summary: "Ok"})
	s.db.Exec(`UPDATE note SET next_actions = '["Rappeler Marie","Payer"]' WHERE id = ?`, id)
	n, err := s.NoteByID(u.AccountID, id)
	if err != nil || n.Open() != 2 || n.Actions[0].Text != "Rappeler Marie" {
		t.Fatalf("%+v %v", n.Actions, err)
	}
	if err := s.TickAction(u.AccountID, id, 0, "Rappeler Marie", true); err != nil {
		t.Fatal(err)
	}
	if n, _ = s.NoteByID(u.AccountID, id); n.Open() != 1 || !n.Actions[0].Done || n.Actions[1].Text != "Payer" {
		t.Fatalf("ticked: %+v", n.Actions)
	}
}

func TestTickAction(t *testing.T) {
	s := open(t)
	joe := notesAccount(t, s, "joe@example.com", "joes")
	sue := notesAccount(t, s, "sue@example.com", "sues")
	id := written(t, s, "joes", Written{Title: "A", Summary: "Ok", Actions: []Action{{Text: "Call", Due: "2026-12-23"}}})
	for name, err := range map[string]error{
		"someone else":         s.TickAction(sue.AccountID, id, 0, "Call", true),
		"one that isn't there": s.TickAction(joe.AccountID, id, 1, "Call", true),
		"below zero":           s.TickAction(joe.AccountID, id, -1, "Call", true),
		"another text there":   s.TickAction(joe.AccountID, id, 0, "Pay", true),
	} {
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("%s: %v", name, err)
		}
	}
	s.TickAction(joe.AccountID, id, 0, "Call", true)
	if n, _ := s.NoteByID(joe.AccountID, id); n.Open() != 0 || n.Actions[0].Due != "2026-12-23" {
		t.Fatalf("%+v", n.Actions)
	}
	s.TickAction(joe.AccountID, id, 0, "Call", false)
	if n, _ := s.NoteByID(joe.AccountID, id); n.Open() != 1 {
		t.Fatalf("%+v", n.Actions)
	}
}

// A note with no title can be written again, once, and keeps its old words if that fails.
func TestRewriteNote(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	id := written(t, s, "joes", Written{Summary: "Old"})
	if err := s.RewriteNote(u.AccountID, id); err != nil {
		t.Fatal(err)
	}
	n, ok, _ := s.ClaimNote()
	if !ok || n.ID != id || n.Audio != "" || len(n.Transcript) != 1 || n.Summary != "Old" {
		t.Fatalf("claimed: %+v", n)
	}
	s.EndNote(n, NoteFailed, NoteSummarize)
	if n, _ = s.NoteByID(u.AccountID, id); n.Status != NoteDone || n.Reason != "" || n.Summary != "Old" {
		t.Fatalf("failed: %+v", n)
	}
	if err := s.RewriteNote(u.AccountID, id); !errors.Is(err, ErrCantRewrite) {
		t.Fatalf("again, after it failed: %v", err)
	}
	if used, _ := s.NoteSecondsThisMonth(u.AccountID); used != 600 {
		t.Fatalf("hours: %d", used)
	}
}

// Undo brings a note back; its links stay off.
func TestDeleteNoteUndo(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	sue := notesAccount(t, s, "sue@example.com", "sues")
	id := written(t, s, "joes", Written{Title: "A", Summary: "Ok"})
	h, err := s.ShareNote(u.AccountID, id, Parts{Summary: true})
	if err != nil {
		t.Fatal(err)
	}
	if undo, err := s.DeleteNote(u.AccountID, id); !undo || err != nil {
		t.Fatalf("%v %v", undo, err)
	}
	if _, err := s.NoteByID(u.AccountID, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("after delete: %v", err)
	}
	if list, _ := s.Notes(u.AccountID); len(list) != 0 {
		t.Fatalf("listed after delete: %+v", list)
	}
	if err := s.RestoreNote(sue.AccountID, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("someone else undoes it: %v", err)
	}
	if err := s.PurgeDeleted(); err != nil {
		t.Fatal(err)
	}
	if err := s.RestoreNote(u.AccountID, id); err != nil {
		t.Fatalf("undo: %v", err)
	}
	if _, _, err := s.SharedNote(h.Token); !errors.Is(err, ErrNotFound) {
		t.Fatalf("its link came back: %v", err)
	}
	s.DeleteNote(u.AccountID, id)
	s.db.Exec("UPDATE note SET deleted_at = datetime('now', '-11 minutes')")
	s.PurgeDeleted()
	if err := s.RestoreNote(u.AccountID, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("undo, too late: %v", err)
	}
	// One still being made goes at once.
	busy, _ := s.AddNote("joes", NoteCall, "notes/b.webm", "audio/webm", 10)
	if undo, err := s.DeleteNote(u.AccountID, busy); undo || err != nil {
		t.Fatalf("a note being made: %v %v", undo, err)
	}
	if _, ok, _ := s.ClaimNote(); ok {
		t.Fatal("a deleted note is still written")
	}
}

// A message and its note go and come back together.
func TestDeleteVoicemailUndo(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	v := voicemail(t, s, "joes", 9000)
	s.NoteVoicemail(v)
	n, _, _ := s.ClaimNote()
	s.SaveTranscript(n, []NoteLine{{Speaker: "speaker_0", Text: "Bonjour"}}, 9, 9)
	s.FinishNote(n.ID, Written{Title: "A", Summary: "Ok"})
	if err := s.DeleteVoicemail(u.AccountID, v.ID); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.Calls(u.AccountID, true, false); len(list) != 0 || s.NewVoicemails(u.AccountID) != 0 {
		t.Fatalf("after delete: %+v", list)
	}
	// Its note can't come back without it.
	if err := s.RestoreNote(u.AccountID, n.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("the note alone: %v", err)
	}
	if err := s.RestoreVoicemail(u.AccountID, v.ID); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.Calls(u.AccountID, true, false); len(list) != 1 || list[0].Voicemail == nil || list[0].Note == nil {
		t.Fatalf("after undo: %+v", list)
	}
}

// A link shows what was chosen when it was made, until it's off.
func TestShareNote(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	sue := notesAccount(t, s, "sue@example.com", "sues")
	id := written(t, s, "joes", Written{Title: "A", Summary: "Ok"})
	if _, err := s.ShareNote(sue.AccountID, id, Parts{Summary: true}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("someone else shares it: %v", err)
	}
	if _, err := s.ShareNote(u.AccountID, id, Parts{}); err == nil {
		t.Fatal("a link to nothing")
	}
	first, err := s.ShareNote(u.AccountID, id, Parts{Summary: true})
	if err != nil || len(first.Token) < 20 {
		t.Fatalf("%+v %v", first, err)
	}
	if again, _ := s.ShareNote(u.AccountID, id, Parts{Summary: true}); again.Token != first.Token {
		t.Fatal("the same parts make another link")
	}
	whole, _ := s.ShareNote(u.AccountID, id, Parts{Summary: true, Transcript: true})
	if whole.Token == first.Token {
		t.Fatal("a link sent earlier shows more now")
	}
	if _, h, err := s.SharedNote(first.Token); err != nil || h.Transcript || !h.Summary {
		t.Fatalf("%+v %v", h, err)
	}
	if list, _ := s.Shares(u.AccountID, id); len(list) != 2 {
		t.Fatalf("links: %+v", list)
	}
	if list, _ := s.Shares(sue.AccountID, id); len(list) != 0 {
		t.Fatalf("someone else lists them: %+v", list)
	}
	s.StopShares(sue.AccountID, id)
	if _, _, err := s.SharedNote(first.Token); err != nil {
		t.Fatalf("someone else turned it off: %v", err)
	}
	s.SetPlan(u.AccountID, Basic)
	if _, _, err := s.SharedNote(first.Token); !errors.Is(err, ErrNotFound) {
		t.Fatalf("on Basic: %v", err)
	}
	s.SetPlan(u.AccountID, Premium)
	s.db.Exec("UPDATE note_share SET expires_at = datetime('now', '-1 minute') WHERE token = ?", first.Token)
	if _, _, err := s.SharedNote(first.Token); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expired: %v", err)
	}
	if renewed, _ := s.ShareNote(u.AccountID, id, Parts{Summary: true}); renewed.Token == first.Token {
		t.Fatal("an expired link came back to life")
	}
	s.StopShares(u.AccountID, id)
	for _, token := range []string{whole.Token, "", strings.Repeat("a", 22)} {
		if _, _, err := s.SharedNote(token); !errors.Is(err, ErrNotFound) {
			t.Fatalf("%q after all were turned off: %v", token, err)
		}
	}
}

// Calls puts each call, message, meeting and note on one row.
func TestCallsMerges(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	n, err := s.StartRecording("joes", "call-1", "audio/webm")
	if err != nil {
		t.Fatal(err)
	}
	// Still on: the call isn't in the history yet.
	if list, _ := s.Calls(u.AccountID, true, false); len(list) != 1 || list[0].Outcome != "answered" || list[0].Note.ID != n.ID {
		t.Fatalf("a call still on: %+v", list)
	}
	at, _ := time.Parse(time.DateTime, n.CreatedAt)
	s.LogCall("joes", CallRecord{CallID: "call-1", Outcome: "answered", Started: at, Answered: at, Ended: at})
	v, _ := s.AddVoicemail("joes", "", "call-2", "audio/webm", 9000, strings.NewReader("sound"))
	s.LogCall("joes", CallRecord{CallID: "call-2", Outcome: "missed", Started: at, Ended: at})
	s.NoteVoicemail(v)
	room, _ := s.StartRoomRecording("joes", "audio/webm", []string{"Ana"})
	list, err := s.Calls(u.AccountID, true, false)
	if err != nil || len(list) != 3 {
		t.Fatalf("%d rows: %+v %v", len(list), list, err)
	}
	for _, e := range list {
		switch {
		case e.Note == nil:
			t.Errorf("no note: %+v", e)
		case e.Voicemail != nil && e.Note.Kind != NoteVoicemail, e.Voicemail == nil && e.Note.ID != n.ID && e.Note.ID != room.ID:
			t.Errorf("the wrong note: %+v %+v", e, e.Note)
		}
	}
	if list, _ := s.Calls(u.AccountID, false, false); len(list) != 2 || list[0].Note != nil || list[1].Note != nil {
		t.Fatalf("on Basic: %+v", list)
	}
}

// Written again: its links stop, what still reads the same stays done, nothing is
// ticked meanwhile, and the switch is obeyed.
func TestRewriteNoteKeepsItsPromises(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	id := written(t, s, "joes", Written{Summary: "Old", Actions: []Action{{Text: "Call"}, {Text: "Pay"}}})
	s.TickAction(u.AccountID, id, 0, "Call", true)
	link, _ := s.ShareNote(u.AccountID, id, Parts{Summary: true})
	s.SetTakeNotes(u.AccountID, false)
	if err := s.RewriteNote(u.AccountID, id); !errors.Is(err, ErrNotesOff) {
		t.Fatalf("notes off: %v", err)
	}
	s.SetTakeNotes(u.AccountID, true)
	if err := s.RewriteNote(u.AccountID, id); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.SharedNote(link.Token); !errors.Is(err, ErrNotFound) {
		t.Fatalf("an old link still works: %v", err)
	}
	if err := s.TickAction(u.AccountID, id, 1, "Pay", true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ticked while it's written: %v", err)
	}
	s.ClaimNote()
	s.FinishNote(id, Written{Title: "New", Summary: "New", Actions: []Action{{Text: "Pay"}, {Text: "Call"}}})
	if n, _ := s.NoteByID(u.AccountID, id); n.Actions[0].Done || !n.Actions[1].Done {
		t.Fatalf("%+v", n.Actions)
	}
}

// Deleted while it's being written again, a note comes back with its old words.
func TestUndoWhileWrittenAgain(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	id := written(t, s, "joes", Written{Summary: "Old"})
	s.RewriteNote(u.AccountID, id)
	s.ClaimNote()
	if undo, err := s.DeleteNote(u.AccountID, id); err != nil || !undo {
		t.Fatalf("no Undo: %v", err)
	}
	s.FinishNote(id, Written{Title: "New", Summary: "New"})
	if err := s.RestoreNote(u.AccountID, id); err != nil {
		t.Fatal(err)
	}
	if n, _ := s.NoteByID(u.AccountID, id); n.Summary != "Old" || n.Status != NoteDone {
		t.Fatalf("%+v", n)
	}
}

// Two ticks at the same moment both count.
func TestTicksAtOnce(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	var actions []Action
	for i := range 20 {
		actions = append(actions, Action{Text: fmt.Sprint(i)})
	}
	id := written(t, s, "joes", Written{Title: "T", Summary: "S", Actions: actions})
	var wg sync.WaitGroup
	for i := range actions {
		wg.Go(func() {
			if err := s.TickAction(u.AccountID, id, i, fmt.Sprint(i), true); err != nil {
				t.Errorf("tick %d: %v", i, err)
			}
		})
	}
	wg.Wait()
	if n, _ := s.NoteByID(u.AccountID, id); n.Open() != 0 {
		t.Fatalf("%d lost", n.Open())
	}
}

// A message that expired leaves its note on the call's own row.
func TestExpiredMessageStaysOneRow(t *testing.T) {
	s := open(t)
	u := notesAccount(t, s, "joe@example.com", "joes")
	if _, err := s.db.Exec(`INSERT INTO call_log (line_id, call_id, outcome, option, started_at, ended_at) SELECT id, 'c1', 'missed', '', datetime('now', '-100 days'), datetime('now', '-100 days') FROM line WHERE name = 'joes'`); err != nil {
		t.Fatal(err)
	}
	id := written(t, s, "joes", Written{Title: "T", Summary: "S"})
	if _, err := s.db.Exec(`INSERT INTO voicemail (line_id, option, call_id, duration_ms, file, content_type, created_at) SELECT id, '', 'c1', 5000, 'x.webm', 'audio/webm', datetime('now', '-100 days') FROM line WHERE name = 'joes'`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("UPDATE note SET kind = 'voicemail', voicemail_id = (SELECT id FROM voicemail) WHERE id = ?", id); err != nil {
		t.Fatal(err)
	}
	if err := s.Cleanup(); err != nil {
		t.Fatal(err)
	}
	list, err := s.Calls(u.AccountID, true, false)
	if err != nil || len(list) != 1 || list[0].Voicemail != nil || list[0].Note == nil || list[0].Note.ID != id {
		t.Fatalf("%v %+v", err, list)
	}
}
