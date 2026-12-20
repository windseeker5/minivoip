package pages

import (
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"minivoip/lines"
	"minivoip/store"
)

// A note's words for the dashboard (in English, like the rest of the site) and for
// its clean page, which follows the note's own language: the PDF and the private link
// go to the owner's customers.

const notesPath = "/dashboard/notes/"

func noteURL(n store.Note) string { return notesPath + idStr(n.ID) }

// when shows a stored UTC time in the server's time zone: "Oct 21, 8:14 PM".
func when(utc string) string {
	t, ok := localTime(utc)
	if !ok {
		return utc
	}
	return t.Format("Jan 2, 3:04 PM")
}

func pad(n int64) string {
	if n < 10 {
		return "0" + strconv.FormatInt(n, 10)
	}
	return strconv.FormatInt(n, 10)
}

// length is a voicemail's, like 0:42.
func length(v store.Voicemail) string { return noteClock(float64(v.Seconds())) }

func noteClock(seconds float64) string {
	s := int64(seconds)
	return strconv.FormatInt(s/60, 10) + ":" + pad(s%60)
}

// talkLength is how long a conversation lasted: "42 sec", "58 min", "1 h 05".
func talkLength(seconds int64) string {
	switch m := (seconds + 30) / 60; {
	case seconds <= 0:
		return ""
	case seconds < 60:
		return strconv.FormatInt(seconds, 10) + " sec"
	case m < 60:
		return strconv.FormatInt(m, 10) + " min"
	default:
		return strconv.FormatInt(m/60, 10) + " h " + pad(m%60)
	}
}

// callWhen is "Today, 10:34 AM" or "Thu, Dec 17, 2:00 PM".
func callWhen(utc string) string { return dayLabel(utc, time.Now()) + ", " + clock(utc) }

func noteBusy(n store.Note) bool {
	return n.Busy()
}

const noteBeingWritten = "The note is being written. This takes a minute or two."

// noteKind says what was noted, as the owner lived it.
func noteKind(n store.Note) string {
	switch {
	case n.Kind == store.NoteCall:
		return "Call you answered"
	case n.Kind == store.NoteRoom && len(n.People) > 0:
		return "Meeting with " + andList(n.People, "and")
	case n.Kind == store.NoteRoom:
		return "Meeting"
	}
	return "Voice message"
}

// andList is "Ana", "Ana and Bo", "Ana, Bo and Luc".
func andList(names []string, and string) string {
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	last := len(names) - 1
	return strings.Join(names[:last], ", ") + " " + and + " " + names[last]
}

// noteTitle is the note's own, or what it was for one without (an older note, or
// one that couldn't be written).
func noteTitle(n store.Note) string {
	if n.Title != "" {
		return n.Title
	}
	return noteKind(n)
}

// noteMeta is the line under a note's title.
func noteMeta(n store.Note) string {
	parts := []string{callWhen(n.CreatedAt)}
	if n.Title != "" {
		parts = append([]string{noteKind(n)}, parts...)
	}
	if n.Kind == store.NoteVoicemail && n.Seconds > 0 {
		parts = append(parts, noteClock(float64(n.Seconds)))
	} else if l := talkLength(n.Seconds); l != "" {
		parts = append(parts, l)
	}
	return strings.Join(parts, " · ")
}

// noteProblem says why a note isn't whole, in the owner's words; "" when it is.
func noteProblem(n store.Note) string {
	switch n.Reason {
	case store.NoteSwitchedOff:
		return "Notes were turned off, so there's no note."
	case store.NoteBusy:
		return "No note: too many recordings were waiting."
	case store.NoteNotTold:
		return "Someone hadn't been told notes were on, so nothing was recorded."
	case store.NoteNoRecorder:
		return "This browser can't record, so there's no note. Try Chrome, Edge, Firefox or Safari."
	case store.NoteNotSetUp:
		return "Notes aren't set up yet."
	case store.NoteNotPremium:
		return "Notes come with Premium."
	case store.NoteMonthLimit:
		return "No note: you had used this month's 10 hours."
	case store.NoteDayLimit:
		return "No note: too many were asked for today."
	case store.NoteSilent:
		return "Nothing was said, so there's no note."
	case store.NoteNoAudio:
		return "The recording was gone before it could be written down."
	case store.NoteTranscribe:
		return "We couldn't write this one down."
	case store.NoteSummarize:
		return "We wrote down what was said, but couldn't summarize it."
	}
	return ""
}

// noteMissed says what a recording didn't catch, when the browser noticed.
func noteMissed(n store.Note) string {
	if n.Missed < 5 || noteBusy(n) {
		return ""
	}
	return "About " + hoursUsed(max(n.Missed, 60)) + " wasn't recorded: the phone was locked, or the app was in the background."
}

