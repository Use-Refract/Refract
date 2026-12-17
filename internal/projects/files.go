package projects

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// ErrBadPath rejects a file path from the API (outside the project, or git/build internals).
var ErrBadPath = errors.New("invalid path")

// MaxFileSize caps a single write (editor save or asset upload).
const MaxFileSize = 50 << 20

// FileEntry is one item of the project tree.
type FileEntry struct {
	Path  string `json:"path"`
	Dir   bool   `json:"dir"`
	Size  int64  `json:"size"`
	MTime int64  `json:"mtime"`
}

// checkPath validates an API path. os.Root already confines access to the
// project; this also keeps .git (whose config git would execute) and .refract
// out of reach, which os.Root alone would allow.
func checkPath(p string) (string, error) {
	clean, skip, _, err := cleanName(p)
	if err != nil || skip || isJunk(p) {
		return "", fmt.Errorf("%w: %q", ErrBadPath, p)
	}
	return clean, nil
}

// root opens a project's directory for confined access, after checking the id exists.
func (s *Service) root(ctx context.Context, id string) (*os.Root, error) {
	if _, err := s.Get(ctx, id); err != nil {
		return nil, err
	}
	return os.OpenRoot(s.Path(id))
}

// ListFiles returns every file and folder (sorted), excluding .git and .refract.
func (s *Service) ListFiles(ctx context.Context, id string) ([]FileEntry, error) {
	if _, err := s.Get(ctx, id); err != nil {
		return nil, err
	}
	dir := s.Path(id)
	out := []FileEntry{}
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if p == dir {
			return nil
		}
		if d.IsDir() && (d.Name() == ".git" || d.Name() == ".refract") {
			return filepath.SkipDir
		}
		if !d.IsDir() && !d.Type().IsRegular() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		e := FileEntry{Path: filepath.ToSlash(rel), Dir: d.IsDir(), MTime: info.ModTime().Unix()}
		if !e.Dir {
			e.Size = info.Size()
		}
		out = append(out, e)
		return nil
	})
	slices.SortFunc(out, func(a, b FileEntry) int { return strings.Compare(a.Path, b.Path) })
	return out, err
}

// ReadFile returns a file's bytes and whether it looks like text (UTF-8, no NUL).
func (s *Service) ReadFile(ctx context.Context, id, p string) ([]byte, bool, error) {
	p, err := checkPath(p)
	if err != nil {
		return nil, false, err
	}
	root, err := s.root(ctx, id)
	if err != nil {
		return nil, false, err
	}
	defer root.Close()
	b, err := root.ReadFile(p)
	if err != nil {
		return nil, false, err
	}
	head := b[:min(len(b), 8192)]
	text := !slices.Contains(head, 0) && utf8.Valid(trimPartialRune(head))
	return b, text, nil
}

// trimPartialRune drops a rune cut in half at the end of a prefix.
func trimPartialRune(b []byte) []byte {
	for i := 0; i < utf8.UTFMax && len(b) > 0; i++ {
		if utf8.Valid(b) {
			return b
		}
		b = b[:len(b)-1]
	}
	return b
}

// ETag is the strong validator of a file's bytes: the quoted SHA-256 in hex.
func ETag(b []byte) string {
	sum := sha256.Sum256(b)
	return `"` + hex.EncodeToString(sum[:]) + `"`
}

// ErrFileChanged is a write refused because the file is not what the caller
// last saw. ETag is the file's current one ("" when it doesn't exist).
type ErrFileChanged struct{ ETag string }

func (e *ErrFileChanged) Error() string { return "the file changed since it was loaded" }

// WriteCond makes a write conditional. IfMatch is the ETag the file must have
// now; IfNoneMatch (create-only) requires that it doesn't exist. Both empty:
// write unconditionally.
type WriteCond struct {
	IfMatch     string
	IfNoneMatch bool
}

// WriteFile creates or replaces a file atomically (temp file + rename), creating parent folders.
func (s *Service) WriteFile(ctx context.Context, id, p string, r io.Reader) error {
	_, err := s.WriteFileIf(ctx, id, p, r, WriteCond{})
	return err
}

