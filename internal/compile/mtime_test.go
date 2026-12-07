package compile

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A compile that starts just after a second boundary, on a filesystem whose
// clock stamps the new PDF in the second before.
func TestWrittenSinceAcrossASecondBoundary(t *testing.T) {
	dir := t.TempDir()
	pdf := filepath.Join(dir, "main.pdf")
	boundary := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	start := boundary.Add(25 * time.Millisecond)
	stamp := boundary.Add(-5 * time.Millisecond) // the kernel's clock lags time.Now()

	stat := func() os.FileInfo {
		t.Helper()
		fi, err := os.Stat(pdf)
		if err != nil {
			t.Fatal(err)
		}
		return fi
	}
	write := func(body string) os.FileInfo {
		t.Helper()
		if err := os.WriteFile(pdf, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(pdf, stamp, stamp); err != nil {
			t.Fatal(err)
		}
		return stat()
	}

	// No PDF before the run: the one written now counts.
	fresh := write("%PDF new")
	if !writtenSince(nil, fresh, start) {
		t.Error("a PDF this run wrote, stamped just before the boundary, was ignored")
	}
	// The same PDF left untouched by the next run (started at the same moment) doesn't.
	if writtenSince(fresh, stat(), start) {
		t.Error("an untouched PDF from the previous run counted as new")
	}
	// Rewritten with the same timestamp but other content: it counts.
	if !writtenSince(fresh, write("%PDF rewritten"), start) {
		t.Error("a rewritten PDF with the same timestamp was ignored")
	}
	// A PDF from well before the run never counts, even with no record of it.
	old := boundary.Add(-2 * time.Second)
	if err := os.Chtimes(pdf, old, old); err != nil {
		t.Fatal(err)
	}
	if writtenSince(nil, stat(), start) {
		t.Error("a PDF from two seconds before the run counted as new")
	}
}
