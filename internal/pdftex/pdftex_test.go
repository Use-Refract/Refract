package pdftex

import "testing"

func TestNeutralize(t *testing.T) {
	cases := []struct{ name, src, want string }{
		{"arXiv's line", "\\pdfoutput=1\n\\documentclass{article}\n", "\\relax      \n\\documentclass{article}\n"},
		{"several on a line, and a comment", "  \\pdfminorversion = 7\\relax \\pdfcompresslevel9 % why\n", "  \\relax                     \\relax             % why\n"},
		{"after a byte order mark", "\xef\xbb\xbf\\pdfoutput=1\r\n", "\xef\xbb\xbf\\relax      \r\n"},
		{"guarded on the same line", `\ifdefined\pdfoutput\pdfoutput=1\fi`, `\ifdefined\pdfoutput\relax      \fi`},
		{"glyphtounicode", "\\input{glyphtounicode}\n\\pdfgentounicode=1\n", "\\relax                \n\\relax            \n"},
		{"glyphtounicode without braces", "\\input glyphtounicode\n", "\\relax               \n"},
		{"after filecontents", "\\begin{filecontents*}{a.tex}\n\\pdfoutput=1\n\\end{filecontents*}\n\\pdfoutput=1", "\\begin{filecontents*}{a.tex}\n\\pdfoutput=1\n\\end{filecontents*}\n\\relax      "},

		{"a test, not a setting", "\\ifnum\\pdfoutput=1 yes\\fi\n", ""},
		{"commented out", "% \\pdfoutput=1\n", ""},
		{"in the text", "\\begin{document}\n\\pdfoutput=1\n\\end{document}", ""},
		{"in a listing of a chapter", "\\begin{lstlisting}[language=TeX]\n\\pdfoutput=1\n\\end{lstlisting}\n", ""},
		{"works in XeTeX", "\\pdfpagewidth=210mm\n", ""},
		{"another command", "\\pdfoutputmode=1\n\\input{glyphtounicode-extra}\n", ""},
		{"not a number", "\\pdfminorversion=\\version\n", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, changed := Neutralize([]byte(c.src))
			want := c.want
			if want == "" {
				want = c.src
			}
			if string(got) != want || changed != (c.want != "") {
				t.Fatalf("got %q, %v\nwant %q", got, changed, want)
			}
			if len(got) != len(c.src) {
				t.Fatalf("length %d, want %d: columns would move", len(got), len(c.src))
			}
		})
	}
}

func TestNeutralizeLeavesItsInputAlone(t *testing.T) {
	src := []byte("\\pdfoutput=1\n")
	Neutralize(src)
	if string(src) != "\\pdfoutput=1\n" {
		t.Fatalf("the source was modified: %q", src)
	}
}
