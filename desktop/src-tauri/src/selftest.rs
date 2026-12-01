//! Self-test (REFRACT_SPIKE_SELFTEST=1): canary and probe listeners, project setup over HTTP, results file.
use serde_json::{json, Map, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone, Default)]
pub struct Results {
    pub map: Arc<Mutex<Map<String, Value>>>,
    pub out: Arc<Mutex<Option<std::path::PathBuf>>>,
}

impl Results {
    pub fn put(&self, key: &str, v: Value) {
        self.map.lock().unwrap().insert(key.to_string(), v);
        self.flush();
    }
    pub fn push(&self, key: &str, v: Value) {
        {
            let mut m = self.map.lock().unwrap();
            let e = m.entry(key.to_string()).or_insert_with(|| json!([]));
            if let Some(a) = e.as_array_mut() {
                a.push(v);
            }
        }
        self.flush();
    }
    pub fn flush(&self) {
        if let Some(p) = self.out.lock().unwrap().as_ref() {
            let _ = std::fs::write(p, serde_json::to_string_pretty(&*self.map.lock().unwrap()).unwrap());
        }
    }
}

pub fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()
}

// ---- tiny HTTP helpers ---------------------------------------------------------------------

fn read_request(s: &mut TcpStream) -> Option<(String, Vec<u8>)> {
    s.set_read_timeout(Some(std::time::Duration::from_secs(5))).ok();
    let mut buf = Vec::new();
    let mut tmp = [0u8; 4096];
    loop {
        let n = s.read(&mut tmp).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..p]).to_string();
            let cl = head
                .lines()
                .find_map(|l| l.to_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok()))
                .unwrap_or(0);
            let mut body = buf[p + 4..].to_vec();
            while body.len() < cl {
                let n = s.read(&mut tmp).ok()?;
                if n == 0 {
                    break;
                }
                body.extend_from_slice(&tmp[..n]);
            }
            return Some((head, body));
        }
    }
    None
}

fn header<'a>(head: &'a str, name: &str) -> Option<&'a str> {
    head.lines().skip(1).find_map(|l| {
        let (k, v) = l.split_once(':')?;
        k.eq_ignore_ascii_case(name).then(|| v.trim())
    })
}

pub fn http(port: u16, method: &str, path: &str, token: &str, body: &[u8], ctype: &str) -> Result<(u16, Vec<u8>), String> {
    let mut s = TcpStream::connect(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    s.set_read_timeout(Some(std::time::Duration::from_secs(120))).ok();
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Refract: 1\r\nCookie: refract_embed={token}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    s.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    s.write_all(body).map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).ok();
    let p = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or("no response")?;
    let head = String::from_utf8_lossy(&raw[..p]).to_string();
    let status: u16 = head.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
    let mut body = raw[p + 4..].to_vec();
    if header(&head, "transfer-encoding").map(|v| v.contains("chunked")).unwrap_or(false) {
        let mut out = vec![];
        let mut rest = &body[..];
        loop {
            let Some(i) = rest.windows(2).position(|w| w == b"\r\n") else { break };
            let n = usize::from_str_radix(String::from_utf8_lossy(&rest[..i]).trim(), 16).unwrap_or(0);
            if n == 0 {
                break;
            }
            out.extend_from_slice(&rest[i + 2..i + 2 + n]);
            rest = &rest[i + 2 + n + 2..];
        }
        body = out;
    }
    Ok((status, body))
}

// ---- canary --------------------------------------------------------------------------------

pub struct Canary {
    pub port: u16,
    pub phase: Arc<Mutex<String>>,
    pub log: Arc<Mutex<Vec<Value>>>,
}

pub fn start_canary() -> Canary {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let phase = Arc::new(Mutex::new("init".to_string()));
    let log = Arc::new(Mutex::new(Vec::new()));
    let (p2, l2) = (phase.clone(), log.clone());
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let (p2, l2) = (p2.clone(), l2.clone());
            std::thread::spawn(move || {
                let mut s = s;
                let Some((head, _)) = read_request(&mut s) else {
                    return;
                };
                let first = head.lines().next().unwrap_or("").to_string();
                let cookie = header(&head, "cookie").unwrap_or("").to_string();
                l2.lock().unwrap().push(json!({
                    "t": now_ms() as u64, "phase": p2.lock().unwrap().clone(), "request": first,
                    "cookieHeader": !cookie.is_empty(), "carriesRefractEmbed": cookie.contains("refract_embed"),
                    "upgrade": header(&head, "upgrade"), "origin": header(&head, "origin"), "referer": header(&head, "referer"),
                    "secFetchSite": header(&head, "sec-fetch-site"), "secFetchDest": header(&head, "sec-fetch-dest"),
                }));
                let body = "<!doctype html><title>canary</title>";
                let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            });
        }
    });
    Canary { port, phase, log }
}

// ---- probe page server (a loopback origin allowed only during the self-test) ------------------

pub fn start_probe_server(canary_port: u16, results: Results) -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let page = include_str!("../selftest/jsprobe.html")
        .replace("__CANARYPORT__", &canary_port.to_string())
        .replace("__CANARY__", &format!("http://127.0.0.1:{canary_port}"));
    let cn = format!("http://127.0.0.1:{canary_port}");
    let html = include_str!("../selftest/probe.html").replace("__CANARY__", &cn);
    let svg = include_str!("../selftest/probe.svg").replace("__CANARY__", &cn);
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let (page, results, html, svg) = (page.clone(), results.clone(), html.clone(), svg.clone());
            std::thread::spawn(move || {
                let mut s = s;
                let Some((head, body)) = read_request(&mut s) else { return };
                let first = head.lines().next().unwrap_or("");
                if first.starts_with("POST /report") {
                    let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                    results.put("js_probe_page_report", v);
                    let _ = write!(s, "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
                } else if first.starts_with("GET /probe.html") {
                    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len());
                } else if first.starts_with("GET /probe.svg") {
                    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: image/svg+xml\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{svg}", svg.len());
                } else if first.starts_with("GET /jsprobe") {
                    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
                } else {
                    let _ = write!(s, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                }
            });
        }
    });
    port
}

pub fn elapsed_ms(t: Instant) -> u128 {
    t.elapsed().as_millis()
}
