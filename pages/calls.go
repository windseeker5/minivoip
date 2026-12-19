package pages

import (
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"

	"minivoip/store"
)

// callsTab is the Calls tab's address: calls, messages and meetings with their notes.
const callsTab = "/dashboard/calls"

// What the Calls tab can show (?show=).
const (
	ShowAll      = ""
	ShowMessages = "messages"
	ShowToDo     = "todo"
	ShowMissed   = "missed"
)

// CallsTab is the Calls tab.
type CallsTab struct {
	Email string
	// All is everything, newest first; Rows picks from it.
	All   []store.HistoryEntry
	Show  string // one of Show...
	Query string // the search
	More  bool   // past the first rowsShown
	// Premium's notes: the switch, the hours used this month and the language.
	Premium   bool
	TakeNotes bool
	Seconds   int64
	Language  store.Language
	// Kept is how many notes a former Premium account still has.
	Kept int
	// Deleted is the address that brings back what was just deleted, "" if nothing
	// was; DeletedWhat names it.
	Deleted, DeletedWhat string
}

// rowsShown is how many rows show before "Show older calls".
const rowsShown = 100

// callRow is one row: a call, a message, a meeting, with its note.
type callRow struct {
	store.HistoryEntry
	Title, Line string
	Found       string // the words found in the transcript, for a search
}

func rowOf(e store.HistoryEntry) callRow {
	return callRow{HistoryEntry: e, Title: rowTitle(e), Line: rowLine(e)}
}

func written(e store.HistoryEntry) bool { return e.Note != nil && e.Note.Title != "" }

func rowTitle(e store.HistoryEntry) string {
	switch {
	case written(e):
		return e.Note.Title
	case e.Voicemail != nil, e.Note != nil && e.Note.Kind == store.NoteVoicemail:
		return "Voice message"
	case e.Note != nil && e.Note.Kind == store.NoteRoom:
		return noteKind(*e.Note)
	case e.Outcome == "answered":
		return "Call you answered"
	case e.Outcome == "declined":
		return "Call you declined"
	case e.Outcome == "away":
		return "Missed while you were away"
	}
	return "Missed call"
}

// rowLine is what it was about: the summary, how the note is doing, or what the
// caller chose.
func rowLine(e store.HistoryEntry) string {
	if n := e.Note; n != nil {
		if noteBusy(*n) {
			return noteBeingWritten
		}
		if n.Summary != "" {
			return n.Summary
		}
		// A silent call or message is a quiet line, with what the caller chose.
		if p := noteProblem(*n); p != "" && n.Reason != store.NoteSilent {
			return p
		}
	}
	missed := e.Voicemail == nil && e.Outcome != "answered"
	switch {
	case e.Note != nil && e.Note.Reason == store.NoteSilent && !missed:
		return "Nothing was said."
	case missed && e.Option != "":
		return "They chose “" + e.Option + "” and left no message."
	case missed && e.Outcome != "":
		return "They left no message."
	case e.Option != "":
		return "They chose “" + e.Option + "”."
	}
	return ""
}

// rowLength is "58 min", or a message's "0:42".
func rowLength(e store.HistoryEntry) string {
	switch {
	case e.Voicemail != nil:
		return length(*e.Voicemail)
	case e.TalkSeconds > 0:
		return talkLength(e.TalkSeconds)
	case e.Note != nil && e.Note.Kind != store.NoteCall:
		return talkLength(e.Note.Seconds)
	}
	return ""
}

// rowHref opens the note; a row without one has nothing more to show.
func rowHref(r callRow) string {
	if r.Note == nil || len(r.Note.Summary) == 0 && r.Note.Status != store.NoteDone && r.Note.Status != store.NoteFailed && !noteBusy(*r.Note) {
		return ""
	}
	if r.Found != "" {
		return noteURL(*r.Note) + "?view=transcript"
	}
	return noteURL(*r.Note)
}

func isNew(e store.HistoryEntry) bool { return e.Voicemail != nil && !e.Voicemail.Listened }

func openActions(e store.HistoryEntry) int {
	if e.Note == nil {
		return 0
	}
	return e.Note.Open()
}

