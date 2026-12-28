//go:build unix

package compile

import (
	"archive/tar"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

// What a TeX Live compile may hand back. The document decides how much it
// writes, so everything read from it has a limit.
const (
	maxTexPDF   = 1 << 30
	maxTexLog   = 64 << 20
	maxTexSync  = 1 << 30 // uncompressed
	maxAuxTotal = 64 << 20
	maxAuxFiles = 5000
)

// texStage is where a TeX Live compile runs, outside the project: src is a
// copy of its sources and work takes what the engines write. The isolated
// process sees these two folders and never the person's files.
//
// The path depends only on the project, so latexmk's records of earlier runs,
// which hold paths, stay valid from one compile to the next.
type texStage struct {
	dir     string // the job's folder
	src     string
	work    string
	project string // absolute
	srcDir  *dirHandle
	workDir *dirHandle // opened before anything runs: later swaps of the path change nothing
	workFS  *os.Root   // the same folder, for paths with subfolders
	lock    *os.File
}

// newTexStage prepares an empty stage for projectDir under jobsRoot, waiting
// while another process uses it. It also removes stages a crash left behind.
func newTexStage(ctx context.Context, jobsRoot, projectDir string) (_ *texStage, err error) {
	project, err := filepath.Abs(projectDir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(jobsRoot, 0o700); err != nil {
		return nil, err
	}
	// Paths TeX records are physical ones (macOS: /var is /private/var).
	if jobsRoot, err = filepath.EvalSymlinks(jobsRoot); err != nil {
		return nil, err
	}
	sum := sha256.Sum256([]byte(project))
	name := hex.EncodeToString(sum[:16])
	sweepStages(jobsRoot, name)

	s := &texStage{dir: filepath.Join(jobsRoot, name), project: project}
	if s.lock, err = lockStage(ctx, s.dir+".lock"); err != nil {
		return nil, err
	}
	defer func() {
		if err != nil {
			s.Close()
		}
	}()
	if err := removeStage(s.dir); err != nil {
		return nil, err
	}
	s.src, s.work = filepath.Join(s.dir, "src"), filepath.Join(s.dir, "work")
	for _, d := range []string{s.dir, s.src, s.work} {
		if err := os.Mkdir(d, 0o700); err != nil {
			return nil, err
		}
	}
	if s.srcDir, err = os.Open(s.src); err != nil {
		return nil, err
	}
	if s.workDir, err = os.Open(s.work); err != nil {
		return nil, err
	}
	if s.workFS, err = os.OpenRoot(s.work); err != nil {
		return nil, err
	}
	return s, nil
}

// Close removes the stage. Nothing may be running in it any more. Only the
// first call does anything: after it, the path may be another compile's.
func (s *texStage) Close() error {
	if s.lock == nil {
		return nil
	}
	if s.srcDir != nil {
		s.srcDir.Close()
	}
	if s.workDir != nil {
		s.workDir.Close()
	}
	if s.workFS != nil {
		s.workFS.Close()
	}
	err := removeStage(s.dir)
	unlockStage(s.lock)
	s.lock = nil
	return err
}

// removeStage deletes a stage, including folders the document made unreadable.
func removeStage(dir string) error {
	err := os.RemoveAll(dir)
	if err == nil {
		return nil
	}
	root, rerr := os.OpenRoot(dir)
	if rerr != nil {
		return err
	}
	defer root.Close()
	// WalkDir reports a folder before reading it, so the mode is fixed in time.
	_ = fs.WalkDir(root.FS(), ".", func(p string, d fs.DirEntry, werr error) error {
		if d != nil && d.IsDir() && werr == nil {
			root.Chmod(p, 0o700)
		}
		return nil
	})
	return os.RemoveAll(dir)
}

// lockStage takes the lock at p, waiting until ctx ends.
func lockStage(ctx context.Context, p string) (*os.File, error) {
	for {
		f, err := tryLockStage(p)
		if f != nil || err != nil {
			return f, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// tryLockStage takes the lock at p; both results are nil when it is held.
func tryLockStage(p string) (*os.File, error) {
	f, err := os.OpenFile(p, os.O_RDWR|os.O_CREATE|unix.O_NOFOLLOW, 0o600)
	if err != nil {
		return nil, err
	}
	for {
		err = unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if !errors.Is(err, unix.EINTR) {
			break
		}
	}
	if err != nil {
		f.Close()
		if errors.Is(err, unix.EWOULDBLOCK) {
			return nil, nil
		}
		return nil, &os.PathError{Op: "lock", Path: p, Err: err}
	}
	// The holder before removed the file as it finished: a lock on a deleted
	// file protects nothing, since the next one makes a new file.
	mine, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, err
	}
	if now, err := os.Lstat(p); err != nil || !os.SameFile(mine, now) {
		f.Close()
		return nil, nil
	}
	return f, nil
}

// unlockStage removes the lock's file while still holding it, and then lets go.
func unlockStage(f *os.File) {
	os.Remove(f.Name())
	f.Close()
}

// sweepStages removes the stages of compiles that are no longer running,
// except keep.
func sweepStages(jobsRoot, keep string) {
	entries, err := os.ReadDir(jobsRoot)
	if err != nil {
		return
	}
	for _, e := range entries {
		name := strings.TrimSuffix(e.Name(), ".lock")
		if b, err := hex.DecodeString(name); err != nil || len(b) != 16 || name == keep {
			continue // not a stage
		}
		dir := filepath.Join(jobsRoot, name)
		if f, _ := tryLockStage(dir + ".lock"); f != nil {
			removeStage(dir)
			unlockStage(f)
		}
	}
}

// CopySources copies the project's files into src. They are real copies: a
// hard link would share the person's file with the document. setup, if any,
// goes before the main file's source, and brings the fonts prepared for it.
func (s *texStage) CopySources(ctx context.Context, mainFile, setup string) error {
	from, err := os.OpenRoot(s.project)
	if err != nil {
		return err
	}
	defer from.Close()
	to, err := os.OpenRoot(s.src)
	if err != nil {
		return err
	}
	defer to.Close()
	mainFile = path.Clean(mainFile)
	copyTree := func(top string, skipInternal bool) error {
		return fs.WalkDir(from.FS(), top, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if ctx.Err() != nil {
				return ctx.Err()
			}
			internal := skipInternal && (d.Name() == ".git" || d.Name() == ".refract")
			if d.IsDir() {
				if internal {
					return fs.SkipDir
				}
				if err := to.MkdirAll(p, 0o700); err != nil {
					return err
				}
				if skipInternal { // \include{sec/a} writes sec/a.aux
					return s.workFS.MkdirAll(p, 0o700)
				}
				return nil
			}
			if internal || !d.Type().IsRegular() {
				return nil
			}
			if p == mainFile && setup != "" {
				b, err := from.ReadFile(p)
				if err != nil {
					return err
				}
				return to.WriteFile(p, withSetup(setup, b), 0o600)
			}
			return copyFile(from, to, p)
		})
	}
	if err := copyTree(".", true); err != nil {
		return err
	}
	if setup == "" {
		return nil
	}
	if _, err := from.Stat(".refract/fonts"); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return copyTree(".refract/fonts", false)
}

// copyFile copies the regular file p, with its modification time: documents
// can print it.
func copyFile(from, to *os.Root, p string) error {
	// Without O_NONBLOCK, a file swapped for a FIFO since it was listed would block.
	in, err := from.OpenFile(p, os.O_RDONLY|unix.O_NONBLOCK, 0)
	if err != nil {
		return err
	}
	defer in.Close()
	fi, err := in.Stat()
	if err != nil {
		return err
	}
	if !fi.Mode().IsRegular() {
		return nil
	}
	out, err := to.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if err := errors.Join(err, out.Close()); err != nil {
		return err
	}
	return to.Chtimes(p, fi.ModTime(), fi.ModTime())
}

// Publish moves the result name (a file directly in work) to the project's
// build folder out, replacing the one there only once it is complete. The
// error matches os.ErrNotExist when the compile didn't make it, and
// errOutputTooLarge when it is over limit.
func (s *texStage) Publish(out *dirHandle, name string, limit int64) error {
	in, err := openIn(s.workDir, name)
	if err != nil {
		return err
	}
	defer in.Close()
	return writeIn(out, name, func(w io.Writer) error {
		_, err := io.Copy(w, &cappedReader{r: in, left: limit})
		return err
	})
}

// PublishSyncTeX is Publish for a SyncTeX file, whose paths become the project's.
func (s *texStage) PublishSyncTeX(out *dirHandle, name string) error {
	return copySyncPaths(s.workDir, out, name, s.src, s.project, maxTexSync)
}

// writeIn makes the file name in dir with what write writes, all or nothing.
func writeIn(dir *dirHandle, name string, write func(io.Writer) error) error {
	tmp := ".out-" + rand.Text()
	f, err := createIn(dir, tmp)
	if err != nil {
		return err
	}
	defer removeIn(dir, tmp) // no-op after the rename
	if err := errors.Join(write(f), f.Close()); err != nil {
		return err
	}
	return renameIn(dir, tmp, name)
}

// auxName is the file of the build folder that keeps an engine's auxiliary
// files. Engines never share them: each writes its own formats.
func auxName(e Engine) string { return ".aux-" + string(e) + ".tar" }

// auxResult says whether p, a file in work, is a result rather than something
// the next compile starts from.
func auxResult(p string) bool {
	switch strings.ToLower(path.Ext(p)) {
	case ".pdf", ".xdv", ".log", ".gz":
		return true
	}
	return false
}

// SaveAux keeps the auxiliary files in work (cross-references, contents,
// bibliography), so the next compile needs fewer passes. Call it after a
// clean compile only: files from a broken one can break the next.
func (s *texStage) SaveAux(out *dirHandle, e Engine) error {
	err := writeIn(out, auxName(e), func(w io.Writer) error {
		tw := tar.NewWriter(w)
		left, files := int64(maxAuxTotal), 0
		err := fs.WalkDir(s.workFS.FS(), ".", func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if !d.Type().IsRegular() || auxResult(p) {
				return nil
			}
			f, err := s.workFS.OpenFile(p, os.O_RDONLY|unix.O_NONBLOCK, 0)
			if err != nil {
				return err
			}
			defer f.Close()
			fi, err := f.Stat()
			if err != nil {
				return err
			}
			files++
			left -= fi.Size()
			if left < 0 || files > maxAuxFiles {
				return errOutputTooLarge
			}
			if err := tw.WriteHeader(&tar.Header{Typeflag: tar.TypeReg, Name: p, Size: fi.Size(), Mode: 0o600, ModTime: fi.ModTime()}); err != nil {
				return err
			}
			_, err = io.CopyN(tw, f, fi.Size())
			return err
		})
		if err != nil {
			return err
		}
		return tw.Close()
	})
	if err != nil {
		removeIn(out, auxName(e)) // older ones no longer match the document
	}
	return err
}

// LoadAux puts back what SaveAux kept. Without a usable copy work is left
// empty but for its folders, and the compile starts from nothing.
func (s *texStage) LoadAux(out *dirHandle, e Engine) error {
	in, err := openIn(out, auxName(e))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer in.Close()
	var made []string
	err = func() error {
		tr := tar.NewReader(in)
		left := int64(maxAuxTotal)
		for {
			h, err := tr.Next()
			if errors.Is(err, io.EOF) {
				return nil
			}
			if err != nil {
				return err
			}
			left -= h.Size
			if h.Typeflag != tar.TypeReg || !filepath.IsLocal(h.Name) || auxResult(h.Name) || left < 0 || len(made) >= maxAuxFiles {
				return errors.New("unexpected entry in the saved auxiliary files: " + h.Name)
			}
			if err := s.workFS.MkdirAll(path.Dir(h.Name), 0o700); err != nil {
				return err
			}
			f, err := s.workFS.OpenFile(h.Name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
			if err != nil {
				return err
			}
			made = append(made, h.Name)
			_, err = io.Copy(f, tr)
			if err := errors.Join(err, f.Close()); err != nil {
				return err
			}
			if err := s.workFS.Chtimes(h.Name, h.ModTime, h.ModTime); err != nil {
				return err
			}
		}
	}()
	if err != nil {
		for _, p := range made {
			s.workFS.Remove(p)
		}
		removeIn(out, auxName(e))
	}
	return err
}
