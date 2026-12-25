package calls

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func dial(t *testing.T, srv *httptest.Server, role string) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/?line=joesbnb&role=" + role
	c, _, err := websocket.Dial(context.Background(), url, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return c
}

// ready connects a phone app and waits until the hub has it.
func ready(t *testing.T, srv *httptest.Server) *websocket.Conn {
	t.Helper()
	c := dial(t, srv, "owner")
	send(t, c, Message{Type: "hello"})
	expect(t, c, "ready")
	return c
}

func send(t *testing.T, c *websocket.Conn, m Message) {
	t.Helper()
	if err := wsjson.Write(context.Background(), c, m); err != nil {
		t.Fatal(err)
	}
}

func expect(t *testing.T, c *websocket.Conn, typ string) Message {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	var m Message
	if err := wsjson.Read(ctx, c, &m); err != nil {
		t.Fatalf("waiting for %q: %v", typ, err)
	}
	if m.Type != typ {
		t.Fatalf("got %q, want %q", m.Type, typ)
	}
	return m
}

func TestAnsweredCall(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	answered := make(chan string, 1)
	h.OnAnswered = func(line, callID string) { answered <- callID }
	srv := httptest.NewServer(h)
	defer srv.Close()
	if h.OwnersOnline("joesbnb") != 0 {
		t.Fatal("no phone app is open yet")
	}
	owner := ready(t, srv)
	visitor := dial(t, srv, "visitor")
	if n := h.OwnersOnline("joesbnb"); n != 1 {
		t.Fatalf("OwnersOnline = %d, want 1 (a visitor isn't a phone app)", n)
	}

	send(t, visitor, Message{Type: "call", Option: "Talk to Joe"})
	id := expect(t, visitor, "ringing").ID
	if m := expect(t, owner, "incoming"); m.ID != id || m.Option != "Talk to Joe" {
		t.Fatalf("incoming = %+v", m)
	}

	send(t, owner, Message{Type: "accept", ID: id})
	expect(t, visitor, "accepted")
	if got := <-answered; got != id {
		t.Fatalf("OnAnswered got %q, want %q", got, id)
	}

	send(t, visitor, Message{Type: "offer", ID: id, SDP: "v=0 offer"})
	if m := expect(t, owner, "offer"); m.SDP != "v=0 offer" {
		t.Fatalf("offer = %+v", m)
	}
	send(t, owner, Message{Type: "answer", ID: id, SDP: "v=0 answer"})
	expect(t, visitor, "answer")

	send(t, visitor, Message{Type: "hangup", ID: id})
	expect(t, owner, "hangup")
}

func TestNoAnswer(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	h.RingTimeout = 100 * time.Millisecond
	srv := httptest.NewServer(h)
	defer srv.Close()
	owner := ready(t, srv)
	visitor := dial(t, srv, "visitor")

	send(t, visitor, Message{Type: "call"})
	expect(t, visitor, "ringing")
	expect(t, owner, "incoming")
	token := expect(t, visitor, "no-answer").Token
	expect(t, owner, "missed")

	if p, ok := h.UseVoicemailToken(token); !ok || p.Line != "joesbnb" || p.CallID == "" {
		t.Fatalf("voicemail token: %+v %v", p, ok)
	}
	if _, ok := h.UseVoicemailToken(token); ok {
		t.Fatal("a voicemail token works only once")
	}
}

func TestVoicemailChoice(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	srv := httptest.NewServer(h)
	defer srv.Close()
	visitor := dial(t, srv, "visitor")
	send(t, visitor, Message{Type: "voicemail", Option: "Leave a message"})
	token := expect(t, visitor, "voicemail").Token
	if p, ok := h.UseVoicemailToken(token); !ok || p.Option != "Leave a message" || p.CallID != "" {
		t.Fatalf("token: %+v %v", p, ok)
	}
}

func TestBusy(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	srv := httptest.NewServer(h)
	defer srv.Close()
	first := dial(t, srv, "visitor")
	send(t, first, Message{Type: "call"})
	expect(t, first, "ringing")

	second := dial(t, srv, "visitor")
	send(t, second, Message{Type: "call", Option: "Book a room"})
	token := expect(t, second, "busy").Token
	if p, ok := h.UseVoicemailToken(token); !ok || p.Option != "Book a room" {
		t.Fatalf("a busy line offers a message: %+v %v", p, ok)
	}
}

