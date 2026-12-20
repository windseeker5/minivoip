package pages

import (
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"minivoip/lines"
	"minivoip/store"
)

// HomeTab is what the dashboard's Home tab shows.
type HomeTab struct {
	Email string
	Line  lines.Line
	// Host is this site as the owner sees it: https://voip.dresdell.com.
	Host string
	// Here says the owner can take calls now (web.Server.here).
	Here bool
	// Phones get notifications for this account.
	Phones int
	// Calls, messages and meetings with their notes, newest first.
	Calls []store.HistoryEntry
}

// latest is the last calls, for Home.
func (h HomeTab) latest() []callRow {
	var rows []callRow
	for _, e := range h.Calls[:min(len(h.Calls), 4)] {
		rows = append(rows, rowOf(e))
	}
	return rows
}

// todayItem is one line of "For you today": a new message, notes with things to do,
// or the next setup step. Its button opens the window named Open, or goes to Href.
type todayItem struct {
	Kind                            string // message, todo, setup
	Title, Hint, Action, Href, Open string
	Lang                            string // the title's, when it's a note's
}

// todayMax is how many messages, and how many notes with things to do, Home lists.
const todayMax = 3

// messageURL opens a message in the Calls tab, ready to play.
func messageURL(id int64) string { return callsTab + "?show=" + ShowMessages + "#m-" + idStr(id) }

func (h HomeTab) today() []todayItem {
	var messages, todoList []todayItem
	var dues []string
	for _, e := range h.Calls {
		if isNew(e) && len(messages) < todayMax {
			t := todayItem{Kind: "message", Title: rowTitle(e), Action: "Listen", Href: messageURL(e.Voicemail.ID), Lang: "en",
				Hint: "New message, " + length(*e.Voicemail) + ", " + lowerFirst(latestWhen(e.At))}
			if written(e) {
				t.Lang = string(e.Note.Language)
			}
			messages = append(messages, t)
		}
		if open := openActions(e); open > 0 {
			first := firstDue(*e.Note)
			t := todayItem{Kind: "todo", Title: strconv.Itoa(open) + " things to do", Action: "Open", Href: noteURL(*e.Note), Lang: "en", Hint: noteTitle(*e.Note)}
			if open == 1 {
				t.Title = "1 thing to do"
			}
			if d := due(first, time.Now()); d != "" {
				t.Title += ", " + dueFirst(d)
			}
			// The soonest due comes first; notes with no date come after, newest first.
			key := first.Due
			if key == "" {
				key = "~"
			}
			at := len(dues)
			for at > 0 && dues[at-1] > key {
				at--
			}
			dues = slices.Insert(dues, at, key)
			todoList = slices.Insert(todoList, at, t)
		}
	}
	list := append(messages, todoList[:min(len(todoList), todayMax)]...)
	if left, next := nextStep(h.steps()); left > 0 {
		list = append(list, todayItem{Kind: "setup", Title: next.Title, Hint: next.Hint, Action: next.Action, Href: next.Href, Open: next.Open, Lang: "en"})
	}
	return list
}

// firstDue is the action left to do with the soonest date, if one has a date.
func firstDue(n store.Note) store.Action {
	for _, t := range todos(n) {
		if !t.Done {
			return t.Action
		}
	}
	return store.Action{}
}

// dueFirst puts a date in "12 things to do, the first Jan 5".
func dueFirst(d string) string {
	if late, ok := strings.CutPrefix(d, "Was due "); ok {
		return "one was due " + lowerFirst(late)
	}
	return "the first " + lowerFirst(d)
}

// lowerFirst is "Today" and "Yesterday" inside a sentence; a month keeps its capital.
func lowerFirst(s string) string {
	for _, w := range []string{"Today", "Tomorrow", "Yesterday"} {
		if rest, ok := strings.CutPrefix(s, w); ok {
			return strings.ToLower(w) + rest
		}
	}
	return s
}

func (h HomeTab) callURL() string { return h.Host + "/call/" + h.Line.Name }
func (h HomeTab) roomURL() string { return h.Host + "/room/" + h.Line.Name }

// hostName is the site without https://, for showing the link.
func (h HomeTab) hostName() string {
	return strings.TrimPrefix(strings.TrimPrefix(h.Host, "https://"), "http://")
}

// status says in plain words whether calls reach the owner now; on is the
// green dot.
func (h HomeTab) status() (text string, on bool) {
	switch {
	case !store.IsAvailable(h.Line.AwayUntil):
		return "You're away. Callers hear your menu and can leave a message.", false
	case h.Here && h.Phones == 0:
		return "Your line is on. Calls ring where the app is open, until your phone is set up.", true
	case h.Here:
		return "Your line is on. Calls ring your phone.", true
	case !h.Line.Rings():
		return "Your line is on. No choice in your menu rings you, so callers leave messages.", false
	}
	return "Your line is on. Callers leave messages until your phone is set up.", false
}

// setupStep is one thing to set up; Home's "For you today" asks for the next. Its button opens the window named
// Open, or goes to Href.
type setupStep struct {
	Title, Hint, Action, Href, Open string
	Done                            bool
}

func (h HomeTab) steps() []setupStep {
	return []setupStep{
		{Title: "Say hello in your own words", Hint: "Your welcome, and what each key does.",
			Action: "Set it up", Href: "/dashboard/menu", Done: !h.Line.Starter()},
		{Title: "Make your phone ring", Hint: "Open the phone app on your phone and turn on notifications.",
			Action: "Set it up", Open: "dlg-phone", Done: h.Phones > 0},
		{Title: "Add your logo", Hint: "Callers see it on their screen, so they know it's you.",
			Action: "Add", Href: "/dashboard/business", Done: h.Line.Logo != ""},
	}
}

// nextStep is the first step not done yet, and how many are left.
func nextStep(steps []setupStep) (left int, next setupStep) {
	for _, s := range steps {
		if !s.Done {
			if left == 0 {
				next = s
			}
			left++
		}
	}
	return left, next
}

// latestWhen is the time for a call today, else its day.
func latestWhen(utc string) string {
	if d := dayLabel(utc, time.Now()); d != "Today" {
		return d
	}
	return clock(utc)
}

// firstLetter is the round account button's letter.
func firstLetter(email string) string {
	r, _ := utf8.DecodeRuneInString(email)
	return strings.ToUpper(string(r))
}
