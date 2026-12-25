package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// The assets path serves files, never a folder listing or the Go file that
// embeds them (both in production and with `task dev`).
func TestAssetsNoListing(t *testing.T) {
	for _, dev := range []string{"", "true"} {
		t.Setenv("SHADCN_TEMPL_DEV", dev)
		t.Setenv("TEMPL_DEV_MODE", "")
		t.Setenv("GO_ENV", "")
		mux := http.NewServeMux()
		setupAssetsRoutes(mux)
		for path, want := range map[string]int{
			"/assets/":              404,
			"/assets/js/":           404,
			"/assets/assets.go":     404,
			"/assets/js/call.js":    200,
			"/assets/css/fonts.css": 200,
		} {
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
			if rec.Code != want {
				t.Errorf("dev=%q %s: %d, want %d", dev, path, rec.Code, want)
			}
		}
	}
}
