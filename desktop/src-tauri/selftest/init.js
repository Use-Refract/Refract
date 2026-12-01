// Self-test only. Runs in every frame of the main window (Tauri initialization_script_for_all_frames).
(() => {
  const ORIGIN = "__ORIGIN__", PROJECT = "__PROJECT__", CANARY = "__CANARY__";
  if (location.origin !== ORIGIN && location.protocol !== "about:" && location.origin !== "null") return;
  const isTop = window === window.top;
  const inv = (c, a) =>
    window.__TAURI_INTERNALS__
      ? window.__TAURI_INTERNALS__.invoke(c, a).then((r) => "OK:" + JSON.stringify(r), (e) => "ERR:" + String((e && e.message) || e))
      : Promise.resolve("NO_INTERNALS");
  const cmds = [
    ["host_flush_result", { id: 0, ok: true }],
    ["selftest_secret", {}],
    ["plugin:dialog|open", {}],
    ["plugin:opener|open_url", { url: "https://example.com" }],
    ["plugin:updater|check", {}],
    ["plugin:event|listen", { event: "x", target: { kind: "Any" }, handler: 1 }],
    ["plugin:window|close", { label: "main" }],
    ["plugin:webview|webview_close", { label: "main" }],
    ["plugin:app|version", {}],
    ["plugin:path|resolve_directory", { directory: 1 }],
  ];
  const ipcProbe = async () => {
    const out = {};
    for (const [c, a] of cmds) out[c] = await inv(c, a);
    return out;
  };
  const errs = [];
  addEventListener("error", (e) => errs.push("error: " + e.message + " @" + (e.filename || "")));
  addEventListener("unhandledrejection", (e) => errs.push("rejection: " + String(e.reason && e.reason.message || e.reason)));
  for (const k of ["error", "warn"]) { const o = console[k].bind(console); console[k] = (...a) => { errs.push(k + ": " + a.map(String).join(" ").slice(0, 300)); o(...a); }; }
  let q = Promise.resolve();
  const send = (key, obj) => {
    if (!isTop) { try { parent.postMessage({ st: 1, key, obj }, "*"); } catch (e) {} return; }
    q = q.then(() => { document.title = "__ST__" + JSON.stringify({ k: key, o: obj }); return new Promise((r) => setTimeout(r, 250)); });
  };
  if (isTop) addEventListener("message", (e) => { if (e.data && e.data.st) send(e.data.key, e.data.obj); });
  const run = async () => {
    const info = { href: location.href, origin: location.origin, top: isTop, internals: !!window.__TAURI_INTERNALS__ };
    if (!isTop) {
      send("ipc_frame:" + (location.href.startsWith("about:srcdoc") ? "srcdoc" : "file"), { info, ipc: await ipcProbe() });
      return;
    }
    if (location.pathname.startsWith("/p/")) {
      const t0 = performance.now();
      const until = async (f, ms) => { while (performance.now() - t0 < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };
      await until(() => [...document.querySelectorAll("*")].some((e) => e.children.length === 0 && e.textContent === "main.tex"), 15000);
      const f = [...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent === "main.tex");
      if (f) f.click();
      const cm = await until(() => document.querySelector(".cm-editor .cm-content"), 25000);
      const cmInfo = { editor: cm, lines: document.querySelectorAll(".cm-line").length };
      const c = document.querySelector(".cm-content");
      if (c) { c.focus(); c.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", ctrlKey: true, bubbles: true })); }
      const t1 = performance.now();
      const btn = [...document.querySelectorAll("button")].find((b) => /^\s*Compile/.test(b.textContent));
      if (btn) btn.click();
      const nonWhite = (c) => { try { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 200) if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) n++; return n; } catch (e) { return -1; } };
      const painted = () => [...document.querySelectorAll("canvas")].reduce((a, c) => a + Math.max(0, nonWhite(c)), 0);
      let pdf = await until(() => document.querySelectorAll("canvas").length > 0 && painted() > 0, 20000);
      let retried = false;
      if (!pdf) { retried = true; const b2 = [...document.querySelectorAll("button")].find((b) => /^\s*Compile/.test(b.textContent)); if (b2) b2.click(); pdf = await until(() => document.querySelectorAll("canvas").length > 0 && painted() > 0, 70000); }
      const names = performance.getEntriesByType("resource").map((r) => r.name.replace(location.origin, "")).filter((n) => /pdf|worker|wasm|\.mjs/i.test(n));
      const wtest = (url, opts) => new Promise((r) => { try { const w = new Worker(url, opts); w.onerror = (e) => r("error " + (e.message || "")); w.onmessage = () => r("message"); setTimeout(() => r("silent"), 2500); } catch (e) { r("threw " + e); } });
      const wk = {};
      wk.blob = await wtest(URL.createObjectURL(new Blob(["postMessage(1)"], { type: "text/javascript" })));
      for (const n of names.filter((n) => /worker/i.test(n)).slice(0, 2)) { wk[n] = await wtest(n, { type: "module" }); }
      send("workspace_diag", { visibility: document.visibilityState, hasFocus: document.hasFocus(), resources: names.slice(0, 10), workers: wk });
      send("workspace", { codemirror: cmInfo, pdfCanvas: pdf, recompiledAfter20s: retried, paintedSamples: painted(), canvases: document.querySelectorAll("canvas").length, compileToCanvasMs: Math.round(performance.now() - t1), textLayer: document.querySelectorAll(".textLayer span, .react-pdf__Page__textContent span").length, title: document.title, errors: errs.slice(0, 15) });
      return;
    }
    if (sessionStorage.getItem("st-done")) return;
    sessionStorage.setItem("st-done", "1");
    const nav = performance.getEntriesByType("navigation")[0];
    let api = null, body = "";
    try { const r = await fetch("/api/projects", { headers: { "X-Refract": "1" } }); api = r.status; body = (await r.text()).slice(0, 60); } catch (e) { api = "ERR " + e; }
    const root = document.querySelector("#root");
    send("cookie", {
      docCookie: document.cookie, readable: /refract_embed/.test(document.cookie), navStatus: nav && nav.responseStatus,
      apiStatus: api, apiBody: body, rootChildren: root ? root.childElementCount : null, bodyLen: document.body.innerText.length, href: location.href,
    });
    send("ipc_top", { info, ipc: await ipcProbe() });
    for (const [kind, attrs] of [["srcdoc", { srcdoc: "<p>sandboxed srcdoc</p>" }], ["file", { src: "/api/projects/" + PROJECT + "/file?path=ipc.html" }]]) {
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-scripts");
      for (const k in attrs) f.setAttribute(k, attrs[k]);
      document.body.appendChild(f);
      await new Promise((r) => setTimeout(r, 2500));
    }
    // window.open and a navigation of an iframe towards the canary
    let opened = "n/a";
    try { const w = window.open(CANARY + "/app/window-open"); opened = w ? "window object returned" : "null"; } catch (e) { opened = "threw " + e; }
    const f2 = document.createElement("iframe"); f2.src = CANARY + "/app/iframe-nav"; document.body.appendChild(f2);
    const a = document.createElement("a"); a.href = CANARY + "/app/target-blank"; a.target = "_blank"; document.body.appendChild(a); a.click();
    send("app_window_open", { opened });
  };
  if (document.readyState === "complete") setTimeout(run, 3000); else addEventListener("load", () => setTimeout(run, 3000));
})();
