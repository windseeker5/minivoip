package pages

import (
	"context"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"minivoip/assets"
	"minivoip/lines"
)

// The landing page must render without errors, with and without minivoip's
// own line to call.
// Notes are sold as built, in the dashboard, with their limit, and the page says
// plainly that calls can be recorded.
func TestHomeOnNotes(t *testing.T) {
	var b strings.Builder
	if err := Home(false, nil, "https://voip.example").Render(context.Background(), &b); err != nil {
		t.Fatal(err)
	}
	page := b.String()
	for _, want := range []string{"Notes after each call, meeting and voicemail", "In your dashboard, up to 10 hours a month", "Are calls recorded?", "Callers are told first"} {
		if !strings.Contains(page, want) {
			t.Errorf("the landing page doesn't say %q", want)
		}
	}
	for _, not := range []string{">Soon<", "in your app after each call", "when the call notes are ready", "othing is recorded"} {
		if strings.Contains(page, not) {
			t.Errorf("the landing page still says %q", not)
		}
	}
}

func TestHomeRenders(t *testing.T) {
	if err := Home(false, nil, "https://voip.example").Render(context.Background(), io.Discard); err != nil {
		t.Fatal(err)
	}
	line := &lines.Line{Name: "ken", Greeting: "Hi, you've reached minivoip.", GreetingAudio: "prompt-x.webm",
		Options: []lines.Option{{Key: "1", Label: "Book a demo", Action: lines.Ring}}}
	var b strings.Builder
	if err := Home(false, line, "https://voip.example").Render(context.Background(), &b); err != nil {
		t.Fatal(err)
	}
	page := b.String()
	if strings.Count(page, `href="/call/ken"`) != 3 || !strings.Contains(page, "data-call-us") {
		t.Error(`"Call us now" should call minivoip's own line: the hero, the questions' "ask me" and the bottom`)
	}
	if strings.Contains(strings.ToLower(page), "free while in beta") || strings.Contains(page, "free line") {
		t.Error("Basic isn't free any more; only a promo code makes it free")
	}
	if !strings.Contains(page, `action="/premium"`) || !strings.Contains(page, "$10") {
		t.Error("Premium is $10 and starts with an email (POST /premium)")
	}
	if !strings.Contains(page, "Let people call you from your website, in one click.") || strings.Count(page, `class="lp-step"`) != 6 {
		t.Error("the hero should say it in one line, then show the call in six steps")
	}
	if !strings.Contains(page, "Show them your screen") || !strings.Contains(page, "Notes written for you") || !strings.Contains(page, "<em>Premium</em>") {
		t.Error("the hero's last steps should be Premium's: show them your screen, then the notes")
	}
	if strings.Contains(page, "data-voice") {
		t.Error("the hero's voice player is gone")
	}
	if !strings.Contains(page, "https://voip.example/call/") {
		t.Error("the code to paste should use this site's address")
	}
	if strings.Contains(page, "Joe") {
		t.Error("the Joe's B&B sample is gone from the landing page")
	}
}

// The colour band plays one call on the owner's computer and phone. As sent, it
// rests on the last shot (the notes) with every step lit, so it reads the same
// without the script or with less motion, and every picture it shows exists.
func TestHomeCallLoop(t *testing.T) {
	var b strings.Builder
	if err := Home(false, nil, "https://voip.example").Render(context.Background(), &b); err != nil {
		t.Fatal(err)
	}
	page := b.String()
	if strings.Contains(page, "Answer on your computer or your phone.") || !strings.Contains(page, "Same app on both.") {
		t.Error("the band has no heading of its own; its first step says it's the same app on both")
	}
	if !strings.Contains(page, "Every call, written up for you.") || !strings.Contains(page, "the transcript, a summary and the to-do list") || strings.Contains(page, "The call is recorded") {
		t.Error("the band's last step says what you get after every call: transcript, summary, to-do list")
	}
	if !strings.Contains(page, `data-call-loop data-shot="6"`) || !strings.Contains(page, "voip.example/dashboard/notes") {
		t.Error("the loop should rest on its last shot, the notes, in this site's address")
	}
	if strings.Count(page, `lp-card is-now`) != 1 || strings.Count(page, `class="lp-card"`) != len(loopSteps)-1 || !strings.Contains(page, "5 of 5") {
		t.Error("as sent, the band shows its last step, the notes, with every bar filled")
	}
	pics := regexp.MustCompile(`/assets/landing/([a-z0-9-]+\.webp)`).FindAllStringSubmatch(page, -1)
	if len(pics) != 11 {
		t.Errorf("the loop shows 11 screens, not %d", len(pics))
	}
	for _, p := range pics {
		if _, err := fs.Stat(assets.Assets, "landing/"+p[1]); err != nil {
			t.Errorf("the loop's screen %s is missing from assets/landing (node scripts/landing-loop/render.mjs)", p[1])
		}
	}
	if strings.Contains(page, "Jean-Fran") {
		t.Error("the loop's caller is made up (Marc), never a real person")
	}
}

// TestLandingPreview writes the landing page for tests/e2e/landing.mjs, which
// plays the call loop headless without the Go server.
func TestLandingPreview(t *testing.T) {
	dir := os.Getenv("MINIVOIP_PREVIEW")
	if dir == "" {
		t.Skip("set MINIVOIP_PREVIEW to write preview files")
	}
	var b strings.Builder
	if err := Home(false, nil, "https://voip.example.com").Render(context.Background(), &b); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "landing.html"), []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
}
