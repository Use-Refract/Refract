package store

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"sync"
)

// ErrUnreadable: a sealed value that this key can't open, because it was sealed
// with another REFRACT_SECRET_KEY (a restore with a new key) or is damaged.
// Callers treat it as nothing stored, so the person can connect again; see
// Unreadable.
var ErrUnreadable = errors.New("sealed with another REFRACT_SECRET_KEY, or damaged")

// GetSetting returns the value for key, or "" if unset.
func GetSetting(ctx context.Context, db *sql.DB, key string) (string, error) {
	var v string
	err := db.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

// SetSetting upserts key. An empty value deletes it.
func SetSetting(ctx context.Context, db *sql.DB, key, value string) error {
	if value == "" {
		_, err := db.ExecContext(ctx, `DELETE FROM settings WHERE key = ?`, key)
		return err
	}
	_, err := db.ExecContext(ctx, `INSERT INTO settings (key, value) VALUES (?, ?)
		ON CONFLICT (key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}

// ParseKey decodes a base64 32-byte AES-256 key (REFRACT_SECRET_KEY).
func ParseKey(b64 string) ([]byte, error) {
	key, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(key) != 32 {
		return nil, errors.New("REFRACT_SECRET_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)")
	}
	return key, nil
}

// Seal encrypts plaintext with AES-GCM. aad binds the ciphertext to its use
// (e.g. the settings key) so it can't be swapped into another slot.
func Seal(key, plaintext []byte, aad string) (string, error) {
	gcm, err := newGCM(key)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	rand.Read(nonce)
	return base64.StdEncoding.EncodeToString(gcm.Seal(nonce, nonce, plaintext, []byte(aad))), nil
}

// Unseal reverses Seal.
func Unseal(key []byte, sealed, aad string) ([]byte, error) {
	gcm, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	raw, err := base64.StdEncoding.DecodeString(sealed)
	if err != nil || len(raw) < gcm.NonceSize() {
		return nil, fmt.Errorf("unseal: %w", ErrUnreadable)
	}
	pt, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], []byte(aad))
	if err != nil {
		return nil, fmt.Errorf("unseal: %w", ErrUnreadable)
	}
	return pt, nil
}

var unreadableLogged sync.Map

// Unreadable reports whether err is ErrUnreadable for the setting key, and logs
// it once per key while the server runs (the key only, never the value). The
// caller then treats the record as gone: reading finds nothing, and saving or
// clearing replaces it.
func Unreadable(err error, key string) bool {
	if !errors.Is(err, ErrUnreadable) {
		return false
	}
	if _, seen := unreadableLogged.LoadOrStore(key, true); !seen {
		slog.Warn("a stored credential can't be read with this REFRACT_SECRET_KEY; it counts as not connected until it is connected again", "setting", key)
	}
	return true
}

func newGCM(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// UserKey scopes a setting to one user. Sealing with the scoped key as AAD
// also binds the ciphertext to that user.
func UserKey(userID, key string) string { return "user/" + userID + "/" + key }