// hoursUsed says how much time that is, like "12 minutes" or "2.5 hours".
func hoursUsed(seconds int64) string {
	if seconds < 3600 {
		m := int64(math.Ceil(float64(seconds) / 60))
		if m == 1 {
			return "1 minute"
		}
		return strconv.FormatInt(m, 10) + " minutes"
	}
	if h := hours(seconds); h != "1" {
		return h + " hours"
	}
	return "1 hour"
}

// hours is a number of hours, like 2.5, never past the month's.
func hours(seconds int64) string {
	h := float64(min(seconds, store.NoteMonthSeconds)) / 3600
	return strconv.FormatFloat(math.Round(h*10)/10, 'f', -1, 64)
}

// firstName is a caller's name without what follows: "Marc" of "Marc, Studio Boréal".
func firstName(caller string) string {
	name, _, _ := strings.Cut(caller, ",")
	return strings.TrimSpace(name)
}

// speakerName turns a label into words: a call knows who is who, a voicemail has
// one voice, the others are "Person 1", "Person 2".
func speakerName(n store.Note, speaker string) string {
	switch {
	case speaker == store.SpeakerOwner:
		return "You"
	case speaker == store.SpeakerCaller || n.Kind == store.NoteVoicemail:
		if name := firstName(n.Caller); name != "" {
			return name
		}
		return "Caller"
	}
	if i, err := strconv.Atoi(strings.TrimPrefix(speaker, "speaker_")); err == nil {
		return "Person " + strconv.Itoa(i+1)
	}
	return "Someone"
}

// todo is one next action as the page lists it: the ones with a date first, soonest
// first. Place is where it is in the note's own list (store.TickAction).
type todo struct {
	store.Action
	Place int
}

func todos(n store.Note) []todo {
	var dated, rest []todo
	for i, a := range n.Actions {
		if a.Due != "" {
			dated = append(dated, todo{a, i})
		} else {
			rest = append(rest, todo{a, i})
		}
	}
	slices.SortStableFunc(dated, func(a, b todo) int { return strings.Compare(a.Due, b.Due) })
	return append(dated, rest...)
}

// todosShown is how many show before "Show 7 more"; one or two more just show.
const todosShown = 6

func todosHidden(n store.Note) int {
	if extra := len(n.Actions) - todosShown; extra > 2 {
		return extra
	}
	return 0
}

// due is when an action is due: "Today", "Tomorrow, 10 AM", "Jan 5".
func due(a store.Action, now time.Time) string {
	t, timed, ok := a.DueTime()
	if !ok {
		return ""
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	day := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.Local)
	text := t.Format("Jan 2")
	switch {
	case day.Equal(today):
		text = "Today"
	case day.Equal(today.AddDate(0, 0, 1)):
		text = "Tomorrow"
	case t.Year() != now.Year() && day.Sub(today) > 180*24*time.Hour:
		text = t.Format("Jan 2, 2006")
	}
	if timed {
		text += ", " + strings.Replace(t.Format("3:04 PM"), ":00", "", 1)
	}
	if day.Before(today) && !a.Done {
		return "Was due " + text
	}
	return text
}

// doneText is "1 of 13 done", or "All done".
func doneText(n store.Note) string {
	if n.Open() == 0 {
		return "All done"
	}
	return strconv.Itoa(len(n.Actions)-n.Open()) + " of " + strconv.Itoa(len(n.Actions)) + " done"
}

// said is one speaker's turn: lines that follow each other, put together.
type said struct {
	Speaker string
	Start   float64
	Text    string
}

// talk is one part of the transcript: a topic, or ten minutes of a long note that
// has none.
type talk struct {
	Title string
	Start float64
	Said  []said
}

const (
	maxTurn  = 600 // characters put together in one turn
	longTalk = 10 * 60
)

// talks splits a transcript into its topics. A topic nobody spoke in is left out, and
// Place (its position) stays the one the Summary's links use.
func talks(n store.Note) []talk {
	var parts []talk
	for _, t := range n.Topics {
		parts = append(parts, talk{Title: t.Title, Start: t.Start})
	}
	if len(parts) == 0 {
		parts = []talk{{}}
		if last := len(n.Transcript); last > 0 && n.Transcript[last-1].Start > longTalk*1.5 {
			for from := 0.0; from <= n.Transcript[last-1].Start; from += longTalk {
				if from > 0 {
					parts = append(parts, talk{Start: from})
				}
				parts[len(parts)-1].Title = noteClock(from) + " to " + noteClock(from+longTalk)
			}
		}
	}
	at := 0
	for _, l := range n.Transcript {
		// A topic's time is the writer's; half a second early still counts.
		for at+1 < len(parts) && l.Start >= parts[at+1].Start-0.5 {
			at++
		}
		p := &parts[at]
		if i := len(p.Said); i > 0 && p.Said[i-1].Speaker == l.Speaker && len(p.Said[i-1].Text) < maxTurn {
			p.Said[i-1].Text += " " + l.Text
			continue
		}
		p.Said = append(p.Said, said{l.Speaker, l.Start, l.Text})
	}
	return parts
}

