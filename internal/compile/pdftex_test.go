package compile

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCompileLeavesOutPdfTeXSettings(t *testing.T) {
	tc := tectonic(t)
	dir := t.TempDir()
	// \pdfoutput=1 alone makes hyperref load its pdfTeX driver, which fails in XeTeX.
	main := "\\pdfoutput=1\n\\documentclass{paper}\n\\input{glyphtounicode}\n\\pdfgentounicode=1\n\\usepackage{hyperref}\n" +
		"\\begin{document}\nHello\n\\input{chapters/one}\n\\end{document}\n"
	class := "\\ProvidesClass{paper}\n\\pdfminorversion=7 % figures are PDF 1.7\n\\LoadClass{article}\n"
	write(t, dir, "main.tex", main)
	write(t, dir, "paper.cls", class)
	write(t, dir, "chapters/one.tex", "One.\n")
	res, err := tc.Compile(context.Background(), dir, "main.tex")
	if err != nil || !res.OK || res.PDF == "" {
		t.Fatalf("compile: %+v, %v", res, err)
	}
	for name, want := range map[string]string{"main.tex": main, "paper.cls": class} {
		if got, _ := os.ReadFile(filepath.Join(dir, name)); string(got) != want {
			t.Fatalf("compiling changed %s: %q", name, got)
		}
	}
	if left, _ := filepath.Glob(filepath.Join(dir, ".refract", "compile-*")); len(left) > 0 {
		t.Fatalf("temporary sources left behind: %v", left)
	}

	// Errors still point to the person's own file and line.
	write(t, dir, "chapters/one.tex", "One.\nTwo \\undefinedcommand here.\n")
	res, err = tc.Compile(context.Background(), dir, "main.tex")
	if err != nil || res.OK {
		t.Fatalf("expected a source error: %+v, %v", res, err)
	}
	for _, p := range res.Problems {
		if p.File == "chapters/one.tex" && p.Line == 2 && strings.Contains(p.Message, "Undefined control sequence") {
			return
		}
	}
	t.Fatalf("the error doesn't point to chapters/one.tex:2: %+v", res.Problems)
}

func TestPdfTeXRewritesSkipWhatIsNotTheProjects(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "main.tex", "\\pdfoutput=1\n")
	write(t, dir, "plain.tex", "Text.\n")
	write(t, dir, "notes.txt", "\\pdfoutput=1\n")
	write(t, dir, ".refract/build/old.tex", "\\pdfoutput=1\n")
	write(t, dir, ".git/x.tex", "\\pdfoutput=1\n")
	outside := filepath.Join(t.TempDir(), "outside.tex")
	if err := os.WriteFile(outside, []byte("\\pdfoutput=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "link.tex")); err != nil {
		t.Logf("no symlinks here: %v", err)
	}
	got := pdftexRewrites(dir)
	if len(got) != 1 || got["main.tex"] == nil {
		t.Fatalf("rewrote %v, want only main.tex", got)
	}
}
