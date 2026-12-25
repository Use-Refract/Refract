// Package engine names the LaTeX engines a project can be compiled with.
package engine

import "slices"

// ID is an engine as projects store it and the API spells it.
type ID string

const (
	Tectonic ID = "tectonic" // the default: XeTeX with its own package bundle
	PDFLaTeX ID = "pdflatex"
	XeLaTeX  ID = "xelatex"
	LuaLaTeX ID = "lualatex"
)

// Known reports whether id is one of the engines above. This installation may
// still not have it.
func Known(id ID) bool {
	return slices.Contains([]ID{Tectonic, PDFLaTeX, XeLaTeX, LuaLaTeX}, id)
}
