package web

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"minivoip/lines"
	"minivoip/pages"
	"minivoip/store"
)

// baseURL is this site's address as the visitor sees it, for call links.
func baseURL(r *http.Request) string {
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (s *Server) dashboard(w http.ResponseWriter, r *http.Request, u store.User) {
	l, err := s.Store.LineForAccount(u.AccountID)
	if errors.Is(err, store.ErrNotFound) {
		render(w, r, pages.NewLine(u.Email, pages.LineForm{Host: r.Host}))
		return
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	history, err := s.Store.Calls(u.AccountID, s.onPremium(u), false)
	if err != nil {
		serverError(w, r, err)
		return
	}
	render(w, r, pages.Dashboard(pages.HomeTab{
		Email:  u.Email,
		Line:   l,
		Host:   baseURL(r),
		Here:   s.here(l),
		Phones: s.Store.DeviceCount(u.AccountID),
		Calls:  history,
	}))
}

// businessPage is the Business tab: the logo, the name and the plan.
func (s *Server) businessPage(w http.ResponseWriter, r *http.Request, u store.User) {
	l, err := s.Store.LineForAccount(u.AccountID)
	if errors.Is(err, store.ErrNotFound) {
		http.Redirect(w, r, "/dashboard", http.StatusSeeOther)
		return
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	render(w, r, pages.Business(u.Email, l, baseURL(r)+"/call/"+l.Name, s.planText(u.AccountID), r.URL.Query().Get("note")))
}

func (s *Server) createLine(w http.ResponseWriter, r *http.Request, u store.User) {
	// One line per account: the account already has its line.
	if _, err := s.Store.LineForAccount(u.AccountID); err == nil {
		http.Redirect(w, r, "/dashboard", http.StatusSeeOther)
		return
	}
	// A logo comes with the form; one too big to read is a bad logo.
	r.Body = http.MaxBytesReader(w, r.Body, store.MaxLogoBytes+1<<20)
	var tooBig *http.MaxBytesError
	if err := r.ParseMultipartForm(1 << 20); errors.As(err, &tooBig) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		render(w, r, pages.NewLine(u.Email, pages.LineForm{Host: r.Host, Error: store.ErrBadLogo.Error() + " Or skip it: you can add it later."}))
		return
	}
	f := pages.LineForm{
		Name:     strings.ToLower(strings.TrimSpace(r.FormValue("name"))),
		Business: strings.TrimSpace(r.FormValue("business")),
		Host:     r.Host,
	}
	custom := f.Name != ""
	if !custom {
		f.Name = lines.Suggest(f.Business)
	}
	logo, logoErr := logoFile(r)
	if f.Business == "" {
		f.Error = "Write your business name."
	} else if len(f.Business) > maxBusiness {
		f.Error = tooLongBusiness
	} else if f.Name == s.CallLine && !u.IsAdmin {
		f.Error = "That name is reserved. Pick another one."
		f.Custom = true
	} else if logoErr != nil {
		f.Error = store.ErrBadLogo.Error() + " Or skip it: you can add it later."
		f.Custom = custom
	} else if err := lines.CheckName(f.Name); err != nil {
		f.Error = err.Error()
		f.Custom = true
	} else {
		err := s.Store.CreateLine(u.AccountID, f.Name, f.Business)
		// A suggested link that's taken gets a number: joes-bandb-2.
		for i := 2; !custom && errors.Is(err, store.ErrNameTaken) && i < 10; i++ {
			err = s.Store.CreateLine(u.AccountID, fmt.Sprintf("%s-%d", f.Name, i), f.Business)
		}
		switch {
		case errors.Is(err, store.ErrNameTaken):
			f.Error = "The link " + f.Name + " is already taken. Pick another one."
			f.Custom = true
		case err != nil:
			serverError(w, r, err)
			return
		default:
			if logo != nil {
				if err := s.Store.SetLogo(u.AccountID, bytes.NewReader(logo)); err != nil {
					serverError(w, r, err)
					return
				}
			}
			http.Redirect(w, r, "/dashboard/menu", http.StatusSeeOther)
			return
		}
	}
	w.WriteHeader(http.StatusUnprocessableEntity)
	render(w, r, pages.NewLine(u.Email, f))
}

func (s *Server) menuPage(w http.ResponseWriter, r *http.Request, u store.User) {
	l, err := s.Store.LineForAccount(u.AccountID)
	if errors.Is(err, store.ErrNotFound) {
		http.Redirect(w, r, "/dashboard", http.StatusSeeOther)
		return
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	render(w, r, pages.MenuEditor(u.Email, l))
}

// maxOptions keeps the spoken menu short enough to remember. The other limits
// keep one customer from making the public call page huge.
const (
	maxOptions  = 9
	maxBusiness = 100
	maxLabel    = 80
	maxSpoken   = 2000
	maxLinkURL  = 2000
	maxMenuForm = 128 << 10

	tooLongBusiness = "Use a business name of 100 characters or fewer."
)

// saveMenu saves "What callers hear" (assets/js/menu.js posts it without
// leaving the page, on the dashboard and in the phone app): nothing back when
// it's saved, otherwise what's wrong in plain words.
func (s *Server) saveMenu(w http.ResponseWriter, r *http.Request, u store.User) {
	r.Body = http.MaxBytesReader(w, r.Body, maxMenuForm)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "That's too much text. Shorten your messages.", http.StatusBadRequest)
		return
	}
	l, err := s.Store.LineForAccount(u.AccountID)
	if err != nil {
		serverError(w, r, err)
		return
	}
	l.Greeting = strings.TrimSpace(r.FormValue("greeting"))
	l.GreetingAudio = s.recording(u, r.FormValue("greeting_audio"))
	l.VoicemailText = strings.TrimSpace(r.FormValue("voicemail_text"))
	if l.VoicemailText == l.DefaultVoicemail() {
		l.VoicemailText = "" // the standard words follow the business's name
	}
	l.VoicemailAudio = s.recording(u, r.FormValue("voicemail_audio"))
	l.Options = nil
	keys, labels, actions, says, urls, audios := r.Form["key"], r.Form["label"], r.Form["action"], r.Form["say"], r.Form["url"], r.Form["say_audio"]
	for i := range keys {
		if i >= len(labels) || i >= len(actions) || i >= len(says) || i >= len(urls) || i >= len(audios) {
			break
		}
		o := lines.Option{
			Key:      strings.TrimSpace(keys[i]),
			Label:    strings.TrimSpace(labels[i]),
			Action:   lines.Action(actions[i]),
			Say:      strings.TrimSpace(says[i]),
			URL:      strings.TrimSpace(urls[i]),
			SayAudio: s.recording(u, audios[i]),
		}
		if o.Key == "" && o.Label == "" {
			continue // an empty row
		}
		if o.Action == lines.Voicemail {
			o.Say, o.SayAudio = "", "" // callers hear the voicemail greeting
		}
		l.Options = append(l.Options, o)
	}

	if msg := checkMenu(l); msg != "" {
		http.Error(w, msg, http.StatusUnprocessableEntity)
		return
	}
	if err := s.Store.SaveMenu(u.AccountID, l); err != nil {
		serverError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// saveBusiness changes the business's name. A greeting still in the starter
// words follows it, so callers never hear the old name.
func (s *Server) saveBusiness(w http.ResponseWriter, r *http.Request, u store.User) {
	r.Body = http.MaxBytesReader(w, r.Body, maxFormBody)
	l, err := s.Store.LineForAccount(u.AccountID)
	if err != nil {
		serverError(w, r, err)
		return
	}
	name := strings.TrimSpace(r.FormValue("business"))
	if name == "" || len(name) > maxBusiness {
		http.Redirect(w, r, "/dashboard/business?note=noname", http.StatusSeeOther)
		return
	}
	owner := l.Owner
	if owner == "" || owner == l.Business {
		owner = name // the owner's own name, set in the app, stays
	}
	rename(&l, name, owner)
	if err := s.Store.SaveMenu(u.AccountID, l); err != nil {
		serverError(w, r, err)
		return
	}
	http.Redirect(w, r, "/dashboard/business?note=named", http.StatusSeeOther)
}

// rename gives a line a new business name and owner's name. The starter
// welcome says the business's name, so it follows.
func rename(l *lines.Line, business, owner string) {
	if l.Greeting == lines.StarterGreeting(l.Business) {
		l.Greeting = lines.StarterGreeting(business)
	}
	l.Business, l.Owner = business, owner
}

// checkMenu returns what's wrong with a menu, in plain words, or "".
func checkMenu(l lines.Line) string {
	switch {
	case l.Greeting == "" && l.GreetingAudio == "":
		return "Write or record a welcome message."
	case len(l.Greeting) > maxSpoken || len(l.VoicemailText) > maxSpoken:
		return "Keep your messages under 2000 characters."
	case len(l.Options) == 0:
		return "Add at least one choice."
	case len(l.Options) > maxOptions:
		return "Use 9 choices or fewer: callers can't remember more."
	}
	seen := map[string]bool{}
	for _, o := range l.Options {
		switch {
		case len(o.Key) != 1 || !strings.Contains("0123456789*#", o.Key):
			return "Each choice needs one key: a number from 0 to 9, * or #."
		case seen[o.Key]:
			return "Key " + o.Key + " is used twice. Give each choice its own key."
		case o.Label == "":
			return "Give choice " + o.Key + " a name, like Bookings."
		case len(o.Label) > maxLabel:
			return "Keep the name of choice " + o.Key + " under 80 characters."
		case len(o.Say) > maxSpoken:
			return "Keep the message of choice " + o.Key + " under 2000 characters."
		case len(o.URL) > maxLinkURL:
			return "The web address of choice " + o.Key + " is too long."
		case !o.Action.Valid():
			return "Pick what choice " + o.Key + " does."
		case o.Action == lines.Play && o.Say == "" && o.SayAudio == "":
			return "Write or record the message that choice " + o.Key + " plays."
		case o.Action == lines.Link && !(strings.HasPrefix(o.URL, "https://") || strings.HasPrefix(o.URL, "http://")):
			return "Choice " + o.Key + " needs a web address starting with https://."
		}
		seen[o.Key] = true
	}
	return ""
}

// recording keeps a submitted prompt name only if it's this account's recording.
func (s *Server) recording(u store.User, name string) string {
	if s.Store.OwnsPrompt(u.AccountID, name) {
		return name
	}
	return ""
}

// uploadPrompt saves one recording from the menu editor and returns its
// name; the menu form sends the name back when it's saved.
func (s *Server) uploadPrompt(w http.ResponseWriter, r *http.Request, u store.User) {
	r.Body = http.MaxBytesReader(w, r.Body, store.MaxPromptBytes+1<<20)
	file, header, err := r.FormFile("audio")
	if err != nil {
		http.Error(w, "The recording is missing or too long.", http.StatusBadRequest)
		return
	}
	defer file.Close()
	ct := store.AudioType(header.Header.Get("Content-Type"))
	if ct == "" {
		http.Error(w, "That isn't a sound recording.", http.StatusUnsupportedMediaType)
		return
	}
	name, err := s.Store.AddPrompt(u.AccountID, ct, file)
	if errors.Is(err, store.ErrTooManyPrompts) {
		http.Error(w, "You have many recordings waiting. Save your page, then try again tomorrow.", http.StatusTooManyRequests)
		return
	}
	if err != nil {
		http.Error(w, "The recording couldn't be saved. Try a shorter one.", http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	fmt.Fprintf(w, `{"name":%q}`, name)
}

// prompt serves a recorded prompt to callers' browsers.
func (s *Server) prompt(w http.ResponseWriter, r *http.Request) {
	path := s.Store.PromptPath(r.PathValue("name"))
	if path == "" {
		http.NotFound(w, r)
		return
	}
	sandboxed(w)
	w.Header().Set("Content-Type", store.PromptType(r.PathValue("name")))
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(w, r, path)
}

func (s *Server) callPage(w http.ResponseWriter, r *http.Request) {
	if s.lookupFull(r) {
		http.Error(w, "Too many requests. Please try again in a few minutes.", http.StatusTooManyRequests)
		return
	}
	l, err := s.Store.LineByName(r.PathValue("line"))
	if errors.Is(err, store.ErrNotFound) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	render(w, r, pages.Call(l, int(s.Hub.RingTimeout/time.Second), s.here(l)))
}

// roomPage is a line's meeting room. Guests wait until its owner lets them in
// (calls/room.go). Only Premium lines have one.
func (s *Server) roomPage(w http.ResponseWriter, r *http.Request) {
	if s.lookupFull(r) {
		http.Error(w, "Too many requests. Please try again in a few minutes.", http.StatusTooManyRequests)
		return
	}
	l, err := s.Store.LineByName(r.PathValue("line"))
	if errors.Is(err, store.ErrNotFound) || err == nil && !l.Premium {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	render(w, r, pages.Room(l, s.canAnswer(r, l.Name), baseURL(r)+"/room/"+l.Name))
}
