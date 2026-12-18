package projects

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// Commits on the same project wait for each other instead of failing on
// .git/index.lock.
func TestConcurrentCheckpoints(t *testing.T) {
	s, id := newTurnProject(t)
	var wg sync.WaitGroup
	errs := make(chan error, 8*5)
	for n := range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range 5 {
				os.WriteFile(filepath.Join(s.Path(id), fmt.Sprintf("f%d.tex", n)), []byte(fmt.Sprintf("%d\n", i)), 0o644)
				if _, err := s.Checkpoint(ownerCtx, id, "c"); err != nil {
					errs <- err
				}
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
	if out, err := git(ownerCtx, s.Path(id), "status", "--porcelain"); err != nil || out != "" {
		t.Fatalf("working copy after checkpoints: %q %v", out, err)
	}
}

// A file written between `git add` and the commit (an autosave arriving
// meanwhile) is not an error: it goes into the next checkpoint.
func TestCheckpointWithAWriteAfterAdd(t *testing.T) {
	s, id := newTurnProject(t)
	if _, err := s.Checkpoint(ownerCtx, id, "c"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { testHookAfterAdd = nil })
	testHookAfterAdd = func(dir string) {
		if err := os.WriteFile(filepath.Join(dir, "late.tex"), []byte("late\n"), 0o644); err != nil {
			t.Error(err)
		}
	}
	if committed, err := s.Checkpoint(ownerCtx, id, "c"); err != nil || committed {
		t.Fatalf("Checkpoint = %v, %v; want nothing to commit and no error", committed, err)
	}
	testHookAfterAdd = nil
	if committed, err := s.Checkpoint(ownerCtx, id, "c"); err != nil || !committed {
		t.Fatalf("next Checkpoint = %v, %v; want the late file committed", committed, err)
	}
}

// Auto-push after every commit doesn't collide with the next commit.
func TestAutoPushDoesNotCollide(t *testing.T) {
	s, id, _ := remoteProject(t)
	errs := make(chan error, 5)
	s.OnCommit = func(ctx context.Context, id string) { errs <- s.Push(ctx, id) }
	commits := 0 // a push's own checkpoint may take the next edit first
	for i := range 5 {
		os.WriteFile(filepath.Join(s.Path(id), "main.tex"), []byte(fmt.Sprintf("v%d\n", i)), 0o644)
		committed, err := s.Checkpoint(ownerCtx, id, "c")
		if err != nil {
			t.Fatal(err)
		}
		if committed {
			commits++
		}
	}
	for range commits {
		select {
		case err := <-errs:
			if err != nil {
				t.Error(err)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("auto-push did not finish")
		}
	}
}

// An assistant turn runs from start to accept while the user's copy keeps
// being committed (compiles, auto-save checkpoints).
func TestTurnWhileCheckpointing(t *testing.T) {
	s, id := newTurnProject(t)
	errs := make(chan error, 10)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := range 10 {
			os.WriteFile(filepath.Join(s.Path(id), "main.tex"), []byte(fmt.Sprintf("v%d\n", i)), 0o644)
			if _, err := s.Checkpoint(ownerCtx, id, "c"); err != nil {
				errs <- err
			}
		}
	}()
	base := aiTurn(t, s, id, "t1")
	if _, conflicts, err := s.AcceptTurn(ownerCtx, id, "t1", base, nil, "ai: work"); err != nil || conflicts != nil {
		t.Errorf("accept: %v %v", conflicts, err)
	}
	if err := s.EndTurn(ownerCtx, id, "t1"); err != nil {
		t.Error(err)
	}
	<-done
	close(errs)
	for err := range errs {
		t.Error(err)
	}
}

// A conditional save that arrives while EditFiles reads and rewrites a file
// waits for it, and then finds the file changed instead of overwriting it.
func TestEditFilesHoldsTheLock(t *testing.T) {
	s, id := newProject(t)
	before, _, err := s.ReadFile(ownerCtx, id, "main.tex")
	if err != nil {
		t.Fatal(err)
	}
	var before0 time.Time
	if p, err := s.Get(ownerCtx, id); err == nil {
		before0 = p.UpdatedAt
	}
	time.Sleep(1100 * time.Millisecond) // updated_at counts seconds
	read := make(chan struct{})
	saved := make(chan error, 1)
	err = s.EditFiles(ownerCtx, id, func(root *os.Root) (bool, error) {
		b, err := root.ReadFile("main.tex")
		if err != nil {
			return false, err
		}
		go func() {
			close(read)
			_, err := s.WriteFileIf(ownerCtx, id, "main.tex", strings.NewReader("the editor's save"), WriteCond{IfMatch: ETag(before)})
			saved <- err
		}()
		<-read
		time.Sleep(100 * time.Millisecond) // the save is waiting for the lock now
		return true, root.WriteFile("main.tex", append(b, "% cited\n"...), 0o644)
	})
	if err != nil {
		t.Fatal(err)
	}
	var changed *ErrFileChanged
	if err := <-saved; !errors.As(err, &changed) {
		t.Fatalf("the save during the edit: %v, want ErrFileChanged", err)
	}
	if b, _, _ := s.ReadFile(ownerCtx, id, "main.tex"); string(b) != string(before)+"% cited\n" {
		t.Fatalf("main.tex = %q", b)
	}
	if p, err := s.Get(ownerCtx, id); err != nil || !p.UpdatedAt.After(before0) {
		t.Fatalf("updated_at %v (was %v), %v; want it moved", p.UpdatedAt, before0, err)
	}
}

// A panic in fn releases the lock: the server recovers from a handler's panic
// and keeps running, and the project's next save must not wait forever.
func TestEditFilesUnlocksWhenFnPanics(t *testing.T) {
	s, id := newProject(t)
	func() {
		defer func() {
			if recover() == nil {
				t.Error("fn's panic did not reach the caller")
			}
		}()
		s.EditFiles(ownerCtx, id, func(*os.Root) (bool, error) { panic("boom") })
	}()
	m, _ := repoLocks.Load(id)
	if !m.(*sync.Mutex).TryLock() {
		t.Fatal("the project is still locked after fn panicked")
	}
	m.(*sync.Mutex).Unlock()
}

func TestEditFilesWithoutAChangeOrProject(t *testing.T) {
	s, id := newProject(t)
	p0, _ := s.Get(ownerCtx, id)
	time.Sleep(1100 * time.Millisecond)
	if err := s.EditFiles(ownerCtx, id, func(*os.Root) (bool, error) { return false, nil }); err != nil {
		t.Fatal(err)
	}
	if p, _ := s.Get(ownerCtx, id); !p.UpdatedAt.Equal(p0.UpdatedAt) {
		t.Errorf("updated_at moved without a change: %v → %v", p0.UpdatedAt, p.UpdatedAt)
	}
	called := false
	err := s.EditFiles(ownerCtx, "nope", func(*os.Root) (bool, error) { called = true; return true, nil })
	if !errors.Is(err, ErrNotFound) || called {
		t.Errorf("unknown project: %v, fn called %v", err, called)
	}
}
