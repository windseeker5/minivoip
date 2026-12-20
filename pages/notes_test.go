package pages

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/a-h/templ"

	"minivoip/store"
)

func TestNoteSaysWhatItMissed(t *testing.T) {
	for missed, want := range map[int64]string{0: "", 4: "", 5: "About 1 minute wasn't recorded", 300: "About 5 minutes wasn't recorded"} {
		got := noteMissed(store.Note{Status: store.NoteDone, Missed: missed})
		if want == "" && got != "" || want != "" && !strings.HasPrefix(got, want) {
			t.Errorf("%d: %q", missed, got)
		}
	}
	if got := noteMissed(store.Note{Status: store.NoteWaiting, Missed: 300}); got != "" {
		t.Errorf("still being written: %q", got)
	}
	n := store.Note{ID: 1, Kind: store.NoteCall, Status: store.NoteDone, Missed: 120, Written: store.Written{Summary: "Ok"}}
	if !strings.Contains(render(t, NotePage(NoteView{Note: n})), "data-note-missed") {
		t.Error("the note doesn't say what it missed")
	}
}

func TestNoteKinds(t *testing.T) {
	for want, n := range map[string]store.Note{
		"Call you answered":            {Kind: store.NoteCall},
		"Voice message":                {Kind: store.NoteVoicemail},
		"Meeting":                      {Kind: store.NoteRoom},
		"Meeting with Ana":             {Kind: store.NoteRoom, People: []string{"Ana"}},
		"Meeting with Ana, Bo and Luc": {Kind: store.NoteRoom, People: []string{"Ana", "Bo", "Luc"}},
	} {
		if got := noteTitle(n); got != want {
			t.Errorf("%q, want %q", got, want)
		}
	}
	page := render(t, NotePage(NoteView{Note: store.Note{ID: 1, Kind: store.NoteRoom, Status: store.NoteDone, People: []string{"<b>Eve</b>"}, Written: store.Written{Summary: "Ok"}}}))
	if strings.Contains(page, "<b>Eve") || !strings.Contains(page, "&lt;b&gt;Eve") {
		t.Error("a guest's name isn't plain text")
	}
}

func TestSpeakerNames(t *testing.T) {
	marc := store.Note{Kind: store.NoteCall, Written: store.Written{Caller: "Marc, Studio Boréal"}}
	for _, c := range []struct {
		note        store.Note
		speaker     string
		want, paper string
	}{
		{store.Note{Kind: store.NoteCall}, store.SpeakerOwner, "You", "Joe's B&B"},
		{store.Note{Kind: store.NoteCall}, store.SpeakerCaller, "Caller", "Appelant"},
		{marc, store.SpeakerCaller, "Marc", "Marc"},
		{store.Note{Kind: store.NoteVoicemail}, "speaker_0", "Caller", "Appelant"},
		{store.Note{Kind: store.NoteRoom}, "speaker_1", "Person 2", "Personne 2"},
		{store.Note{Kind: store.NoteRoom}, "", "Someone", "Quelqu'un"},
	} {
		if got := speakerName(c.note, c.speaker); got != c.want {
			t.Errorf("%s %q: %q", c.note.Kind, c.speaker, got)
		}
		if got := paperSpeaker(c.note, c.speaker, "Joe's B&B"); got != c.paper {
			t.Errorf("on paper, %s %q: %q", c.note.Kind, c.speaker, got)
		}
	}
}

// The dashboard stays in English; the clean page is whole in the note's language.
func TestPaperFollowsTheNotesLanguage(t *testing.T) {
	n := sampleNote()
	page := render(t, NotePage(NoteView{Line: sampleCallLine(), Note: n}))
	for _, want := range []string{"Next actions", "What was decided", "What you talked about", "Transcript", "Delete this note", "Call you answered"} {
		if !strings.Contains(page, want) {
			t.Errorf("the note's page: missing %q", want)
		}
	}
	all := store.Parts{Summary: true, Actions: true, Transcript: true}
	french := render(t, NotePaper(Paper{Line: sampleCallLine(), Note: n, Parts: all}))
	for _, want := range []string{`<html lang="fr"`, "Ce qui a été décidé", "Prochaines actions", "Transcription", "19 décembre 2026, 10 h 34", "58 minutes", "5 janvier", "8 janvier, 10 h", "Enregistrer en PDF", "noindex"} {
		if !strings.Contains(french, want) {
			t.Errorf("on paper: missing %q", want)
		}
	}
	for _, gone := range []string{"Next actions", "What was decided", "Dec 19", "/dashboard"} {
		if strings.Contains(french, gone) {
			t.Errorf("on paper: says %q", gone)
		}
	}
	n.Language = store.English
	english := render(t, NotePaper(Paper{Line: sampleCallLine(), Note: n, Parts: all}))
	for _, want := range []string{`<html lang="en"`, "What was decided", "December 19, 2026, 10:34 AM", "January 8, 10 AM", "Save as PDF"} {
		if want == "January 8, 10 AM" {
			want = "January 8, 10:00 AM"
		}
		if !strings.Contains(english, want) {
			t.Errorf("in English: missing %q", want)
		}
	}
}

