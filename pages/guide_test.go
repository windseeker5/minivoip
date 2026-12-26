package pages

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/a-h/templ"

	"minivoip/store"
)

func TestInviteMessage(t *testing.T) {
	base := "https://voip.example.com"
	fr, en := InviteMessage(base, "JOE2026", false), InviteMessage(base, "JOE2026", true)
	for _, want := range []string{"JOE2026", base + "/signup?code=JOE2026", base + "/install?lang=fr"} {
		if !strings.Contains(fr, want) {
			t.Errorf("French invite lacks %q:\n%s", want, fr)
		}
	}
	for _, want := range []string{"JOE2026", base + "/signup?code=JOE2026", base + "/install\n"} {
		if !strings.Contains(en, want) {
			t.Errorf("English invite lacks %q:\n%s", want, en)
		}
	}
	if strings.Contains(en+fr, "MiniVoIP") || strings.Contains(en+fr, "Minivoip") {
		t.Error("the product name is always minivoip, lowercase")
	}
}

func TestGuideRenders(t *testing.T) {
	base := "https://voip.example.com"
	en, fr := render(t, Guide(base, store.English)), render(t, Guide(base, store.French))
	for _, page := range []string{en, fr} {
		if strings.Contains(page, "Gmail") {
			t.Error("the guide still asks for a Gmail address")
		}
		for _, want := range []string{base + "/signup", base + "/app", base + "/download/minivoip.apk", "/qr/android.svg", "Google Play", "data-print", `data-guide-step="android"`} {
			if !strings.Contains(page, want) {
				t.Errorf("guide lacks %q", want)
			}
		}
	}
	if !strings.Contains(en, `lang="en"`) || !strings.Contains(fr, `lang="fr"`) || !strings.Contains(fr, "Installer minivoip") {
		t.Error("each guide is in its own language")
	}
}

func samplePromos() []store.PromoCode {
	return []store.PromoCode{
		{Code: "JOE2026", Plan: store.Premium, MaxUses: 1, CreatedAt: "2026-12-24 10:00:00"},
		{Code: "FAMILLE", Plan: store.Basic, TimesUsed: 2, Accounts: []string{"marie@example.com", "luc@example.com"}, CreatedAt: "2026-11-02 10:00:00"},
		{Code: "OLD", Plan: store.Basic, Revoked: true, CreatedAt: "2026-10-01 10:00:00"},
	}
}

func TestPromoPageInvites(t *testing.T) {
	page := render(t, PromoPage("https://voip.example.com", "ken@example.com", samplePromos(), nil, nil, PromoForm{Fresh: "JOE2026"}, "JOE2026 is ready"))
	for _, want := range []string{`id="invite"`, `data-fresh-invite="JOE2026"`, `id="invite-fr-JOE2026"`, `id="invite-en-FAMILLE"`, "/signup?code=JOE2026", "dashboard.js"} {
		if !strings.Contains(page, want) {
			t.Errorf("admin page lacks %q", want)
		}
	}
	if strings.Contains(page, `id="invite-fr-OLD"`) {
		t.Error("a revoked code has no invite to copy")
	}
}

// TestGuidePreview writes the guide, the admin page and sign up for
// tests/e2e/guide.mjs (MINIVOIP_PREVIEW is its folder).
func TestGuidePreview(t *testing.T) {
	dir := os.Getenv("MINIVOIP_PREVIEW")
	if dir == "" {
		t.Skip("set MINIVOIP_PREVIEW to write preview files")
	}
	base := os.Getenv("MINIVOIP_GUIDE_BASE")
	if base == "" {
		base = "https://voip.dresdell.com"
	}
	files := map[string]templ.Component{
		"guide-en.html": Guide(base, store.English),
		"guide-fr.html": Guide(base, store.French),
		"admin.html":    PromoPage(base, "ken@example.com", samplePromos(), nil, nil, PromoForm{Fresh: "JOE2026"}, "JOE2026 is ready: it gives Premium. Copy the invite below and paste it to the person."),
		"signup.html":   Signup(AccountForm{Promo: "JOE2026"}),
	}
	for name, c := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(render(t, c)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
