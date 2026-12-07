package users

import (
	"context"
	"testing"
)

func TestAdminAccountsReportState(t *testing.T) {
	s, ctx := newService(t), context.Background()
	ana, _ := s.SetPassword(ctx, "ana@example.com", "correct horse")
	bob, _ := s.SetPassword(ctx, "bob@example.com", "correct horse")
	find := func(id string) AdminAccount {
		t.Helper()
		all, err := s.AdminAccounts(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for _, a := range all {
			if a.ID == id {
				return a
			}
		}
		t.Fatalf("account %s missing", id)
		return AdminAccount{}
	}
	if a := find(ana.ID); a.Locked || a.LastSeen != 0 || a.CreatedAt == 0 {
		t.Fatalf("fresh account: %+v", a)
	}
	for range maxFailures {
		s.Login(ctx, "ana@example.com", "wrong", "")
	}
	if !find(ana.ID).Locked || find(bob.ID).Locked {
		t.Fatal("only the account with failed sign-ins is locked")
	}
	if _, err := s.Unlock(ctx, "ana@example.com"); err != nil || find(ana.ID).Locked {
		t.Fatalf("still locked after unlock: %v", err)
	}
	if _, err := s.NewSession(ctx, bob.ID); err != nil {
		t.Fatal(err)
	}
	if find(bob.ID).LastSeen == 0 {
		t.Fatal("a session should count as activity")
	}
}