// A private link shows the parts chosen, and nothing of the others.
func TestPaperShowsOnlyItsParts(t *testing.T) {
	n := sampleNote()
	for part, p := range map[string]store.Parts{"summary": {Summary: true}, "actions": {Actions: true}, "transcript": {Transcript: true}} {
		page := render(t, NotePaper(Paper{Line: sampleCallLine(), Note: n, Parts: p}))
		for name, words := range map[string]string{"summary": n.Summary[:40], "decisions": n.Decisions[0].Text[:10], "actions": n.Actions[0].Text, "transcript": n.Transcript[0].Text} {
			words = strings.ReplaceAll(words, "'", "&#39;")
			want := name == part || name == "decisions" && part == "summary"
			if strings.Contains(page, words) != want {
				t.Errorf("only %s: shows %s is %v", part, name, !want)
			}
		}
	}
}

func TestDue(t *testing.T) {
	now := time.Date(2026, 12, 19, 15, 0, 0, 0, time.Local)
	for d, want := range map[string]string{"": "", "2026-12-19": "Today", "2026-12-20T10:00": "Tomorrow, 10 AM", "2027-01-08T14:30": "Jan 8, 2:30 PM",
		"2026-12-18": "Was due Dec 18", "2027-11-02": "Nov 2, 2027"} {
		if got := due(store.Action{Due: d}, now); got != want {
			t.Errorf("%q: %q, want %q", d, got, want)
		}
	}
	if got := due(store.Action{Due: "2026-12-18", Done: true}, now); got != "Dec 18" {
		t.Errorf("done: %q", got)
	}
}

// What has a date comes first, and a tick still finds its action.
func TestTodosKeepTheirPlace(t *testing.T) {
	n := store.Note{Written: store.Written{Actions: []store.Action{{Text: "a"}, {Text: "b", Due: "2027-01-08T10:00"}, {Text: "c", Due: "2027-01-05"}}}}
	list := todos(n)
	if list[0].Text != "c" || list[0].Place != 2 || list[1].Text != "b" || list[2].Text != "a" || list[2].Place != 0 {
		t.Fatalf("%+v", list)
	}
}

func TestFiguresStayTogether(t *testing.T) {
	for in, want := range map[string]string{"Payer 1 200 $ le 12 janvier": "Payer 1\u00a0200\u00a0$ le 12 janvier", "48 h avant": "48\u00a0h avant", "12 heures, 3 chambres": "12 heures, 3 chambres", "29 $": "29\u00a0$"} {
		if got := together(in); got != want {
			t.Errorf("%q: %q", in, got)
		}
	}
}

func TestTalks(t *testing.T) {
	line := func(who string, at float64) store.NoteLine { return store.NoteLine{Speaker: who, Start: at, Text: "x"} }
	n := store.Note{Written: store.Written{Topics: []store.Topic{{Start: 0, Title: "A"}, {Start: 60, Title: "B"}, {Start: 61, Title: "C"}}},
		Transcript: []store.NoteLine{line("owner", 0), line("owner", 5), line("caller", 59.8), line("owner", 70)}}
	got := talks(n)
	if len(got) != 3 || len(got[0].Said) != 1 || got[0].Said[0].Text != "x x" || len(got[1].Said) != 1 || len(got[2].Said) != 1 {
		t.Fatalf("%+v", got)
	}
	// Nothing said is lost, whatever the topics' times.
	n.Topics = []store.Topic{{Start: 65, Title: "Late"}}
	if got = talks(n); len(got) != 1 || len(got[0].Said) != 3 {
		t.Fatalf("a late first topic: %+v", got)
	}
	// A long one without topics comes in parts of ten minutes.
	n.Topics, n.Transcript = nil, []store.NoteLine{line("owner", 0), line("owner", 700), line("owner", 1300)}
	if got = talks(n); len(got) != 3 || got[1].Title != "10:00 to 20:00" || len(got[1].Said) != 1 {
		t.Fatalf("ten minutes: %+v", got)
	}
	n.Transcript = n.Transcript[:2]
	if got = talks(n); len(got) != 1 || got[0].Title != "" {
		t.Fatalf("a short one: %+v", got)
	}
}

