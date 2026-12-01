// Tauri 2 spike for the Windows and Linux Refract app (X3, throwaway). See desktop/README.md.
#![cfg_attr(all(not(debug_assertions), windows), windows_subsystem = "windows")]

mod lock;
mod selftest;
mod supervisor;

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub struct AppState {
    selftest: bool,
    lock_on: bool,
    token: String,
    origin: OnceLock<Url>,
    server: Mutex<Option<supervisor::Server>>,
    flush: Mutex<HashMap<u64, mpsc::Sender<bool>>>,
    flush_seq: AtomicU64,
    secret_hits: AtomicU64,
    res: selftest::Results,
    out_dir: PathBuf,
    webview_dir: PathBuf,
    quitting: AtomicBool,
    extra_origins: Mutex<Vec<Url>>,
}

#[tauri::command]
fn host_flush_result(state: tauri::State<'_, Arc<AppState>>, id: u64, ok: bool) {
    if let Some(tx) = state.flush.lock().unwrap().remove(&id) {
        let _ = tx.send(ok);
    }
}

/// Registered but never granted to any origin: a hit means the capability scoping failed.
#[tauri::command]
fn selftest_secret(state: tauri::State<'_, Arc<AppState>>) -> String {
    state.secret_hits.fetch_add(1, Ordering::SeqCst);
    "SECRET".into()
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn sanitize(s: &str) -> String {
    let t: String = s
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*') { '-' } else { c })
        .filter(|c| !c.is_control() && !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .collect();
    let t = t.trim().trim_start_matches('.').to_string();
    if t.is_empty() {
        return "download".into();
    }
    let mut t = t;
    while t.len() > 255 {
        t.pop();
    }
    t
}

fn origins(st: &AppState) -> Vec<Url> {
    let mut v = vec![st.origin.get().cloned().into_iter().collect::<Vec<_>>()].concat();
    v.extend(st.extra_origins.lock().unwrap().iter().cloned());
    v
}

fn build_window(app: &AppHandle, st: &Arc<AppState>, label: &str, url: WebviewUrl, init: Option<String>) -> Result<WebviewWindow, String> {
    let (s1, s2, s3, s4) = (st.clone(), st.clone(), st.clone(), st.clone());
    let app2 = app.clone();
    let mut b = WebviewWindowBuilder::new(app, label, url)
        .title("Refract")
        .inner_size(1200.0, 800.0)
        .disable_drag_drop_handler() // dragDropEnabled: false, so the web page gets folder drops
        .data_directory(st.webview_dir.clone())
        .on_navigation(move |u| {
            let ok = !s1.lock_on || lock::allowed(u.as_str(), &origins(&s1));
            if !ok {
                s1.res.push("navigation_blocked", json!(u.as_str()));
                if !s1.selftest && matches!(u.scheme(), "http" | "https" | "mailto") {
                    let _ = tauri_plugin_opener::open_url(u.as_str(), None::<&str>);
                }
            }
            ok
        })
        .on_new_window(move |u, _| {
            s2.res.push("new_window_requested", json!(u.as_str()));
            if !s2.selftest && matches!(u.scheme(), "http" | "https" | "mailto") {
                let _ = tauri_plugin_opener::open_url(u.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .on_download(move |_wv, ev| match ev {
            DownloadEvent::Requested { url, destination } => {
                let name = sanitize(&destination.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
                s3.res.push("download_requested", json!({"url": url.as_str().chars().take(80).collect::<String>(), "suggested": destination.to_string_lossy(), "cleaned": name}));
                if s3.selftest {
                    *destination = s3.out_dir.join("downloads").join(&name);
                    let _ = std::fs::create_dir_all(s3.out_dir.join("downloads"));
                    true
                } else {
                    use tauri_plugin_dialog::DialogExt;
                    match app2.dialog().file().set_file_name(&name).blocking_save_file() {
                        Some(p) => match p.into_path() {
                            Ok(p) => {
                                *destination = p;
                                true
                            }
                            Err(_) => false,
                        },
                        None => false,
                    }
                }
            }
            DownloadEvent::Finished { path, success, .. } => {
                s4.res.push("download_finished", json!({"path": path.map(|p| p.to_string_lossy().into_owned()), "success": success}));
                true
            }
            _ => true,
        });
    if let Some(js) = init {
        b = b.initialization_script_for_all_frames(js);
    }
    if st.selftest {
        let s = st.clone();
        b = b.on_document_title_changed(move |_w, title| {
            if let Some(j) = title.strip_prefix("__ST__") {
                if let Ok(v) = serde_json::from_str::<Value>(j) {
                    let k = v["k"].as_str().unwrap_or("?").to_string();
                    s.res.push(&format!("page:{k}"), v["o"].clone());
                }
            }
        });
    }
    let w = b.build().map_err(|e| format!("window {label}: {e}"))?;
    if st.lock_on {
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let os = origins(st);
        let _ = w.with_webview(move |pw| {
            #[cfg(target_os = "linux")]
            lock::install(pw, os, tx);
            #[cfg(windows)]
            {
                lock::install(pw, os, Arc::new(Mutex::new(vec![])));
                let _ = tx.send(Ok(()));
            }
            #[cfg(not(any(target_os = "linux", windows)))]
            {
                let _ = (pw, os);
                let _ = tx.send(Ok(()));
            }
        });
        match rx.recv_timeout(Duration::from_secs(20)) {
            Ok(Ok(())) => {}
            Ok(Err(e)) => return Err(format!("lock install: {e}")),
            Err(_) => return Err("lock install timed out".into()),
        }
    }
    Ok(w)
}

fn set_cookie(w: &WebviewWindow, token: &str, host: &str) -> Result<(), String> {
    use tauri::webview::cookie::{Cookie, SameSite};
    let c = Cookie::build(("refract_embed", token.to_string())).domain(host.to_string()).path("/").http_only(true).same_site(SameSite::Strict).build();
    // The previous launch's cookie, should a store keep one.
    let old = Cookie::build(("refract_embed", "")).domain(host.to_string()).path("/").build();
    let _ = w.delete_cookie(old);
    w.set_cookie(c).map_err(|e| e.to_string())
}

/// window.refractFlush() round trip; returns (ok, milliseconds).
fn flush(app: &AppHandle, st: &Arc<AppState>, timeout: Duration) -> Option<(bool, u128)> {
    let w = app.get_webview_window("main")?;
    let id = st.flush_seq.fetch_add(1, Ordering::SeqCst) + 1;
    let (tx, rx) = mpsc::channel();
    st.flush.lock().unwrap().insert(id, tx);
    let t = Instant::now();
    let js = format!(
        "(async()=>{{let ok=true;try{{ok=await (window.refractFlush?window.refractFlush():true)}}catch(e){{ok=false}};window.__TAURI_INTERNALS__.invoke('host_flush_result',{{id:{id},ok}})}})()"
    );
    w.eval(js).ok()?;
    rx.recv_timeout(timeout).ok().map(|ok| (ok, t.elapsed().as_millis()))
}

fn quit(app: AppHandle, st: Arc<AppState>) {
    if st.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let fl = flush(&app, &st, Duration::from_secs(6));
        let stop = st.server.lock().unwrap().as_mut().map(|s| s.stop(Duration::from_secs(30)));
        st.res.put("quit", json!({"flush": fl.map(|(ok, ms)| json!({"ok": ok, "ms": ms})), "stdinClose": stop.map(|(g, s)| json!({"exitedGracefully": g, "seconds": s}))}));
        if let Ok(h) = std::fs::read_dir(&st.webview_dir) {
            let _ = h.count();
        }
        app.exit(0);
        std::thread::sleep(Duration::from_secs(8));
        std::process::exit(0); // fallback: should not be reached
    });
}

fn main() {
    let selftest = std::env::var("REFRACT_SPIKE_SELFTEST").map(|v| v == "1").unwrap_or(false);
    let lock_on = std::env::var("REFRACT_SPIKE_LOCK").map(|v| v != "off").unwrap_or(true);
    let out_dir = env_path("REFRACT_SPIKE_OUT_DIR").unwrap_or_else(|| std::env::temp_dir().join("refract-spike-out"));
    let _ = std::fs::create_dir_all(&out_dir);
    let webview_dir = env_path("REFRACT_SPIKE_WEBVIEW_DIR").unwrap_or_else(|| std::env::temp_dir().join("refract-spike-webview"));
    let res = selftest::Results::default();
    *res.out.lock().unwrap() = Some(out_dir.join("selftest.json"));
    let st = Arc::new(AppState {
        selftest,
        lock_on,
        token: supervisor::token(),
        origin: OnceLock::new(),
        server: Mutex::new(None),
        flush: Mutex::new(HashMap::new()),
        flush_seq: AtomicU64::new(0),
        secret_hits: AtomicU64::new(0),
        res,
        out_dir,
        webview_dir,
        quitting: AtomicBool::new(false),
        extra_origins: Mutex::new(vec![]),
    });
    let st2 = st.clone();
    let st3 = st.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(st.clone())
        .invoke_handler(tauri::generate_handler![host_flush_result, selftest_secret])
        .on_window_event(move |w, ev| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
                // While the app is already quitting (app.exit() closes the windows) the close must go through.
                if w.label() == "main" && !st3.quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    quit(w.app_handle().clone(), st3.clone());
                }
            }
        })
        .setup(move |app| {
            let h = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(e) = boot(&h, &st2) {
                    st2.res.put("boot_error", json!(e));
                    eprintln!("boot error: {e}");
                    if st2.selftest {
                        h.exit(1);
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("tauri run");
}

fn boot(app: &AppHandle, st: &Arc<AppState>) -> Result<(), String> {
    let mode = std::env::var("REFRACT_SPIKE_MODE").unwrap_or_default();
    st.res.put("app_version", json!(app.package_info().version.to_string()));
    if mode == "version" {
        std::process::exit(0); // app.exit() with no window did not end the process on Windows
    }
    let runtime = env_path("REFRACT_SPIKE_RUNTIME").unwrap_or_else(|| app.path().resource_dir().unwrap().join("runtime"));
    st.res.put("runtime", json!(runtime.to_string_lossy()));
    st.res.put("engine", json!(engine_version()));
    let data = env_path("REFRACT_DATA_DIR");
    let log = st.out_dir.join("refract-stderr.log");
    let pre = supervisor::running(&["refract", "tectonic", "git"]);
    let srv = supervisor::start(&runtime, data.as_deref(), &st.token, &log)?;
    st.res.put("ready_line", json!(srv.ready_line));
    let mut origin = Url::parse(&srv.url).map_err(|e| e.to_string())?;
    let port = origin.port().ok_or("no port")?;
    // Optional: load the app under a per-launch host name (*.localhost, which refract's host policy accepts), so
    // the cookie is scoped to that host and never goes to ws://127.0.0.1:<other port>.
    if let Ok(h) = std::env::var("REFRACT_SPIKE_HOST") {
        origin.set_host(Some(&h)).map_err(|e| e.to_string())?;
    }
    st.origin.set(origin.clone()).ok();
    st.res.put("server_pid", json!(srv.pid));
    *st.server.lock().unwrap() = Some(srv);

    // The capability for the server origin only, with one permission.
    let cap = json!({
        "identifier": "remote-server",
        "windows": ["main"],
        "remote": { "urls": [format!("{}/*", origin.as_str().trim_end_matches('/'))] },
        "permissions": ["allow-host-flush-result"]
    });
    app.add_capability(cap.to_string()).map_err(|e| format!("add_capability: {e}"))?;

    if mode == "update" {
        return update_flow(app, st);
    }
    let mut init = None;
    let mut canary = None;
    let mut probe_port = 0;
    let mut project = String::new();
    if st.selftest {
        let c = selftest::start_canary();
        probe_port = selftest::start_probe_server(c.port, st.res.clone());
        st.extra_origins.lock().unwrap().push(Url::parse(&format!("http://127.0.0.1:{probe_port}")).unwrap());
        st.res.put("ports", json!({"app": port, "canary": c.port, "probePage": probe_port}));
        // A project with the probe files, made over HTTP with the token.
        let (code, body) = selftest::http(port, "POST", "/api/projects", &st.token, br#"{"name":"spike","template":"article"}"#, "application/json")?;
        let v: Value = serde_json::from_slice(&body).map_err(|e| format!("create project {code}: {e}: {}", String::from_utf8_lossy(&body)))?;
        project = v["id"].as_str().ok_or(format!("no project id: {v}"))?.to_string();
        let cn = format!("http://127.0.0.1:{}", c.port);
        for (name, src) in [
            ("probe.html", include_str!("../selftest/probe.html")),
            ("probe.svg", include_str!("../selftest/probe.svg")),
            ("ipc.html", include_str!("../selftest/ipc.html")),
        ] {
            let (code, _) = selftest::http(port, "PUT", &format!("/api/projects/{project}/file?path={name}"), &st.token, src.replace("__CANARY__", &cn).as_bytes(), "text/plain")?;
            st.res.push("project_files", json!({"file": name, "status": code}));
        }
        init = Some(
            include_str!("../selftest/init.js")
                .replace("__ORIGIN__", origin.as_str().trim_end_matches('/'))
                .replace("__PROJECT__", &project)
                .replace("__CANARY__", &cn),
        );
        canary = Some(c);
    }

    // The window starts on the bundled loading page; the cookie goes in before the server URL loads.
    let main = build_window(app, st, "main", WebviewUrl::App("index.html".into()), init)?;
    let host = origin.host_str().unwrap().to_string();
    if st.selftest {
        let _ = std::fs::write(st.out_dir.join("token.txt"), &st.token);
        let before = main.cookies().map_err(|e| e.to_string())?;
        st.res.put("cookie_jar_before_set_all_hosts", json!(before.iter().map(|c| c.name().to_string()).collect::<Vec<_>>()));
    }
    let t = Instant::now();
    set_cookie(&main, &st.token, &host)?;
    let jar = main.cookies_for_url(origin.clone()).map_err(|e| e.to_string())?;
    st.res.put(
        "cookie_jar_after_set",
        json!({"ms": t.elapsed().as_millis(), "cookies": jar.iter().map(|c| json!({
            "name": c.name(), "domain": c.domain(), "path": c.path(), "httpOnly": c.http_only(), "sameSite": format!("{:?}", c.same_site()),
            "secure": c.secure(), "expires": format!("{:?}", c.expires()), "valueLen": c.value().len(),
        })).collect::<Vec<_>>()}),
    );
    main.navigate(origin.clone()).map_err(|e| e.to_string())?;

    if let Some(c) = canary {
        run_selftest(app, st, &main, &c, port, probe_port, &project, &runtime, pre)?;
        quit(app.clone(), st.clone());
    }
    Ok(())
}

fn engine_version() -> Value {
    #[cfg(windows)]
    {
        json!(tauri::webview_version().unwrap_or_default())
    }
    #[cfg(not(windows))]
    {
        json!(tauri::webview_version().unwrap_or_default())
    }
}

fn run_selftest(
    app: &AppHandle,
    st: &Arc<AppState>,
    main: &WebviewWindow,
    c: &selftest::Canary,
    port: u16,
    probe_port: u16,
    project: &str,
    runtime: &PathBuf,
    pre: Vec<String>,
) -> Result<(), String> {
    let res = &st.res;
    let origin = st.origin.get().unwrap().clone();
    let cn = format!("http://127.0.0.1:{}", c.port);
    *c.phase.lock().unwrap() = "app-page".into();
    std::thread::sleep(Duration::from_secs(if std::env::var("REFRACT_SPIKE_SKIP").unwrap_or_default().contains("app") { 1 } else { 20 })); // init.js: cookie, IPC, sandboxed frames, window.open

    // Cookie as the store holds it now.
    let jar = main.cookies_for_url(origin.clone()).map_err(|e| e.to_string())?;
    res.put("cookie_jar_after_load", json!(jar.iter().map(|c| json!({"name": c.name(), "httpOnly": c.http_only(), "sameSite": format!("{:?}", c.same_site()), "expires": format!("{:?}", c.expires()), "domain": c.domain()})).collect::<Vec<_>>()));
    let canary_jar = main.cookies_for_url(Url::parse(&cn).unwrap()).map_err(|e| e.to_string())?;
    res.put("cookie_jar_would_send_to_canary", json!(canary_jar.iter().map(|c| c.name().to_string()).collect::<Vec<_>>()));

    #[cfg(target_os = "linux")]
    {
        let p = st.out_dir.join("snapshot-app.png");
        let _ = main.with_webview(move |pw| lock::snapshot(pw, p));
        std::thread::sleep(Duration::from_secs(2));
    }

    // refractFlush round trips through host_flush_result.
    let mut times = vec![];
    for _ in 0..5 {
        times.push(flush(app, st, Duration::from_secs(10)).map(|(ok, ms)| json!({"ok": ok, "ms": ms})));
    }
    res.put("flush_round_trips", json!(times));

    // Workspace: CodeMirror and PDF.js after a Ctrl+Enter compile.
    *c.phase.lock().unwrap() = "workspace".into();
    main.navigate(Url::parse(&format!("{}/p/{project}", origin.as_str().trim_end_matches('/'))).unwrap()).map_err(|e| e.to_string())?;
    std::thread::sleep(Duration::from_secs(if std::env::var("REFRACT_SPIKE_SKIP").unwrap_or_default().contains("ws") { 1 } else { 70 }));
    #[cfg(target_os = "linux")]
    {
        let p = st.out_dir.join("snapshot-workspace.png");
        let _ = main.with_webview(move |pw| lock::snapshot(pw, p));
        std::thread::sleep(Duration::from_secs(2));
    }
    main.navigate(origin.clone()).map_err(|e| e.to_string())?;
    std::thread::sleep(Duration::from_secs(4));

    // Downloads: blob + a[download] (what the web app does), attachment (export URL), file with download attribute.
    *c.phase.lock().unwrap() = "downloads".into();
    let base = origin.as_str().trim_end_matches('/').to_string();
    let js = format!(
        "(async()=>{{const P='{project}';const b=await (await fetch('/api/projects/'+P+'/export',{{headers:{{'X-Refract':'1'}}}})).blob();let a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='Thesis: Draft/2\\u202Efdp.zip';document.body.appendChild(a);a.click();}})()"
    );
    main.eval(js).map_err(|e| e.to_string())?;
    std::thread::sleep(Duration::from_secs(5));
    res.put("downloads_step", json!("blob done"));
    main.eval(format!("location.href='/api/projects/{project}/export'")).map_err(|e| e.to_string())?;
    std::thread::sleep(Duration::from_secs(6));
    main.navigate(origin.clone()).map_err(|e| e.to_string())?;
    std::thread::sleep(Duration::from_secs(5));
    main.eval(format!("(()=>{{const a=document.createElement('a');a.href='/api/projects/{project}/file?path=main.tex';a.download='main.tex';document.body.appendChild(a);a.click()}})()")).map_err(|e| e.to_string())?;
    std::thread::sleep(Duration::from_secs(5));
    let _ = &base;

    let skip = std::env::var("REFRACT_SPIKE_SKIP").unwrap_or_default();
    if skip.contains("probe") {
        kill_test(st, runtime, pre);
        return Ok(());
    }
    // Declarative project files served by Refract under `sandbox`.
    *c.phase.lock().unwrap() = "declarative-html".into();
    let probe = build_window(app, st, "probe", WebviewUrl::External(Url::parse(&format!("http://127.0.0.1:{probe_port}/probe.html")).unwrap()), None)?;
    std::thread::sleep(Duration::from_secs(8));
    *c.phase.lock().unwrap() = "declarative-svg".into();
    probe.navigate(Url::parse(&format!("http://127.0.0.1:{probe_port}/probe.svg")).unwrap()).map_err(|e| e.to_string())?;
    std::thread::sleep(Duration::from_secs(6));
    probe.destroy().ok();

    // Scripted vectors, from a script-capable page on another loopback origin (allowed only in the self-test).
    *c.phase.lock().unwrap() = "js-vectors".into();
    let jsw = build_window(app, st, "probejs", WebviewUrl::External(Url::parse(&format!("http://127.0.0.1:{probe_port}/jsprobe.html")).unwrap()), None)?;
    std::thread::sleep(Duration::from_secs(25));
    jsw.destroy().ok();
    *c.phase.lock().unwrap() = "after".into();
    std::thread::sleep(Duration::from_secs(2));

    // Canary summary.
    let log = c.log.lock().unwrap().clone();
    res.put("canary_requests", json!(log));
    let leaks: Vec<&Value> = log.iter().filter(|e| e["carriesRefractEmbed"] == true).collect();
    res.put("canary_summary", json!({"requests": log.len(), "withRefractEmbed": leaks.len()}));
    res.put("secret_command_hits", json!(st.secret_hits.load(Ordering::SeqCst)));
    res.put("lock_on", json!(st.lock_on));

    kill_test(st, runtime, pre);
    Ok(())
}

/// Updater: the server stops first, then the signed artifact is downloaded, verified and installed.
fn update_flow(app: &AppHandle, st: &Arc<AppState>) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let res = &st.res;
    let url = std::env::var("REFRACT_SPIKE_UPDATE_URL").map_err(|_| "REFRACT_SPIKE_UPDATE_URL not set")?;
    let up = app
        .updater_builder()
        .endpoints(vec![url.parse::<Url>().map_err(|e| e.to_string())?])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let found = tauri::async_runtime::block_on(up.check());
    match found {
        Err(e) => res.put("update_check_error", json!(e.to_string())),
        Ok(None) => res.put("update_check", json!("no update")),
        Ok(Some(u)) => {
            res.put("update_check", json!({"version": u.version, "current": u.current_version}));
            let flush_r = flush(app, st, Duration::from_secs(1)); // no web view in this mode: expected None
            let stop = st.server.lock().unwrap().as_mut().map(|s| s.stop(Duration::from_secs(30)));
            let left = supervisor::running(&["refract", "tectonic", "git"]);
            res.put("update_before_install", json!({"flush": flush_r.is_some(), "serverStop": stop.map(|(g, s)| json!({"graceful": g, "seconds": s})), "processesStillRunning": left}));
            let r = tauri::async_runtime::block_on(u.download_and_install(|_, _| {}, || {}));
            match r {
                Ok(()) => res.put("update_install", json!("returned Ok (on Windows the installer takes over and the process exits)")),
                Err(e) => res.put("update_install_error", json!(e.to_string())),
            }
        }
    }
    res.put("update_flow_finished_app_alive", json!(true));
    // The server stays up until here when no update was found or installing failed: stop it as the app would.
    let stop = st.server.lock().unwrap().as_mut().map(|s| s.stop(Duration::from_secs(30)));
    res.put("update_final_server_stop", json!(stop.map(|(g, s)| json!({"graceful": g, "seconds": s}))));
    let _ = app;
    std::process::exit(0)
}

fn kill_test(st: &Arc<AppState>, runtime: &PathBuf, pre: Vec<String>) {
    let res = &st.res;
    // Process control with a second instance: hung compile, then kill the tree.
    let kdir = st.out_dir.join("kill-data");
    let _ = std::fs::create_dir_all(&kdir);
    let tok = supervisor::token();
    let t0 = Instant::now();
    match supervisor::start(runtime, Some(&kdir), &tok, &st.out_dir.join("refract-kill-stderr.log")) {
        Ok(mut b) => {
            let bp = Url::parse(&b.url).unwrap().port().unwrap();
            let startup_s = t0.elapsed().as_secs_f64();
            let r = selftest::http(bp, "POST", "/api/projects", &tok, br#"{"name":"hang","template":"article"}"#, "application/json");
            let mut ctx = json!({"startupSeconds": startup_s});
            if let Ok((_, body)) = r {
                let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                if let Some(id) = v["id"].as_str() {
                    let id = id.to_string();
                    let tex = "\\documentclass{article}\\begin{document}\\def\\a{\\a}\\a\\end{document}\n";
                    let _ = selftest::http(bp, "PUT", &format!("/api/projects/{id}/file?path=main.tex"), &tok, tex.as_bytes(), "text/plain");
                    let (tok2, id2) = (tok.clone(), id.clone());
                    std::thread::spawn(move || {
                        let _ = selftest::http(bp, "POST", &format!("/api/projects/{id2}/compile"), &tok2, b"{}", "application/json");
                    });
                    std::thread::sleep(Duration::from_secs(5));
                }
            }
            let during: Vec<String> = supervisor::running(&["refract", "tectonic", "git", "synctex", "rg"]).into_iter().filter(|p| !pre.contains(p)).collect();
            ctx["processesDuringHungCompile"] = json!(during);
            let t = Instant::now();
            b.kill_tree();
            ctx["killSeconds"] = json!(t.elapsed().as_secs_f64());
            std::thread::sleep(Duration::from_millis(1500));
            let after: Vec<String> = supervisor::running(&["refract", "tectonic", "git", "synctex", "rg"]).into_iter().filter(|p| !pre.contains(p) && !p.starts_with(&format!("refract:{}", st.server.lock().unwrap().as_ref().map(|s| s.pid).unwrap_or(0)))).collect();
            ctx["leftoverAfterKill"] = json!(after);
            res.put("process_kill", ctx);
        }
        Err(e) => res.put("process_kill", json!({"error": e})),
    }
}
