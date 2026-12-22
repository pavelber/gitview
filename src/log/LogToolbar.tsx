// Log toolbar: text search, filter chips (Branch/User/Date/Paths), refresh, cherry-pick, view options, go to.
import { withKeys } from "../system/keys";
import React, { useEffect, useRef, useState } from "react";
import { Icon } from "../ui/Icon";
import { showDialog, showMenu, showPopup, type MenuItem } from "../ui/overlays";
import { getState, repo, useApp } from "../store";
import { EMPTY_FILTER, escapeRegex, type LogSettings, type UiFilter } from "./common";

interface Option {
  value: string;
  label: string;
  hint?: string;
}

interface Props {
  filter: UiFilter;
  setFilter: (f: UiFilter) => void;
  settings: LogSettings;
  update: (p: Partial<LogSettings>) => void;
  onRefresh: () => void;
  cherryEnabled: boolean;
  onCherry: () => void;
  onGoTo: () => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}

const rectOf = (e: React.MouseEvent) => (e.currentTarget as HTMLElement).getBoundingClientRect();

export function LogToolbar({ filter, setFilter, settings, update, onRefresh, cherryEnabled, onCherry, onGoTo, searchRef }: Props) {
  const user = useApp((s) => s.user);
  const [draft, setDraft] = useState(filter.text);
  useEffect(() => setDraft(filter.text), [filter.text]);
  const apply = (patch: Partial<UiFilter>) => setFilter({ ...filter, ...patch });

  const pickBranch = (e: React.MouseEvent) => {
    const r = rectOf(e);
    const st = getState();
    const opts: Option[] = [
      { value: "", label: "All" },
      { value: "HEAD", label: "HEAD" },
      ...st.branches.filter((b) => b.type === "local").map((b) => ({ value: b.name, label: b.name, hint: "local" })),
      ...st.branches.filter((b) => b.type === "remote").map((b) => ({ value: b.name, label: b.name, hint: "remote" })),
      ...st.branches.filter((b) => b.type === "tag").map((b) => ({ value: b.name, label: b.name, hint: "tag" })),
    ];
    openPicker(r, "Search branches", opts, (v) => apply({ branches: v ? [v] : [] }));
  };

  const pickUser = (e: React.MouseEvent) => {
    const r = rectOf(e);
    const load = async (): Promise<Option[]> => {
      const authors = await repo().authors();
      return [
        { value: "", label: "All" },
        { value: "me", label: "me", hint: user.name },
        ...authors.map((a) => ({ value: a, label: a })),
      ];
    };
    openPicker(r, "Search users", load, (v, label) => {
      if (!v) return apply({ author: "", authorLabel: "" });
      if (v === "me") return apply({ author: escapeRegex(user.email || user.name), authorLabel: "me" });
      const m = /<([^>]+)>/.exec(v);
      apply({ author: escapeRegex(m ? m[1] : v), authorLabel: label });
    });
  };

  const pickDate = (e: React.MouseEvent) => {
    const r = rectOf(e);
    const items: MenuItem[] = [
      { text: "All", checked: !filter.dateLabel, action: () => apply({ since: "", until: "", dateLabel: "" }) },
      { text: "Last 24 hours", checked: filter.dateLabel === "Last 24 hours", action: () => apply({ since: "24 hours ago", until: "", dateLabel: "Last 24 hours" }) },
      { text: "Last 7 days", checked: filter.dateLabel === "Last 7 days", action: () => apply({ since: "7 days ago", until: "", dateLabel: "Last 7 days" }) },
      {
        text: "Select...",
        action: async () => {
          const res = await showDialog<{ from: string; to: string }>("Select Dates", (close) => <DateDialog close={close} from={filter.since} to={filter.until} />, { width: 360 });
          if (!res) return;
          const label = res.from && res.to ? `${res.from} - ${res.to}` : res.from ? `Since ${res.from}` : res.to ? `Until ${res.to}` : "";
          apply({ since: res.from, until: res.to ? res.to + " 23:59:59" : "", dateLabel: label });
        },
      },
    ];
    showMenu(r.left, r.bottom, items);
  };

  const pickPaths = async () => {
    const res = await showDialog<string[]>("Select Paths", (close) => <PathsDialog close={close} initial={filter.paths} />, { width: 520, height: 480 });
    if (res) apply({ paths: res });
  };

  const eye = (e: React.MouseEvent) => {
    const r = rectOf(e);
    const t = (key: keyof LogSettings): Partial<LogSettings> => ({ [key]: !settings[key] });
    showMenu(r.left, r.bottom, [
      { header: "Show" },
      { text: "Show Details", checked: settings.showDetails, action: () => update(t("showDetails")) },
      { text: "Compact References View", checked: settings.compactRefs, action: () => update(t("compactRefs")) },
      { text: "Tag Names", checked: settings.showTagNames, action: () => update(t("showTagNames")) },
      { text: "Commit Timestamp", checked: settings.commitTimestamp, action: () => update(t("commitTimestamp")) },
      { text: "References on the Left", checked: settings.refsLeft, action: () => update(t("refsLeft")) },
      {
        text: "Columns",
        children: [
          { text: "Author", checked: settings.colAuthor, action: () => update(t("colAuthor")) },
          { text: "Date", checked: settings.colDate, action: () => update(t("colDate")) },
          { text: "Hash", checked: settings.colHash, action: () => update(t("colHash")) },
        ],
      },
      "-",
      { header: "Highlight" },
      { text: "My Commits", checked: settings.hlMy, action: () => update(t("hlMy")) },
      { text: "Merge Commits", checked: settings.hlMerge, action: () => update(t("hlMerge")) },
      { text: "Current Branch", checked: settings.hlCurrent, action: () => update(t("hlCurrent")) },
    ]);
  };

  const branchLabel = filter.branches.length ? (filter.branches.length > 2 ? `${filter.branches.slice(0, 2).join(", ")} +${filter.branches.length - 2}` : filter.branches.join(", ")) : "All";
  const pathsLabel = filter.paths.length ? (filter.paths.length === 1 ? filter.paths[0] : `${filter.paths.length} paths`) : "All";

  return (
    <div className="toolbar log-toolbar">
      {!settings.showBranches && (
        <button className="tbtn" title="Show Git Branches" onClick={() => update({ showBranches: true })}>
          <Icon name="general/chevronRight" />
        </button>
      )}
      <div className="search" style={{ width: 240 }}>
        <Icon name="search" size={14} />
        <input
          ref={searchRef}
          placeholder="Text or hash"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") apply({ text: draft.trim() });
            else if (e.key === "Escape") {
              setDraft("");
              if (filter.text) apply({ text: "" });
            }
            e.stopPropagation();
          }}
        />
        <span className={"opt" + (filter.matchCase ? " on" : "")} title="Match Case" onClick={() => apply({ matchCase: !filter.matchCase })}>
          Cc
        </span>
        <span className={"opt" + (filter.regex ? " on" : "")} title="Regex" onClick={() => apply({ regex: !filter.regex })}>
          .*
        </span>
      </div>
      <button className={"filter-chip" + (filter.branches.length ? " set" : "")} title="Filter by Branch" onClick={pickBranch}>
        Branch: {branchLabel} <span className="chev">▼</span>
      </button>
      <button className={"filter-chip" + (filter.author ? " set" : "")} title="Filter by User" onClick={pickUser}>
        User: {filter.authorLabel || "All"} <span className="chev">▼</span>
      </button>
      <button className={"filter-chip" + (filter.dateLabel ? " set" : "")} title="Filter by Date" onClick={pickDate}>
        Date: {filter.dateLabel || "All"} <span className="chev">▼</span>
      </button>
      <button className={"filter-chip" + (filter.paths.length ? " set" : "")} title="Filter by Paths" onClick={pickPaths}>
        Paths: {pathsLabel} <span className="chev">▼</span>
      </button>
      {(filter.text || filter.author || filter.since || filter.until || filter.paths.length > 0 || filter.branches.length > 0) && (
        <button className="tbtn" title="Reset Filters" onClick={() => setFilter({ ...EMPTY_FILTER, regex: filter.regex, matchCase: filter.matchCase })}>
          <Icon name="close" size={12} />
        </button>
      )}
      <span style={{ flex: 1 }} />
      <button className="tbtn" title={withKeys("Refresh (Ctrl+F5)")} onClick={onRefresh}>
        <Icon name="refresh" />
      </button>
      <button className="tbtn" title="Cherry-Pick" disabled={!cherryEnabled} onClick={onCherry}>
        <Icon name="cherryPick" />
      </button>
      <button className="tbtn" title="View Options" onClick={eye}>
        <Icon name="show" />
      </button>
      <button className="tbtn" title={withKeys("Go To Hash/Branch/Tag (Ctrl+F)")} onClick={onGoTo}>
        <Icon name="search" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- pickers

