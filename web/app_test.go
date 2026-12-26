package web

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"minivoip/lines"
	"minivoip/store"
)

// The app's Account screen saves the business name, the owner's name and the
// language without leaving the page; the dashboard's Business tab keeps the
// owner's own name.
func TestAppAccount(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	token, _, _ := st.NewSession(u.ID)
	if err := st.CreateLine(u.AccountID, "joesbnb", "Joe's B&B"); err != nil {
		t.Fatal(err)
	}
	if w := post(h, "/app/account", url.Values{"business": {"Joe's"}}, ""); w.Code != http.StatusSeeOther {
		t.Fatalf("logged out: %d", w.Code)
	}
	for _, bad := range []url.Values{
		{"business": {"  "}},
		{"business": {"Joe's"}, "language": {"de"}},
		{"business": {string(make([]byte, 101))}},
	} {
		if w := post(h, "/app/account", bad, token); w.Code != http.StatusUnprocessableEntity {
			t.Errorf("%v: %d", bad, w.Code)
		}
	}
	w := post(h, "/app/account", url.Values{"business": {"Auberge des Pins"}, "owner": {"Joe"}, "language": {"en"}}, token)
	if w.Code != http.StatusNoContent {
		t.Fatalf("saving: %d %s", w.Code, w.Body)
	}
	l, _ := st.LineForAccount(u.AccountID)
	if l.Business != "Auberge des Pins" || l.Owner != "Joe" || l.Greeting != lines.StarterGreeting("Auberge des Pins") {
		t.Fatalf("saved %q %q %q", l.Business, l.Owner, l.Greeting)
	}
	if lang, _ := st.Language(u.AccountID); lang != store.English {
		t.Fatalf("language %q", lang)
	}
	// Renaming the business on the dashboard keeps "Joe".
	if w := post(h, "/dashboard/business", url.Values{"business": {"Les Pins"}}, token); w.Code != http.StatusSeeOther {
		t.Fatalf("dashboard rename: %d", w.Code)
	}
	if l, _ := st.LineForAccount(u.AccountID); l.Business != "Les Pins" || l.Owner != "Joe" {
		t.Fatalf("after the dashboard: %q %q", l.Business, l.Owner)
	}
	// An empty name: callers see the business's.
	post(h, "/app/account", url.Values{"business": {"Les Pins"}, "owner": {""}}, token)
	if l, _ := st.LineForAccount(u.AccountID); l.Owner != "Les Pins" {
		t.Fatalf("empty owner: %q", l.Owner)
	}
}

// Undo in the app gets its call list back; the dashboard's goes to its Calls.
func TestVoicemailRestoreBack(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	token, _, _ := st.NewSession(u.ID)
	for back, want := range map[string]string{"/app/calls": "/app/calls", "": "/dashboard/calls", "https://evil.example": "/dashboard/calls"} {
		w := post(h, "/voicemail/1/restore", url.Values{"back": {back}}, token)
		if w.Code != http.StatusSeeOther || w.Header().Get("Location") != want {
			t.Errorf("back %q: %d %s", back, w.Code, w.Header().Get("Location"))
		}
	}
}

// A logo from the app's Account screen comes back as its new address; a
// file that isn't a picture is refused in plain words.
func TestAppLogo(t *testing.T) {
	_, st, h := testSite(t)
	u, _ := st.CreateAccount("joe@example.com", "long-enough", "")
	token, _, _ := st.NewSession(u.ID)
	if err := st.CreateLine(u.AccountID, "joesbnb", "Joe's B&B"); err != nil {
		t.Fatal(err)
	}
	send := func(file []byte) *httptest.ResponseRecorder {
		var b bytes.Buffer
		mw := multipart.NewWriter(&b)
		mw.WriteField("from", "app")
		fw, _ := mw.CreateFormFile("logo", "logo.png")
		fw.Write(file)
		mw.Close()
		r := httptest.NewRequest("POST", "/dashboard/logo", &b)
		r.Header.Set("Content-Type", mw.FormDataContentType())
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set("Cookie", sessionCookie+"="+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	if w := send([]byte("not a picture")); w.Code != http.StatusUnprocessableEntity {
		t.Fatalf("not a picture: %d", w.Code)
	}
	var pic bytes.Buffer
	png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 64, 64)))
	w := send(pic.Bytes())
	var got struct{ Logo string }
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &got) != nil {
		t.Fatalf("saving: %d %s", w.Code, w.Body)
	}
	if l, _ := st.LineForAccount(u.AccountID); got.Logo != "/logo/"+l.Logo || l.Logo == "" {
		t.Fatalf("answer %q, saved %q", got.Logo, l.Logo)
	}
}
