//! Spawns `refract local --embedded` and stops it (spike: the contract of cmd/refract/embedded.go).
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

pub struct Server {
    child: Child,
    stdin: Option<ChildStdin>,
    pub url: String,
    pub pid: u32,
    pub ready_line: String,
    #[cfg(windows)]
    job: isize,
}

pub fn runtime_exe(runtime: &Path) -> PathBuf {
    if cfg!(windows) {
        runtime.join("refract.exe")
    } else {
        runtime.join("bin").join("refract")
    }
}

pub fn token() -> String {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).expect("random");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn start(runtime: &Path, data_dir: Option<&Path>, token: &str, log: &Path) -> Result<Server, String> {
    let exe = runtime_exe(runtime);
    let mut cmd = Command::new(&exe);
    cmd.args(["local", "--embedded"]);
    if cfg!(unix) {
        cmd.args(["--token-fd", "3"]);
    }
    if let Some(d) = data_dir {
        cmd.env("REFRACT_DATA_DIR", d);
    }
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(unix)]
    let read_fd = {
        use std::os::unix::process::CommandExt;
        let mut fds = [0i32; 2];
        if unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_CLOEXEC) } != 0 {
            return Err("pipe2 failed".into());
        }
        let (r, w) = (fds[0], fds[1]);
        let n = unsafe { libc::write(w, token.as_ptr() as *const _, token.len()) };
        unsafe { libc::close(w) };
        if n as usize != token.len() {
            return Err("short write of the token".into());
        }
        unsafe {
            cmd.pre_exec(move || {
                if libc::dup2(r, 3) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        cmd.process_group(0);
        r
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.env("REFRACT_EMBED_TOKEN", token);
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut child = cmd.spawn().map_err(|e| format!("spawn {}: {e}", exe.display()))?;
    #[cfg(unix)]
    unsafe {
        libc::close(read_fd)
    };
    let pid = child.id();

    #[cfg(windows)]
    let job = {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW};
        // No KILL_ON_JOB_CLOSE: an app crash must still end with a graceful stdin-close shutdown.
        let job = unsafe { CreateJobObjectW(None, windows::core::PCWSTR::null()) }.map_err(|e| format!("CreateJobObject: {e}"))?;
        unsafe { AssignProcessToJobObject(job, HANDLE(child.as_raw_handle())) }
            .map_err(|e| format!("AssignProcessToJobObject: {e}"))?;
        job.0 as isize
    };

    let stdin = child.stdin.take();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let logp = log.to_path_buf();
    std::thread::spawn(move || {
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(logp).ok();
        for l in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Some(f) = f.as_mut() {
                let _ = writeln!(f, "{l}");
            }
        }
    });
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut r = BufReader::new(stdout);
        let mut line = String::new();
        let _ = r.read_line(&mut line);
        let _ = tx.send(line);
        let mut sink = String::new();
        while r.read_line(&mut sink).unwrap_or(0) > 0 {
            sink.clear();
        }
    });
    let line = rx.recv_timeout(Duration::from_secs(45)).map_err(|_| "no ready line in 45 s".to_string())?;
    let v: serde_json::Value = serde_json::from_str(line.trim()).map_err(|e| format!("bad ready line {line:?}: {e}"))?;
    if v["state"] != "ready" {
        return Err(format!("not ready: {}", line.trim()));
    }
    let url = v["url"].as_str().ok_or("no url")?.to_string();
    Ok(Server {
        child,
        stdin,
        url,
        pid,
        ready_line: line.trim().to_string(),
        #[cfg(windows)]
        job,
    })
}

impl Server {
    /// Closes standard input and waits up to `wait` for the exit; kills the tree after that.
    /// Returns (exited gracefully, seconds).
    pub fn stop(&mut self, wait: Duration) -> (bool, f64) {
        let t0 = Instant::now();
        self.stdin.take();
        while t0.elapsed() < wait {
            if let Ok(Some(_)) = self.child.try_wait() {
                return (true, t0.elapsed().as_secs_f64());
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        self.kill_tree();
        (false, t0.elapsed().as_secs_f64())
    }

    pub fn kill_tree(&mut self) {
        #[cfg(unix)]
        {
            // refract starts tectonic and git in their own process groups (internal/proctree), so
            // killpg(refract) alone leaves them: collect the descendants first, then kill all.
            let kids = descendants(self.pid as i32);
            unsafe {
                libc::kill(-(self.pid as i32), libc::SIGKILL);
                for k in kids {
                    libc::kill(k, libc::SIGKILL);
                }
            }
        }
        #[cfg(windows)]
        unsafe {
            use windows::Win32::Foundation::HANDLE;
            use windows::Win32::System::JobObjects::TerminateJobObject;
            let _ = TerminateJobObject(HANDLE(self.job as *mut _), 1);
        }
        let _ = self.child.wait();
    }
}

/// Names (lowercase, without ".exe") of running processes among `names`.
pub fn running(names: &[&str]) -> Vec<String> {
    let mut found = vec![];
    #[cfg(unix)]
    if let Ok(rd) = std::fs::read_dir("/proc") {
        for e in rd.flatten() {
            if let Ok(c) = std::fs::read_to_string(e.path().join("comm")) {
                let c = c.trim().to_lowercase();
                if names.contains(&c.as_str()) {
                    found.push(format!("{c}:{}", e.file_name().to_string_lossy()));
                }
            }
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(o) = Command::new("tasklist").args(["/FO", "CSV", "/NH"]).creation_flags(0x0800_0000).output() {
            for l in String::from_utf8_lossy(&o.stdout).lines() {
                let mut p = l.split("\",\"");
                let n = p.next().unwrap_or("").trim_matches('"').to_lowercase();
                let n = n.trim_end_matches(".exe").to_string();
                if names.contains(&n.as_str()) {
                    found.push(format!("{n}:{}", p.next().unwrap_or("")));
                }
            }
        }
    }
    found
}

#[cfg(unix)]
fn descendants(root: i32) -> Vec<i32> {
    let mut parent_of = std::collections::HashMap::new();
    if let Ok(rd) = std::fs::read_dir("/proc") {
        for e in rd.flatten() {
            let Ok(pid) = e.file_name().to_string_lossy().parse::<i32>() else { continue };
            if let Ok(stat) = std::fs::read_to_string(e.path().join("stat")) {
                // "pid (comm) S ppid ..." and comm may contain spaces or parentheses
                if let Some(rest) = stat.rsplit_once(')').map(|(_, r)| r) {
                    if let Some(pp) = rest.split_whitespace().nth(1).and_then(|v| v.parse::<i32>().ok()) {
                        parent_of.insert(pid, pp);
                    }
                }
            }
        }
    }
    let mut out = vec![];
    let mut frontier = vec![root];
    while let Some(p) = frontier.pop() {
        for (c, pp) in &parent_of {
            if *pp == p && !out.contains(c) {
                out.push(*c);
                frontier.push(*c);
            }
        }
    }
    out
}
