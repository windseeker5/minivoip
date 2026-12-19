package store

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"time"
)

// A private link to a note (/n/<token>): whoever has it reads the parts the owner
// chose, for ShareDays, until the owner turns it off.

// ShareDays is how long a private link works.
const ShareDays = 30

// Parts is what of a note is shared.
type Parts struct {
	Summary    bool // the summary and what was decided
	Actions    bool
	Transcript bool
}

func (p Parts) Any() bool { return p.Summary || p.Actions || p.Transcript }

// Share is one private link.
type Share struct {
	Token string
	Parts
	ExpiresAt string // UTC "YYYY-MM-DD HH:MM:SS"
}

// Expires is ExpiresAt in this machine's time zone.
func (s Share) Expires() time.Time {
	t, _ := time.ParseInLocation(time.DateTime, s.ExpiresAt, time.UTC)
	return t.Local()
}

// ShareNote makes a private link to some of a note. Asking again for the same parts
// gives the same link with a new 30 days; other parts get a link of their own, so
// a link sent earlier never shows more than it did.
func (s *Store) ShareNote(accountID, id int64, p Parts) (Share, error) {
	if !p.Any() {
		return Share{}, fmt.Errorf("a link to nothing")
	}
	if _, err := s.NoteByID(accountID, id); err != nil {
		return Share{}, err
	}
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return Share{}, err
	}
	share := Share{Parts: p}
	// An expired link never comes back to life: whoever had it may not be meant to.
	if _, err := s.db.Exec("DELETE FROM note_share WHERE note_id = ? AND expires_at <= datetime('now')", id); err != nil {
		return Share{}, err
	}
	err := s.db.QueryRow(`INSERT INTO note_share (token, note_id, summary, actions, transcript, expires_at) VALUES (?, ?, ?, ?, ?, datetime('now', ?))
		ON CONFLICT (note_id, summary, actions, transcript) DO UPDATE SET expires_at = excluded.expires_at RETURNING token, expires_at`,
		base64.RawURLEncoding.EncodeToString(b), id, p.Summary, p.Actions, p.Transcript, fmt.Sprintf("+%d days", ShareDays)).Scan(&share.Token, &share.ExpiresAt)
	return share, err
}

// Shares lists a note's links that still work, newest first.
func (s *Store) Shares(accountID, id int64) ([]Share, error) {
	rows, err := s.db.Query(`SELECT h.token, h.summary, h.actions, h.transcript, h.expires_at FROM note_share h JOIN note n ON n.id = h.note_id
		WHERE h.note_id = ? AND n.account_id = ? AND h.expires_at > datetime('now') ORDER BY h.expires_at DESC, h.created_at DESC`, id, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []Share
	for rows.Next() {
		var h Share
		if err := rows.Scan(&h.Token, &h.Summary, &h.Actions, &h.Transcript, &h.ExpiresAt); err != nil {
			return nil, err
		}
		list = append(list, h)
	}
	return list, rows.Err()
}

// StopShares turns off every link to a note.
func (s *Store) StopShares(accountID, id int64) error {
	_, err := s.db.Exec("DELETE FROM note_share WHERE note_id = (SELECT id FROM note WHERE id = ? AND account_id = ?)", id, accountID)
	return err
}

// SharedNote is the note behind a link, and what of it to show: ErrNotFound once
// the link expired or was turned off, the note deleted, or the account left Premium
// (its owner couldn't turn the link off any more).
func (s *Store) SharedNote(token string) (Note, Share, error) {
	h := Share{Token: token}
	var account, id int64
	err := s.db.QueryRow(`SELECT n.account_id, n.id, h.summary, h.actions, h.transcript, h.expires_at
		FROM note_share h JOIN note n ON n.id = h.note_id JOIN account a ON a.id = n.account_id
		WHERE h.token = ? AND h.expires_at > datetime('now') AND n.deleted_at IS NULL AND a.plan = 'premium'`, token).
		Scan(&account, &id, &h.Summary, &h.Actions, &h.Transcript, &h.ExpiresAt)
	if err != nil {
		return Note{}, Share{}, notFound(err)
	}
	n, err := s.NoteByID(account, id)
	return n, h, err
}