// records collects the hub's finished calls.
func records(h *Hub) chan Record {
	ch := make(chan Record, 4)
	h.OnEnd = func(line string, r Record) { ch <- r }
	return ch
}

func TestCallHistory(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	ended := records(h)
	srv := httptest.NewServer(h)
	defer srv.Close()
	owner := ready(t, srv)
	visitor := dial(t, srv, "visitor")

	// Answered, then hung up.
	send(t, visitor, Message{Type: "call", Option: "Book a room"})
	id := expect(t, visitor, "ringing").ID
	expect(t, owner, "incoming")
	send(t, owner, Message{Type: "accept", ID: id})
	expect(t, visitor, "accepted")
	send(t, owner, Message{Type: "hangup", ID: id})
	expect(t, visitor, "hangup")
	r := <-ended
	if r.ID != id || r.Outcome != "answered" || r.Option != "Book a room" || r.Answered.IsZero() || r.Ended.Before(r.Answered) {
		t.Fatalf("answered call = %+v", r)
	}

	// Declined: the caller is offered voicemail for that call.
	send(t, visitor, Message{Type: "call"})
	id = expect(t, visitor, "ringing").ID
	expect(t, owner, "incoming")
	send(t, owner, Message{Type: "decline", ID: id})
	token := expect(t, visitor, "no-answer").Token
	expect(t, owner, "missed")
	if r := <-ended; r.Outcome != "declined" || !r.Answered.IsZero() {
		t.Fatalf("declined call = %+v", r)
	}
	if p, _ := h.UseVoicemailToken(token); p.CallID != id {
		t.Fatalf("voicemail pass = %+v, want call %s", p, id)
	}

	// The caller hangs up while it rings.
	send(t, visitor, Message{Type: "call"})
	id = expect(t, visitor, "ringing").ID
	expect(t, owner, "incoming")
	send(t, visitor, Message{Type: "hangup", ID: id})
	if r := <-ended; r.Outcome != "missed" {
		t.Fatalf("hung-up call = %+v", r)
	}
}

func TestAway(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	h.Available = func(string) bool { return false }
	ended := records(h)
	srv := httptest.NewServer(h)
	defer srv.Close()
	owner := ready(t, srv)
	visitor := dial(t, srv, "visitor")

	send(t, visitor, Message{Type: "call", Option: "Talk to us"})
	m := expect(t, visitor, "no-answer")
	if r := <-ended; r.Outcome != "away" || r.ID != m.ID {
		t.Fatalf("away call = %+v", r)
	}
	if p, ok := h.UseVoicemailToken(m.Token); !ok || p.CallID != m.ID {
		t.Fatalf("away voicemail pass = %+v %v", p, ok)
	}
	// The phone app never rang.
	send(t, owner, Message{Type: "hello"})
	expect(t, owner, "ready")
}

// The Android app's ring screen declines over HTTP, not the socket.
func TestDeclineFromOutside(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	srv := httptest.NewServer(h)
	defer srv.Close()
	visitor := dial(t, srv, "visitor")

	send(t, visitor, Message{Type: "call"})
	id := expect(t, visitor, "ringing").ID
	if h.Decline("joesbnb", "someothercall") {
		t.Fatal("declined a call that isn't ringing")
	}
	if !h.Decline("joesbnb", id) {
		t.Fatal("Decline didn't find the ringing call")
	}
	if m := expect(t, visitor, "no-answer"); m.Token == "" {
		t.Fatal("a declined caller should be offered voicemail")
	}
	if h.Decline("joesbnb", id) {
		t.Fatal("declined twice")
	}
}

func TestLimits(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	ended := records(h)
	calls, messages := true, true
	h.AllowCall = func(r *http.Request, line string) bool { return calls }
	h.AllowVoicemail = func(r *http.Request, line string) bool { return messages }
	srv := httptest.NewServer(h)
	defer srv.Close()
	owner := ready(t, srv)
	visitor := dial(t, srv, "visitor")

	// Too many calls: no ring, no call history, voicemail instead.
	calls = false
	send(t, visitor, Message{Type: "call"})
	if m := expect(t, visitor, "no-answer"); m.Token == "" {
		t.Fatalf("a limited call is offered voicemail: %+v", m)
	}
	send(t, owner, Message{Type: "hello"})
	expect(t, owner, "ready") // and no "incoming" before it
	select {
	case r := <-ended:
		t.Fatalf("a limited call isn't in the call history: %+v", r)
	default:
	}

	// Too many messages: "limited", without a voicemail pass.
	messages = false
	send(t, visitor, Message{Type: "voicemail"})
	if m := expect(t, visitor, "limited"); m.Token != "" {
		t.Fatalf("limited = %+v", m)
	}
	calls = true
	send(t, visitor, Message{Type: "call"})
	id := expect(t, visitor, "ringing").ID
	expect(t, owner, "incoming")
	send(t, owner, Message{Type: "decline", ID: id})
	expect(t, visitor, "limited")
}

