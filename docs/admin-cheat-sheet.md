# Cheat sheet: inviting a tester

The same steps sit at the top of the Admin page ("Invite a tester").

## 1. Make a code

- Go to **https://voip.dresdell.com/login** and log in with your own account.
- Open **Your account** (bottom of the side menu), then **Admin**.
  Or go straight to **https://voip.dresdell.com/admin/promo**.
- Under **New code**: leave Code empty (it makes a random one), pick **Basic** or **Premium**,
  type **1** in "How many sign ups" (one person per code is safest), then **Create the code**.

## 2. Send the invite

minivoip sends **no email**. You send the invite yourself, by Messenger, text or email.

- Right after you make a code, the page shows **The invite to paste** with **Copy in French** and
  **Copy in English**. In the list, every active code also has **Invite FR** and **EN** buttons.
- Paste it in Messenger. It looks like this:

```
Salut! Voici ton code pour essayer minivoip : AB12CD34

1. Crée ton compte (le code est déjà rempli) :
https://voip.dresdell.com/signup?code=AB12CD34

2. Pour l'installer sur ton ordi et ton téléphone Android, étape par étape :
https://voip.dresdell.com/install?lang=fr

Pour l'app Android, envoie-moi l'adresse Gmail de ton téléphone, pour que je t'ajoute au test sur Google Play.

Merci d'essayer! Dis-moi tout ce qui te semble bizarre.
```

## 3. Android: add their Gmail to Google Play

The Android app is in Google Play's **Internal testing**: Google only lets in the Gmail addresses
on its list. Anyone else sees "app not available".

- When they send their Gmail address: **https://play.google.com/console**, then minivoip,
  **Test and release**, **Testing**, **Internal testing**, the **Testers** tab, open the email list, add
  the address, **Save**.
- Then they open https://voip.dresdell.com/download/minivoip.apk on their phone (or scan the QR code
  in the guide), tap **Become a tester**, then install from Google Play.

## The setup guide they get

- Web page: **https://voip.dresdell.com/install** (French: `/install?lang=fr`), with "Save as PDF".
- PDF files to attach: `docs/tester-guide/minivoip-setup-en.pdf` and `minivoip-setup-fr.pdf`
  (made by `node tests/e2e/guide.mjs`, which also takes the guide's pictures).

## Later

- **Move to Premium / Basic**: the Accounts list on the same Admin page.
- **Stop a code**: Revoke. People who already signed up keep their account, but it is no longer free.
