//! MinimalPOS in its own window: shows the same screens the browser does,
//! served by the Python server on this PC (started here if it isn't running
//! yet) or, with `--url http://other-pc:8001`, on another one.
//!
//! The server is left running when the window closes, because waiters' phones
//! and other PCs may still be using it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod server;

use std::time::Duration;

use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const DEFAULT_URL: &str = "http://localhost:8001";
const START_TIMEOUT: Duration = Duration::from_secs(90);
const FULLSCREEN_URL: &str = "minimalpos://toggle-fullscreen";

/// Runs in every page before its own scripts. The flag tells the GUI to
/// download PDFs instead of opening a browser tab. F11 waits for the page's
/// own shortcuts first, so a store that has F11 bound to something keeps it.
const PAGE_SCRIPT: &str = r#"
window.__MINIMALPOS_DESKTOP__ = true;
window.addEventListener("keydown", (e) => {
  if (e.key !== "F11" || e.repeat || e.ctrlKey || e.altKey || e.shiftKey) return;
  setTimeout(() => { if (!e.defaultPrevented) location.href = "minimalpos://toggle-fullscreen"; });
});
"#;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let url = match server_url(&args) {
        Ok(url) => url,
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(2);
        }
    };
    let fullscreen = args.iter().any(|arg| arg == "--fullscreen");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| focus(app)))
        .setup(move |app| {
            clear_old_pdfs();
            let window = open_window(app.handle(), url.clone(), fullscreen)?;
            std::thread::spawn(move || connect(&window, &url));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("MinimalPOS window failed to start");
}

/// The address after `--url`, or this PC's own server.
fn server_url(args: &[String]) -> Result<Url, String> {
    let value = match args.iter().position(|arg| arg == "--url") {
        Some(i) => args.get(i + 1).map(String::as_str).unwrap_or(""),
        None => DEFAULT_URL,
    };
    match Url::parse(value) {
        Ok(url) if url.scheme() == "http" && url.host_str().is_some() => Ok(url),
        _ => Err(format!("--url must look like http://192.168.1.10:8001, got '{value}'")),
    }
}

fn focus(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn open_window(app: &AppHandle, url: Url, fullscreen: bool) -> tauri::Result<WebviewWindow> {
    let handle = app.clone();
    WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("MinimalPOS")
        .inner_size(1280.0, 800.0)
        .maximized(true)
        .fullscreen(fullscreen)
        // F5, Ctrl+R, Ctrl+P... belong to the till's shortcuts, not to a browser.
        .browser_accelerator_keys(false)
        .initialization_script(PAGE_SCRIPT)
        .on_navigation(move |target| {
            if target.as_str() == FULLSCREEN_URL {
                toggle_fullscreen(&handle);
                return false;
            }
            if is_own_page(target, &url) {
                return true;
            }
            open_in_browser(target);
            false
        })
        .on_new_window(|target, _| {
            open_in_browser(&target);
            NewWindowResponse::Deny
        })
        .on_download(|_, event| {
            handle_download(event);
            true
        })
        .build()
}

fn toggle_fullscreen(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let on = window.is_fullscreen().unwrap_or(false);
        let _ = window.set_fullscreen(!on);
    }
}

/// Pages this window may show itself: the server's, and the start screen.
fn is_own_page(target: &Url, server: &Url) -> bool {
    match target.scheme() {
        "tauri" | "blob" | "about" => true,
        "http" | "https" => {
            target.origin() == server.origin() || target.host_str() == Some("tauri.localhost")
        }
        _ => false,
    }
}

/// Only web addresses: anything else could start a program on this PC.
fn open_in_browser(target: &Url) {
    if matches!(target.scheme(), "http" | "https") {
        let _ = open::that_detached(target.as_str());
    }
}

fn pdf_dir() -> std::path::PathBuf {
    std::env::temp_dir().join("MinimalPOS-pdf")
}

/// PDFs hold customers' data, so they aren't kept past the next start.
fn clear_old_pdfs() {
    let _ = std::fs::remove_dir_all(pdf_dir());
}

/// Saves a PDF under a name of our own and opens it in the PC's PDF viewer.
fn handle_download(event: DownloadEvent<'_>) {
    match event {
        DownloadEvent::Requested { destination, .. } => {
            let millis = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |time| time.as_millis());
            let dir = pdf_dir();
            let _ = std::fs::create_dir_all(&dir);
            *destination = dir.join(format!("MinimalPOS-{millis}.pdf"));
        }
        DownloadEvent::Finished { path: Some(path), success: true, .. } => {
            let _ = open::that_detached(path);
        }
        _ => {}
    }
}

/// Shows the till as soon as its server answers.
fn connect(window: &WebviewWindow, url: &Url) {
    if !server::is_ready(url) && server::is_this_pc(url) {
        if let Err(error) = server::start() {
            show_status(window, &format!("Програм није могао да се покрене: {error}"));
            return;
        }
    }
    if !server::wait_until_ready(url, START_TIMEOUT) {
        show_status(window, &format!("Нема везе са {url} - проверите да ли је програм покренут, па отворите поново."));
        return;
    }
    let _ = window.navigate(url.clone());
}

fn show_status(window: &WebviewWindow, text: &str) {
    // {:?} quotes and escapes the text into a valid JavaScript string.
    let _ = window.eval(format!("document.getElementById('status').textContent = {text:?}"));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn server_address_comes_from_the_command_line() {
        assert_eq!(server_url(&args(&["app"])).unwrap(), url(DEFAULT_URL));
        assert_eq!(server_url(&args(&["app", "--url", "http://10.0.0.5:8001"])).unwrap(), url("http://10.0.0.5:8001"));
        for bad in [&["app", "--url"][..], &["app", "--url", "file:///etc/passwd"], &["app", "--url", "pc"]] {
            assert!(server_url(&args(bad)).is_err());
        }
    }

    #[test]
    fn only_own_pages_open_in_the_window() {
        let server = url("http://localhost:8001");
        for own in ["http://localhost:8001/users", "tauri://localhost", "http://tauri.localhost/"] {
            assert!(is_own_page(&url(own), &server), "{own}");
        }
        for foreign in ["https://suf.purs.gov.rs/v/", "http://localhost:9000/", "file:///etc/passwd"] {
            assert!(!is_own_page(&url(foreign), &server), "{foreign}");
        }
    }
}