func TestCallsSearchAndFilters(t *testing.T) {
	d := sampleCalls()
	for _, c := range []struct {
		show, q string
		titles  []string
	}{
		{"", "", nil},
		{ShowMessages, "", []string{"Sophie Tremblay veut la chambre 2 en février"}},
		{ShowMissed, "", []string{"Missed call"}},
		{"", "BOREAL", []string{"Nouveau site web avec Marc, Studio Boréal"}},
		{"", "fevrier sophie", []string{"Sophie Tremblay veut la chambre 2 en février"}},
		{"", "december 17", []string{"Paniers-cadeaux des Fêtes avec Ana et Luc"}},
		{"", "ana", []string{"Paniers-cadeaux des Fêtes avec Ana et Luc"}},
		{"", "commission", []string{"Nouveau site web avec Marc, Studio Boréal"}},
		{ShowMessages, "commission", []string{}},
		{"", "zzz", []string{}},
	} {
		d.Show, d.Query = c.show, c.q
		rows, _ := d.Rows()
		if c.titles == nil {
			if len(rows) != len(d.All) {
				t.Errorf("all: %d of %d", len(rows), len(d.All))
			}
			continue
		}
		var got []string
		for _, r := range rows {
			got = append(got, r.Title)
		}
		if strings.Join(got, "|") != strings.Join(c.titles, "|") {
			t.Errorf("%q %q: %q", c.show, c.q, got)
		}
	}
	d.Show, d.Query = "", "commission"
	if rows, _ := d.Rows(); !strings.Contains(rows[0].Line, "sans commission") || !strings.HasSuffix(rowHref(rows[0]), "?q=commission&view=transcript") {
		t.Errorf("words from the transcript: %+v", rows[0])
	}
	if d.NewCount() != 1 || d.ToDoCount() != 2 {
		t.Errorf("counts: %d new, %d to do", d.NewCount(), d.ToDoCount())
	}
}

func TestCallsShowsAHundredFirst(t *testing.T) {
	var d CallsTab
	for range 150 {
		d.All = append(d.All, store.HistoryEntry{Outcome: "missed", At: "2026-12-19 12:00:00"})
	}
	if rows, older := d.Rows(); len(rows) != rowsShown || older != 50 {
		t.Errorf("%d rows, %d older", len(rows), older)
	}
	d.More = true
	if rows, older := d.Rows(); len(rows) != 150 || older != 0 {
		t.Errorf("%d rows, %d older", len(rows), older)
	}
}

// The note of a call always opens, so it can always be deleted; a missed call says
// nothing about a message, which may have been there and gone.
func TestRowsSayOnlyWhatsTrue(t *testing.T) {
	skipped := store.Note{ID: 8, Kind: store.NoteCall, Status: store.NoteSkipped, Reason: store.NoteSwitchedOff}
	if r := rowOf(store.HistoryEntry{Outcome: "answered", Note: &skipped}); rowHref(r) == "" {
		t.Error("a skipped note can't be opened")
	}
	for _, option := range []string{"", "Opening hours"} {
		if r := rowOf(store.HistoryEntry{Outcome: "missed", Option: option}); strings.Contains(r.Line, "message") {
			t.Errorf("a missed call says %q", r.Line)
		}
	}
	gone := store.Note{ID: 9, Kind: store.NoteVoicemail, Status: store.NoteDone}
	if shows(ShowMissed, store.HistoryEntry{Outcome: "missed", Note: &gone}) {
		t.Error("a call with a message counts as missed")
	}
}

