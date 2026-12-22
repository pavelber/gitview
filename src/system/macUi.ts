// macOS-only behaviour of the page: the native menu bar and system text substitutions.
import { runCommand } from "../actions/registry";

export function installMacUi() {
  document.documentElement.classList.add("mac");

  // WKWebView would autocorrect and capitalize branch names, paths and commit messages.
  document.addEventListener("focusin", (e) => {
    const el = e.target as HTMLElement;
    if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return;
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "off");
    el.setAttribute("spellcheck", "false");
  });

  // Items of the native menu bar (src-tauri/src/mac_menu.rs), sent to the focused window only.
  if ("__TAURI_INTERNALS__" in window)
    void import("@tauri-apps/api/webviewWindow").then(({ getCurrentWebviewWindow }) => getCurrentWebviewWindow().listen<string>("gv-menu", (e) => runCommand(e.payload)));
}
