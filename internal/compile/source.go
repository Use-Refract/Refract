package compile

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/ponytojas/Refract/internal/pdftex"
)

// stageSource keeps the real main file's name: Tectonic uses that name to
// discover BibTeX's .aux and Biber's .run.xml. Redefining TeX's jobname when
// compiling stdin leaves those files invisible to Tectonic's bibliography pass.
// Hard links make a cheap source snapshot; editor saves use atomic renames.
//
// rewritten holds the files pdftexRewrites changed, by project-relative path.
func stageSource(projectDir, mainFile, setup string, rewritten map[string][]byte) (string, error) {
	stage, err := os.MkdirTemp(filepath.Join(projectDir, ".refract"), "compile-")
	if err != nil {
		return "", err
	}
	ok := false
	defer func() {
		if !ok {
			os.RemoveAll(stage)
		}
	}()
	err = filepath.WalkDir(projectDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(projectDir, p)
		if d.IsDir() {
			if rel != "." && (d.Name() == ".git" || d.Name() == ".refract") {
				return filepath.SkipDir
			}
			return os.MkdirAll(filepath.Join(stage, rel), 0o700)
		}
		if !d.Type().IsRegular() || d.Name() == ".git" {
			return nil
		}
		dest := filepath.Join(stage, rel)
		b, changed := rewritten[filepath.ToSlash(rel)]
		if filepath.ToSlash(rel) == mainFile && setup != "" {
			if !changed {
				if b, err = os.ReadFile(p); err != nil {
					return err
				}
			}
			return os.WriteFile(dest, withSetup(setup, b), 0o600)
		}
		if changed {
			return os.WriteFile(dest, b, 0o600)
		}
		return linkSource(p, dest)
	})
	if err != nil {
		return "", err
	}
	// Prepared fonts are internal assets, not part of the source tree above.
	fontDir := filepath.Join(projectDir, ".refract", "fonts")
	if _, err := os.Stat(fontDir); err == nil {
		err = filepath.WalkDir(fontDir, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(projectDir, p)
			dest := filepath.Join(stage, rel)
			if d.IsDir() {
				return os.MkdirAll(dest, 0o700)
			}
			if !d.Type().IsRegular() {
				return nil
			}
			return linkSource(p, dest)
		})
		if err != nil {
			return "", err
		}
	} else if !os.IsNotExist(err) {
		return "", err
	}
	ok = true
	return stage, nil
}

// withSetup puts setup before the main file's source b.
func withSetup(setup string, b []byte) []byte {
	// A leading UTF-8 BOM must not move into the middle of the line
	// when setup is prepended. Leave the original file untouched.
	b = bytes.TrimPrefix(b, []byte{0xef, 0xbb, 0xbf})
	// No newline is inserted: the original source's line numbers stay
	// unchanged, including diagnostics and SyncTeX.
	return append([]byte(strings.ReplaceAll(setup, "\n", " ")+" "), b...)
}

// maxRewrite is the largest source looked at for pdfTeX-only settings: they sit
// in preambles and classes, not in files of megabytes.
const maxRewrite = 4 << 20

// pdftexRewrites returns, by project-relative path, the project's sources with
// their pdfTeX-only settings left out, and nothing when there are none. A file or
// folder that can't be read is left as it is: if the document needs it, TeX says so.
func pdftexRewrites(projectDir string) map[string][]byte {
	out := map[string][]byte{}
	_ = filepath.WalkDir(projectDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if p != projectDir && (d.Name() == ".git" || d.Name() == ".refract") {
				return filepath.SkipDir
			}
			return nil
		}
		switch strings.ToLower(filepath.Ext(p)) {
		case ".tex", ".sty", ".cls", ".ltx":
		default:
			return nil
		}
		if fi, err := d.Info(); err != nil || !fi.Mode().IsRegular() || fi.Size() > maxRewrite {
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		if b, changed := pdftex.Neutralize(b); changed {
			if rel, err := filepath.Rel(projectDir, p); err == nil {
				out[filepath.ToSlash(rel)] = b
			}
		}
		return nil
	})
	return out
}

func linkSource(source, dest string) error {
	if err := os.Link(source, dest); err == nil {
		return nil
	}
	// A project can include files on another filesystem, or run on a filesystem
	// without hard-link support. Copy those files without loading them into RAM.
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dest, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	closeErr := out.Close()
	if err != nil {
		return err
	}
	return closeErr
}

// Restore original source paths before deleting the temporary snapshot. name
// is a file directly in dir, the build folder, and is rewritten through it.
func restoreSyncPaths(dir *dirHandle, name, stage, projectDir string) error {
	return copySyncPaths(dir, dir, name, stage, projectDir, 0)
}

// copySyncPaths writes to the folder to the SyncTeX file name of the folder
// from, with the paths inside stage turned into the project's. More than limit
// bytes of uncompressed data is errOutputTooLarge; 0 is no limit.
func copySyncPaths(from, to *dirHandle, name, stage, projectDir string, limit int64) error {
	in, err := openIn(from, name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer in.Close()
	zr, err := gzip.NewReader(in)
	if err != nil {
		return err
	}
	defer zr.Close()
	physicalStage, err := filepath.EvalSymlinks(stage)
	if err != nil {
		return err
	}
	physicalProject, err := filepath.EvalSymlinks(projectDir)
	if err != nil {
		return err
	}
	tmp := ".synctex-" + rand.Text()
	out, err := createIn(to, tmp)
	if err != nil {
		return err
	}
	defer removeIn(to, tmp)
	defer out.Close()
	zw := gzip.NewWriter(out)
	defer zw.Close()
	var data io.Reader = zr
	if limit > 0 {
		data = &cappedReader{r: zr, left: limit}
	}
	scan := bufio.NewScanner(data)
	scan.Buffer(make([]byte, 64<<10), 1<<20)
	for scan.Scan() {
		line := scan.Text()
		if strings.HasPrefix(line, "Input:") {
			parts := strings.SplitN(line, ":", 3)
			if len(parts) == 3 {
				for _, root := range []string{physicalStage, stage} {
					rel, err := filepath.Rel(root, parts[2])
					if err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
						line = parts[0] + ":" + parts[1] + ":" + filepath.Join(physicalProject, rel)
						break
					}
				}
			}
		}
		if _, err := fmt.Fprintln(zw, line); err != nil {
			return err
		}
	}
	if err := scan.Err(); err != nil {
		return err
	}
	if err := zw.Close(); err != nil {
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	zr.Close()
	in.Close()
	return renameIn(to, tmp, name)
}

// errOutputTooLarge means a compile wrote more than Refract takes back.
var errOutputTooLarge = errors.New("the compile's output is too large")

// cappedReader reads up to left bytes, and fails with errOutputTooLarge if
// there are more: unlike io.LimitReader, it never passes a cut file as whole.
type cappedReader struct {
	r    io.Reader
	left int64
}

func (c *cappedReader) Read(p []byte) (int, error) {
	if int64(len(p)) > c.left+1 {
		p = p[:c.left+1]
	}
	n, err := c.r.Read(p)
	if int64(n) > c.left {
		n = int(c.left)
		c.left = 0
		return n, errOutputTooLarge
	}
	c.left -= int64(n)
	return n, err
}
