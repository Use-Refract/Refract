package main

import (
	"log/slog"
	"path/filepath"

	"github.com/ponytojas/Refract/internal/tools"
)

// logTools logs where each external program was found and what won't work
// without the ones that are missing. Nothing stops the server: the web app
// shows the missing ones (/api/me) instead of failing on first use. Optional
// tools (biber) are logged but never returned: a document that needs one says
// so itself.
func logTools() (missing []string) {
	for _, t := range tools.All() {
		if t.Found() {
			slog.Info("tool", "name", t.Name, "path", t.Path, "source", t.Source)
			if t.Name == "biber" && t.Source == tools.SourceEnv && filepath.Base(t.Path) != tools.BiberBinary && filepath.Base(t.Path) != tools.BiberBinary+".exe" {
				slog.Warn("REFRACT_BIBER_BIN is not named "+tools.BiberBinary+": Tectonic only runs a program with that name, so it will not be used", "path", t.Path)
			}
			continue
		}
		if tools.IsOptional(t.Name) {
			slog.Warn("optional tool missing", "name", t.Name, "without_it", tools.Features[t.Name]+" won't work", "fix", tools.Hint(t.Name))
			continue
		}
		missing = append(missing, t.Name)
		slog.Error("tool missing", "name", t.Name, "without_it", tools.Features[t.Name]+" won't work", "fix", tools.Hint(t.Name))
	}
	return missing
}