// talkOpen says which parts of a transcript start open: all of a short one, else the
// first.
func talkOpen(place int, n store.Note) bool { return place == 0 || len(n.Transcript) <= 60 }

// Paper is the clean page: what the owner saves as a PDF, or who has the private
// link reads.
type Paper struct {
	Line lines.Line
	Note store.Note
	store.Parts
	// Owner is the owner's own copy, with the way back to the note.
	Owner bool
}

// say picks the words for a note's language: French unless it's in English.
func say(l store.Language, french, english string) string {
	if l == store.English {
		return english
	}
	return french
}

var frenchMonths = [...]string{"janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"}

func longDay(t time.Time, l store.Language) string {
	if l == store.English {
		return t.Format("January 2, 2006")
	}
	day := strconv.Itoa(t.Day())
	if day == "1" {
		day = "1er"
	}
	return day + " " + frenchMonths[t.Month()-1] + " " + strconv.Itoa(t.Year())
}

func longClock(t time.Time, l store.Language) string {
	if l == store.English {
		return t.Format("3:04 PM")
	}
	if t.Minute() == 0 {
		return strconv.Itoa(t.Hour()) + " h"
	}
	return strconv.Itoa(t.Hour()) + " h " + pad(int64(t.Minute()))
}

// paperTitle is the note's title; one without gets what it was, in its language.
func paperTitle(n store.Note) string {
	if n.Title != "" {
		return n.Title
	}
	switch n.Kind {
	case store.NoteCall:
		return say(n.Language, "Notes de l'appel", "Call notes")
	case store.NoteRoom:
		return say(n.Language, "Notes de la réunion", "Meeting notes")
	}
	return say(n.Language, "Message vocal", "Voice message")
}

// paperMeta is "Appel du 19 décembre 2026, 10 h 34, 58 minutes", with a meeting's guests.
func paperMeta(n store.Note) string {
	l := n.Language
	kind := say(l, "Message vocal", "Voice message")
	switch n.Kind {
	case store.NoteCall:
		kind = say(l, "Appel", "Call")
	case store.NoteRoom:
		kind = say(l, "Réunion", "Meeting")
	}
	text := kind
	if t, ok := localTime(n.CreatedAt); ok {
		text = kind + say(l, " du ", ", ") + longDay(t, l) + ", " + longClock(t, l)
	}
	if m := (n.Seconds + 30) / 60; m > 1 {
		text += ", " + strconv.FormatInt(m, 10) + " minutes"
	}
	if len(n.People) > 0 {
		text += say(l, ", avec ", ", with ") + andList(n.People, say(l, "et", "and"))
	}
	return text
}

func paperDue(a store.Action, l store.Language) string {
	t, timed, ok := a.DueTime()
	if !ok {
		return ""
	}
	text := t.Format("January 2")
	if l != store.English {
		text = strings.TrimSuffix(longDay(t, l), " "+strconv.Itoa(t.Year()))
	}
	if timed {
		text += ", " + longClock(t, l)
	}
	return text
}

// paperSpeaker names the owner as the business does: "You" means nothing to who
// reads the page.
func paperSpeaker(n store.Note, speaker, business string) string {
	l := n.Language
	switch name := speakerName(n, speaker); {
	case speaker == store.SpeakerOwner:
		return business
	case name == "Caller":
		return say(l, "Appelant", name)
	case name == "Someone":
		return say(l, "Quelqu'un", name)
	case speaker != store.SpeakerCaller && n.Kind != store.NoteVoicemail:
		return say(l, strings.Replace(name, "Person ", "Personne ", 1), name)
	default:
		return name
	}
}

// shareWords is what note.js writes around a note's text when it's copied or mailed.
func shareWords(n store.Note) map[string]string {
	l := n.Language
	return map[string]string{
		"meta":       paperMeta(n),
		"colon":      say(l, "\u00a0: ", ": "),
		"decided":    say(l, "Ce qui a été décidé", "What was decided"),
		"actions":    say(l, "Prochaines actions", "Next actions"),
		"done":       say(l, "fait", "done"),
		"transcript": say(l, "Transcription", "Transcript"),
		"whole":      say(l, "La note complète, pendant 30 jours :", "The whole note, for 30 days:"),
	}
}

// figures finds the space inside "1 200 $", "29 $" and "48 h".
var figures = regexp.MustCompile(`(\d) (\d{3}\b|[$%€h]([^\pL]|$))`)

// together keeps a figure on one line: its spaces don't break.
func together(s string) string {
	for range 2 { // "1 200 $" has two, and the second starts inside the first
		s = figures.ReplaceAllString(s, "$1\u00a0$2")
	}
	return s
}

// startsFresh warns, before a note is written again, about what would be lost.
func startsFresh(n store.Note) string {
	if n.Open() == len(n.Actions) {
		return ""
	}
	return " Written again, its next actions start over, not ticked."
}
