package projects

import (
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/ponytojas/Refract/internal/engine"
	"github.com/ponytojas/Refract/internal/pdftex"
)

// Warning is a non-blocking portability problem.
type Warning struct {
	File    string `json:"file"`
	Line    int    `json:"line"`
	Kind    string `json:"kind"`
	Message string `json:"message"`
}

var (
	reDocumentclass = regexp.MustCompile(`\\documentclass\b`)
	// \setmainfont[opts]{Name}[opts], \newfontfamily\cmd[opts]{Name}[opts] (also {\cmd}).
	reFontCmd = regexp.MustCompile(`\\(setmainfont|setsansfont|setmonofont|newfontfamily)\b\s*(?:\\[A-Za-z@]+|\{\\[A-Za-z@]+\})?\s*(\[[^\]]*\])?\s*\{([^}]*)\}(\s*\[[^\]]*\])?`)
	rePackage = regexp.MustCompile(`\\(?:usepackage|RequirePackage)\s*(\[[^\]]*\])?\s*\{([^}]*)\}`)
	reBibtex  = regexp.MustCompile(`backend\s*=\s*bibtex\b`)
	reFontExt = regexp.MustCompile(`(?i)\.(otf|ttf|ttc|pfb)$`)
	// A pdfTeX parameter set directly: \pdfoutput=1, \pdfminorversion=7, \pdfinclusioncopyfonts=1.
	rePdfAssign = regexp.MustCompile(`\\(pdf[A-Za-z]+)\s*=`)
)

// xetexPdfParams are the \pdf… parameters XeTeX has too: setting them works.
var xetexPdfParams = []string{"pdfpagewidth", "pdfpageheight"}

var shellEscapePackages = []string{"minted", "pythontex", "svg"}

const fontFix = "Put the font files in a fonts/ folder in the project and load them with Path = fonts/, Extension = .otf (or .ttf). Fonts that ship with TeX (Latin Modern etc.) can be loaded by file name."

// CheckOptions is what the check depends on besides the sources.
type CheckOptions struct {
	// Biber says whether Tectonic can run biber here (an executable from
	// tools.Biber): without it biblatex needs backend=bibtex. The other
	// engines come with their own.
	Biber  bool
	Engine engine.ID // the one the project compiles with
}

// Check scans the project's TeX sources for portability problems.
func Check(dir string, opts CheckOptions) ([]Warning, error) {
	var out []Warning
	exists := func(rel string) bool {
		_, err := os.Stat(filepath.Join(dir, filepath.FromSlash(rel)))
		return err == nil
	}
	err := walkFiles(dir, func(rel string, _ fs.FileInfo) error {
		switch strings.ToLower(path.Ext(rel)) {
		case ".tex", ".sty", ".cls", ".ltx":
		default:
			return nil
		}
		b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel)))
		if err != nil {
			return err
		}
		out = append(out, checkSource(rel, string(b), exists, opts)...)
		return nil
	})
	return out, err
}

