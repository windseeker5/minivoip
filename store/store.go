// Package store keeps accounts, users, sessions, lines and menus in one
// SQLite file. Tables and columns are described in docs/data-dictionary.md;
// change both together.
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	_ "modernc.org/sqlite"
)

// ErrNotFound is returned when a row doesn't exist.
var ErrNotFound = errors.New("not found")

type Store struct {
	db *sql.DB
	// Dir is the folder holding the database; audio files go under it.
	Dir string
	// recording keeps pieces of recordings from landing in the wrong order.
	recording sync.Mutex
}

// migrations run in order; PRAGMA user_version remembers how many ran.
// Never edit one that has shipped: add a new one.
var migrations = []string{
	// 1: accounts, users, sessions, lines, menu options, promo codes.
	`
	CREATE TABLE account (
		id          INTEGER PRIMARY KEY,
		name        TEXT NOT NULL,
		promo_code  TEXT REFERENCES promo_code(code),
		created_at  TEXT NOT NULL DEFAULT (datetime('now'))
	);
	CREATE TABLE user (
		id            INTEGER PRIMARY KEY,
		account_id    INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
		email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
		password_hash TEXT NOT NULL,
		created_at    TEXT NOT NULL DEFAULT (datetime('now'))
	);
	CREATE TABLE session (
		token       TEXT PRIMARY KEY,
		user_id     INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
		expires_at  TEXT NOT NULL
	);
	CREATE TABLE line (
		id          INTEGER PRIMARY KEY,
		account_id  INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
		name        TEXT NOT NULL UNIQUE,
		business    TEXT NOT NULL,
		owner_name  TEXT NOT NULL,
		greeting    TEXT NOT NULL,
		created_at  TEXT NOT NULL DEFAULT (datetime('now'))
	);
	CREATE TABLE menu_option (
		id        INTEGER PRIMARY KEY,
		line_id   INTEGER NOT NULL REFERENCES line(id) ON DELETE CASCADE,
		position  INTEGER NOT NULL,
		key       TEXT NOT NULL,
		label     TEXT NOT NULL,
		action    TEXT NOT NULL CHECK (action IN ('ring', 'play', 'link', 'voicemail')),
		say       TEXT NOT NULL DEFAULT '',
		url       TEXT NOT NULL DEFAULT '',
		UNIQUE (line_id, key)
	);
	CREATE TABLE promo_code (
		code        TEXT PRIMARY KEY COLLATE NOCASE,
		valid_from  TEXT,
		valid_to    TEXT,
		max_uses    INTEGER NOT NULL DEFAULT 0,
		times_used  INTEGER NOT NULL DEFAULT 0,
		revoked     INTEGER NOT NULL DEFAULT 0,
		created_at  TEXT NOT NULL DEFAULT (datetime('now'))
	);
	`,
	// 2: voicemail messages (audio files live in <data dir>/voicemail/).
	`
	CREATE TABLE voicemail (
		id           INTEGER PRIMARY KEY,
		line_id      INTEGER NOT NULL REFERENCES line(id) ON DELETE CASCADE,
		option       TEXT NOT NULL DEFAULT '',
		duration_ms  INTEGER NOT NULL DEFAULT 0,
		file         TEXT NOT NULL,
		content_type TEXT NOT NULL,
		listened     INTEGER NOT NULL DEFAULT 0,
		created_at   TEXT NOT NULL DEFAULT (datetime('now'))
	);
	CREATE INDEX voicemail_line ON voicemail(line_id, created_at);
	`,
	// 3: recorded prompts (files live in <data dir>/prompts/).
	`
	ALTER TABLE line ADD COLUMN greeting_audio TEXT NOT NULL DEFAULT '';
	ALTER TABLE menu_option ADD COLUMN say_audio TEXT NOT NULL DEFAULT '';
	`,
	// 4: phones that get push notifications, and server settings (VAPID keys).
	`
	CREATE TABLE device (
		id          INTEGER PRIMARY KEY,
		account_id  INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
		endpoint    TEXT NOT NULL UNIQUE,
		p256dh      TEXT NOT NULL,
		auth        TEXT NOT NULL,
		user_agent  TEXT NOT NULL DEFAULT '',
		created_at  TEXT NOT NULL DEFAULT (datetime('now'))
	);
	CREATE TABLE setting (
		key    TEXT PRIMARY KEY,
		value  TEXT NOT NULL
	);
	`,
	// 5: admins (promo code page).
	`
	ALTER TABLE user ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
	`,
	// 6: delivery receipts for push notifications (kept 14 days).
	`
	CREATE TABLE push_log (
		id         INTEGER PRIMARY KEY,
		device_id  INTEGER NOT NULL,
		line       TEXT NOT NULL,
		call_id    TEXT NOT NULL DEFAULT '',
		kind       TEXT NOT NULL,
		sent_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
		result     TEXT NOT NULL DEFAULT '',
		shown_at   TEXT,
		shown_as   TEXT NOT NULL DEFAULT '',
		phone_note TEXT NOT NULL DEFAULT ''
	);
	CREATE INDEX push_log_sent ON push_log(sent_at);
	`,
	// 7: call history, voicemails tied to their call, and the owner's
	// Available switch.
	`
	CREATE TABLE call_log (
		id          INTEGER PRIMARY KEY,
		line_id     INTEGER NOT NULL REFERENCES line(id) ON DELETE CASCADE,
		call_id     TEXT NOT NULL UNIQUE,
		option      TEXT NOT NULL DEFAULT '',
		outcome     TEXT NOT NULL CHECK (outcome IN ('answered', 'missed', 'declined', 'away')),
		started_at  TEXT NOT NULL,
		answered_at TEXT,
		ended_at    TEXT NOT NULL
	);
	CREATE INDEX call_log_line ON call_log(line_id, started_at);
	ALTER TABLE voicemail ADD COLUMN call_id TEXT NOT NULL DEFAULT '';
	ALTER TABLE line ADD COLUMN away_until TEXT NOT NULL DEFAULT '';
	`,
	// 8: plans. An account is Basic or Premium; a promo code gives one of
	// them. Admins' accounts start on Premium.
	`
	ALTER TABLE account ADD COLUMN plan TEXT NOT NULL DEFAULT 'basic' CHECK (plan IN ('basic', 'premium'));
	ALTER TABLE promo_code ADD COLUMN plan TEXT NOT NULL DEFAULT 'basic' CHECK (plan IN ('basic', 'premium'));
	UPDATE account SET plan = 'premium' WHERE id IN (SELECT account_id FROM user WHERE is_admin = 1);
	`,
	// 9: the business's logo (a file name under logos/), shown to callers
	// instead of its initials.
	`
	ALTER TABLE line ADD COLUMN logo TEXT NOT NULL DEFAULT '';
	`,
	// 10: people who asked for Premium on the landing page (no payments yet:
	// Ken writes back and sets them up).
	`
	CREATE TABLE premium_request (
		id          INTEGER PRIMARY KEY,
		email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
		created_at  TEXT NOT NULL DEFAULT (datetime('now'))
	);
	`,
	// 11: the voicemail greeting, one per line. A "Take a voicemail" choice's
	// own message becomes it, so nobody loses their words or recording.
	`
	ALTER TABLE line ADD COLUMN voicemail_text TEXT NOT NULL DEFAULT '';
	ALTER TABLE line ADD COLUMN voicemail_audio TEXT NOT NULL DEFAULT '';
	UPDATE line SET
		voicemail_text = COALESCE((SELECT say FROM menu_option o WHERE o.line_id = line.id AND o.action = 'voicemail' AND o.say <> '' ORDER BY o.position LIMIT 1), ''),
		voicemail_audio = COALESCE((SELECT say_audio FROM menu_option o WHERE o.line_id = line.id AND o.action = 'voicemail' AND o.say_audio <> '' ORDER BY o.position LIMIT 1), '');
	`,
	// 12: recordings belong to the account that made them, and a session
	// keeps only the hash of its token (hashSessions converts the old ones).
	`
	CREATE TABLE prompt (
		name        TEXT PRIMARY KEY,
		account_id  INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
		created_at  TEXT NOT NULL DEFAULT (datetime('now'))
	);
	INSERT OR IGNORE INTO prompt (name, account_id)
		SELECT greeting_audio, account_id FROM line WHERE greeting_audio <> ''
		UNION SELECT voicemail_audio, account_id FROM line WHERE voicemail_audio <> ''
		UNION SELECT o.say_audio, l.account_id FROM menu_option o JOIN line l ON l.id = o.line_id WHERE o.say_audio <> '';
	ALTER TABLE session ADD COLUMN hashed INTEGER NOT NULL DEFAULT 0;
	`,
	// 13: how big each voicemail file is, for the mailbox limits
	// (sizeVoicemails fills it in for the old ones).
	`
	ALTER TABLE voicemail ADD COLUMN size INTEGER NOT NULL DEFAULT 0;
	`,
	// 14: the language of an account's call notes. Existing accounts get French.
	`
	ALTER TABLE account ADD COLUMN language TEXT NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'en'));
	`,
	// 15: Premium notes (transcript, summary, next actions) and the hours they
	// used, kept apart so deleting a note doesn't give its hours back.
	`
	CREATE TABLE note (
		id           INTEGER PRIMARY KEY,
		account_id   INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
		line_id      INTEGER NOT NULL REFERENCES line(id) ON DELETE CASCADE,
		kind         TEXT NOT NULL CHECK (kind IN ('voicemail', 'call', 'room')),
		status       TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'working', 'done', 'failed', 'skipped')),
		reason       TEXT NOT NULL DEFAULT '',
		language     TEXT NOT NULL CHECK (language IN ('fr', 'en')),
		audio        TEXT NOT NULL DEFAULT '',
		audio_type   TEXT NOT NULL DEFAULT '',
		seconds      INTEGER NOT NULL DEFAULT 0,
		transcript   TEXT NOT NULL DEFAULT '',
		summary      TEXT NOT NULL DEFAULT '',
		next_actions TEXT NOT NULL DEFAULT '',
		tries        INTEGER NOT NULL DEFAULT 0,
		next_try     TEXT NOT NULL DEFAULT (datetime('now')),
		created_at   TEXT NOT NULL DEFAULT (datetime('now')),
		done_at      TEXT
	);
	CREATE INDEX note_account ON note(account_id, created_at);
	CREATE INDEX note_status ON note(status, next_try);
	CREATE TABLE note_usage (
		account_id  INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
		day         TEXT NOT NULL,
		seconds     INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (account_id, day)
	);
	CREATE INDEX note_usage_day ON note_usage(day);
	`,
	// 16: a voicemail's note. Deleting the message deletes the note
	// (DeleteVoicemail); a message that expires leaves its note behind.
	`
	ALTER TABLE note ADD COLUMN voicemail_id INTEGER REFERENCES voicemail(id) ON DELETE SET NULL;
	CREATE INDEX note_voicemail ON note(voicemail_id);
	`,
	// 17: the "Take notes" switch, on unless the owner turns it off.
	`
	ALTER TABLE account ADD COLUMN take_notes INTEGER NOT NULL DEFAULT 1;
	`,
	// 18: a call's note and its recording as it arrives, piece by piece.
	`
	ALTER TABLE note ADD COLUMN call_id TEXT NOT NULL DEFAULT '';
	ALTER TABLE note ADD COLUMN parts INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE note ADD COLUMN audio_size INTEGER NOT NULL DEFAULT 0;
	CREATE UNIQUE INDEX note_call ON note(call_id) WHERE call_id <> '';
	`,
	// 19: who came to a meeting, as they named themselves at the door.
	`
	ALTER TABLE note ADD COLUMN people TEXT NOT NULL DEFAULT '';
	`,
	// 20: how much of a recording its browser reckons it missed.
	`
	ALTER TABLE note ADD COLUMN missed_seconds INTEGER NOT NULL DEFAULT 0;
	`,
	// 21: what the services really bill for (a call's two channels are billed
	// apart), and how much of it voicemails used: strangers can leave those.
	`
	ALTER TABLE note_usage ADD COLUMN billed INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE note_usage ADD COLUMN voicemail INTEGER NOT NULL DEFAULT 0;
	UPDATE note_usage SET billed = seconds;
	`,
	// 22: notes that say more: a title, the caller's name, what was decided and the
	// topics with their times (store/written.go). next_actions becomes a list of
	// {text, due, done}; older notes keep their plain sentences, read as such.
	`
	ALTER TABLE note ADD COLUMN title TEXT NOT NULL DEFAULT '';
	ALTER TABLE note ADD COLUMN caller TEXT NOT NULL DEFAULT '';
	ALTER TABLE note ADD COLUMN decisions TEXT NOT NULL DEFAULT '';
	ALTER TABLE note ADD COLUMN topics TEXT NOT NULL DEFAULT '';
	ALTER TABLE note ADD COLUMN rewritten INTEGER NOT NULL DEFAULT 0;
	`,
	// 23: Undo after deleting a note or a message: deleted ones wait a little
	// before they're gone for good (purgeDeleted).
	`
	ALTER TABLE note ADD COLUMN deleted_at TEXT;
	ALTER TABLE voicemail ADD COLUMN deleted_at TEXT;
	`,
	// 24: a note's private links: who has one reads the parts chosen, nothing else,
	// until it expires or the owner turns it off.
	`
	CREATE TABLE note_share (
		token      TEXT PRIMARY KEY,
		note_id    INTEGER NOT NULL REFERENCES note(id) ON DELETE CASCADE,
		summary    INTEGER NOT NULL,
		actions    INTEGER NOT NULL,
		transcript INTEGER NOT NULL,
		expires_at TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT (datetime('now')),
		UNIQUE (note_id, summary, actions, transcript)
	);
	`,
}

// Open opens (and creates or upgrades) the database file at path.
func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	// immediate: a transaction takes its turn to write from the start. One that reads
	// first and writes later would fail at once if another wrote in between.
	dsn := "file:" + path + "?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_txlock=immediate"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	s := &Store{db: db, Dir: filepath.Dir(path)}
	err = s.migrate()
	if err == nil {
		err = s.hashSessions()
	}
	if err == nil {
		err = s.sizeVoicemails()
	}
	if err == nil {
		err = os.Chmod(path, 0o600) // accounts and keys: nobody else on this machine reads them
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) migrate() error {
	var version int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	for i := version; i < len(migrations); i++ {
		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(migrations[i]); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration %d: %w", i+1, err)
		}
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", i+1)); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}
