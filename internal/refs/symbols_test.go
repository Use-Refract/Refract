package refs

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"reflect"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"unsafe"
)

func TestTexLabels(t *testing.T) {
	for name, c := range map[string]struct {
		src  string
		want []string
	}{
		"plain":                {`\section{A}\label{sec:a} text \label{eq:b}`, []string{"sec:a", "eq:b"}},
		"optional argument":    {`\label[type]{x}`, []string{"x"}},
		"comment":              {"% \\label{no}\n\\label{yes}", []string{"yes"}},
		"escaped percent":      {`100\% \label{yes}`, []string{"yes"}},
		"verbatim":             {"\\begin{verbatim}\\label{no}\\end{verbatim}\\label{yes}", []string{"yes"}},
		"percent in verbatim":  {"\\begin{verbatim}\n50% \\end{verbatim}\n\\label{yes}", []string{"yes"}},
		"commented verbatim":   {"% \\begin{verbatim}\n\\label{yes}", []string{"yes"}},
		"unterminated literal": {"\\label{a}\\begin{lstlisting}\\label{no}", []string{"a"}},
		"line break":           {`\\label{no}`, nil},
		"macro argument":       {`\newcommand{\l}[1]{\label{#1}}`, nil},
		"computed":             {`\label{\name}`, nil},
		"blank":                {`\label{ }`, nil},
	} {
		if got := texLabels(c.src); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %q, want %q", name, got, c.want)
		}
	}
}

func TestBibEntries(t *testing.T) {
	bib := `@string{jacm = "J. ACM"}
@Comment{note, not an entry}
@PREAMBLE{x, "y"}
@article{knuth1984,
  title = {Literate {P}rogramming, or how},
  author = "Knuth, Donald E.",
  year = 1984,
}
@Book { lamport94 ,
  Title = "{\LaTeX}: a document preparation system",
  Author = {Leslie Lamport and Mittelbach, Frank},
  abstract = {title = wrong, year = 1},
  date = {1994-05-01} }
@misc{many, author = {A One and B Two and C Three}}
@misc{others, author = {G{\"o}del, Kurt and others}, title = {Caf\'e \& co}}
@misc{bare,}
@misc{unclosed, title = {Never closed
@misc{after, title = {Still read}}`
	want := []BibEntry{
		{Key: "knuth1984", Title: "Literate Programming, or how", Author: "Knuth", Year: "1984"},
		{Key: "lamport94", Title: `\LaTeX: a document preparation system`, Author: "Lamport, Mittelbach", Year: "1994"},
		{Key: "many", Author: "One et al."},
		{Key: "others", Title: "Cafe & co", Author: "Godel et al."},
		{Key: "bare"},
		{Key: "unclosed"},
		{Key: "after", Title: "Still read"},
	}
	if got := BibEntries(bib); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
}

