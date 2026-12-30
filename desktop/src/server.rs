//! Finding, starting and waiting for the Python server.

use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use tauri::Url;

const REPLY_TIMEOUT: Duration = Duration::from_secs(2);

pub fn is_this_pc(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
}

/// Whether MinimalPOS (not just any program on that port) answers.
pub fn is_ready(url: &Url) -> bool {
    health(url).is_ok_and(|reply| reply.starts_with("HTTP/1.1 200") && reply.contains("\"status\":\"ok\""))
}

fn health(url: &Url) -> io::Result<String> {
    let host = url.host_str().unwrap_or("localhost");
    let port = url.port_or_known_default().unwrap_or(80);
    // "localhost" can resolve to IPv6 first, where the server doesn't listen.
    let mut last_error = io::Error::other("address not found");
    for address in (host, port).to_socket_addrs()? {
        match TcpStream::connect_timeout(&address, REPLY_TIMEOUT) {
            Ok(mut stream) => {
                stream.set_read_timeout(Some(REPLY_TIMEOUT))?;
                let request = format!("GET /api/health HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n");
                stream.write_all(request.as_bytes())?;
                let mut reply = String::new();
                stream.take(64 * 1024).read_to_string(&mut reply)?;
                return Ok(reply);
            }
            Err(error) => last_error = error,
        }
    }
    Err(last_error)
}

pub fn wait_until_ready(url: &Url, timeout: Duration) -> bool {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if is_ready(url) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    false
}

/// Starts the server the same way "Start MinimalPOS.vbs" does, detached from
/// this window.
pub fn start() -> io::Result<()> {
    let exe = std::env::current_exe()?;
    let dir = install_dir(&exe)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "pos_api.py није пронађен"))?;
    let (python, script) = if cfg!(windows) {
        (dir.join(".venv/Scripts/pythonw.exe"), "run_tray.py")
    } else {
        (dir.join(".venv/bin/python"), "pos_api.py")
    };
    let mut command = Command::new(python);
    command.arg(script).current_dir(dir).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    command.spawn().map(drop)
}

/// The folder with the program: next to the .exe, or above it when it is run
/// from the build folder.
fn install_dir(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().skip(1).find(|dir| dir.join("pos_api.py").is_file()).map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Answers one request with `body` and returns the address.
    fn serve(body: &'static str) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 1024]);
            write!(stream, "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{body}").unwrap();
        });
        Url::parse(&format!("http://127.0.0.1:{port}")).unwrap()
    }

    #[test]
    fn recognises_only_our_own_server() {
        assert!(is_ready(&serve(r#"{"status":"ok","timestamp":"x"}"#)));
        assert!(!is_ready(&serve("<html>another program</html>")));
        assert!(!is_ready(&Url::parse("http://127.0.0.1:1").unwrap()));
    }

    #[test]
    fn finds_the_program_folder_above_the_exe() {
        let exe = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/release/minimalpos");
        assert_eq!(install_dir(&exe).unwrap(), Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap());
        assert!(install_dir(Path::new("/nowhere/minimalpos")).is_none());
    }
}
