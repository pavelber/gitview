// Editor tabs area (center of the window).
import { keyLabel } from "../system/keys";
import { tab as tabProps } from "../ui/a11y";
import { useWb, activateTab, requestCloseTab, closeOtherTabs, closeAllTabs, updateDiffIndex, type EditorTab } from "../workbench";
import { FileEditor } from "./FileEditor";
import { DiffViewer } from "./DiffViewer";
import { MergeTool } from "./MergeTool";
import { showContextMenu } from "../ui/overlays";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { Icon } from "../ui/Icon";
import { fileIcon } from "../ui/fileIcons";

export function EditorArea() {
  const tabs = useWb((s) => s.tabs);
  const active = useWb((s) => s.active);
  const dirty = useWb((s) => s.dirty);
  const tab = tabs.find((t) => t.id === active);

  return (
    <div className="editor-area">
      {tabs.length > 0 && (
        <div className="etabs" role="tablist" aria-label="Editor tabs">
          {tabs.map((t) => (
            <div
              key={t.id}
              className={"etab" + (t.id === active ? " active" : "")}
              title={tabTooltip(t)}
              {...tabProps(t.id === active, () => activateTab(t.id))}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  void requestCloseTab(t.id);
                } else if (e.button === 0) activateTab(t.id);
              }}
              onContextMenu={(e) =>
                showContextMenu(e, [
                  { text: "Close", shortcut: "Ctrl+F4", action: () => requestCloseTab(t.id) },
                  { text: "Close Other Tabs", action: () => closeOtherTabs(t.id) },
                  { text: "Close All Tabs", action: () => closeAllTabs() },
                  ...(t.kind === "file" ? ["-" as const, { text: "Copy Path", action: () => navigator.clipboard.writeText(t.path) }] : []),
                ])
              }
            >
              <Icon name={tabIcon(t)} />
              <span className="ellipsis">{t.title}</span>
              {t.kind === "file" && !t.readOnlyRev && dirty[t.path] && <span className="modified-dot" title="Modified" />}
              <span
                className="close"
                role="button"
                aria-label={`Close ${t.title}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  void requestCloseTab(t.id);
                }}
              >
                ✕
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="editor-body">
        {/* Merge tabs stay mounted: the result being edited lives in the component. */}
        {tabs.map((t) =>
          t.kind === "merge" ? (
            <div key={t.id} style={{ display: t.id === active ? "contents" : "none" }}>
              <ErrorBoundary>
                <MergeTool path={t.path} />
              </ErrorBoundary>
            </div>
          ) : null,
        )}
        {!tab ? <Welcome /> : tab.kind === "merge" ? null : (
          <ErrorBoundary key={tab.id}>
            <TabContent tab={tab} />
          </ErrorBoundary>
        )}
      </div>
    </div>
  );
}

function TabContent({ tab }: { tab: Exclude<EditorTab, { kind: "merge" }> }) {
  switch (tab.kind) {
    case "file":
      return <FileEditor path={tab.path} line={tab.line} readOnlyRev={tab.readOnlyRev} />;
    case "diff":
      return <DiffViewer onIndex={(i) => updateDiffIndex(tab.id, i)} chain={tab.chain} index={tab.index} focus={tab.focus} />;
    case "custom":
      return <>{tab.render()}</>;
  }
}

function tabIcon(t: EditorTab) {
  if (t.kind === "diff") return "diff";
  if (t.kind === "merge") return "merge";
  if (t.kind === "custom") return t.icon || "file";
  return fileIcon(t.path);
}

function tabTooltip(t: EditorTab) {
  if (t.kind === "file") return t.readOnlyRev ? `${t.path} @ ${t.readOnlyRev}` : t.path;
  if (t.kind === "diff") return t.chain[t.index].title;
  if (t.kind === "merge") return t.path;
  return t.title;
}

function Welcome() {
  const rows: [string, string][] = [
    ["Project", "Alt+1"],
    ["Commit", "Alt+0"],
    ["Git (Log)", "Alt+9"],
    ["Branches", "Ctrl+Shift+`"],
    ["Commit…", "Ctrl+K"],
    ["Push…", "Ctrl+Shift+K"],
    ["Update Project…", "Ctrl+T"],
  ];
  return (
    <div className="welcome">
      <table>
        <tbody>
          {rows.map(([a, b]) => (
            <tr key={a}>
              <td style={{ textAlign: "right" }}>{a}</td>
              <td className="kbd">{keyLabel(b)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