func TestWriteAgain(t *testing.T) {
	n := sampleNote()
	n.Title = ""
	v := NoteView{Note: n, TakeNotes: true}
	if page := render(t, NotePage(v)); !strings.Contains(page, "data-rewrite") || !strings.Contains(page, "start over, not ticked") {
		t.Error("an old note can't be written again, or doesn't say what is lost")
	}
	v.TakeNotes = false
	if page := render(t, NotePage(v)); strings.Contains(page, "data-rewrite") || !strings.Contains(page, "turn notes on") {
		t.Error("with notes off, it doesn't say why")
	}
	v.TakeNotes, v.Note.Status, v.Note.Reason, v.Note.Summary = true, store.NoteFailed, store.NoteSummarize, ""
	if page := render(t, NotePage(v)); !strings.Contains(page, "Try again") || !strings.Contains(page, "summarize") {
		t.Error("a failed summary can't be tried again")
	}
	v.Note.Rewritten = true
	if page := render(t, NotePage(v)); strings.Contains(page, "data-rewrite") {
		t.Error("it can be tried twice")
	}
}

// Home lists new messages, then what's due soonest, then the next setup step.
func TestToday(t *testing.T) {
	h := sampleHome()
	var kinds []string
	for _, i := range h.today() {
		kinds = append(kinds, i.Kind)
	}
	if strings.Join(kinds, " ") != "message todo todo setup" {
		t.Fatalf("%v", kinds)
	}
	if first := h.today()[1]; !strings.HasPrefix(first.Title, "12 things to do, the first Jan 5") || !strings.HasPrefix(first.Hint, "Nouveau site") {
		t.Errorf("%+v", first)
	}
	h.Calls, h.Phones, h.Line.Logo = nil, 1, "logo.png"
	if page := render(t, Dashboard(h)); !strings.Contains(page, "data-today-empty") {
		t.Error("an empty day doesn't say so")
	}
}

// On Basic: calls and messages, what Premium adds, no notes and nothing to do.
func TestCallsOnBasic(t *testing.T) {
	d := sampleCalls()
	d.Premium, d.Kept = false, 2
	for i := range d.All {
		d.All[i].Note = nil
	}
	page := render(t, Calls(d))
	for _, want := range []string{"data-notes-locked", "data-premium-tag", "Your 2 saved notes", "data-play", "Voice message"} {
		if !strings.Contains(page, want) {
			t.Errorf("missing %q", want)
		}
	}
	for _, gone := range []string{"data-notes-switch", notesPath, "To do"} {
		if strings.Contains(page, gone) {
			t.Errorf("shows %q", gone)
		}
	}
}

// sampleNote is a made-up hour-long call, with everything a note can have.
func sampleNote() store.Note {
	n := store.Note{ID: 4, Kind: store.NoteCall, Status: store.NoteDone, Language: "fr", Seconds: 3471, CallID: "c4", CreatedAt: sampleAt(19, 10, 34),
		Written: store.Written{
			Title:   "Nouveau site web avec Marc, Studio Boréal",
			Caller:  "Marc, Studio Boréal",
			Summary: "Marc a présenté le nouveau site à l'écran. Joe est content du résultat. L'outil de réservation, les prix d'été et le lancement du 12 janvier sont décidés.",
			Decisions: []store.Decision{
				{About: "Réservations", Text: "Outil à 29 $ par mois, annulation gratuite jusqu'à 48 h avant"},
				{About: "Prix d'été", Text: "145 $ en semaine, 165 $ la fin de semaine, déjeuner inclus"},
				{About: "Chiens", Text: "Un petit chien par chambre, 20 $ par séjour"},
				{About: "Budget", Text: "2 400 $, la moitié déjà payée, le reste au lancement"},
				{About: "Lancement", Text: "Le 12 janvier"},
			},
			Topics: []store.Topic{{Start: 0, Title: "Page d'accueil"}, {Start: 520, Title: "Outil de réservation"}, {Start: 1040, Title: "Prix et règles"},
				{Start: 1565, Title: "Photos de la chambre 3"}, {Start: 1910, Title: "Formulaire de contact"}, {Start: 2415, Title: "Lancement et budget"}, {Start: 2970, Title: "Nom de domaine"}},
			Actions: []store.Action{
				{Text: "Raccourcir le texte de la page d'accueil"}, {Text: "Confirmer l'outil de réservation à 29 $ par mois", Done: true},
				{Text: "Envoyer les prix d'été par écrit"}, {Text: "Écrire la règle pour les chiens"}, {Text: "Appeler la photographe de Magog pour la chambre 3"},
				{Text: "Demander le code de transfert du nom de domaine"}, {Text: "Envoyer tous les textes et toutes les photos à Marc", Due: "2027-01-05"},
				{Text: "Vérifier les messages tombés dans les indésirables"}, {Text: "Préparer le deuxième paiement de 1 200 $", Due: "2027-01-12"},
				{Text: "Regarder la vidéo de Marc pour modifier les prix"}, {Text: "Faire la liste des pages à traduire en anglais"},
				{Text: "Vérifier le site sur téléphone une fois le menu corrigé"}, {Text: "Appeler Marc pour la dernière vérification", Due: "2027-01-08T10:00"},
			},
		}}
	talk := []struct{ who, text string }{
		{"caller", "Bonjour Joe, est-ce que tu vois mon écran?"}, {"owner", "Oui, je le vois."}, {"caller", "Parfait."}, {"caller", "Donc là, on est sur la page d'accueil."},
		{"owner", "OK."}, {"owner", "J'aime beaucoup la photo du lac."}, {"caller", "Oui, elle est vraiment belle."}, {"owner", "Mais le texte, je le trouve un peu long."},
		{"caller", "On peut couper la moitié, sans problème."}, {"owner", "Pis le bouton pour réserver, faudrait le voir tout de suite."}, {"caller", "Bonne idée."},
		{"caller", "Pour les réservations, j'ai regardé trois outils. Celui-là se synchronise avec ton calendrier actuel."}, {"owner", "Combien par mois?"},
		{"caller", "29 $ par mois, sans commission sur les réservations."}, {"owner", "OK, c'est correct."}, {"owner", "Mais je veux garder l'annulation gratuite jusqu'à 48 heures avant."},
		{"caller", "Oui, ça se règle ici."},
	}
	for i := range 993 {
		l := talk[i%len(talk)]
		n.Transcript = append(n.Transcript, store.NoteLine{Speaker: l.who, Start: float64(i) * 3.49, Text: l.text})
	}
	return n
}