// WriteFileIf is WriteFile with a precondition, checked and applied under the
// project's lock (the one restores, pulls and accepted AI changes hold), so
// two writers can't both pass the check. It returns the new ETag.
func (s *Service) WriteFileIf(ctx context.Context, id, p string, r io.Reader, cond WriteCond) (string, error) {
	p, err := checkPath(p)
	if err != nil {
		return "", err
	}
	if _, err := s.Get(ctx, id); err != nil {
		return "", err
	}
	root, err := os.OpenRoot(s.Path(id))
	if err != nil {
		return "", err
	}
	defer root.Close()
	// The content goes to a temp file (at the project root, so no folder has to
	// exist yet) first, outside the lock; only the check, the folders and the
	// rename are inside it.
	suffix := make([]byte, 6)
	rand.Read(suffix)
	tmp := saveTempPrefix + hex.EncodeToString(suffix)
	f, err := root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return "", err
	}
	defer root.Remove(tmp) // no-op after the rename
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(r, MaxFileSize+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", err
	}
	if n > MaxFileSize {
		return "", fmt.Errorf("%w: file larger than %d MB", ErrTooLarge, MaxFileSize>>20)
	}
	unlock := lockRepo(id)
	defer unlock()
	fi, err := root.Stat(p)
	if err == nil && fi.IsDir() {
		return "", fmt.Errorf("%w: %q is a folder", ErrBadPath, p)
	}
	if cond.IfMatch != "" || cond.IfNoneMatch {
		cur := ""
		if err == nil {
			b, rerr := root.ReadFile(p)
			if rerr != nil {
				return "", rerr
			}
			cur = ETag(b)
		}
		if (cond.IfNoneMatch && err == nil) || (cond.IfMatch != "" && cond.IfMatch != cur) {
			return "", &ErrFileChanged{ETag: cur}
		}
	}
	if d := path.Dir(p); d != "." {
		if err := root.MkdirAll(d, 0o755); err != nil {
			return "", err
		}
	}
	if err := root.Rename(tmp, p); err != nil {
		return "", err
	}
	return `"` + hex.EncodeToString(h.Sum(nil)) + `"`, s.touch(ctx, id)
}

// EditFiles runs fn on a project's files under the project's lock, the one
// every write of the file API, a restore, a pull and a checkpoint take: what
// fn reads can't change before it writes, a save can't land in between and
// be overwritten, and no commit sees a file half written. When fn reports a
// change, the project counts as updated. fn must stay inside root and must
// not call the service's other methods that take the lock.
func (s *Service) EditFiles(ctx context.Context, id string, fn func(root *os.Root) (changed bool, err error)) error {
	root, err := s.root(ctx, id)
	if err != nil {
		return err
	}
	defer root.Close()
	defer lockRepo(id)() // deferred: a panic in fn must not leave the project locked
	changed, err := fn(root)
	if err != nil || !changed {
		return err
	}
	return s.touch(ctx, id)
}

// Mkdir creates a folder (and parents).
func (s *Service) Mkdir(ctx context.Context, id, p string) error {
	p, err := checkPath(p)
	if err != nil {
		return err
	}
	root, err := s.root(ctx, id)
	if err != nil {
		return err
	}
	defer root.Close()
	return root.MkdirAll(p, 0o755)
}

// Move renames a file or folder; it never overwrites an existing target.
func (s *Service) Move(ctx context.Context, id, from, to string) error {
	from, err := checkPath(from)
	if err != nil {
		return err
	}
	if to, err = checkPath(to); err != nil {
		return err
	}
	if to == from || strings.HasPrefix(to, from+"/") {
		return fmt.Errorf("%w: cannot move %q into itself", ErrBadPath, from)
	}
	root, err := s.root(ctx, id)
	if err != nil {
		return err
	}
	defer root.Close()
	defer lockRepo(id)()
	if _, err := root.Lstat(to); err == nil {
		return fmt.Errorf("%w: %q already exists", fs.ErrExist, to)
	}
	if d := path.Dir(to); d != "." {
		if err := root.MkdirAll(d, 0o755); err != nil {
			return err
		}
	}
	if err := root.Rename(from, to); err != nil {
		return err
	}
	return s.touch(ctx, id)
}

// Remove deletes a file or a folder with its content.
func (s *Service) Remove(ctx context.Context, id, p string) error {
	p, err := checkPath(p)
	if err != nil {
		return err
	}
	root, err := s.root(ctx, id)
	if err != nil {
		return err
	}
	defer root.Close()
	defer lockRepo(id)()
	if _, err := root.Lstat(p); err != nil {
		return err
	}
	if err := root.RemoveAll(p); err != nil {
		return err
	}
	return s.touch(ctx, id)
}

func (s *Service) touch(ctx context.Context, id string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE projects SET updated_at = ? WHERE id = ?`, time.Now().Unix(), id)
	return err
}
