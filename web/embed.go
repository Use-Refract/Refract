// Package web embeds the built frontend (web/dist, produced by `make build`).
package web

import (
	"bytes"
	"compress/gzip"
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"net/netip"
	"path"
	"strconv"
	"strings"
	"sync"
)

// The types of the files the app is made of are fixed here: on Windows Go
// reads them from the registry, which may say application/javascript, or even
// text/plain, which browsers refuse to run as a module script.
func init() {
	for ext, ctype := range map[string]string{
		".js":          "text/javascript; charset=utf-8",
		".mjs":         "text/javascript; charset=utf-8",
		".css":         "text/css; charset=utf-8",
		".html":        "text/html; charset=utf-8",
		".svg":         "image/svg+xml",
		".json":        "application/json",
		".map":         "application/json",
		".webmanifest": "application/manifest+json",
	} {
		mime.AddExtensionType(ext, ctype)
	}
}

//go:embed all:dist
var dist embed.FS

// Handler serves the SPA: existing files as-is, every other path gets index.html.
func Handler() http.Handler {
	root, _ := fs.Sub(dist, "dist")
	return handler(root, &shared)
}

// shared holds the compressed copies for every Handler: the files are the same.
var shared sync.Map

// handler serves root; zipped keeps the compressed copy of each file (name →
// func() []byte), made the first time one is sent.
func handler(root fs.FS, zipped *sync.Map) http.Handler {
	files := http.FileServerFS(root)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name != "" {
			if info, err := fs.Stat(root, name); err == nil && !info.IsDir() {
				if strings.HasPrefix(name, "assets/") { // content-hashed by Vite
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				if compressible(name, info.Size()) {
					w.Header().Add("Vary", "Accept-Encoding")
					if wantsGzip(r) && serveGzip(w, r, root, name, zipped) {
						return
					}
				}
				files.ServeHTTP(w, r)
				return
			}
		}
		index, err := fs.ReadFile(root, "index.html")
		if err != nil {
			http.Error(w, "frontend not built: run `make build`", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache") // always pick up a new build
		w.Write(index)
	})
}

// minCompress is the size under which a file is sent as it is: the saving
// would not pay for the header.
const minCompress = 1024

// compressible reports whether a file is text that shrinks well: the
// application's scripts and styles are three quarters of what a first visit
// downloads. Images and fonts are compressed already.
func compressible(name string, size int64) bool {
	if size < minCompress {
		return false
	}
	switch path.Ext(name) {
	case ".js", ".mjs", ".css", ".html", ".svg", ".json", ".map", ".webmanifest":
		return true
	}
	return false
}

// wantsGzip reports whether to send r a compressed copy: it is a whole-file
// read by a browser that accepts gzip, and it crosses a network. A request
// made straight from this computer (refract local, the desktop app) gains
// nothing from it, so it gets the file as it is and nothing is compressed.
func wantsGzip(r *http.Request) bool {
	if (r.Method != http.MethodGet && r.Method != http.MethodHead) || r.Header.Get("Range") != "" {
		return false
	}
	if !acceptsGzip(r.Header.Values("Accept-Encoding")) {
		return false
	}
	for _, h := range []string{"X-Forwarded-For", "X-Forwarded-Proto", "Forwarded", "Via"} {
		if r.Header.Get(h) != "" {
			return true // behind a reverse proxy, whatever address it connects from
		}
	}
	addr, err := netip.ParseAddrPort(r.RemoteAddr)
	return err != nil || !addr.Addr().Unmap().IsLoopback()
}

// acceptsGzip reads Accept-Encoding: gzip listed, and not with q=0.
func acceptsGzip(values []string) bool {
	for _, v := range values {
		for part := range strings.SplitSeq(v, ",") {
			coding, params, _ := strings.Cut(part, ";")
			if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
				continue
			}
			if q, ok := strings.CutPrefix(strings.TrimSpace(params), "q="); ok {
				if f, err := strconv.ParseFloat(q, 64); err != nil || f <= 0 {
					return false
				}
			}
			return true
		}
	}
	return false
}

// serveGzip sends the compressed copy of name, making it on first use. It
// reports false, having written nothing, when there is none to send: the file
// has no known type, can't be read or doesn't get smaller.
func serveGzip(w http.ResponseWriter, r *http.Request, root fs.FS, name string, zipped *sync.Map) bool {
	ctype := mime.TypeByExtension(path.Ext(name))
	if ctype == "" {
		return false
	}
	once, _ := zipped.LoadOrStore(name, sync.OnceValue(func() []byte {
		raw, err := fs.ReadFile(root, name)
		if err != nil {
			return nil
		}
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		zw.Write(raw)
		if zw.Close() != nil || buf.Len() >= len(raw) {
			return nil
		}
		return buf.Bytes()
	}))
	body := once.(func() []byte)()
	if body == nil {
		return false
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method != http.MethodHead {
		w.Write(body)
	}
	return true
}