// sampleAt is a local time in December 2026, as the database keeps it.
func sampleAt(day, h, m int) string {
	return time.Date(2026, 12, day, h, m, 0, 0, time.Local).UTC().Format(time.DateTime)
}

// sampleCalls is a made-up week: a call, a missed one, a message, a meeting.
func sampleCalls() CallsTab {
	call := sampleNote()
	message := store.Note{ID: 3, Kind: store.NoteVoicemail, Status: store.NoteDone, Language: "fr", Seconds: 42, VoicemailID: 7, CreatedAt: sampleAt(18, 16, 12),
		Written: store.Written{Title: "Sophie Tremblay veut la chambre 2 en février", Caller: "Sophie Tremblay",
			Summary: "Du 12 au 14 février, pour deux personnes. Préfère être rappelée en soirée.", Actions: []store.Action{{Text: "Rappeler Sophie Tremblay en soirée"}}},
		Transcript: []store.NoteLine{{Speaker: "speaker_0", Start: 1, Text: "Bonjour, ici Sophie Tremblay. J'aimerais la chambre 2 du 12 au 14 février."}}}
	meeting := store.Note{ID: 2, Kind: store.NoteRoom, Status: store.NoteDone, Language: "fr", Seconds: 1520, People: []string{"Ana", "Luc"}, CreatedAt: sampleAt(17, 14, 0),
		Written: store.Written{Title: "Paniers-cadeaux des Fêtes avec Ana et Luc", Summary: "Vingt paniers à 45 $, prêts le 18 décembre, livrés au gîte.",
			Actions: []store.Action{{Text: "Commander les rubans", Done: true}}},
		Transcript: []store.NoteLine{{Speaker: "speaker_0", Start: 1, Text: "On commence?"}, {Speaker: "speaker_1", Start: 4, Text: "Oui."}}}
	silent := store.Note{ID: 5, Kind: store.NoteCall, Status: store.NoteSkipped, Reason: store.NoteSilent, Language: "fr", Seconds: 8, CreatedAt: sampleAt(16, 9, 2)}
	return CallsTab{Email: "joe@example.com", Premium: true, TakeNotes: true, Seconds: 5479, Language: "fr", All: []store.HistoryEntry{
		{CallID: "c4", Outcome: "answered", At: call.CreatedAt, TalkSeconds: 3471, Note: &call},
		{CallID: "c3", Outcome: "missed", Option: "Opening hours", At: sampleAt(19, 9, 12)},
		{CallID: "c2", Outcome: "missed", Option: "Book a room", At: message.CreatedAt, Note: &message,
			Voicemail: &store.Voicemail{ID: 7, CallID: "c2", DurationMS: 42000, ContentType: "audio/webm", NoteID: 3, CreatedAt: message.CreatedAt}},
		{At: meeting.CreatedAt, Note: &meeting},
		{CallID: "c1", Outcome: "answered", Option: "Talk to Joe", At: silent.CreatedAt, TalkSeconds: 8, Note: &silent},
	}}
}