func shows(show string, e store.HistoryEntry) bool {
	switch show {
	case ShowMessages:
		return e.Voicemail != nil
	case ShowToDo:
		return openActions(e) > 0
	case ShowMissed:
		return e.Voicemail == nil && e.Outcome != "" && e.Outcome != "answered"
	}
	return true
}

// NewCount and ToDoCount are the numbers on the chips.
func (d CallsTab) NewCount() (n int) {
	for _, e := range d.All {
		if isNew(e) {
			n++
		}
	}
	return n
}

func (d CallsTab) ToDoCount() (n int) {
	for _, e := range d.All {
		n += openActions(e)
	}
	return n
}

// Rows are the ones to show, and how many older ones are left out.
func (d CallsTab) Rows() (rows []callRow, older int) {
	words := strings.Fields(fold(d.Query))
	for _, e := range d.All {
		if !shows(d.Show, e) {
			continue
		}
		r := rowOf(e)
		if len(words) > 0 {
			found, ok := search(r, words)
			if !ok {
				continue
			}
			if r.Found = found; found != "" {
				r.Line = found
			}
		}
		rows = append(rows, r)
	}
	if !d.More && len(rows) > rowsShown+10 {
		older = len(rows) - rowsShown
		rows = rows[:rowsShown]
	}
	return rows, older
}

// search says whether a row has all the words, in any case and with or without
// accents: in what it shows, its note, its date or its transcript. found is the line
// of the transcript with a word that isn't anywhere else.
func search(r callRow, words []string) (found string, ok bool) {
	hay := []string{r.Title, r.Line, r.Option, callWhen(r.At)}
	if t, ok := localTime(r.At); ok {
		hay = append(hay, t.Format("Monday January 2 2006"), longDay(t, store.French))
	}
	if n := r.Note; n != nil {
		hay = append(hay, n.Caller, n.Summary, strings.Join(n.People, " "), noteKind(*n))
		for _, d := range n.Decisions {
			hay = append(hay, d.About, d.Text)
		}
		for _, t := range n.Topics {
			hay = append(hay, t.Title)
		}
		for _, a := range n.Actions {
			hay = append(hay, a.Text)
		}
	}
	shown := fold(strings.Join(hay, "\n"))
	for _, w := range words {
		if strings.Contains(shown, w) {
			continue
		}
		at := ""
		if r.Note != nil {
			for _, l := range r.Note.Transcript {
				if strings.Contains(fold(l.Text), w) {
					at = l.Text
					break
				}
			}
		}
		if at == "" {
			return "", false
		}
		if found == "" {
			found = "“" + at + "”"
		}
	}
	return found, true
}

// fold is text as people search it: small letters, without the accents.
func fold(s string) string {
	return strings.Map(func(r rune) rune {
		r = unicode.ToLower(r)
		if r < 0x80 {
			return r
		}
		if plain, ok := accents[r]; ok {
			return plain
		}
		return r
	}, s)
}

var accents = func() map[rune]rune {
	m := map[rune]rune{'’': '\'', '\u00a0': ' ', '\u202f': ' '}
	for plain, list := range map[rune]string{'a': "àâäáãå", 'c': "ç", 'e': "éèêë", 'i': "îïíì", 'n': "ñ", 'o': "ôöóòõ", 'u': "ùûüú", 'y': "ÿý"} {
		for _, r := range list {
			m[r] = plain
		}
	}
	return m
}()

// link is this page with something changed.
func (d CallsTab) link(show string, more bool) string {
	q := url.Values{}
	if show != "" {
		q.Set("show", show)
	}
	if d.Query != "" {
		q.Set("q", d.Query)
	}
	if more {
		q.Set("more", "1")
	}
	if len(q) == 0 {
		return callsTab
	}
	return callsTab + "?" + q.Encode()
}

// rowDay is one day's rows.
type rowDay struct {
	Label string
	Rows  []callRow
}

func rowsByDay(rows []callRow) []rowDay {
	var out []rowDay
	for _, r := range rows {
		label := dayLabel(r.At, time.Now())
		if n := len(out); n == 0 || out[n-1].Label != label {
			out = append(out, rowDay{Label: label})
		}
		last := &out[len(out)-1]
		last.Rows = append(last.Rows, r)
	}
	return out
}

func openText(n int) string { return strconv.Itoa(n) + " to do" }
