// Package pdftex finds the lines of a LaTeX source that only mean something to
// pdfTeX (Overleaf's and arXiv's usual engine) and that Refract, which compiles
// with XeTeX, can leave out without changing the document.
package pdftex

import (
	"bytes"
	"regexp"
	"strings"
)

// params are the pdfTeX settings that are left out: whole numbers that tune how
// the PDF file is written. \pdfoutput is the one Tectonic's XeTeX does define, but
// setting it makes hyperref, graphics and others load their pdfTeX driver, which
// then fails; the rest are undefined control sequences there.
var params = []string{
	"pdfoutput", "pdfminorversion", "pdfmajorversion", "pdfcompresslevel", "pdfobjcompresslevel",
	"pdfdecimaldigits", "pdfgentounicode", "pdfinclusioncopyfonts", "pdfinclusionerrorlevel",
	"pdfsuppresswarningpagegroup", "pdfsuppresswarningdupdest", "pdfsuppresswarningdupmap",
	"pdfimageresolution", "pdfpkresolution", "pdfomitcharset", "pdfuniqueresname",
}

var (
	// One setting where a statement starts: \pdfoutput=1, \pdfminorversion 7\relax, or
	// \input{glyphtounicode}, a table of \pdfglyphtounicode calls (XeTeX's PDFs can be
	// searched and copied without it).
	reSetting = regexp.MustCompile(`^(?:\\(?:` + strings.Join(params, "|") + `)[ \t]*=?[ \t]*-?[0-9]+(?:[ \t]*\\relax\b)?|\\input[ \t]*\{glyphtounicode(?:\.tex)?\}|\\input[ \t]+glyphtounicode(?:\.tex)?\b)`)
	// The guard often written before one: \ifdefined\pdfoutput.
	reGuard = regexp.MustCompile(`^\\ifdefined[ \t]*\\pdf[a-z]+[ \t]*`)
	// Environments whose text isn't run, or is a file to write.
	reVerbatim = regexp.MustCompile(`\\begin\{([A-Za-z]*(?:[Vv]erbatim|listing|minted|filecontents|alltt|comment)[A-Za-z]*\*?)\}`)

	beginDocument = []byte(`\begin{document}`)
	bom           = []byte{0xef, 0xbb, 0xbf}
	relax         = []byte(`\relax`)
)

// Neutralize replaces the pdfTeX-only settings of src with \relax and spaces, so
// every other character keeps its line and column. It reads up to
// \begin{document}, and only takes settings at the start of a line (or after a
// guard or another setting there): elsewhere the same text can be part of
// something else, like \ifnum\pdfoutput=1. src isn't modified; when there is
// nothing to replace it is returned as it is, and the result is false.
func Neutralize(src []byte) ([]byte, bool) {
	if !bytes.Contains(src, []byte(`\pdf`)) && !bytes.Contains(src, []byte("glyphtounicode")) {
		return src, false
	}
	out, changed := src, false
	inside := []byte(nil) // the \end{…} that closes the verbatim environment being read
	for start := 0; start < len(src); {
		end := len(src)
		if i := bytes.IndexByte(src[start:], '\n'); i >= 0 {
			end = start + i + 1
		}
		line := src[start:end]
		if inside != nil {
			if bytes.Contains(line, inside) {
				inside = nil
			}
			start = end
			continue
		}
		pos := 0
		if start == 0 && bytes.HasPrefix(line, bom) {
			pos = len(bom)
		}
		for {
			pos += len(line[pos:]) - len(bytes.TrimLeft(line[pos:], " \t"))
			if n := len(reGuard.Find(line[pos:])); n > 0 {
				pos += n
			}
			n := len(reSetting.Find(line[pos:]))
			if n == 0 {
				break
			}
			if !changed {
				out, changed = bytes.Clone(src), true
			}
			copy(out[start+pos:], relax)
			for i := start + pos + len(relax); i < start+pos+n; i++ {
				out[i] = ' '
			}
			pos += n
		}
		code := line[:commentStart(line)]
		if bytes.Contains(code, beginDocument) {
			break
		}
		if m := reVerbatim.FindSubmatch(code); m != nil {
			if closing := []byte(`\end{` + string(m[1]) + `}`); !bytes.Contains(code, closing) {
				inside = closing
			}
		}
		start = end
	}
	return out, changed
}

// Ignored reports whether name (without the backslash) is a setting Neutralize leaves out.
func Ignored(name string) bool {
	for _, p := range params {
		if p == name {
			return true
		}
	}
	return false
}

// commentStart is the position of the line's comment, or its length.
func commentStart(line []byte) int {
	for i := 0; i < len(line); i++ {
		switch line[i] {
		case '\\':
			i++ // the escaped character, e.g. \%
		case '%':
			return i
		}
	}
	return len(line)
}
