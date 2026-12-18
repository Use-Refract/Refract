package web

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
)

func testFS() fstest.MapFS {
	return fstest.MapFS{
		"index.html":      {Data: []byte("<!doctype html><title>Refract</title>")},
		"assets/app.js":   {Data: []byte(strings.Repeat("console.log('refract');\n", 400))},
		"assets/tiny.js":  {Data: []byte("export {}")},
		"assets/font.bin": {Data: bytes.Repeat([]byte{0, 1, 2, 3}, 1000)},
	}
}

// get asks h for path as a browser elsewhere (remote), or on this computer.
func get(h http.Handler, method, path, remote string, headers map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, nil)
	r.RemoteAddr = remote
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func gunzip(t *testing.T, b []byte) string {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	out, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}

const elsewhere, here = "203.0.113.7:4711", "127.0.0.1:4711"

func TestHandlerCompressesTextForRemoteBrowsers(t *testing.T) {
	files := testFS()
	h := handler(files, &sync.Map{})
	want := string(files["assets/app.js"].Data)

	w := get(h, "GET", "/assets/app.js", elsewhere, map[string]string{"Accept-Encoding": "gzip, deflate, br"})
	if w.Code != 200 || w.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("status %d, Content-Encoding %q; want 200 gzip", w.Code, w.Header().Get("Content-Encoding"))
	}
	if got := gunzip(t, w.Body.Bytes()); got != want {
		t.Fatal("the compressed body is not the file")
	}
	if w.Body.Len() >= len(want) {
		t.Fatalf("compressed to %d bytes from %d", w.Body.Len(), len(want))
	}
	for header, value := range map[string]string{
		"Content-Type":  "text/javascript; charset=utf-8",
		"Vary":          "Accept-Encoding",
		"Cache-Control": "public, max-age=31536000, immutable",
	} {
		if got := w.Header().Get(header); got != value {
			t.Errorf("%s = %q, want %q", header, got, value)
		}
	}

	// HEAD: the same headers and no body.
	head := get(h, "HEAD", "/assets/app.js", elsewhere, map[string]string{"Accept-Encoding": "gzip"})
	if head.Header().Get("Content-Encoding") != "gzip" || head.Body.Len() != 0 ||
		head.Header().Get("Content-Length") != w.Header().Get("Content-Length") {
		t.Errorf("HEAD: Content-Encoding %q, Content-Length %q, %d body bytes", head.Header().Get("Content-Encoding"), head.Header().Get("Content-Length"), head.Body.Len())
	}
}

func TestHandlerSendsTheFileAsItIs(t *testing.T) {
	files := testFS()
	h := handler(files, &sync.Map{})
	gz := map[string]string{"Accept-Encoding": "gzip"}
	for name, c := range map[string]struct {
		path, remote string
		headers      map[string]string
	}{
		"the browser doesn't accept gzip": {"/assets/app.js", elsewhere, nil},
		"gzip refused with q=0":           {"/assets/app.js", elsewhere, map[string]string{"Accept-Encoding": "br, gzip;q=0"}},
		"a request from this computer":    {"/assets/app.js", here, gz},
		"this computer over IPv6":         {"/assets/app.js", "[::1]:4711", gz},
		"a small file":                    {"/assets/tiny.js", elsewhere, gz},
		"a file that isn't text":          {"/assets/font.bin", elsewhere, gz},
	} {
		w := get(h, "GET", c.path, c.remote, c.headers)
		want := string(files[strings.TrimPrefix(c.path, "/")].Data)
		if w.Code != 200 || w.Header().Get("Content-Encoding") != "" || w.Body.String() != want {
			t.Errorf("%s: status %d, Content-Encoding %q, %d bytes; want the %d bytes of the file", name, w.Code, w.Header().Get("Content-Encoding"), w.Body.Len(), len(want))
		}
	}

	// A range is a range of the file itself.
	w := get(h, "GET", "/assets/app.js", elsewhere, map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-10"})
	if w.Code != http.StatusPartialContent || w.Header().Get("Content-Encoding") != "" || w.Body.String() != "console.log" {
		t.Errorf("range: status %d, Content-Encoding %q, body %q", w.Code, w.Header().Get("Content-Encoding"), w.Body.String())
	}
}

// A reverse proxy on the same computer connects from loopback, but the browser is elsewhere.
func TestHandlerCompressesBehindAProxy(t *testing.T) {
	h := handler(testFS(), &sync.Map{})
	w := get(h, "GET", "/assets/app.js", here, map[string]string{"Accept-Encoding": "gzip", "X-Forwarded-Proto": "https"})
	if w.Header().Get("Content-Encoding") != "gzip" {
		t.Errorf("Content-Encoding %q, want gzip", w.Header().Get("Content-Encoding"))
	}
}

func TestHandlerFallsBackToIndex(t *testing.T) {
	h := handler(testFS(), &sync.Map{})
	for _, path := range []string{"/", "/p/abc", "/assets/missing.js"} {
		w := get(h, "GET", path, elsewhere, map[string]string{"Accept-Encoding": "gzip"})
		if w.Code != 200 || !strings.Contains(w.Body.String(), "<title>Refract</title>") || w.Header().Get("Cache-Control") != "no-cache" {
			t.Errorf("%s: status %d, Cache-Control %q, body %q", path, w.Code, w.Header().Get("Cache-Control"), w.Body.String())
		}
	}
}

// The same types on every system, compressed or not: on Windows the registry
// would otherwise decide them.
func TestHandlerSendsTheSameTypesEverywhere(t *testing.T) {
	h := handler(testFS(), &sync.Map{})
	for _, remote := range []string{here, elsewhere} {
		w := get(h, "GET", "/assets/app.js", remote, map[string]string{"Accept-Encoding": "gzip"})
		if got := w.Header().Get("Content-Type"); got != "text/javascript; charset=utf-8" {
			t.Errorf("from %s: Content-Type = %q, want text/javascript; charset=utf-8", remote, got)
		}
	}
}
