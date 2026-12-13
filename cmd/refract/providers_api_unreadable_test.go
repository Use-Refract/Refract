package main

import (
	"bytes"
	"context"
	"net/http"
	"testing"

	"github.com/ponytojas/Refract/internal/providers"
	"github.com/ponytojas/Refract/internal/store"
)

// Restored with another secret key: Settings lists no providers and says why,
// and removing one clears the record instead of answering 500 (#107).
func TestProvidersSealedWithAnotherKey(t *testing.T) {
	h, db := newAIServer(t, false)
	other := &providers.Store{DB: db, Key: bytes.Repeat([]byte{7}, 32)}
	if err := other.Save(context.Background(), "ana", providers.Config{ID: "oa", Kind: "openai", APIKey: "sk-old"}); err != nil {
		t.Fatal(err)
	}
	var st struct {
		Configured []any `json:"configured"`
		Unreadable bool  `json:"unreadable"`
	}
	if code := call(t, h, "GET", "/api/providers", &st); code != http.StatusOK || len(st.Configured) != 0 || !st.Unreadable {
		t.Fatalf("list: %d %+v", code, st)
	}
	st.Unreadable = true
	if code := call(t, h, "DELETE", "/api/providers/oa", &st); code != http.StatusOK || st.Unreadable {
		t.Fatalf("delete: %d %+v", code, st)
	}
}

// The GitHub account reads as not connected.
func TestGitHubAccountSealedWithAnotherKey(t *testing.T) {
	_, db := newAIServer(t, false)
	sealed, _ := store.Seal(bytes.Repeat([]byte{7}, 32), []byte(`{"token":"gho_x"}`), githubKey("ana"))
	store.SetSetting(context.Background(), db, githubKey("ana"), sealed)
	a := &remoteAPI{db: db, key: make([]byte, 32)}
	if acc, err := a.account(context.Background(), "ana"); err != nil || acc != nil {
		t.Fatalf("account = %+v, %v", acc, err)
	}
}