func TestScanSymbols(t *testing.T) {
	file := func(s string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(s)} }
	got := ScanSymbols(fstest.MapFS{
		"main.tex":             file(`\label{b}\label{a}`),
		"sec/intro.TEX":        file(`\label{a}\label{c}`),
		"refs.bib":             file(`@book{k2, title={x}}`),
		"more/other.bib":       file(`@book{k1, title={x}} @book{k2, title={x}}`),
		"fig/logo.png":         file(`\label{not-tex}`),
		"huge.tex":             file(`\label{huge}` + strings.Repeat(" ", maxSymbolFile)),
		".refract/build/a.tex": file(`\label{built}`),
		".git/config.tex":      file(`\label{git}`),
		"link.tex":             {Data: []byte(`\label{link}`), Mode: fs.ModeSymlink},
	})
	want := Symbols{
		Labels:    []string{"a", "b", "c"},
		Citations: []BibEntry{{Key: "k1", Title: "x"}, {Key: "k2", Title: "x"}},
		Files:     []string{"fig/logo.png", "huge.tex", "main.tex", "more/other.bib", "refs.bib", "sec/intro.TEX"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestScanSymbolsEmptyIsNotNull(t *testing.T) {
	b, err := json.Marshal(ScanSymbols(fstest.MapFS{}))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := string(b), `{"labels":[],"citations":[],"files":[]}`; got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
}

// A save changes one file: the scan must follow it, and give the same answer
// for the files it has seen before.
func TestScanSymbolsFollowsChanges(t *testing.T) {
	fsys := fstest.MapFS{
		"main.tex": {Data: []byte(`\section{A}\label{sec:a}`)},
		"refs.bib": {Data: []byte("@article{knuth84, title = {Literate Programming}, year = 1984}")},
	}
	first := ScanSymbols(fsys)
	if again := ScanSymbols(fsys); !reflect.DeepEqual(first, again) {
		t.Fatalf("second scan of the same files = %+v, want %+v", again, first)
	}
	fsys["main.tex"] = &fstest.MapFile{Data: []byte(`\section{A}\label{sec:b}`)}
	if got := ScanSymbols(fsys); !slices.Equal(got.Labels, []string{"sec:b"}) || !reflect.DeepEqual(got.Citations, first.Citations) {
		t.Errorf("after the edit: labels %v, citations %+v", got.Labels, got.Citations)
	}
}

// The same bytes mean different things as LaTeX and as a bibliography.
func TestScanCacheKeepsKindsApart(t *testing.T) {
	c := &scanCache{budget: 1 << 20}
	content := []byte("@misc{k, title = {T}}\n\\label{l}")
	if got := c.scan(content, false); !slices.Equal(got.labels, []string{"l"}) || got.citations != nil {
		t.Errorf("as LaTeX: %+v", got)
	}
	if got := c.scan(content, true); len(got.citations) != 1 || got.citations[0].Key != "k" || got.labels != nil {
		t.Errorf("as a bibliography: %+v", got)
	}
}

func TestScanCacheStaysWithinItsBudget(t *testing.T) {
	const each = len(`\label{l00}`) + scanOverhead + int(unsafe.Sizeof("")) // the text and its one label
	c := &scanCache{budget: 7*each + each/2}
	for i := range 50 {
		c.scan(fmt.Appendf(nil, `\label{l%02d}`, i), false)
	}
	if c.used > c.budget || len(c.items) != len(c.order) || len(c.items) != c.budget/each || c.used != len(c.items)*each {
		t.Errorf("used %d of %d bytes, %d items, %d in order", c.used, c.budget, len(c.items), len(c.order))
	}
	// A file too large to share the cache is parsed and not kept.
	before := len(c.items)
	if got := c.scan([]byte(`\label{big}`+strings.Repeat(" ", c.budget/4)), false); !slices.Equal(got.labels, []string{"big"}) || len(c.items) != before {
		t.Errorf("large file: %+v, %d items (was %d)", got, len(c.items), before)
	}
}

// What is parsed from a file counts too: a bibliography of short entries takes
// several times its text in memory.
func TestScanCacheCountsWhatItParsed(t *testing.T) {
	const entries = 1000
	bib := []byte(strings.Repeat("@a{k,}\n", entries))
	c := &scanCache{budget: 1 << 20}
	got := c.scan(bib, true)
	if len(got.citations) != entries {
		t.Fatalf("%d citations, want %d", len(got.citations), entries)
	}
	if min := len(bib) + entries*int(unsafe.Sizeof(BibEntry{})); got.size < min || c.used != got.size {
		t.Errorf("size %d, cache used %d; want at least %d (the text and its entries)", got.size, c.used, min)
	}
	titled := c.scan([]byte("@a{k, title = {Literate Programming}, author = {Knuth}, year = 1984}"), true)
	if plain := c.scan([]byte("@a{k, note = {Literate Programming}, annote = {Knuth}, month = 1984}"), true); titled.size <= plain.size {
		t.Errorf("an entry with a title, author and year counts %d bytes, one without %d", titled.size, plain.size)
	}
	// Small as text, too large for the cache with its entries.
	c = &scanCache{budget: 16 * len(bib)}
	if got := c.scan(bib, true); len(got.citations) != entries || len(c.items) != 0 || c.used != 0 {
		t.Errorf("%d citations, %d items kept using %d bytes; want it parsed and not kept", len(got.citations), len(c.items), c.used)
	}
}
