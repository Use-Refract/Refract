#!/bin/sh
# M0 acceptance: tools present, hello world compiles with the cache on /data,
# SyncTeX works on Tectonic's output, a biblatex document resolves its citations
# with the bundled biber, server answers and finds its tools.
# Usage: scripts/smoke-docker.sh <image> [platform]
set -eu
IMAGE=$1
PLATFORM=${2:+--platform $2}
VOL=refract-smoke-$$
PORT=18089
cleanup() {
	docker rm -f "$VOL" >/dev/null 2>&1 || true
	docker volume rm "$VOL" >/dev/null 2>&1 || true
}
trap cleanup EXIT
run() { docker run --rm $PLATFORM -v "$VOL:/data" --entrypoint sh "$IMAGE" -c "$1"; }

echo "== versions"
run 'tectonic --version && synctex help 2>&1 | head -1 && git --version && rg --version | head -1 && whoami'

echo "== compile hello world"
run '
set -e
mkdir -p /data/smoke/out && cd /data/smoke
printf "%s\n" "\\documentclass{article}" "\\begin{document}" "Hello, Refract." "\\end{document}" > hello.tex
tectonic hello.tex --outdir out --synctex --keep-logs --untrusted --bundle "$REFRACT_TECTONIC_BUNDLE"
test -s out/hello.pdf && test -s out/hello.synctex.gz && test -s out/hello.log
test -d "$TECTONIC_CACHE_DIR/bundles"
echo "pdf, synctex.gz, log and cache on /data: ok"
'

echo "== biblatex with the bundled biber"
run '
set -e
mkdir -p /data/bib/out && cd /data/bib
printf "%s\n" "\\documentclass{article}" "\\usepackage[style=authoryear]{biblatex}" "\\addbibresource{refs.bib}" \
  "\\begin{document}" "\\textcite{knuth1984}." "\\printbibliography" "\\end{document}" > main.tex
printf "%s\n" "@book{knuth1984, author={Donald E. Knuth}, title={The TeXbook}, publisher={Addison-Wesley}, year={1984}}" > refs.bib
# As the server runs it: only the biber folder is added to the PATH.
PATH=/usr/local/libexec/refract/biber:$PATH tectonic main.tex --outdir out --keep-logs --untrusted --bundle "$REFRACT_TECTONIC_BUNDLE" 2>&1 | tail -5
# main.blg is the log of biber (Tectonic keeps it; the .bbl is an intermediate it drops).
test -s out/main.pdf && grep -q "This is Biber 2.17" out/main.blg
! grep -q "undefined" out/main.log
echo "biber resolved the citations: ok"
'

echo "== synctex forward and inverse"
run '
set -e
cd /data/smoke
# Round trip: line 3 -> PDF position -> back to hello.tex line 3. SyncTeX
# records absolute paths, so it is asked with one, as the server does.
fwd=$(synctex view -i "3:1:$PWD/hello.tex" -o out/hello.pdf)
echo "$fwd" | grep -q "^Page:1"
x=$(echo "$fwd" | sed -n "s/^x://p" | head -1)
y=$(echo "$fwd" | sed -n "s/^y://p" | head -1)
inv=$(synctex edit -o "1:$x:$y:out/hello.pdf")
echo "$inv" | grep -q "^Input:.*hello.tex"
echo "$inv" | grep -q "^Line:3$"
echo "synctex view/edit round trip on Tectonic output: ok (page 1, $x,$y -> line 3)"
'

echo "== server"
docker run -d --name "$VOL" $PLATFORM -p "127.0.0.1:$PORT:8080" -v "$VOL:/data" \
	-e REFRACT_AUTH=none -e REFRACT_ALLOWED_HOSTS=localhost -e REFRACT_SECRET_KEY="$(openssl rand -base64 32)" "$IMAGE" >/dev/null
# Docker's port proxy accepts connections before the server listens (and an
# emulated architecture starts slowly), so retry any failure for up to 60 s.
tries=0
until [ "$(curl -fsS -m 5 "http://127.0.0.1:$PORT/healthz" 2>/dev/null)" = ok ]; do
	tries=$((tries + 1))
	if [ "$tries" -ge 60 ]; then
		echo "FAIL: /healthz never answered ok" >&2
		docker logs "$VOL" 2>&1 | tail -20 >&2
		exit 1
	fi
	sleep 1
done
echo "healthz: ok"
if ! docker logs "$VOL" 2>&1 | grep '"msg":"tool"' | grep '"name":"biber"' | grep -q '"source":"bundled"'; then
	echo "FAIL: the server didn't find the bundled biber" >&2
	docker logs "$VOL" 2>&1 | grep -i tool >&2
	exit 1
fi
echo "bundled biber found: ok"
if ! curl -fsS -m 10 "http://127.0.0.1:$PORT/" | grep -q '<div id="root">'; then
	echo "FAIL: the UI isn't served" >&2
	exit 1
fi
echo "UI served: ok"
echo "== all ok"
