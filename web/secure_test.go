package web

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"minivoip/calls"
	"minivoip/store"
)

func testSite(t *testing.T) (*Server, *store.Store, http.Handler) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	s := &Server{Store: st, Hub: calls.NewHub(st.LineExists), Rooms: calls.NewRooms(st.HasRoom)}
	mux := http.NewServeMux()
	s.Routes(mux)
	return s, st, s.Secured(mux)
}

// post sends a form as a visitor from a public address, through Caddy.
func post(h http.Handler, path string, form url.Values, cookie string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", path, strings.NewReader(form.Encode()))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.RemoteAddr = "127.0.0.1:5000"
	r.Header.Set("X-Forwarded-For", "198.51.100.7")
	if cookie != "" {
		r.Header.Set("Cookie", sessionCookie+"="+cookie)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestSafeNext(t *testing.T) {
	for next, want := range map[string]string{
		"/app":                 "/app",
		"/app?answer=1":        "/app?answer=1",
		"/dashboard/menu#x":    "/dashboard/menu#x",
		"":                     "/dashboard",
		"//evil.example":       "/dashboard",
		"/\\evil.example/x":    "/dashboard",
		"/\t/evil.example":     "/dashboard",
		"/\n/evil.example":     "/dashboard",
		"https://evil.example": "/dashboard",
		"javascript:alert(1)":  "/dashboard",
		"evil.example":         "/dashboard",
	} {
		if got := safeNext(next); got != want {
			t.Errorf("%q: got %q", next, got)
		}
	}
}

func TestSignupNeedsACode(t *testing.T) {
	_, st, h := testSite(t)
	form := url.Values{"email": {"a@example.com"}, "password": {"long-enough"}}
	if w := post(h, "/signup", form, ""); w.Code != http.StatusUnprocessableEntity || !strings.Contains(w.Body.String(), "Enter your promo code") {
		t.Fatalf("no code: %d", w.Code)
	}
	if _, err := st.Login("a@example.com", "long-enough"); err == nil {
		t.Fatal("an account was made without a code")
	}
	if err := st.CreatePromoCode("FRIENDS-2027", store.Basic, 0, "", ""); err != nil {
		t.Fatal(err)
	}
	form.Set("promo", "friends-2027")
	if w := post(h, "/signup", form, ""); w.Code != http.StatusSeeOther {
		t.Fatalf("with a code: %d", w.Code)
	}
}

// Sign up keeps the language chosen, French unless English was picked, and a
// made-up one is French too.
func TestSignupLanguage(t *testing.T) {
	for sent, want := range map[string]store.Language{"": store.French, "fr": store.French, "en": store.English, "de": store.French} {
		_, st, h := testSite(t) // each its own site: sign ups per address are limited
		st.CreatePromoCode("FRIENDS-2027", store.Basic, 0, "", "")
		form := url.Values{"email": {"joe@example.com"}, "password": {"long-enough"}, "promo": {"FRIENDS-2027"}, "language": {sent}}
		if w := post(h, "/signup", form, ""); w.Code != http.StatusSeeOther {
			t.Fatalf("%q: %d", sent, w.Code)
		}
		u, err := st.Login("joe@example.com", "long-enough")
		if err != nil {
			t.Fatal(err)
		}
		if l, _ := st.Language(u.AccountID); l != want {
			t.Errorf("%q: got %q", sent, l)
		}
	}
	// The form comes back with the choice kept when something else is wrong.
	_, st, h := testSite(t)
	st.CreatePromoCode("FRIENDS-2027", store.Basic, 0, "", "")
	w := post(h, "/signup", url.Values{"email": {"a@example.com"}, "password": {"short"}, "promo": {"FRIENDS-2027"}, "language": {"en"}}, "")
	if !regexp.MustCompile(`value="en"\s+checked`).MatchString(w.Body.String()) {
		t.Fatal("the choice of English was lost")
	}
}

func TestChangeLanguage(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	other, _ := st.CreateAccount("sam@example.com", "long-enough", "")
	token, _, _ := st.NewSession(u.ID)
	if w := post(h, "/dashboard/language", url.Values{"language": {"en"}}, ""); w.Code != http.StatusSeeOther || !strings.HasPrefix(w.Header().Get("Location"), "/login") {
		t.Fatalf("logged out: %d %s", w.Code, w.Header().Get("Location"))
	}
	if l, _ := st.Language(u.AccountID); l != store.French {
		t.Fatalf("changed while logged out: %q", l)
	}
	if w := post(h, "/dashboard/language", url.Values{"language": {"de"}}, token); w.Code != http.StatusUnprocessableEntity {
		t.Fatalf("a made-up language: %d", w.Code)
	}
	if l, _ := st.Language(u.AccountID); l != store.French {
		t.Fatalf("a made-up language changed it: %q", l)
	}
	if w := post(h, "/dashboard/language", url.Values{"language": {"en"}}, token); w.Code != http.StatusSeeOther {
		t.Fatalf("saving: %d", w.Code)
	}
	if l, _ := st.Language(u.AccountID); l != store.English {
		t.Fatalf("saved: %q", l)
	}
	if l, _ := st.Language(other.AccountID); l != store.French {
		t.Fatalf("someone else's account changed: %q", l)
	}
	// From another website, the same post is refused.
	r := httptest.NewRequest("POST", "/dashboard/language", strings.NewReader("language=fr"))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("Origin", "https://evil.example")
	r.Header.Set("Cookie", sessionCookie+"="+token)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("from another site: %d", rec.Code)
	}
	if l, _ := st.Language(u.AccountID); l != store.English {
		t.Fatalf("another site changed it: %q", l)
	}
}

// Guessing codes or emails stops after 10 refused tries, even though each one
// is refused for its own reason.
func TestSignupGuessingStops(t *testing.T) {
	_, _, h := testSite(t)
	for i := 0; i < 10; i++ {
		form := url.Values{"email": {"a@example.com"}, "password": {"long-enough"}, "promo": {"GUESS-1234"}}
		if w := post(h, "/signup", form, ""); w.Code != http.StatusUnprocessableEntity {
			t.Fatalf("try %d: %d", i+1, w.Code)
		}
	}
	form := url.Values{"email": {"a@example.com"}, "password": {"long-enough"}, "promo": {"GUESS-1234"}}
	if w := post(h, "/signup", form, ""); w.Code != http.StatusTooManyRequests {
		t.Fatalf("11th try: %d", w.Code)
	}
}

func TestPagesGetSecurityHeaders(t *testing.T) {
	_, _, h := testSite(t)
	get := func(path string, https bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		if https {
			r.Header.Set("X-Forwarded-Proto", "https")
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	home := get("/login", true)
	if home.Header().Get("X-Content-Type-Options") != "nosniff" || home.Header().Get("X-Frame-Options") != "DENY" ||
		!strings.Contains(home.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") ||
		home.Header().Get("Strict-Transport-Security") == "" {
		t.Fatalf("login headers: %v", home.Header())
	}
	if plain := get("/login", false); plain.Header().Get("Strict-Transport-Security") != "" {
		t.Fatal("HSTS without HTTPS")
	}
	call := get("/call/nobody", true)
	if call.Header().Get("X-Frame-Options") != "SAMEORIGIN" || !strings.Contains(call.Header().Get("Content-Security-Policy"), "frame-ancestors 'self'") {
		t.Fatalf("the call window sits in our own pages only: %v", call.Header())
	}
	if strings.Contains(home.Header().Get("Content-Security-Policy"), "google") {
		t.Fatalf("fonts come from this site: %v", home.Header())
	}
	if strings.Contains(home.Header().Get("Content-Security-Policy"), "script-src 'self' ") || strings.Contains(home.Header().Get("Content-Security-Policy"), "unsafe-eval") {
		t.Fatalf("scripts come from this site, nothing else: %v", home.Header())
	}
}

func TestAudioTypes(t *testing.T) {
	for in, want := range map[string]string{
		"audio/webm;codecs=opus": "audio/webm",
		"video/webm":             "audio/webm",
		"AUDIO/OGG":              "audio/ogg",
		"audio/mp4":              "audio/mp4",
		"audio/mpeg":             "audio/mpeg",
		"audio/x,text/html":      "",
		"audio/x":                "",
		"text/html":              "",
		"audio/":                 "",
		"":                       "",
	} {
		if got := store.AudioType(in); got != want {
			t.Errorf("%q: got %q", in, got)
		}
	}
}

func TestVoicemailCantBeAWebPage(t *testing.T) {
	_, st, h := testSite(t)
	u, err := st.CreateAccount("joe@example.com", "long-enough", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateLine(u.AccountID, "joesbnb", "Joe's"); err != nil {
		t.Fatal(err)
	}
	// A row from before uploads checked their type still plays as a recording.
	vm, err := st.AddVoicemail("joesbnb", "", "", "audio/x,text/html", 1000, strings.NewReader("<script>alert(1)</script>"))
	if err != nil {
		t.Fatal(err)
	}
	token, _, err := st.NewSession(u.ID)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/voicemail/"+itoa(vm.ID)+"/audio", nil)
	r.Header.Set("Cookie", sessionCookie+"="+token)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("status %d", w.Code)
	}
	if ct := w.Header().Get("Content-Type"); ct != "audio/webm" {
		t.Errorf("served as %q", ct)
	}
	if w.Header().Get("X-Content-Type-Options") != "nosniff" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Errorf("headers: %v", w.Header())
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

// A free-floating push address is refused for a stranger, whatever it says.
func TestPushSubscribeRefusesOtherAddresses(t *testing.T) {
	s, st, h := testSite(t)
	s.Dev = true // the public test site runs in development mode
	u, err := st.CreateAccount("joe@example.com", "long-enough", "")
	if err != nil {
		t.Fatal(err)
	}
	token, _, _ := st.NewSession(u.ID)
	send := func(endpoint, xff string) int {
		body := `{"endpoint":"` + endpoint + `","keys":{"p256dh":"a","auth":"b"}}`
		r := httptest.NewRequest("POST", "/app/push/subscribe", strings.NewReader(body))
		r.RemoteAddr = "127.0.0.1:5000"
		if xff != "" {
			r.Header.Set("X-Forwarded-For", xff)
		}
		r.Header.Set("Cookie", sessionCookie+"="+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	for _, e := range []string{"http://localhost:2019/stop", "http://localhost.evil.example/x", "https://192.168.1.254:8443/x", "https://evil.example/x"} {
		if c := send(e, "198.51.100.7"); c != http.StatusBadRequest {
			t.Errorf("%s from a stranger: %d", e, c)
		}
	}
	if c := send("https://fcm.googleapis.com/fcm/send/x", "198.51.100.7"); c != http.StatusNoContent {
		t.Errorf("a real push service: %d", c)
	}
	if c := send("http://localhost:2019/test", ""); c != http.StatusNoContent {
		t.Errorf("the browser test on this machine: %d", c)
	}
}

// One line per account.
func TestOneLinePerAccount(t *testing.T) {
	_, st, _ := testSite(t)
	u, err := st.CreateAccount("joe@example.com", "long-enough", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateLine(u.AccountID, "first", "Joe's"); err != nil {
		t.Fatal(err)
	}
	if err := st.CreateLine(u.AccountID, "second", "Joe's"); err != store.ErrHasLine {
		t.Fatalf("second line: %v", err)
	}
}

// Logging out from another site does nothing.
func TestLogoutFromAnotherSite(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	token, _, _ := st.NewSession(u.ID)
	r := httptest.NewRequest("POST", "/logout", nil)
	r.Header.Set("Origin", "https://evil.example")
	r.Header.Set("Cookie", sessionCookie+"="+token)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusForbidden || w.Header().Get("Set-Cookie") != "" {
		t.Fatalf("%d, cookie %q", w.Code, w.Header().Get("Set-Cookie"))
	}
	if _, err := st.UserBySession(token); err != nil {
		t.Fatal("the login ended")
	}
}

func caller(ip string) *http.Request {
	r := httptest.NewRequest("GET", "/ws", nil)
	r.RemoteAddr = ip + ":5000"
	return r
}

// A visitor calls 3 times in 10 minutes. 20 networks an hour (here 2) wake a
// line's phones; a prankster's repeat calls count once.
func TestCallLimits(t *testing.T) {
	s, _, _ := testSite(t)
	s.Limits.LineCalls = NewWindow(2, s.Limits.LineCalls.Per)
	for i := 0; i < 3; i++ {
		if !s.allowCall(caller("198.51.100.1"), "joe") {
			t.Fatalf("call %d refused", i+1)
		}
		if !s.allowWake(caller("198.51.100.1"), "joe") {
			t.Fatalf("call %d didn't wake the phones", i+1)
		}
	}
	if s.allowCall(caller("198.51.100.1"), "joe") {
		t.Fatal("a 4th call from one visitor")
	}
	if !s.allowWake(caller("198.51.100.2"), "joe") {
		t.Fatal("an honest caller didn't wake the phones")
	}
	// The line is full: one call in 5 minutes still wakes the phones, so it
	// can't be silenced. The others may call, and ring the owner's open apps.
	if !s.allowWake(caller("198.51.100.3"), "joe") {
		t.Fatal("the first call past the budget should wake the phones")
	}
	if !s.allowCall(caller("198.51.100.4"), "joe") || s.allowWake(caller("198.51.100.4"), "joe") {
		t.Fatal("the next network should call without waking the phones")
	}
	if s.allowWake(caller("198.51.100.1"), "joe") {
		t.Fatal("the prankster woke the phones past the budget")
	}
	// One IPv6 customer's /48 counts once.
	s, _, _ = testSite(t)
	s.Limits.LineCalls = NewWindow(2, s.Limits.LineCalls.Per)
	if !s.allowWake(caller("[2001:db8:1:1::1]"), "joe") || !s.allowWake(caller("[2001:db8:1:2::1]"), "joe") || !s.allowWake(caller("[2001:db8:1:3::1]"), "joe") {
		t.Fatal("/64s of one /48 count once")
	}
	if !s.allowWake(caller("[2001:db8:2:1::1]"), "joe") {
		t.Fatal("another /48 is another network")
	}
	if !s.allowWake(caller("[2001:db8:3:1::1]"), "joe") || s.allowWake(caller("[2001:db8:4:1::1]"), "joe") {
		t.Fatal("the budget is 2 networks, then one call in 5 minutes")
	}
	// A visitor has a daily limit too.
	s, _, _ = testSite(t)
	s.Limits.Calls = NewWindow(100, s.Limits.Calls.Per)
	for i := 0; i < 12; i++ {
		if !s.allowCall(caller("198.51.100.1"), "joe") {
			t.Fatalf("call %d", i+1)
		}
	}
	if s.allowCall(caller("198.51.100.1"), "joe") {
		t.Fatal("a 13th call in a day")
	}
}

// burst sends n requests at the same moment and counts the answers.
func burst(n int, send func(i int) int) map[int]int {
	var mu sync.Mutex
	var wg sync.WaitGroup
	got := map[int]int{}
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			c := send(i)
			mu.Lock()
			got[c]++
			mu.Unlock()
		}(i)
	}
	close(start)
	wg.Wait()
	return got
}

// Guesses sent at the same moment count too.
func TestLoginBurstIsLimited(t *testing.T) {
	_, st, h := testSite(t)
	st.CreateAccount("joe@example.com", "the-right-password", "")
	got := burst(200, func(int) int {
		return post(h, "/login", url.Values{"email": {"joe@example.com"}, "password": {"wrong-password"}}, "").Code
	})
	if got[http.StatusUnprocessableEntity] != 5 || got[http.StatusTooManyRequests] != 195 {
		t.Fatalf("answers: %v", got)
	}
	if w := post(h, "/login", url.Values{"email": {"joe@example.com"}, "password": {"the-right-password"}}, ""); w.Code != http.StatusTooManyRequests {
		t.Fatalf("the right password after the burst: %d", w.Code)
	}
}

// Strangers with many addresses use up an account's wrong passwords, but the
// browser its owner already logged in on still gets in, and only that account's.
func TestKnownBrowserIsNotLockedOut(t *testing.T) {
	s, st, h := testSite(t)
	st.CreateAccount("joe@example.com", "the-right-password", "")
	st.CreateAccount("sue@example.com", "the-right-password", "")
	login := func(addr, email, password, cookie string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/login", strings.NewReader(url.Values{"email": {email}, "password": {password}}.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set("X-Forwarded-For", addr)
		r.Header.Set("X-Forwarded-Proto", "https")
		r.Header.Set("Origin", "https://example.com")
		r.Host = "example.com"
		if cookie != "" {
			r.Header.Set("Cookie", cookie)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	w := login("203.0.113.200", "joe@example.com", "the-right-password", "")
	var known, session *http.Cookie
	for _, c := range w.Result().Cookies() {
		switch c.Name {
		case "__Host-" + knownCookie:
			known = c
		case "__Host-" + sessionCookie:
			session = c
		}
	}
	if known == nil || session == nil || !known.Secure || !session.Secure || known.Path != "/" || session.Path != "/" || !session.HttpOnly {
		t.Fatalf("cookies behind HTTPS: %v", w.Result().Cookies())
	}
	mark := known.Name + "=" + known.Value
	for i := 0; i < s.Limits.Accounts.Max; i++ {
		login("198.51."+strconv.Itoa(i/250)+"."+strconv.Itoa(i%250+1), "joe@example.com", "wrong-password", "")
	}
	if c := login("203.0.113.201", "joe@example.com", "the-right-password", "").Code; c != http.StatusTooManyRequests {
		t.Fatalf("a new browser while the account is under attack: %d", c)
	}
	if c := login("203.0.113.202", "joe@example.com", "the-right-password", mark).Code; c != http.StatusSeeOther {
		t.Fatalf("the owner's own browser: %d", c)
	}
	for i := 0; i < 5; i++ {
		login("203.0.113.203", "joe@example.com", "wrong-password", mark)
	}
	if c := login("203.0.113.203", "joe@example.com", "the-right-password", mark).Code; c != http.StatusTooManyRequests {
		t.Fatalf("the mark must not lift the limit on one address: %d", c)
	}
	for i := 0; i < s.Limits.Accounts.Max; i++ {
		login("192.0."+strconv.Itoa(i/250)+"."+strconv.Itoa(i%250+1), "sue@example.com", "wrong-password", "")
	}
	if c := login("203.0.113.204", "sue@example.com", "the-right-password", mark).Code; c != http.StatusTooManyRequests {
		t.Fatalf("joe's mark on sue's account: %d", c)
	}
}

// Behind HTTPS only the __Host- name counts: another dresdell.com site can set
// the plain one.
func TestPlainSessionCookieIsRefusedBehindHTTPS(t *testing.T) {
	s, st, _ := testSite(t)
	u, err := st.CreateAccount("joe@example.com", "the-right-password", "")
	if err != nil {
		t.Fatal(err)
	}
	token, _, err := st.NewSession(u.ID)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("Cookie", sessionCookie+"="+token)
	if _, ok := s.user(r); ok {
		t.Fatal("a plain cookie logged in behind HTTPS")
	}
	r = httptest.NewRequest("GET", "/", nil)
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("Cookie", "__Host-"+sessionCookie+"="+token)
	if _, ok := s.user(r); !ok {
		t.Fatal("the __Host- cookie doesn't work")
	}
	r = httptest.NewRequest("GET", "/", nil)
	r.Header.Set("Cookie", sessionCookie+"="+token)
	if _, ok := s.user(r); !ok {
		t.Fatal("the plain cookie doesn't work on localhost")
	}
}

// A new password ends the browser marks, and a look-alike email can't sign up.
func TestKnownMarkFollowsThePassword(t *testing.T) {
	s, st, _ := testSite(t)
	u, err := st.CreateAccount("joe@example.com", "the-right-password", "")
	if err != nil {
		t.Fatal(err)
	}
	before := s.knownMark("joe@example.com")
	if before == "" || s.knownMark("nobody@example.com") != "" {
		t.Fatal("marks")
	}
	if err := st.ChangePassword(u.ID, "the-right-password", "another-password", ""); err != nil {
		t.Fatal(err)
	}
	if s.knownMark("joe@example.com") == before {
		t.Fatal("the mark survived a new password")
	}
	if validEmail("joe\u212a@example.com") || validEmail("\u0130joe@example.com") {
		t.Fatal("a look-alike email passed")
	}
	if !validEmail("joe@example.com") {
		t.Fatal("a plain email was refused")
	}
}

// One IPv6 /48 holds thousands of /64s: each starts fresh, but the network
// shares a budget (the review's 200 of 200 calls and 120 of 120 messages).
func TestOneIPv6NetworkIsLimited(t *testing.T) {
	s, _, _ := testSite(t)
	from := func(i int) *http.Request {
		r := httptest.NewRequest("POST", "/", nil)
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set("X-Forwarded-For", fmt.Sprintf("2001:db8:1:%x::1", i))
		return r
	}
	count := func(try func(*http.Request) bool) int {
		n := 0
		for i := 0; i < 200; i++ {
			if try(from(i)) {
				n++
			}
		}
		return n
	}
	if n := count(func(r *http.Request) bool { return s.allowCall(r, "joe") }); n != 9 {
		t.Fatalf("calls that rang: %d", n)
	}
	if n := count(func(r *http.Request) bool { return s.takeVoicemail(r, "joe") }); n != 9 {
		t.Fatalf("messages stored: %d", n)
	}
	if n := count(func(r *http.Request) bool { return s.takeLogin(r, "joe@example.com") }); n != 50 {
		t.Fatalf("password tries: %d", n)
	}
	// Refused by a /64's own limit, the network gets its count back.
	w := NewWindow(1, time.Hour).perNetwork(2)
	if !w.Take("2001:db8:1:1::/64 joe") || w.Take("2001:db8:1:1::/64 joe") || !w.Take("2001:db8:1:2::/64 joe") || w.Take("2001:db8:1:3::/64 joe") {
		t.Fatal("the network's count")
	}
	// Another network isn't touched.
	r := from(1)
	r.Header.Set("X-Forwarded-For", "2001:db8:2:1::1")
	if !s.allowCall(r, "joe") {
		t.Fatal("another network")
	}
}

// Past a line's wake budget, one call in 5 minutes still wakes the phones.
func TestWakesGoOnPastTheBudget(t *testing.T) {
	s, _, _ := testSite(t)
	wake := func(i int) bool {
		r := httptest.NewRequest("POST", "/", nil)
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set("X-Forwarded-For", fmt.Sprintf("198.51.100.%d", i))
		return s.allowWake(r, "joe")
	}
	for i := 1; i <= s.Limits.LineCalls.Max; i++ {
		if !wake(i) {
			t.Fatalf("call %d didn't wake", i)
		}
	}
	if !wake(100) {
		t.Fatal("the first call past the budget should wake")
	}
	if wake(101) {
		t.Fatal("the next one shouldn't")
	}
}

// A line takes at most 60 messages a day, from any number of addresses.
func TestVoicemailsPerDay(t *testing.T) {
	s, _, _ := testSite(t)
	n := 0
	for i := 0; i < 80; i++ {
		r := httptest.NewRequest("POST", "/", nil)
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set("X-Forwarded-For", "198.51.100.1")
		s.Limits.Voicemails = NewWindow(1000, time.Hour)
		if s.takeVoicemail(r, "joe") {
			n++
		}
	}
	if n != 60 {
		t.Fatalf("messages: %d", n)
	}
}

// A right password gives its count back, and a stranger with a few addresses
// can't lock the owner out.
func TestLoginOwnerStaysIn(t *testing.T) {
	_, st, h := testSite(t)
	st.CreateAccount("joe@example.com", "the-right-password", "")
	for i := 0; i < 8; i++ {
		if w := post(h, "/login", url.Values{"email": {"joe@example.com"}, "password": {"the-right-password"}}, ""); w.Code != http.StatusSeeOther {
			t.Fatalf("login %d: %d", i+1, w.Code)
		}
	}
	login := func(addr, password string) int {
		r := httptest.NewRequest("POST", "/login", strings.NewReader(url.Values{"email": {"joe@example.com"}, "password": {password}}.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set("X-Forwarded-For", addr)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	for _, addr := range []string{"203.0.113.1", "203.0.113.2", "203.0.113.3"} {
		for i := 0; i < 5; i++ {
			login(addr, "wrong-password")
		}
	}
	if c := login("203.0.113.9", "the-right-password"); c != http.StatusSeeOther {
		t.Fatalf("the owner, from another address: %d", c)
	}
}

func TestSignupBurstIsLimited(t *testing.T) {
	_, st, h := testSite(t)
	if err := st.CreatePromoCode("FRIENDS-2027", store.Basic, 0, "", ""); err != nil {
		t.Fatal(err)
	}
	got := burst(30, func(i int) int {
		return post(h, "/signup", url.Values{"email": {"a" + strconv.Itoa(i) + "@example.com"}, "password": {"long-enough"}, "promo": {"FRIENDS-2027"}}, "").Code
	})
	if got[http.StatusSeeOther] != 3 {
		t.Fatalf("accounts made: %v", got)
	}
	got = burst(100, func(int) int {
		return post(h, "/signup", url.Values{"email": {"b@example.com"}, "password": {"long-enough"}, "promo": {"GUESS-1234"}}, "").Code
	})
	if got[http.StatusUnprocessableEntity] > 10 {
		t.Fatalf("code guesses checked: %v", got)
	}
}

// voicemailPass asks the real socket for a pass, as a visitor would.
func voicemailPass(t *testing.T, srv *httptest.Server, line, addr string) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws?role=visitor&line="+line,
		&websocket.DialOptions{HTTPHeader: http.Header{"X-Forwarded-For": {addr}}})
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	if err := wsjson.Write(ctx, c, calls.Message{Type: "voicemail"}); err != nil {
		t.Fatal(err)
	}
	var m calls.Message
	if err := wsjson.Read(ctx, c, &m); err != nil {
		t.Fatal(err)
	}
	return m.Token
}

// voicemailTold is what the caller's page says: it told them notes are on.
var voicemailTold = "1"

func voicemailUpload(h http.Handler, token, addr string, size int) int {
	return voicemailUploadMS(h, token, addr, size, 0)
}

func voicemailUploadMS(h http.Handler, token, addr string, size int, ms int64) int {
	var buf bytes.Buffer
	m := multipart.NewWriter(&buf)
	m.WriteField("duration_ms", strconv.FormatInt(ms, 10))
	m.WriteField("told", voicemailTold)
	head := textproto.MIMEHeader{}
	head.Set("Content-Disposition", `form-data; name="audio"; filename="m.webm"`)
	head.Set("Content-Type", "audio/webm")
	part, _ := m.CreatePart(head)
	part.Write(make([]byte, size))
	m.Close()
	r := httptest.NewRequest("POST", "/api/voicemail", &buf)
	r.Header.Set("Content-Type", m.FormDataContentType())
	r.Header.Set(voicemailPassHeader, token)
	r.RemoteAddr = "127.0.0.1:5000"
	r.Header.Set("X-Forwarded-For", addr)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Code
}

// A Premium voicemail queues a note and wakes the worker; a Basic one and a very
// short one cost nothing; deleting the message deletes its note.
func TestVoicemailNotes(t *testing.T) {
	s, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	woken := 0
	s.OnNote = func() { woken++ }
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	leave := func(addr string, ms int64) {
		t.Helper()
		if c := voicemailUploadMS(h, voicemailPass(t, srv, "joesbnb", addr), addr, 1000, ms); c != http.StatusNoContent {
			t.Fatalf("upload: %d", c)
		}
	}
	notes := func() []store.Note {
		t.Helper()
		list, err := st.Notes(u.AccountID)
		if err != nil {
			t.Fatal(err)
		}
		return list
	}

	leave("198.51.100.1", 30000)
	if len(notes()) != 0 || woken != 0 {
		t.Fatalf("a Basic voicemail: %d notes, woken %d", len(notes()), woken)
	}
	st.SetPlan(u.AccountID, store.Premium)
	leave("198.51.100.2", 1500)
	if len(notes()) != 0 || woken != 0 {
		t.Fatalf("a very short voicemail: %d notes, woken %d", len(notes()), woken)
	}
	// A page that loaded before notes were on didn't tell them: no note.
	voicemailTold = "0"
	leave("198.51.100.5", 30000)
	voicemailTold = "1"
	if len(notes()) != 0 || woken != 0 {
		t.Fatalf("a caller who wasn't told: %d notes", len(notes()))
	}
	leave("198.51.100.3", 30000)
	list := notes()
	if len(list) != 1 || woken != 1 || list[0].Kind != store.NoteVoicemail || list[0].Status != store.NoteWaiting || list[0].Seconds != 30 || list[0].Language != store.French {
		t.Fatalf("a Premium voicemail: %+v, woken %d", list, woken)
	}
	if _, err := os.Stat(st.NoteAudioPath(list[0])); err != nil {
		t.Fatalf("the note doesn't find its recording: %v", err)
	}
	messages, _ := st.Voicemails(u.AccountID)
	if err := st.DeleteVoicemail(u.AccountID, messages[0].ID); err != nil {
		t.Fatal(err)
	}
	if len(notes()) != 0 {
		t.Fatalf("the note outlived its message: %+v", notes())
	}
}

var calledFrom int

// answeredCall rings a line through the real socket and picks up as its owner,
// and returns the call's id.
func answeredCall(t *testing.T, srv *httptest.Server, line, token string) (id string, hangUp func()) {
	t.Helper()
	return answeredCallTold(t, srv, line, token, true)
}

func answeredCallTold(t *testing.T, srv *httptest.Server, line, token string, told bool) (id string, hangUp func()) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	dial := func(role string, h http.Header) *websocket.Conn {
		c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws?role="+role+"&line="+line, &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	owner := dial("owner", http.Header{"Cookie": {sessionCookie + "=" + token}})
	wsjson.Write(ctx, owner, calls.Message{Type: "hello"})
	calledFrom++ // a visitor has 3 calls in 10 minutes
	visitor := dial("visitor", http.Header{"X-Forwarded-For": {"198.51.100." + strconv.Itoa(100+calledFrom)}})
	wsjson.Write(ctx, visitor, calls.Message{Type: "call", Option: "Talk", Told: told})
	read := func(c *websocket.Conn, typ string) calls.Message {
		t.Helper()
		for {
			var m calls.Message
			if err := wsjson.Read(ctx, c, &m); err != nil {
				t.Fatalf("waiting for %s: %v", typ, err)
			}
			if m.Type == typ {
				return m
			}
		}
	}
	id = read(owner, "incoming").ID
	// While it rings, nothing can start.
	if w := post(srv.Config.Handler, "/app/calls/"+id+"/recording?type=audio/webm", nil, token); w.Code != http.StatusNotFound {
		t.Fatalf("a recording while it rings: %d", w.Code)
	}
	wsjson.Write(ctx, owner, calls.Message{Type: "accept", ID: id})
	read(visitor, "accepted")
	return id, func() {
		wsjson.Write(ctx, visitor, calls.Message{Type: "hangup", ID: id})
		read(owner, "hangup")
	}
}

func piece(h http.Handler, id string, part int, body string, cookie string) int {
	r := httptest.NewRequest("POST", "/app/calls/"+id+"/recording/"+strconv.Itoa(part), strings.NewReader(body))
	r.Header.Set("Cookie", sessionCookie+"="+cookie)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Code
}

// A recording is for the line's own logged-in owner, tied to the call on now.
func TestRecordingACall(t *testing.T) {
	s, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	woken := 0
	s.OnNote = func() { woken++ }
	s.RefuseNotes = func(int64) string { return "" }
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	sue, _ := st.CreateAccount("sue@example.com", "long-enough", "")
	st.CreateLine(sue.AccountID, "sues", "Sue's")
	st.SetPlan(sue.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	other, _, _ := st.NewSession(sue.ID)
	id, hangUp := answeredCall(t, srv, "joesbnb", token)
	start := "/app/calls/" + id + "/recording?type=audio/webm"

	if w := post(h, start, nil, ""); w.Code != http.StatusSeeOther {
		t.Fatalf("logged out: %d", w.Code)
	}
	if w := post(h, start, nil, other); w.Code != http.StatusNotFound {
		t.Fatalf("another account: %d", w.Code)
	}
	if w := post(h, "/app/calls/made-up/recording?type=audio/webm", nil, token); w.Code != http.StatusNotFound {
		t.Fatalf("a made-up call: %d", w.Code)
	}
	if w := post(h, "/app/calls/"+id+"/recording?type=text/html", nil, token); w.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("not a recording: %d", w.Code)
	}
	if w := post(h, start, nil, token); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"record":true`) {
		t.Fatalf("start: %d %s", w.Code, w.Body.String())
	}
	if c := piece(h, id, 0, "one ", other); c != http.StatusNotFound {
		t.Fatalf("someone else's piece: %d", c)
	}
	if c := piece(h, id, 0, "one ", token); c != http.StatusNoContent {
		t.Fatalf("a piece: %d", c)
	}
	if c := piece(h, id, 7, "gap", token); c != http.StatusConflict {
		t.Fatalf("a gap: %d", c)
	}
	if c := piece(h, id, 1, strings.Repeat("x", store.MaxRecordingPiece+1), token); c != http.StatusRequestEntityTooLarge {
		t.Fatalf("too big: %d", c)
	}
	// The call ends: the last piece still comes in.
	hangUp()
	if c := piece(h, id, 1, "two", token); c != http.StatusNoContent {
		t.Fatalf("the last piece: %d", c)
	}
	if w := post(h, start, nil, token); w.Code != http.StatusNotFound {
		t.Fatalf("a call that ended can't start again: %d", w.Code)
	}
	if w := post(h, "/app/calls/"+id+"/recording/done", nil, other); w.Code != http.StatusConflict {
		t.Fatalf("someone else's done: %d", w.Code)
	}
	if woken != 0 {
		t.Fatalf("woken too soon: %d", woken)
	}
	if w := post(h, "/app/calls/"+id+"/recording/done", nil, token); w.Code != http.StatusNoContent || woken != 1 {
		t.Fatalf("done: %d, woken %d", w.Code, woken)
	}
	n, ok, err := st.ClaimNote()
	if !ok || err != nil || n.Kind != store.NoteCall || n.AudioType != "audio/webm" {
		t.Fatalf("its turn: %+v %v %v", n, ok, err)
	}
	if b, _ := os.ReadFile(st.NoteAudioPath(n)); string(b) != "one two" {
		t.Fatalf("the file: %q", b)
	}
	if c := piece(h, id, 2, "late", token); c != http.StatusConflict {
		t.Fatalf("a piece once it's being written: %d", c)
	}
}

// Nothing is recorded for a note that can't be written, and the note says why.
func TestRecordingRefused(t *testing.T) {
	s, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	token, _, _ := st.NewSession(u.ID)
	start := func(id string) string {
		w := post(h, "/app/calls/"+id+"/recording?type=audio/webm", nil, token)
		if w.Code != http.StatusOK {
			t.Fatalf("start: %d", w.Code)
		}
		return w.Body.String()
	}

	// Basic: not a word, no note.
	id, hangUp := answeredCall(t, srv, "joesbnb", token)
	if a := start(id); !strings.Contains(a, `"record":false`) {
		t.Fatalf("Basic: %s", a)
	}
	hangUp()
	if list, _ := st.Notes(u.AccountID); len(list) != 0 {
		t.Fatalf("Basic: %+v", list)
	}

	// No keys.
	st.SetPlan(u.AccountID, store.Premium)
	id, hangUp = answeredCall(t, srv, "joesbnb", token)
	if a := start(id); !strings.Contains(a, `"record":false`) || !strings.Contains(a, store.NoteNotSetUp) {
		t.Fatalf("no keys: %s", a)
	}
	if c := piece(h, id, 0, "sound", token); c != http.StatusConflict {
		t.Fatalf("a piece with no recording: %d", c)
	}
	hangUp()

	// Past a limit.
	s.RefuseNotes = func(int64) string { return store.NoteMonthLimit }
	id, hangUp = answeredCall(t, srv, "joesbnb", token)
	if a := start(id); !strings.Contains(a, store.NoteMonthLimit) {
		t.Fatalf("past a limit: %s", a)
	}
	hangUp()
	list, _ := st.Notes(u.AccountID)
	if len(list) != 2 || list[0].Reason != store.NoteMonthLimit || list[1].Reason != store.NoteNotSetUp || list[0].Status != store.NoteSkipped {
		t.Fatalf("notes: %+v", list)
	}

	// A browser that can't record: the note says so.
	s.RefuseNotes = func(int64) string { return "" }
	id, hangUp = answeredCall(t, srv, "joesbnb", token)
	if w := post(h, "/app/calls/"+id+"/recording", nil, token); !strings.Contains(w.Body.String(), store.NoteNoRecorder) {
		t.Fatalf("no recorder: %s", w.Body.String())
	}
	hangUp()
	if list, _ = st.Notes(u.AccountID); list[0].Reason != store.NoteNoRecorder {
		t.Fatalf("no recorder: %+v", list[0])
	}
	st.DeleteNote(u.AccountID, list[0].ID)

	// Safari's recording is fine, and what a locked phone missed comes along.
	id, hangUp = answeredCall(t, srv, "joesbnb", token)
	if w := post(h, "/app/calls/"+id+"/recording?type=audio/mp4", nil, token); !strings.Contains(w.Body.String(), `"record":true`) {
		t.Fatalf("mp4: %s", w.Body.String())
	}
	r := httptest.NewRequest("POST", "/app/calls/"+id+"/recording/0?missed=75", strings.NewReader("sound"))
	r.Header.Set("Cookie", sessionCookie+"="+token)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("a piece: %d", rec.Code)
	}
	hangUp()
	list, _ = st.Notes(u.AccountID)
	if list[0].Missed != 75 || list[0].AudioType != "audio/mp4" {
		t.Fatalf("mp4: %+v", list[0])
	}
	st.DeleteNote(u.AccountID, list[0].ID)

	// A caller's page from before notes were on: not recorded, and the note says so.
	id, hangUp = answeredCallTold(t, srv, "joesbnb", token, false)
	if a := start(id); !strings.Contains(a, `"record":false`) || !strings.Contains(a, store.NoteNotTold) {
		t.Fatalf("not told: %s", a)
	}
	hangUp()
	if list, _ = st.Notes(u.AccountID); list[0].Reason != store.NoteNotTold {
		t.Fatalf("not told: %+v", list[0])
	}
	st.DeleteNote(u.AccountID, list[0].ID)

	// The switch off: not a word.
	st.SetTakeNotes(u.AccountID, false)
	id, hangUp = answeredCall(t, srv, "joesbnb", token)
	if a := start(id); !strings.Contains(a, `"record":false`) {
		t.Fatalf("the switch off: %s", a)
	}
	hangUp()
	if list, _ := st.Notes(u.AccountID); len(list) != 2 {
		t.Fatalf("the switch off: %+v", list)
	}
}

// meeting opens a real room: its owner in, and a guest let in. It returns a
// function for the guest to leave.
func meeting(t *testing.T, srv *httptest.Server, line, token, name string) (leave func()) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	dial := func(h http.Header) *websocket.Conn {
		c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws/room?line="+line, &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	read := func(c *websocket.Conn, typ string) calls.RoomMessage {
		t.Helper()
		for {
			var m calls.RoomMessage
			if err := wsjson.Read(ctx, c, &m); err != nil {
				t.Fatalf("waiting for %s: %v", typ, err)
			}
			if m.Type == typ {
				return m
			}
		}
	}
	host := dial(http.Header{"Cookie": {sessionCookie + "=" + token}})
	wsjson.Write(ctx, host, calls.RoomMessage{Type: "join", Name: "Host"})
	read(host, "welcome")
	calledFrom++
	guest := dial(http.Header{"X-Forwarded-For": {"198.51.100." + strconv.Itoa(100+calledFrom)}})
	wsjson.Write(ctx, guest, calls.RoomMessage{Type: "join", Name: name, Told: !strings.HasPrefix(name, "Untold")})
	read(guest, "waiting")
	door := read(host, "door")
	for len(door.Peers) == 0 {
		door = read(host, "door")
	}
	wsjson.Write(ctx, host, calls.RoomMessage{Type: "admit", To: door.Peers[0].ID})
	read(guest, "welcome")
	read(host, "joined")
	return func() {
		guest.Close(websocket.StatusNormalClosure, "")
		read(host, "left")
	}
}

// A meeting's recording is for the line's own host, while a guest is in the room.
func TestRecordingAMeeting(t *testing.T) {
	s, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	s.RefuseNotes = func(int64) string { return "" }
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	sue, _ := st.CreateAccount("sue@example.com", "long-enough", "")
	st.CreateLine(sue.AccountID, "sues", "Sue's")
	st.SetPlan(sue.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	other, _, _ := st.NewSession(sue.ID)
	start := "/room/joesbnb/recording?type=audio/webm"

	if w := post(h, start, nil, token); w.Code != http.StatusNotFound {
		t.Fatalf("no meeting on: %d", w.Code)
	}
	leave := meeting(t, srv, "joesbnb", token, "Ana Roy")
	if w := post(h, start, nil, ""); w.Code != http.StatusSeeOther {
		t.Fatalf("logged out: %d", w.Code)
	}
	if w := post(h, start, nil, other); w.Code != http.StatusNotFound {
		t.Fatalf("another account: %d", w.Code)
	}
	if w := post(h, "/room/joesbnb/recording?type=text/html", nil, token); w.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("not a recording: %d", w.Code)
	}
	w := post(h, start, nil, token)
	var a struct {
		Record bool   `json:"record"`
		URL    string `json:"url"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &a); err != nil || !a.Record || !strings.HasPrefix(a.URL, "/app/calls/room-") {
		t.Fatalf("start: %s %v", w.Body.String(), err)
	}
	id := strings.TrimSuffix(strings.TrimPrefix(a.URL, "/app/calls/"), "/recording")
	if c := piece(h, id, 0, "one ", other); c != http.StatusNotFound {
		t.Fatalf("someone else's piece: %d", c)
	}
	if c := piece(h, id, 0, "one ", token); c != http.StatusNoContent {
		t.Fatalf("a piece: %d", c)
	}
	list, _ := st.Notes(u.AccountID)
	if len(list) != 1 || list[0].Kind != store.NoteRoom || len(list[0].People) != 1 || list[0].People[0] != "Ana Roy" {
		t.Fatalf("the note: %+v", list)
	}
	leave()
	if w := post(h, start, nil, token); w.Code != http.StatusNotFound {
		t.Fatalf("nobody left to meet: %d", w.Code)
	}
	if w := post(h, a.URL+"/done", nil, token); w.Code != http.StatusNoContent {
		t.Fatalf("done: %d", w.Code)
	}
	n, ok, err := st.ClaimNote()
	if !ok || err != nil || n.Kind != store.NoteRoom {
		t.Fatalf("its turn: %+v %v %v", n, ok, err)
	}
}

// Someone let in while it records is in the note; refused, the note says why.
func TestMeetingPeopleAndRefusal(t *testing.T) {
	s, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	leave := meeting(t, srv, "joesbnb", token, "Ana Roy")
	if w := post(h, "/room/joesbnb/recording?type=audio/webm", nil, token); !strings.Contains(w.Body.String(), store.NoteNotSetUp) {
		t.Fatalf("no keys: %s", w.Body.String())
	}
	list, _ := st.Notes(u.AccountID)
	if len(list) != 1 || list[0].Status != store.NoteSkipped || list[0].Reason != store.NoteNotSetUp || list[0].People[0] != "Ana Roy" {
		t.Fatalf("the note: %+v", list)
	}
	s.RefuseNotes = func(int64) string { return "" }
	if w := post(h, "/room/joesbnb/recording?type=audio/webm", nil, token); !strings.Contains(w.Body.String(), `"record":true`) {
		t.Fatalf("start: %s", w.Body.String())
	}
	s.Rooms.OnJoined("joesbnb", "Bo")
	for range 100 {
		if list, _ = st.Notes(u.AccountID); len(list) == 2 && len(list[0].People) == 2 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(list) != 2 || len(list[0].People) != 2 || list[0].People[1] != "Bo" {
		t.Fatalf("after Bo: %+v", list[0])
	}
	leave()
}

// A guest whose page didn't tell them: no recording starts.
func TestMeetingWithSomeoneNotTold(t *testing.T) {
	s, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	s.RefuseNotes = func(int64) string { return "" }
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	leave := meeting(t, srv, "joesbnb", token, "Untold Ana")
	defer leave()
	if w := post(h, "/room/joesbnb/recording?type=audio/webm", nil, token); !strings.Contains(w.Body.String(), store.NoteNotTold) {
		t.Fatalf("start: %s", w.Body.String())
	}
}

// One account can't start recordings without end, even past a limit.
func TestRecordingStartsAreLimited(t *testing.T) {
	s, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	leave := meeting(t, srv, "joesbnb", token, "Ana")
	defer leave()
	s.Limits.Recordings = NewWindow(3, time.Hour)
	got := burst(10, func(int) int { return post(h, "/room/joesbnb/recording?type=audio/webm", nil, token).Code })
	if got[http.StatusOK] != 3 || got[http.StatusTooManyRequests] != 7 {
		t.Fatalf("starts: %v", got)
	}
}

// get opens a page as a logged-in owner (or a visitor, with no cookie).
func get(h http.Handler, path, cookie string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", path, nil)
	if cookie != "" {
		r.Header.Set("Cookie", sessionCookie+"="+cookie)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

// writtenNote makes a finished note, with words a caller could have said.
func writtenNote(t *testing.T, st *store.Store, line, said string) int64 {
	t.Helper()
	id, err := st.AddNote(line, store.NoteCall, "notes/gone.webm", "audio/webm", 65)
	if err != nil {
		t.Fatal(err)
	}
	n, ok, err := st.ClaimNote()
	if !ok || err != nil || n.ID != id {
		t.Fatalf("claim: %+v %v %v", n, ok, err)
	}
	if err := st.SaveTranscript(n, []store.NoteLine{{Speaker: "speaker_1", Start: 5, Text: said}}, 65, 130); err != nil {
		t.Fatal(err)
	}
	if err := st.FinishNote(id, store.Written{Title: "About: " + said, Summary: "Summary: " + said, Actions: []store.Action{{Text: "Do: " + said}}}); err != nil {
		t.Fatal(err)
	}
	return id
}

// Notes are for the line's own logged-in owner, on Premium, checked on the server.
func TestNotesTab(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	sue, _ := st.CreateAccount("sue@example.com", "long-enough", "")
	st.CreateLine(sue.AccountID, "sues", "Sue's")
	st.SetPlan(sue.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	other, _, _ := st.NewSession(sue.ID)
	id := writtenNote(t, st, "joesbnb", "Bonjour Joe")
	path := "/dashboard/notes/" + itoa(id)

	// Logged out: the login page, and nothing is said about the note.
	for _, p := range []string{"/dashboard/calls", path, path + "/paper"} {
		if w := get(h, p, ""); w.Code != http.StatusSeeOther || !strings.HasPrefix(w.Header().Get("Location"), "/login") {
			t.Fatalf("%s, logged out: %d", p, w.Code)
		}
	}
	if w := post(h, path+"/delete", nil, ""); w.Code != http.StatusSeeOther || !strings.HasPrefix(w.Header().Get("Location"), "/login") {
		t.Fatalf("delete, logged out: %d", w.Code)
	}
	// Someone else: as if it weren't there.
	if w := get(h, path, other); w.Code != http.StatusNotFound {
		t.Fatalf("someone else's note: %d", w.Code)
	}
	if w := post(h, path+"/delete", nil, other); w.Code != http.StatusNotFound {
		t.Fatalf("deleting someone else's note: %d", w.Code)
	}
	if w := get(h, "/dashboard/calls?q=bonjour", other); strings.Contains(w.Body.String(), "Bonjour Joe") {
		t.Fatal("someone else's list shows the note")
	}
	// The owner.
	w := get(h, "/dashboard/calls", token)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "About: Bonjour Joe") || !strings.Contains(w.Body.String(), "2 minutes of 10 hours") {
		t.Fatalf("the list: %d %s", w.Code, w.Body.String())
	}
	w = get(h, path, token)
	body := w.Body.String()
	for _, want := range []string{"Summary: Bonjour Joe", "Do: Bonjour Joe", "Person 2", "0:05", "1 min"} {
		if !strings.Contains(body, want) {
			t.Errorf("the page doesn't say %q", want)
		}
	}
	// Moved to Basic: the tab says so, the note stays, and only its delete works.
	st.SetPlan(u.AccountID, store.Basic)
	w = get(h, "/dashboard/calls", token)
	if !strings.Contains(w.Body.String(), "data-notes-locked") || strings.Contains(w.Body.String(), "Bonjour Joe") {
		t.Fatalf("the list on Basic: %s", w.Body.String())
	}
	if w := get(h, path, token); w.Code != http.StatusNotFound {
		t.Fatalf("a note on Basic: %d", w.Code)
	}
	if w := post(h, "/dashboard/notes/switch", url.Values{"on": {"1"}}, token); w.Code != http.StatusNotFound {
		t.Fatalf("the switch on Basic: %d", w.Code)
	}
	if !strings.Contains(get(h, "/dashboard/calls", token).Body.String(), "data-premium-tag") {
		t.Fatal("no Premium tag on Basic")
	}
	st.SetPlan(u.AccountID, store.Premium)
	if strings.Contains(get(h, "/dashboard/calls", token).Body.String(), "data-premium-tag") {
		t.Fatal("a Premium tag on Premium")
	}
	if w := post(h, path+"/delete", nil, token); w.Code != http.StatusSeeOther {
		t.Fatalf("delete: %d", w.Code)
	}
	if w := get(h, path, token); w.Code != http.StatusNotFound {
		t.Fatalf("a deleted note: %d", w.Code)
	}
}

// What a caller says stays text: it can't become part of the page.
func TestNoteWordsArePlainText(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	said := `<img src=x onerror="alert(1)"><script>alert(2)</script>`
	id := writtenNote(t, st, "joesbnb", said)
	for _, p := range []string{"/dashboard/calls", "/dashboard/notes/" + itoa(id), "/dashboard/notes/" + itoa(id) + "/paper?summary=1&actions=1&transcript=1", "/dashboard"} {
		body := get(h, p, token).Body.String()
		if strings.Contains(body, "<img src=x") || strings.Contains(body, "<script>alert") {
			t.Fatalf("%s lets a caller's words into the page", p)
		}
		if !strings.Contains(body, "&lt;img src=x") {
			t.Fatalf("%s doesn't show them as text", p)
		}
	}
}

func TestTakeNotesSwitchPage(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	if w := post(h, "/dashboard/notes/switch", nil, token); w.Code != http.StatusSeeOther {
		t.Fatalf("off: %d", w.Code)
	}
	if on, _ := st.TakeNotes(u.AccountID); on {
		t.Fatal("still on")
	}
	if regexp.MustCompile(`id="take-notes"[^>]*checked`).MatchString(get(h, "/dashboard/calls", token).Body.String()) {
		t.Fatal("the page shows it on")
	}
	if w := post(h, "/dashboard/notes/switch", url.Values{"on": {"1"}}, token); w.Code != http.StatusSeeOther {
		t.Fatalf("on: %d", w.Code)
	}
	if on, _ := st.TakeNotes(u.AccountID); !on {
		t.Fatal("still off")
	}
	if !regexp.MustCompile(`id="take-notes"[^>]*checked`).MatchString(get(h, "/dashboard/calls", token).Body.String()) {
		t.Fatal("the page shows it off")
	}
	r := httptest.NewRequest("POST", "/dashboard/notes/switch", strings.NewReader("on=0"))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("Origin", "https://evil.example")
	r.Header.Set("Cookie", sessionCookie+"="+token)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if on, _ := st.TakeNotes(u.AccountID); w.Code != http.StatusForbidden || !on {
		t.Fatalf("from another site: %d, on %v", w.Code, on)
	}
}

func TestVoicemailUploads(t *testing.T) {
	_, st, h := testSite(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")

	// No pass: refused before anything is read.
	if c := voicemailUpload(h, "no-such-pass", "198.51.100.1", 10); c != http.StatusForbidden {
		t.Fatalf("no pass: %d", c)
	}
	// Too big.
	if c := voicemailUpload(h, voicemailPass(t, srv, "joesbnb", "198.51.100.8"), "198.51.100.8", store.MaxVoicemailBytes+2<<20); c != http.StatusRequestEntityTooLarge {
		t.Fatalf("too big: %d", c)
	}
	// Passes stored up and sent at once: 3 go through, and each pass once.
	passes := []string{}
	for i := 0; i < 8; i++ {
		passes = append(passes, voicemailPass(t, srv, "joesbnb", "198.51.100.2"))
	}
	got := burst(len(passes), func(i int) int { return voicemailUpload(h, passes[i], "198.51.100.2", 100) })
	if got[http.StatusNoContent] > 3 {
		t.Fatalf("answers: %v", got)
	}
	list, _ := st.Voicemails(u.AccountID)
	if len(list) > 3 {
		t.Fatalf("%d messages saved", len(list))
	}
	// A visitor gets 10 passes an hour.
	last := ""
	for i := 0; i < 12; i++ {
		last = voicemailPass(t, srv, "joesbnb", "198.51.100.3")
	}
	if last != "" {
		t.Fatal("an 11th pass in an hour")
	}
}

func TestLongTextIsRefused(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	token, _, _ := st.NewSession(u.ID)
	if w := post(h, "/dashboard/business", url.Values{"business": {strings.Repeat("x", 500)}}, token); w.Code != http.StatusSeeOther {
		t.Fatalf("status %d", w.Code)
	}
	l, _ := st.LineForAccount(u.AccountID)
	if len(l.Business) > 100 {
		t.Fatalf("the name is %d long", len(l.Business))
	}
	for _, form := range []url.Values{
		{"greeting": {strings.Repeat("x", 2001)}, "key": {"1"}, "label": {"Talk"}, "action": {"ring"}, "say": {""}, "url": {""}, "say_audio": {""}},
		{"greeting": {"Hi"}, "key": {"1"}, "label": {strings.Repeat("x", 81)}, "action": {"ring"}, "say": {""}, "url": {""}, "say_audio": {""}},
		{"greeting": {strings.Repeat("x", 200<<10)}, "key": {"1"}, "label": {"Talk"}, "action": {"ring"}, "say": {""}, "url": {""}, "say_audio": {""}},
	} {
		if w := post(h, "/dashboard/menu", form, token); w.Code < 400 {
			t.Errorf("status %d", w.Code)
		}
	}
	if w := post(h, "/signup", url.Values{"email": {strings.Repeat("x", 300) + "@example.com"}, "password": {"long-enough"}, "promo": {"X"}}, ""); !strings.Contains(w.Body.String(), "Enter your email") {
		t.Error("a very long email passed")
	}
	if validEmail("a@b.c?bcc=evil@example.com") || validEmail("<script>@example.com") || !validEmail("joe.smith+x@example.com") {
		t.Error("validEmail")
	}
}

// The relay isn't free for all: a stranger's browser gets only the address
// helper; a logged-in owner gets a login.
func TestRelayLogins(t *testing.T) {
	s, st, h := testSite(t)
	s.Relay = RelayInfo{Secret: "s3cret", Host: "voip.example", Port: 3478}
	get := func(cookie string) string {
		r := httptest.NewRequest("GET", "/api/ice", nil)
		if cookie != "" {
			r.Header.Set("Cookie", sessionCookie+"="+cookie)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Body.String()
	}
	if b := get(""); strings.Contains(b, "credential") || !strings.Contains(b, "stun:voip.example") {
		t.Fatalf("a stranger: %s", b)
	}
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	token, _, _ := st.NewSession(u.ID)
	if b := get(token); !strings.Contains(b, "credential") {
		t.Fatalf("the owner: %s", b)
	}
	if !strings.Contains(string(s.relayLogin()), "credential") {
		t.Fatal("what a caller gets once answered")
	}
}

func TestPasswordChangeForgetsDevices(t *testing.T) {
	_, st, _ := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "old-password", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SaveDevice(u.AccountID, store.Device{Endpoint: "fcm:stolen"})
	token, _, _ := st.NewSession(u.ID)
	if err := st.ChangePassword(u.ID, "old-password", "new-password", token); err != nil {
		t.Fatal(err)
	}
	if n := st.DeviceCount(u.AccountID); n != 0 {
		t.Fatalf("%d devices left", n)
	}
}

// The app's QR code is public, a picture, and made for the address asked.
func TestAndroidQR(t *testing.T) {
	_, _, h := testSite(t)
	r := httptest.NewRequest("GET", "/qr/android.svg", nil)
	r.Host = "voip.example"
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "image/svg+xml" || !strings.HasPrefix(w.Body.String(), "<svg") {
		t.Fatalf("%d %s: %.100s", w.Code, w.Header().Get("Content-Type"), w.Body.String())
	}
	first := w.Body.String()
	r = httptest.NewRequest("GET", "/qr/android.svg", nil)
	r.Host = "other.example"
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Body.String() == first {
		t.Error("the code doesn't follow the site's address")
	}
}

// The addresses from before the Calls tab lead to it.
func TestOldTabsLeadToCalls(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	token, _, _ := st.NewSession(u.ID)
	for from, to := range map[string]string{"/dashboard/voicemail": "/dashboard/calls?show=messages", "/dashboard/notes": "/dashboard/calls"} {
		if w := get(h, from, token); w.Code != http.StatusSeeOther || w.Header().Get("Location") != to {
			t.Errorf("%s: %d %s", from, w.Code, w.Header().Get("Location"))
		}
		if w := get(h, to, token); w.Code != http.StatusOK {
			t.Errorf("%s: %d", to, w.Code)
		}
	}
}

// Everything a note's page can do is its owner's alone, and Premium's.
func TestNoteActionsAreTheOwners(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	sue, _ := st.CreateAccount("sue@example.com", "long-enough", "")
	st.CreateLine(sue.AccountID, "sues", "Sue's")
	st.SetPlan(sue.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	other, _, _ := st.NewSession(sue.ID)
	id := writtenNote(t, st, "joesbnb", "Bonjour Joe")
	path := "/dashboard/notes/" + itoa(id)
	tick := url.Values{"action": {"0"}, "text": {"Do: Bonjour Joe"}, "done": {"1"}}

	for name, form := range map[string]url.Values{"/actions": tick, "/share": {"summary": {"1"}}, "/rewrite": nil} {
		if w := post(h, path+name, form, other); w.Code != http.StatusNotFound {
			t.Errorf("%s by someone else: %d", name, w.Code)
		}
		if w := post(h, path+name, form, ""); w.Code != http.StatusSeeOther {
			t.Errorf("%s logged out: %d", name, w.Code)
		}
		st.SetPlan(u.AccountID, store.Basic)
		if w := post(h, path+name, form, token); w.Code != http.StatusNotFound {
			t.Errorf("%s on Basic: %d", name, w.Code)
		}
		st.SetPlan(u.AccountID, store.Premium)
	}
	if n, _ := st.NoteByID(u.AccountID, id); n.Open() != 1 {
		t.Fatal("ticked by someone else")
	}
	if w := post(h, path+"/actions", tick, token); w.Code != http.StatusNoContent {
		t.Fatalf("a tick: %d", w.Code)
	}
	if n, _ := st.NoteByID(u.AccountID, id); n.Open() != 0 {
		t.Fatal("not ticked")
	}
	if w := post(h, path+"/share", nil, token); w.Code != http.StatusBadRequest {
		t.Fatalf("sharing nothing: %d", w.Code)
	}

	// Undo: the owner's, once, and never an error.
	w := post(h, path+"/delete", nil, token)
	back := w.Header().Get("Location")
	if w = get(h, back, token); !strings.Contains(w.Body.String(), path+"/restore") {
		t.Fatalf("no Undo on %s", back)
	}
	post(h, path+"/restore", nil, other)
	if _, err := st.NoteByID(u.AccountID, id); err == nil {
		t.Fatal("someone else brought it back")
	}
	for range 2 {
		if w = post(h, path+"/restore", nil, token); w.Code != http.StatusSeeOther {
			t.Fatalf("undo: %d", w.Code)
		}
	}
	if _, err := st.NoteByID(u.AccountID, id); err != nil {
		t.Fatalf("undo: %v", err)
	}
}

// A private link needs no login, shows only what was chosen, and stops when told.
func TestPrivateLink(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	st.CreateLine(u.AccountID, "joesbnb", "Joe's")
	st.SetPlan(u.AccountID, store.Premium)
	token, _, _ := st.NewSession(u.ID)
	id := writtenNote(t, st, "joesbnb", "Bonjour Joe")
	path := "/dashboard/notes/" + itoa(id)
	w := post(h, path+"/share", url.Values{"summary": {"1"}}, token)
	var a struct{ URL, Until string }
	if err := json.Unmarshal(w.Body.Bytes(), &a); err != nil || a.Until == "" {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
	_, link, ok := strings.Cut(a.URL, "/n/")
	if !ok {
		t.Fatalf("the link: %s", a.URL)
	}
	link = "/n/" + link
	w = get(h, link, "")
	body := w.Body.String()
	if w.Code != http.StatusOK || !strings.Contains(body, "Summary: Bonjour Joe") {
		t.Fatalf("the link: %d %s", w.Code, body)
	}
	for _, gone := range []string{"Do: Bonjour Joe", "data-paper-transcript", "/dashboard", "joe@example.com"} {
		if strings.Contains(body, gone) {
			t.Errorf("the link says %q", gone)
		}
	}
	for name, want := range map[string]string{"Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "private, no-store"} {
		if got := w.Header().Get(name); got != want {
			t.Errorf("%s: %q", name, got)
		}
	}
	if w = post(h, path+"/share/stop", nil, token); w.Code != http.StatusNoContent {
		t.Fatalf("stop: %d", w.Code)
	}
	for _, p := range []string{link, "/n/nothing"} {
		if w = get(h, p, ""); w.Code != http.StatusNotFound || !strings.Contains(w.Body.String(), "work any more") {
			t.Errorf("%s, off: %d", p, w.Code)
		}
	}
}
