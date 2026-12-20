package web

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"

	"minivoip/pages"
	"minivoip/store"
)

// onPremium says whether the account has Premium right now.
func (s *Server) onPremium(u store.User) bool {
	b, err := s.Store.Billing(u.AccountID)
	return err == nil && b.Plan == store.Premium
}

// maxSearch is the longest search: every word is looked for in a year of calls.
const maxSearch = 80

// callsPage is the Calls tab: the history, the messages, and on Premium the meetings
// and everyone's notes. calls.js asks for it again as the owner searches.
func (s *Server) callsPage(w http.ResponseWriter, r *http.Request, u store.User) {
	q := r.URL.Query()
	d := pages.CallsTab{Email: u.Email, Show: q.Get("show"), Query: q.Get("q"), More: q.Get("more") == "1", Premium: s.onPremium(u)}
	if words := []rune(d.Query); len(words) > maxSearch {
		d.Query = string(words[:maxSearch])
	}
	switch d.Show {
	case pages.ShowMessages, pages.ShowMissed, pages.ShowToDo:
	default:
		d.Show = pages.ShowAll
	}
	var err error
	if d.All, err = s.Store.Calls(u.AccountID, d.Premium, d.Premium && d.Query != ""); err != nil {
		serverError(w, r, err)
		return
	}
	if d.Premium {
		if d.Seconds, err = s.Store.NoteSecondsThisMonth(u.AccountID); err == nil {
			if d.Language, err = s.Store.Language(u.AccountID); err == nil {
				d.TakeNotes, err = s.Store.TakeNotes(u.AccountID)
			}
		}
	} else {
		var kept []store.Note
		kept, err = s.Store.Notes(u.AccountID)
		d.Kept = len(kept)
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	// What was just deleted can come back.
	if id, _ := strconv.ParseInt(q.Get("id"), 10, 64); id > 0 {
		switch q.Get("deleted") {
		case "note":
			d.Deleted, d.DeletedWhat = "/dashboard/notes/"+q.Get("id")+"/restore", "Note"
		case "message":
			d.Deleted, d.DeletedWhat = "/voicemail/"+q.Get("id")+"/restore", "Message"
		}
	}
	render(w, r, pages.Calls(d))
}

// moved leads an address from before the Calls tab to where its page is now.
func moved(to string) func(http.ResponseWriter, *http.Request, store.User) {
	return func(w http.ResponseWriter, r *http.Request, u store.User) {
		http.Redirect(w, r, to, http.StatusSeeOther)
	}
}

// deletedURL is the Calls tab with Undo for what was just deleted.
func deletedURL(what string, id int64) string {
	return "/dashboard/calls?" + url.Values{"deleted": {what}, "id": {strconv.FormatInt(id, 10)}}.Encode()
}

// failed answers an error as the page it came from should show it.
func failed(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, store.ErrNotFound) {
		http.NotFound(w, r)
		return
	}
	serverError(w, r, err)
}

// premiumNote is for what only Premium can do with a note.
func (s *Server) premiumNote(next func(http.ResponseWriter, *http.Request, store.User)) http.Handler {
	return s.auth(func(w http.ResponseWriter, r *http.Request, u store.User) {
		if !s.onPremium(u) {
			http.NotFound(w, r)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxFormBody)
		next(w, r, u)
	})
}

