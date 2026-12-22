//! The macOS menu bar. An item's id is the shortcut in Windows notation or a command id; the page
//! of the focused window runs it (src/actions/registry.ts, `runCommand`). Compiled everywhere so
//! that it is type-checked on Windows too, but used on macOS only.
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem as Std, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};

const CLOSE_WINDOW: &str = "close-window";

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, text: &str, keys: &str| MenuItem::with_id(app, id, text, true, Some(keys).filter(|k| !k.is_empty()));
    let sep = || Std::separator(app);

    let app_menu = Submenu::with_items(
        app,
        "GitViewer",
        true,
        &[
            &Std::about(app, None, None)?,
            &sep()?,
            &item("Ctrl+Alt+S", "Settings…", "Cmd+,")?,
            &sep()?,
            &Std::services(app, None)?,
            &sep()?,
            &Std::hide(app, None)?,
            &Std::hide_others(app, None)?,
            &Std::show_all(app, None)?,
            &sep()?,
            &Std::quit(app, None)?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("open", "Open…", "Cmd+O")?,
            &item("clone", "Get from Version Control…", "")?,
            &sep()?,
            &item("Ctrl+F4", "Close Tab", "Cmd+W")?,
            &item(CLOSE_WINDOW, "Close Window", "Cmd+Shift+W")?,
        ],
    )?;
    // Without the standard Edit items ⌘C, ⌘V, … do not work in text fields.
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &Std::undo(app, None)?,
            &Std::redo(app, None)?,
            &sep()?,
            &Std::cut(app, None)?,
            &Std::copy(app, None)?,
            &Std::paste(app, None)?,
            &Std::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item("Alt+1", "Project", "Cmd+1")?,
            &item("Alt+0", "Commit", "Cmd+0")?,
            &item("pull-requests", "Pull Requests", "")?,
            &item("Alt+9", "Git", "Cmd+9")?,
            &sep()?,
            &Std::fullscreen(app, None)?,
        ],
    )?;
    let git = Submenu::with_items(
        app,
        "Git",
        true,
        &[
            &item("Ctrl+K", "Commit…", "Cmd+K")?,
            &item("Ctrl+Shift+K", "Push…", "Cmd+Shift+K")?,
            &item("Ctrl+T", "Update Project…", "Cmd+T")?,
            &sep()?,
            &item("Ctrl+Shift+`", "Branches…", "Ctrl+Shift+`")?,
            &item("Ctrl+Alt+N", "New Branch…", "Cmd+Alt+N")?,
            &item("Ctrl+Alt+Z", "Rollback…", "Cmd+Alt+Z")?,
            &sep()?,
            &item("Alt+`", "VCS Operations…", "Ctrl+V")?,
        ],
    )?;
    let window = Submenu::with_items(app, "Window", true, &[&Std::minimize(app, None)?, &Std::maximize(app, None)?])?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &git, &window])
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let windows = app.webview_windows();
    let Some(w) = windows.values().find(|w| w.is_focused().unwrap_or(false)) else {
        return;
    };
    let id = event.id().as_ref();
    if id == CLOSE_WINDOW {
        let _ = w.close();
    } else {
        let _ = w.emit_to(w.label(), "gv-menu", id);
    }
}