function openPicker(r: DOMRect, placeholder: string, options: Option[] | (() => Promise<Option[]>), onPick: (value: string, label: string) => void) {
  showPopup({ x: r.left, y: r.bottom + 2 }, (close) => (
    <Picker
      placeholder={placeholder}
      options={options}
      onPick={(o) => {
        close();
        onPick(o.value, o.label);
      }}
    />
  ));
}

function Picker({ placeholder, options, onPick }: { placeholder: string; options: Option[] | (() => Promise<Option[]>); onPick: (o: Option) => void }) {
  const [opts, setOpts] = useState<Option[] | null>(Array.isArray(options) ? options : null);
  const [q, setQ] = useState("");
  const [hl, setHl] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    if (!Array.isArray(options)) options().then(setOpts).catch(() => setOpts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const list = (opts ?? []).filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase())).slice(0, 300);
  return (
    <div className="log-picker">
      <input
        ref={ref}
        className="input"
        placeholder={placeholder}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setHl(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setHl((h) => Math.min(list.length - 1, h + 1));
          else if (e.key === "ArrowUp") setHl((h) => Math.max(0, h - 1));
          else if (e.key === "Enter" && list[hl]) onPick(list[hl]);
          else return;
          e.preventDefault();
        }}
      />
      <div className="log-picker-list">
        {opts == null && <div className="empty-text">Loading...</div>}
        {list.map((o, i) => (
          <div key={o.value + i} className={"log-picker-item" + (i === hl ? " hl" : "")} onMouseEnter={() => setHl(i)} onClick={() => onPick(o)}>
            <span>{o.label}</span>
            {o.hint && <span className="log-dim">{o.hint}</span>}
          </div>
        ))}
        {opts != null && list.length === 0 && <div className="empty-text">No matches</div>}
      </div>
    </div>
  );
}