// notePage is one note, for its own account.
func (s *Server) notePage(w http.ResponseWriter, r *http.Request, u store.User) {
	n, err := s.Store.NoteByID(u.AccountID, pathID(r))
	if err != nil {
		failed(w, r, err)
		return
	}
	v := pages.NoteView{Email: u.Email, Note: n, Transcript: r.URL.Query().Get("view") == "transcript"}
	if words := []rune(r.URL.Query().Get("q")); len(words) <= maxSearch {
		v.Query = string(words)
	}
	if v.Line, err = s.Store.LineForAccount(u.AccountID); err != nil {
		serverError(w, r, err)
		return
	}
	if v.TakeNotes, err = s.Store.TakeNotes(u.AccountID); err != nil {
		serverError(w, r, err)
		return
	}
	if v.Shares, err = s.Store.Shares(u.AccountID, n.ID); err != nil {
		serverError(w, r, err)
		return
	}
	if n.VoicemailID != 0 {
		list, err := s.Store.Voicemails(u.AccountID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		for _, m := range list {
			if m.ID == n.VoicemailID {
				v.Voicemail = &m
			}
		}
	}
	render(w, r, pages.NotePage(v))
}

// noteDelete works on any plan: what's said about someone can always go.
func (s *Server) noteDelete(w http.ResponseWriter, r *http.Request, u store.User) {
	id := pathID(r)
	undo, err := s.Store.DeleteNote(u.AccountID, id)
	if err != nil {
		failed(w, r, err)
		return
	}
	if !undo {
		http.Redirect(w, r, "/dashboard/calls", http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, deletedURL("note", id), http.StatusSeeOther)
}

// noteRestore is Undo. Too late, or pressed twice, it just shows the calls.
func (s *Server) noteRestore(w http.ResponseWriter, r *http.Request, u store.User) {
	id := pathID(r)
	err := s.Store.RestoreNote(u.AccountID, id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		serverError(w, r, err)
		return
	}
	http.Redirect(w, r, "/dashboard/calls", http.StatusSeeOther)
}

// noteRewrite writes a note from before they had titles again.
func (s *Server) noteRewrite(w http.ResponseWriter, r *http.Request, u store.User) {
	id := pathID(r)
	err := s.Store.RewriteNote(u.AccountID, id)
	if err != nil && !errors.Is(err, store.ErrCantRewrite) && !errors.Is(err, store.ErrNotesOff) {
		failed(w, r, err)
		return
	}
	if err == nil && s.OnNote != nil {
		s.OnNote()
	}
	http.Redirect(w, r, "/dashboard/notes/"+strconv.FormatInt(id, 10), http.StatusSeeOther)
}

// noteTick marks a next action done, or not.
func (s *Server) noteTick(w http.ResponseWriter, r *http.Request, u store.User) {
	action, err := strconv.Atoi(r.FormValue("action"))
	if err != nil {
		http.Error(w, "Which action?", http.StatusBadRequest)
		return
	}
	if err := s.Store.TickAction(u.AccountID, pathID(r), action, r.FormValue("text"), r.FormValue("done") == "1"); err != nil {
		failed(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// parts reads what of a note to share.
func parts(r *http.Request) store.Parts {
	return store.Parts{Summary: r.FormValue("summary") == "1", Actions: r.FormValue("actions") == "1", Transcript: r.FormValue("transcript") == "1"}
}

// noteShare makes a private link to the parts the owner ticked.
func (s *Server) noteShare(w http.ResponseWriter, r *http.Request, u store.User) {
	p := parts(r)
	if !p.Any() {
		http.Error(w, "Choose what to share first.", http.StatusBadRequest)
		return
	}
	h, err := s.Store.ShareNote(u.AccountID, pathID(r), p)
	if err != nil {
		failed(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"url": baseURL(r) + "/n/" + h.Token, "until": h.Expires().Format("Jan 2")})
}

// noteUnshare turns off all of a note's links.
func (s *Server) noteUnshare(w http.ResponseWriter, r *http.Request, u store.User) {
	if err := s.Store.StopShares(u.AccountID, pathID(r)); err != nil {
		serverError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// notePaper is the owner's clean page, to save as a PDF.
func (s *Server) notePaper(w http.ResponseWriter, r *http.Request, u store.User) {
	n, err := s.Store.NoteByID(u.AccountID, pathID(r))
	if err != nil {
		failed(w, r, err)
		return
	}
	l, err := s.Store.LineForAccount(u.AccountID)
	if err != nil {
		serverError(w, r, err)
		return
	}
	p := parts(r)
	if !p.Any() {
		p = store.Parts{Summary: true, Actions: true}
	}
	render(w, r, pages.NotePaper(pages.Paper{Line: l, Note: n, Parts: p, Owner: true}))
}

// sharedNote is a private link, open to whoever has it: only the parts its owner
// chose. It isn't kept by browsers or search engines, and its address, which is the
// key, isn't passed on to other sites.
func (s *Server) sharedNote(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	if s.lookupFull(r) {
		http.Error(w, "Too many tries. Please wait a few minutes.", http.StatusTooManyRequests)
		return
	}
	n, h, err := s.Store.SharedNote(r.PathValue("token"))
	var p pages.Paper
	if err == nil {
		p = pages.Paper{Note: n, Parts: h.Parts}
		p.Line, err = s.Store.LineForAccount(n.AccountID)
	}
	if errors.Is(err, store.ErrNotFound) {
		w.WriteHeader(http.StatusNotFound)
		render(w, r, pages.LinkOver())
		return
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	render(w, r, pages.NotePaper(p))
}

// notesSwitch is the "Take notes" switch: a ticked box sends on, an unticked one
// sends nothing.
func (s *Server) notesSwitch(w http.ResponseWriter, r *http.Request, u store.User) {
	if err := s.Store.SetTakeNotes(u.AccountID, r.FormValue("on") == "1"); err != nil {
		serverError(w, r, err)
		return
	}
	http.Redirect(w, r, "/dashboard/calls", http.StatusSeeOther)
}