func sampleHome() HomeTab {
	d := sampleCalls()
	l := sampleCallLine()
	l.Name, l.Business, l.Premium = "joesbnb", "Joe's B&B", true
	return HomeTab{Email: d.Email, Line: l, Host: "https://voip.example.com", Here: true, Phones: 2, Calls: d.All}
}

// With MINIVOIP_PREVIEW=<dir>, writes the dashboard's pages there for a browser check
// without the server (tests/e2e/dash.mjs).
func TestDashPreview(t *testing.T) {
	dir := os.Getenv("MINIVOIP_PREVIEW")
	if dir == "" {
		t.Skip("set MINIVOIP_PREVIEW to write preview files")
	}
	home := sampleHome()
	l := home.Line
	calls, n := sampleCalls(), sampleNote()
	message, old := *calls.All[2].Note, n
	old.Written = store.Written{Summary: strings.Repeat(n.Summary+"\n", 4), Actions: n.Actions[:3]}
	busy := store.Note{ID: 9, Kind: store.NoteCall, Status: store.NoteWorking, CreatedAt: n.CreatedAt, Language: "fr"}
	with := func(change func(*CallsTab)) CallsTab {
		d := sampleCalls()
		change(&d)
		return d
	}
	shown := NoteView{Email: home.Email, Line: l, Note: n, TakeNotes: true}
	words := shown
	words.Transcript = true
	found := words
	found.Query = "commission"
	empty := home
	empty.Calls, empty.Phones = nil, 0
	basic := with(func(d *CallsTab) { d.Premium = false })
	for i := range basic.All {
		basic.All[i].Note = nil
	}

	all := store.Parts{Summary: true, Actions: true, Transcript: true}
	ctx := WithViewer(t.Context(), Viewer{NewMessages: func() int { return 1 }, Premium: func() bool { return true }, Business: func() string { return "Joe's B&B" }, Host: "https://voip.example.com", AppVersion: func() string { return "0.6" }})
	files := map[string]templ.Component{
		"home.html":             Dashboard(home),
		"home-empty.html":       Dashboard(empty),
		"calls.html":            Calls(calls),
		"calls-messages.html":   Calls(with(func(d *CallsTab) { d.Show = ShowMessages })),
		"calls-missed.html":     Calls(with(func(d *CallsTab) { d.Show = ShowMissed })),
		"calls-todo.html":       Calls(with(func(d *CallsTab) { d.Show = ShowToDo })),
		"calls-commission.html": Calls(with(func(d *CallsTab) { d.Query = "commission" })),
		"calls-zzz.html":        Calls(with(func(d *CallsTab) { d.Query = "zzz" })),
		"calls-empty.html":      Calls(with(func(d *CallsTab) { d.All = nil })),
		"calls-undo.html":       Calls(with(func(d *CallsTab) { d.Deleted, d.DeletedWhat = "/dashboard/notes/4/restore", "Note" })),
		"calls-basic.html":      Calls(basic),
		"note.html":             NotePage(shown),
		"note-words.html":       NotePage(words),
		"note-find.html":        NotePage(found),
		"note-old.html":         NotePage(NoteView{Email: home.Email, Line: l, Note: old, TakeNotes: true}),
		"note-busy.html":        NotePage(NoteView{Email: home.Email, Line: l, Note: busy}),
		"note-message.html":     NotePage(NoteView{Email: home.Email, Line: l, Note: message, Voicemail: calls.All[2].Voicemail}),
		"paper.html":            NotePaper(Paper{Line: l, Note: n, Parts: store.Parts{Summary: true, Actions: true}, Owner: true}),
		"shared.html":           NotePaper(Paper{Line: l, Note: n, Parts: all}),
		"over.html":             LinkOver(),
		"menu.html":             MenuEditor(home.Email, l),
		"business.html":         Business(home.Email, l, "https://voip.example.com/call/joesbnb", "Premium", ""),
	}
	for name, page := range files {
		var b strings.Builder
		if err := page.Render(ctx, &b); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), []byte(b.String()), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