function DateDialog({ close, from, to }: { close: (v?: { from: string; to: string }) => void; from: string; to: string }) {
  const iso = (s: string) => (/^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "");
  const [f, setF] = useState(iso(from));
  const [t, setT] = useState(iso(to));
  return (
    <>
      <div className="dbody">
        <label className="field">
          From
          <input type="date" className="input" value={f} onChange={(e) => setF(e.target.value)} />
        </label>
        <label className="field">
          To
          <input type="date" className="input" value={t} onChange={(e) => setT(e.target.value)} />
        </label>
      </div>
      <div className="dfooter">
        <button className="btn primary" onClick={() => close({ from: f, to: t })}>
          OK
        </button>
        <button className="btn" onClick={() => close(undefined)}>
          Cancel
        </button>
      </div>
    </>
  );
}

function PathsDialog({ close, initial }: { close: (v?: string[]) => void; initial: string[] }) {
  const [paths, setPaths] = useState<string[]>(initial);
  const [files, setFiles] = useState<string[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => {
    repo()
      .lsTree("HEAD")
      .then(setFiles)
      .catch(() => setFiles([]));
  }, []);
  const dirs = React.useMemo(() => {
    const s = new Set<string>();
    for (const f of files) {
      let i = f.indexOf("/");
      while (i >= 0) {
        s.add(f.slice(0, i + 1));
        i = f.indexOf("/", i + 1);
      }
    }
    return [...s];
  }, [files]);
  const all = React.useMemo(() => [...dirs, ...files], [dirs, files]);
  const list = all.filter((f) => !q || f.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const toggle = (p: string) => setPaths((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  return (
    <>
      <div className="dbody">
        <input className="input" autoFocus placeholder="Filter files and folders" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="log-paths-list">
          {list.map((f) => (
            <label key={f} className="check log-paths-item">
              <input type="checkbox" checked={paths.includes(f)} onChange={() => toggle(f)} />
              <Icon name={f.endsWith("/") ? "folder" : "file"} size={14} />
              <span>{f}</span>
            </label>
          ))}
          {list.length === 0 && <div className="empty-text">No files</div>}
        </div>
        <label className="field">
          Selected paths (one per line)
          <textarea className="input" rows={3} value={paths.join("\n")} onChange={(e) => setPaths(e.target.value.split("\n").map((s) => s.trim()).filter(Boolean))} />
        </label>
      </div>
      <div className="dfooter">
        <button className="btn primary" onClick={() => close(paths)}>
          OK
        </button>
        <button className="btn" onClick={() => close(undefined)}>
          Cancel
        </button>
      </div>
    </>
  );
}
