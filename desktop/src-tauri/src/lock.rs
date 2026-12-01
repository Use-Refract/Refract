//! Origin lock: nothing outside the exact origin(s) loads in the web view (spike).
use std::sync::{Arc, Mutex};
use tauri::Url;

pub type Log = Arc<Mutex<Vec<String>>>;

fn same(a: &Url, origin: &Url) -> bool {
    a.host_str() == origin.host_str() && a.port_or_known_default() == origin.port_or_known_default()
}

/// The decision shared by the navigation hooks and the Windows request filter.
pub fn allowed(url: &str, origins: &[Url]) -> bool {
    let Ok(u) = Url::parse(url) else { return false };
    match u.scheme() {
        "about" => matches!(u.path(), "blank" | "srcdoc"),
        "data" | "tauri" | "ipc" | "asset" => true,
        "blob" => Url::parse(u.path()).map(|i| origins.iter().any(|o| i.scheme() == o.scheme() && same(&i, o))).unwrap_or(false),
        "http" | "https" | "ws" | "wss" => {
            let host = u.host_str().unwrap_or("");
            // wry's own custom-protocol hosts on Windows (answered inside the app, never on the network)
            if cfg!(windows) && (host == "tauri.localhost" || host == "ipc.localhost" || host == "asset.localhost") {
                return true;
            }
            origins.iter().any(|o| same(&u, o))
        }
        _ => false,
    }
}

#[cfg(windows)]
pub fn install(wv: tauri::webview::PlatformWebview, origins: Vec<Url>, log: Log) {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{take_pwstr, WebResourceRequestedEventHandler};
    use windows::core::{Interface, HSTRING, PWSTR};
    unsafe {
        let core = wv.controller().CoreWebView2().expect("CoreWebView2");
        let env = wv.environment();
        let filter = HSTRING::from("*");
        match core.cast::<ICoreWebView2_22>() {
            Ok(c22) => c22
                .AddWebResourceRequestedFilterWithRequestSourceKinds(
                    &filter,
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )
                .expect("filter22"),
            Err(_) => core.AddWebResourceRequestedFilter(&filter, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL).expect("filter"),
        }
        let mut token = Default::default();
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let req = args.Request()?;
                let mut uri = PWSTR::null();
                req.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                if !allowed(&uri, &origins) {
                    log.lock().unwrap().push(format!("blocked {uri}"));
                    let status = HSTRING::from("Blocked");
                    let resp = env.CreateWebResourceResponse(None, 403, &status, &HSTRING::new())?;
                    args.SetResponse(&resp)?;
                }
                Ok(())
            })),
            &mut token,
        )
        .expect("add_WebResourceRequested");
    }
}

/// WebKitGTK: a content rule list that blocks every URL except the allowed origins (and blob:, data:,
/// about:, tauri:, ipc:), the same as the Swift app's WKContentRuleList. Calls `done` when installed.
#[cfg(target_os = "linux")]
pub fn install(wv: tauri::webview::PlatformWebview, origins: Vec<Url>, done: std::sync::mpsc::Sender<Result<(), String>>) {
    use webkit2gtk::glib::translate::ToGlibPtr;
    use webkit2gtk::{UserContentManagerExt, WebViewExt};
    use std::ffi::CString;
    let view = wv.inner();
    {
        use webkit2gtk::{URIRequestExt, WebResourceExt};
        view.connect_resource_load_started(|_, res, req| {
            let uri = req.uri().map(|u| u.to_string()).unwrap_or_default();
            if uri.starts_with("data:") || uri.starts_with("blob:") { eprintln!("[lock] started {}", &uri[..uri.len().min(90)]); }
            res.connect_failed(move |_, e| eprintln!("[lock] FAILED {} : {e}", &uri[..uri.len().min(160)]));
        });
    }
    let mut rules = vec![r#"{"trigger":{"url-filter":".*"},"action":{"type":"block"}}"#.to_string()];
    let mut allow = |re: String| rules.push(format!(r#"{{"trigger":{{"url-filter":"{re}"}},"action":{{"type":"ignore-previous-rules"}}}}"#));
    for o in &origins {
        let host = o.host_str().unwrap_or("").replace('.', "\\\\.");
        let port = o.port_or_known_default().unwrap_or(0);
        for sch in ["http", "https", "ws", "wss"] {
            allow(format!("^{sch}://{host}:{port}/"));
        }
        for sch in ["http", "https"] {
            allow(format!("^blob:{sch}://{host}:{port}/"));
        }
    }
    for sch in ["data", "about", "tauri", "ipc", "asset"] {
        allow(format!("^{sch}:"));
    }
    let json = format!("[{}]", rules.join(","));
    let dir = std::env::temp_dir().join(format!("refract-spike-filters-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    unsafe {
        use webkit2gtk::ffi;
        let cdir = CString::new(dir.to_string_lossy().as_bytes()).unwrap();
        let store = ffi::webkit_user_content_filter_store_new(cdir.as_ptr());
        let bytes = webkit2gtk::glib::Bytes::from(json.as_bytes());
        struct Ctx {
            ucm: webkit2gtk::UserContentManager,
            done: std::sync::mpsc::Sender<Result<(), String>>,
        }
        let ctx = Box::into_raw(Box::new(Ctx { ucm: view.user_content_manager().expect("ucm"), done }));
        unsafe extern "C" fn cb(
            src: *mut webkit2gtk::glib::gobject_ffi::GObject,
            res: *mut webkit2gtk::gio::ffi::GAsyncResult,
            data: webkit2gtk::glib::ffi::gpointer,
        ) {
            let ctx = Box::from_raw(data as *mut Ctx);
            let mut err: *mut webkit2gtk::glib::ffi::GError = std::ptr::null_mut();
            let f = webkit2gtk::ffi::webkit_user_content_filter_store_save_finish(src as *mut _, res, &mut err);
            if f.is_null() {
                let msg = if err.is_null() { "unknown".to_string() } else { std::ffi::CStr::from_ptr((*err).message).to_string_lossy().into_owned() };
                let _ = ctx.done.send(Err(msg));
            } else {
                webkit2gtk::ffi::webkit_user_content_manager_add_filter(ctx.ucm.to_glib_none().0, f);
                let _ = ctx.done.send(Ok(()));
            }
        }
        let id = CString::new("refract-origin-lock").unwrap();
        ffi::webkit_user_content_filter_store_save(
            store,
            id.as_ptr(),
            bytes.to_glib_none().0,
            std::ptr::null_mut(),
            Some(std::mem::transmute(cb as unsafe extern "C" fn(_, _, _))),
            ctx as *mut _,
        );
    }
}

/// WebKitGTK renders the page into a cairo surface; a blank (all one colour) snapshot means a rendering problem.
#[cfg(target_os = "linux")]
pub fn snapshot(wv: tauri::webview::PlatformWebview, path: std::path::PathBuf) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
    let view = wv.inner();
    view.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&webkit2gtk::gio::Cancellable>, move |r| {
        if let Ok(surface) = r {
            if let Ok(img) = cairo::ImageSurface::try_from(surface) {
                if let Ok(mut f) = std::fs::File::create(&path) {
                    let _ = img.write_to_png(&mut f);
                }
            }
        }
    });
}
