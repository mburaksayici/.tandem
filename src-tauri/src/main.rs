// tandem shell: one window on the React UI. In release it starts the bundled Bun server (the
// `tandem-server` sidecar beside this program) and stops it on exit; in dev `bun run dev` serves it.
// The UI learns where the server is from `window.__TANDEM__ = { port, token }`, injected below.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::path::Path;
use tauri::menu::{Menu, PredefinedMenuItem, Submenu};
use tauri::window::{Effect, EffectsBuilder};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

struct Sidecar(Mutex<Option<Child>>);

/// An app opened from Finder or a desktop menu gets a bare PATH. The login shell's lets the server, and every agent CLI
/// it starts, find claude, git, node. Set here because Bun resolves commands from the PATH it started with.
/// None if the shell fails or takes over 5s; the server then keeps the bare PATH.
#[cfg(unix)]
fn login_path() -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut child = Command::new(shell)
        .args(["-ilc", "printf '__TANDEM_PATH__%s' \"$PATH\""])
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().ok()?;
    for _ in 0..50 {
        if child.try_wait().ok()?.is_some() { break; }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    if child.try_wait().ok()?.is_none() {
        let _ = child.kill();
        return None;
    }
    let mut out = String::new();
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    out.split("__TANDEM_PATH__").nth(1).map(|p| p.trim().to_string()).filter(|p| !p.is_empty())
}

