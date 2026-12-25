package pages

import "net/url"

// InviteMessage is what Ken pastes in Messenger, a text or an email to give
// someone a promo code: minivoip sends nothing itself. base is the site's
// address (https://voip.dresdell.com). French unless english.
func InviteMessage(base, code string, english bool) string {
	signup := base + "/signup?code=" + url.QueryEscape(code)
	if english {
		return "Hi! Here is your code to try minivoip: " + code + "\n\n" +
			"1. Make your account (the code is already filled in):\n" + signup + "\n\n" +
			"2. Put it on your computer and your Android phone, step by step:\n" + base + "/install\n\n" +
			"For the Android app, send me the Gmail address you use on your phone, so I can add you to the test on Google Play.\n\n" +
			"Thanks for testing! Tell me anything that feels odd."
	}
	return "Salut! Voici ton code pour essayer minivoip : " + code + "\n\n" +
		"1. Crée ton compte (le code est déjà rempli) :\n" + signup + "\n\n" +
		"2. Pour l'installer sur ton ordi et ton téléphone Android, étape par étape :\n" + base + "/install?lang=fr\n\n" +
		"Pour l'app Android, envoie-moi l'adresse Gmail de ton téléphone, pour que je t'ajoute au test sur Google Play.\n\n" +
		"Merci d'essayer! Dis-moi tout ce qui te semble bizarre."
}
