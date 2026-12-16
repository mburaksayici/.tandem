// AIDE shell: one window on the React UI. In release it starts the bundled Bun server (the
// `aide-server` sidecar beside this program) and stops it on exit; in dev `bun run dev` serves it.
// The UI learns where the server is from `window.__AIDE__ = { port, token }`, injected below.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

struct Sidecar(Mutex<Option<Child>>);

/// Where the server listens: `bun run dev` in dev, else the sidecar, which picks a free port and a
/// token itself (AIDE_PORT=0, no AIDE_TOKEN) and prints them on its `AIDE_READY {...}` line.
fn start_server() -> Result<(serde_json::Value, Option<Child>), String> {
    if cfg!(debug_assertions) {
        return Ok((serde_json::json!({ "port": 7420, "token": "dev" }), None));
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("aide-server");
    let mut child = Command::new(&exe)
        .env("AIDE_PORT", "0")
        .env_remove("AIDE_TOKEN")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start {}: {e}", exe.display()))?;
    let mut lines = BufReader::new(child.stdout.take().expect("piped stdout")).lines();
    // shortcut: waits without a timeout for the ready line; add one if the server ever hangs on boot
    while let Some(Ok(line)) = lines.next() {
        if let Some(json) = line.strip_prefix("AIDE_READY ") {
            let boot: serde_json::Value = serde_json::from_str(json).map_err(|e| format!("Bad ready line from the server: {e}"))?;
            // keep reading so the server never blocks on a full stdout pipe
            std::thread::spawn(move || lines.map_while(Result::ok).for_each(|l| println!("{l}")));
            return Ok((boot, Some(child)));
        }
        println!("{line}");
    }
    let _ = child.kill();
    Err("The AIDE server exited before it was ready.".into())
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let (boot, child) = match start_server() {
                Ok(started) => started,
                Err(why) => {
                    let handle = app.handle().clone();
                    app.dialog().message(why).title("AIDE").kind(MessageDialogKind::Error).show(move |_| handle.exit(1));
                    return Ok(());
                }
            };
            app.manage(Sidecar(Mutex::new(child)));
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("AIDE")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                .maximized(true)
                .initialization_script(format!("window.__AIDE__ = {boot};"));
            // the UI's top bar is the title bar: traffic lights sit centred in its 44px height
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0));
            builder.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("AIDE could not start");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(mut child) = app.try_state::<Sidecar>().and_then(|s| s.0.lock().unwrap().take()) {
                let _ = child.kill();
            }
        }
    });
}
