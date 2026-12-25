package pages

import (
	"fmt"
	"math"
)

// brandStops are the logo's bar colours, orange to blue.
var brandStops = [][3]float64{
	{0xf3, 0x84, 0x0f}, {0xf4, 0x64, 0x22}, {0xe3, 0x1a, 0x5a},
	{0x9f, 0x15, 0x74}, {0x5a, 0x26, 0x92}, {0x14, 0x34, 0x95},
}

// brandColor picks the colour at t (0 to 1) along the logo's bars.
func brandColor(t float64) string {
	p := min(t, 0.9999) * float64(len(brandStops)-1)
	i, f := int(p), p-math.Floor(p)
	a, b := brandStops[i], brandStops[i+1]
	return fmt.Sprintf("rgb(%d,%d,%d)", int(a[0]+(b[0]-a[0])*f), int(a[1]+(b[1]-a[1])*f), int(a[2]+(b[2]-a[2])*f))
}

// voiceBar is one bar of a drawn voice in the call window (the bar's live
// voice, the talking view, the message being recorded): its height in percent
// and its colour along the logo's, orange to blue.
type voiceBar struct {
	Pct   int
	Color string
}

// voiceWave draws n bars of a made-up voice, the same for a given seed (the
// page moves them with the real voice).
func voiceWave(n, seed int) []voiceBar {
	bars := make([]voiceBar, n)
	s, prev := seed, 0.5
	for i := range bars {
		s = (s*9301 + 49297) % 233280
		v := 0.55*prev + 0.45*float64(s)/233280
		prev = v
		env := math.Pow(math.Sin(math.Pi*(float64(i)+0.5)/float64(n)), 0.45)
		gap := 1.0
		if i%11 == 7 || i%17 == 3 {
			gap = 0.35
		}
		bars[i] = voiceBar{min(max(3, int(100*env*v*gap*1.25)), 100), brandColor(float64(i) / float64(n))}
	}
	return bars
}

func (b voiceBar) style() string {
	return fmt.Sprintf("height:%d%%;--c:%s", b.Pct, b.Color)
}
