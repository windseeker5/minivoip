package pages

import "context"

type viewerKey struct{}

// Viewer is the logged-in user, as the page templates need it.
type Viewer struct {
	// Admin is minivoip staff: the account menu links to the admin page.
	Admin bool
	// NewMessages counts the unheard voicemails for the Calls tab; it is
	// only called when a dashboard page renders.
	NewMessages func() int
	// Premium says whether the account is on Premium, for what only Premium has;
	// also only called when a dashboard page renders.
	Premium func() bool
	// Business names the account in the menu; also only called when a dashboard
	// page renders.
	Business func() string
	// Host is this site's address as the user sees it, like https://voip.dresdell.com.
	Host string
	// AppVersion is the Android app phones download, "" when unknown; also only
	// called when a dashboard page renders.
	AppVersion func() string
}

// WithViewer tells the page templates who is logged in.
func WithViewer(ctx context.Context, v Viewer) context.Context {
	return context.WithValue(ctx, viewerKey{}, v)
}

func viewer(ctx context.Context) Viewer {
	v, _ := ctx.Value(viewerKey{}).(Viewer)
	return v
}

func isAdmin(ctx context.Context) bool { return viewer(ctx).Admin }

func onBasic(ctx context.Context) bool {
	f := viewer(ctx).Premium
	return f != nil && !f()
}

func appVersion(ctx context.Context) string {
	if f := viewer(ctx).AppVersion; f != nil {
		return f()
	}
	return ""
}

func newMessages(ctx context.Context) int {
	if f := viewer(ctx).NewMessages; f != nil {
		return f()
	}
	return 0
}

// accountName is the business, at the foot of the dashboard's menu.
func accountName(ctx context.Context) string {
	if f := viewer(ctx).Business; f != nil {
		if name := f(); name != "" {
			return name
		}
	}
	return "Your account"
}