// exists reports whether a project-relative path exists (used for font Path= checks).
func checkSource(file, src string, exists func(rel string) bool, opt CheckOptions) []Warning {
	kept := src
	if opt.Engine == engine.Tectonic { // only its compiles leave lines out
		neutral, _ := pdftex.Neutralize([]byte(src)) // the same length: offsets still match src
		kept = string(neutral)
	}
	kept = stripComments(kept)
	src = stripComments(src)
	var out []Warning
	add := func(offset int, kind, msg string) {
		out = append(out, Warning{File: file, Line: 1 + strings.Count(src[:offset], "\n"), Kind: kind, Message: msg})
	}
	// Named families and IfFontExists are resolved at compile time. They are
	// not import problems; an actually missing font is reported by fontspec.
	for _, m := range reFontCmd.FindAllStringSubmatchIndex(src, -1) {
		opts := sub(src, m, 2) + sub(src, m, 4)
		name := strings.TrimSpace(sub(src, m, 3))
		if p := optValue(opts, "Path"); p != "" {
			if msg := checkFontPath(file, name, p, opts, exists); msg != "" {
				add(m[0], "missing-font", msg)
			}
			continue
		}
		if strings.Contains(opts, "Extension") || reFontExt.MatchString(name) {
			continue
		}
	}
	for _, m := range rePackage.FindAllStringSubmatchIndex(src, -1) {
		for pkg := range strings.SplitSeq(sub(src, m, 2), ",") {
			pkg = strings.TrimSpace(pkg)
			switch {
			case pkg == "biblatex" && opt.Engine == engine.Tectonic && !opt.Biber && !reBibtex.MatchString(sub(src, m, 1)):
				add(m[0], "biber", `biblatex without backend=bibtex needs biber, and this Refract installation does not include it. Reinstall Refract (or ask whoever runs this server to set REFRACT_BIBER_BIN), or load biblatex with \usepackage[backend=bibtex]{biblatex}.`)
			case slices.Contains(shellEscapePackages, pkg):
				add(m[0], "shell-escape", pkg+" needs shell escape, which is disabled because compilation runs untrusted. It will not work.")
			}
		}
	}
	// Overleaf compiles with pdfLaTeX by default; Tectonic is XeTeX, which lacks most of its
	// parameters. The compiler leaves out the usual ones where they stand on a line of their own
	// (pdftex.Neutralize), so only the others are reported. Guarded lines (\ifdefined\pdfhorigin …\fi) work.
	if opt.Engine == engine.PDFLaTeX {
		return out
	}
	for _, m := range rePdfAssign.FindAllStringSubmatchIndex(kept, -1) {
		name := sub(kept, m, 1)
		if slices.Contains(xetexPdfParams, name) || pdfGuarded(kept[max(0, m[0]-200):m[0]], name) {
			continue
		}
		compiler := "XeLaTeX"
		if opt.Engine == engine.LuaLaTeX {
			compiler = "LuaLaTeX"
		}
		fix := `Delete it, or keep it for pdfLaTeX by writing \ifdefined\` + name + ` … \fi around it.`
		if opt.Engine == engine.Tectonic && pdftex.Ignored(name) {
			fix = `Put it at the start of a line in the preamble, where Refract ignores it, or delete it.`
		}
		add(m[0], "pdftex-only", `\`+name+` exists only in pdfLaTeX (Overleaf's usual compiler); this project compiles with `+compiler+`, where setting it causes errors. `+fix)
	}
	return out
}

// pdfGuarded reports whether before (the text just ahead of a \name= assignment) opens a test
// that \name exists, so the assignment is skipped where it doesn't.
func pdfGuarded(before, name string) bool {
	for _, g := range []string{`\ifdefined\` + name, `\ifx\` + name, `\ifcsname ` + name, `\@ifundefined{` + name + `}`, `\ifdefined \` + name} {
		if strings.Contains(before, g) {
			return true
		}
	}
	return false
}

// optValue returns key's value in a fontspec option list ("Path = fonts/, ...").
func optValue(opts, key string) string {
	m := regexp.MustCompile(`\b` + key + `\s*=\s*([^,\]\n]+)`).FindStringSubmatch(opts)
	if m == nil {
		return ""
	}
	return strings.TrimSpace(m[1])
}

// checkFontPath verifies that a fontspec Path= folder, and its upright font
// file, are in the project. Path is relative to where TeX runs (the main file's
// folder), which is usually the folder of this file or the project root.
func checkFontPath(file, name, p, opts string, exists func(string) bool) string {
	if strings.HasPrefix(p, "/") || strings.HasPrefix(p, "~") {
		return "Path = " + p + " loads fonts from outside the project, so it only works on this machine. " + fontFix
	}
	var dir string
	for _, d := range []string{path.Join(path.Dir(file), p), path.Clean(p)} {
		if exists(d) {
			dir = d
			break
		}
	}
	if dir == "" {
		return "Path = " + p + " but that folder is not in the project. Add the font files for " + name + " to it."
	}
	ext := optValue(opts, "Extension")
	if ext == "" {
		return ""
	}
	upright := optValue(opts, "UprightFont")
	if upright == "" {
		upright = "*"
	}
	font := path.Join(dir, strings.ReplaceAll(upright, "*", name)+ext)
	if !exists(font) {
		return font + " is not in the project. Add the font files for " + name + " to " + dir + "/."
	}
	return ""
}

func sub(s string, m []int, i int) string {
	if m[2*i] < 0 {
		return ""
	}
	return s[m[2*i]:m[2*i+1]]
}

// StripComments blanks TeX comments; see stripComments.
func StripComments(src string) string { return stripComments(src) }

// stripComments blanks TeX comments (an unescaped % to end of line), keeping
// line structure so offsets still map to line numbers.
func stripComments(src string) string {
	lines := strings.Split(src, "\n")
	for i, l := range lines {
		for j := 0; j < len(l); j++ {
			if l[j] == '\\' {
				j++ // skip the escaped character, e.g. \%
				continue
			}
			if l[j] == '%' {
				lines[i] = l[:j]
				break
			}
		}
	}
	return strings.Join(lines, "\n")
}

// detectMain picks the main file: main.tex if it has \documentclass, else the
// shallowest such .tex file (alphabetical on ties), else "" (ask the user).
// candidates lists every .tex file for that question.
func detectMain(dir string) (main string, candidates []string, err error) {
	var withClass []string
	err = walkFiles(dir, func(rel string, _ fs.FileInfo) error {
		if strings.ToLower(path.Ext(rel)) != ".tex" {
			return nil
		}
		candidates = append(candidates, rel)
		b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel)))
		if err != nil {
			return err
		}
		if reDocumentclass.MatchString(stripComments(string(b))) {
			withClass = append(withClass, rel)
		}
		return nil
	})
	if err != nil {
		return "", nil, err
	}
	if slices.Contains(withClass, "main.tex") {
		return "main.tex", candidates, nil
	}
	slices.SortFunc(withClass, func(a, b string) int {
		if d := strings.Count(a, "/") - strings.Count(b, "/"); d != 0 {
			return d
		}
		return strings.Compare(a, b)
	})
	if len(withClass) > 0 {
		return withClass[0], candidates, nil
	}
	return "", candidates, nil
}