// A browser that sent junk and stopped answering can't hold the hub's lock
// while its socket closes: everyone else's calls would freeze for seconds.
func TestStuckSocketDoesNotFreezeTheHub(t *testing.T) {
	var ended atomic.Bool
	h := NewHub(func(string) bool { return true })
	h.CanAnswer = func(r *http.Request, line string) bool { return !ended.Load() }
	srv := httptest.NewServer(h)
	defer srv.Close()
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/?line=joesbnb&role=owner"
	c, _, err := websocket.Dial(context.Background(), url, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	for end := time.Now().Add(2 * time.Second); h.OwnersOnline("joesbnb") == 0 && time.Now().Before(end); {
		time.Sleep(5 * time.Millisecond)
	}
	// Junk, and then this side never reads the server's close.
	c.Write(context.Background(), websocket.MessageText, []byte("{not json"))
	time.Sleep(50 * time.Millisecond)
	ended.Store(true)
	start := time.Now()
	h.Recheck("joesbnb")
	h.OwnersOnline("other")
	if d := time.Since(start); d > time.Second {
		t.Fatalf("the hub was held for %v", d)
	}
}

// Past the line's budget, open apps ring but sleeping phones aren't woken; with
// no app open, the caller gets voicemail right away.
func TestPastBudgetOnlyOpenAppsRing(t *testing.T) {
	var pushes atomic.Int32
	h := NewHub(func(string) bool { return true })
	h.AllowWake = func(*http.Request, string) bool { return false }
	h.OnRing = func(line, id, opt string) func() { pushes.Add(1); return func() {} }
	h.OnMissed = func(line, id string) { pushes.Add(1) }
	srv := httptest.NewServer(h)
	defer srv.Close()
	dial := func(role string) *websocket.Conn {
		c, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(srv.URL, "http")+"/?line=joesbnb&role="+role, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	v := dial("visitor")
	wsjson.Write(context.Background(), v, Message{Type: "call"})
	if m := expect(t, v, "no-answer"); m.Token == "" {
		t.Fatal("no voicemail pass")
	}
	o := dial("owner")
	for end := time.Now().Add(2 * time.Second); h.OwnersOnline("joesbnb") == 0 && time.Now().Before(end); {
		time.Sleep(5 * time.Millisecond)
	}
	wsjson.Write(context.Background(), v, Message{Type: "call"})
	expect(t, v, "ringing")
	expect(t, o, "incoming")
	wsjson.Write(context.Background(), v, Message{Type: "hangup"})
	expect(t, o, "missed")
	if pushes.Load() != 0 {
		t.Fatalf("%d pushes", pushes.Load())
	}
}

// One voicemail pass per socket.
func TestOnePassPerSocket(t *testing.T) {
	h := NewHub(func(string) bool { return true })
	srv := httptest.NewServer(h)
	defer srv.Close()
	v, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(srv.URL, "http")+"/?line=joesbnb&role=visitor", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer v.CloseNow()
	wsjson.Write(context.Background(), v, Message{Type: "voicemail"})
	first := expect(t, v, "voicemail").Token
	wsjson.Write(context.Background(), v, Message{Type: "voicemail"})
	second := expect(t, v, "voicemail").Token
	if h.VoicemailTokenValid(first) || !h.VoicemailTokenValid(second) {
		t.Fatal("only the newest pass works")
	}
	// Checking doesn't spend it; using does.
	if !h.VoicemailTokenValid(second) {
		t.Fatal("checking spent the pass")
	}
	if _, ok := h.UseVoicemailToken(second); !ok || h.VoicemailTokenValid(second) {
		t.Fatal("using it should spend it")
	}
}
