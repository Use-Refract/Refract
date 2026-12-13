package store

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"
)

func TestSealRoundTrip(t *testing.T) {
	key := make([]byte, 32)
	rand.Read(key)
	sealed, err := Seal(key, []byte("secret"), "slot-a")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains([]byte(sealed), []byte("secret")) {
		t.Fatal("plaintext leaked into ciphertext")
	}
	pt, err := Unseal(key, sealed, "slot-a")
	if err != nil || string(pt) != "secret" {
		t.Fatalf("Unseal = %q, %v", pt, err)
	}
	if _, err := Unseal(key, sealed, "slot-b"); err == nil {
		t.Fatal("Unseal with other aad succeeded")
	}
	other := make([]byte, 32)
	rand.Read(other)
	if _, err := Unseal(other, sealed, "slot-a"); err == nil {
		t.Fatal("Unseal with other key succeeded")
	}
}

func TestParseKey(t *testing.T) {
	if _, err := ParseKey("c2hvcnQ="); err == nil {
		t.Fatal("short key accepted")
	}
	if _, err := ParseKey("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="); err != nil {
		t.Fatal(err)
	}
}

func TestSettings(t *testing.T) {
	ctx := context.Background()
	db, err := Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, v := range []string{"one", "two", ""} {
		if err := SetSetting(ctx, db, "k", v); err != nil {
			t.Fatal(err)
		}
		if got, _ := GetSetting(ctx, db, "k"); got != v {
			t.Fatalf("got %q, want %q", got, v)
		}
	}
}

// A value sealed with another key (a restore with a new REFRACT_SECRET_KEY) or
// damaged is ErrUnreadable, and Unreadable logs it once per setting, without
// the value.
func TestUnsealWithAnotherKeyIsUnreadable(t *testing.T) {
	a, b := make([]byte, 32), make([]byte, 32)
	rand.Read(a)
	rand.Read(b)
	sealed, _ := Seal(a, []byte("secret"), "user/u/providers")
	for name, v := range map[string]string{"other key": sealed, "damaged": "not base64!"} {
		if _, err := Unseal(b, v, "user/u/providers"); !errors.Is(err, ErrUnreadable) {
			t.Fatalf("%s: err = %v", name, err)
		}
	}

	var logs bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	defer slog.SetDefault(old)
	_, err := Unseal(b, sealed, "user/u/once")
	for range 3 {
		if !Unreadable(err, "user/u/once") {
			t.Fatal("not unreadable")
		}
	}
	if n := strings.Count(logs.String(), "can't be read"); n != 1 || strings.Contains(logs.String(), sealed) || !strings.Contains(logs.String(), "user/u/once") {
		t.Fatalf("logged %d times: %s", n, logs.String())
	}
	if Unreadable(errors.New("database is locked"), "user/u/once") || Unreadable(nil, "k") {
		t.Fatal("other errors are not unreadable")
	}
}