/// Where the server listens: `bun run dev` in dev, else the sidecar, which picks a free port and a
/// token itself (TANDEM_PORT=0, no TANDEM_TOKEN) and prints them on its `TANDEM_READY {...}` line.
fn start_server(resources: &Path) -> Result<(serde_json::Value, Option<Child>), String> {
    if cfg!(debug_assertions) {
        return Ok((serde_json::json!({ "port": 7420, "token": "dev" }), None));
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name(format!("tandem-server{}", std::env::consts::EXE_SUFFIX));
    let mut cmd = Command::new(&exe);
    // the GUI has no console, so Windows would open one just for the server
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
    #[cfg(unix)]
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    let mut child = cmd
        .env("TANDEM_PORT", "0")
        .env("TANDEM_PACKAGED", "1")
        .env("TANDEM_RESOURCES", resources)
        .env_remove("TANDEM_TOKEN")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start {}: {e}", exe.display()))?;
    let mut lines = BufReader::new(child.stdout.take().expect("piped stdout")).lines();
    // shortcut: waits without a timeout for the ready line; add one if the server ever hangs on boot
    while let Some(Ok(line)) = lines.next() {
        if let Some(json) = line.strip_prefix("TANDEM_READY ") {
            let boot: serde_json::Value = serde_json::from_str(json).map_err(|e| format!("Bad ready line from the server: {e}"))?;
            // keep reading so the server never blocks on a full stdout pipe
            std::thread::spawn(move || lines.map_while(Result::ok).for_each(|l| println!("{l}")));
            return Ok((boot, Some(child)));
        }
        println!("{line}");
    }
    let _ = child.kill();
    Err("The tandem server exited before it was ready.".into())
}

/// SIGTERM first so the server runs its cleanup (VS Code, running apps, agent CLIs); SIGKILL only if it hangs.
/// shortcut: Windows has no SIGTERM, so there the server is killed after the wait and skips its cleanup
fn stop_server(mut child: Child) {
    #[cfg(unix)]
    let _ = Command::new("kill").args(["-TERM", &child.id().to_string()]).status();
    for _ in 0..30 {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = child.kill();
}

/// Offers a newer release (the updater reads `latest.json` from the latest GitHub release, signed with our key).
/// Any failure means no update this launch. The server stops before installing: Windows cannot replace a running exe.
async fn offer_update(app: AppHandle) {
    let Ok(updater) = app.updater() else { return };
    let Ok(Some(update)) = updater.check().await else { return };
    let install = app.dialog()
        .message(format!("tandem {} is out (you have {}). Install it and restart?", update.version, update.current_version))
        .title("Update tandem")
        .buttons(MessageDialogButtons::OkCancelCustom("Install and restart".into(), "Later".into()))
        .blocking_show();
    if !install { return; }
    let Ok(bytes) = update.download(|_, _| {}, || {}).await else {
        app.dialog().message("The update could not be downloaded. tandem will offer it again next launch.").kind(MessageDialogKind::Warning).show(|_| {});
        return;
    };
    if let Some(child) = app.try_state::<Sidecar>().and_then(|s| s.0.lock().unwrap().take()) {
        stop_server(child);
    }
    let _ = update.install(bytes); // on failure the restart below brings back the old version and its server
    app.restart();
}

/// macOS menu without "Close Window": Cmd+W must reach the UI (it closes a conversation), not quit tandem.
fn app_menu(h: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let sep = || PredefinedMenuItem::separator(h);
    Menu::with_items(h, &[
        &Submenu::with_items(h, "tandem", true, &[
            &PredefinedMenuItem::about(h, None, None)?, &sep()?,
            &PredefinedMenuItem::hide(h, None)?, &PredefinedMenuItem::hide_others(h, None)?, &PredefinedMenuItem::show_all(h, None)?, &sep()?,
            &PredefinedMenuItem::quit(h, None)?,
        ])?,
        &Submenu::with_items(h, "Edit", true, &[
            &PredefinedMenuItem::undo(h, None)?, &PredefinedMenuItem::redo(h, None)?, &sep()?,
            &PredefinedMenuItem::cut(h, None)?, &PredefinedMenuItem::copy(h, None)?, &PredefinedMenuItem::paste(h, None)?,
            &PredefinedMenuItem::select_all(h, None)?,
        ])?,
        &Submenu::with_items(h, "View", true, &[&PredefinedMenuItem::fullscreen(h, None)?])?,
        &Submenu::with_items(h, "Window", true, &[&PredefinedMenuItem::minimize(h, None)?, &PredefinedMenuItem::maximize(h, None)?])?,
    ])
}

/// The system material behind the title bar and sidebar, or None for a solid window. Decided by OS version, because
/// Tauri drops the error when an effect fails and that would leave a see-through window.
/// shortcut: Windows 10 and Linux stay solid (no Mica there, and no blur API shared by Linux desktops); revisit if Tauri adds one
fn window_material() -> Option<Effect> {
    #[cfg(target_os = "macos")]
    return Some(Effect::Sidebar);
    #[cfg(windows)]
    return (windows_version::OsVersion::current().build >= 22000).then_some(Effect::Mica);
    #[cfg(not(any(target_os = "macos", windows)))]
    None
}

fn main() {
    let app = tauri::Builder::default()
        .menu(app_menu)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let resources = app.path().resource_dir()?;
            let (mut boot, child) = match start_server(&resources) {
                Ok(started) => started,
                Err(why) => {
                    let handle = app.handle().clone();
                    app.dialog().message(why).title("tandem").kind(MessageDialogKind::Error).show(move |_| handle.exit(1));
                    return Ok(());
                }
            };
            app.manage(Sidecar(Mutex::new(child)));
            let material = window_material();
            boot["material"] = material.is_some().into(); // the UI clears its title bar and sidebar only when this is true
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("tandem")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                .maximized(true)
                // off: the native handler eats file drops, so the chat's HTML drop (image attach) never fires
                .disable_drag_drop_handler()
                .initialization_script(format!("window.__TANDEM__ = {boot};"));
            // the UI's top bar is the title bar: traffic lights sit centred in its 44px height
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0));
            let builder = match material {
                Some(effect) => builder.transparent(true).effects(EffectsBuilder::new().effect(effect).build()),
                None => builder,
            };
            builder.build()?;
            if !cfg!(debug_assertions) {
                tauri::async_runtime::spawn(offer_update(app.handle().clone()));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("tandem could not start");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(child) = app.try_state::<Sidecar>().and_then(|s| s.0.lock().unwrap().take()) {
                stop_server(child);
            }
        }
    });
}
