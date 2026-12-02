// Smaller Git dialogs: update method, reset, pull, merge, tag, clone, patch, list picker, remotes.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { showDialog, confirmDialog, inputDialog, notify } from "../ui/overlays";
import { getState, repo, useApp, runTask } from "../store";
import { backend } from "../backend";
import { Check, Radio, ERR_STYLE, errMsg } from "./common";

const cancelBtn = (close: (v?: never) => void) => (
  <button className="btn" onClick={() => close(undefined)}>
    Cancel
  </button>
);

// ------------------------------------------------------------------ Update Project

export type UpdateMethod = "merge" | "rebase";

export function showUpdateMethodDialog(): Promise<UpdateMethod | undefined> {
  const initial = (localStorage.getItem("gv.updateMethod") as UpdateMethod | null) ?? "merge";
  return showDialog<UpdateMethod>(
    "Update Project",
    (close) => <UpdateBody initial={initial} close={close} />,
    { width: 420 },
  );
}

function UpdateBody({ initial, close }: { initial: UpdateMethod; close: (v?: UpdateMethod) => void }) {
  const [m, setM] = useState<UpdateMethod>(initial);
  return (
    <>
      <div className="dbody">
        <div>Update project using:</div>
        <Radio name="um" checked={m === "merge"} onChange={() => setM("merge")}>
          Merge incoming changes into the current branch
        </Radio>
        <Radio name="um" checked={m === "rebase"} onChange={() => setM("rebase")}>
          Rebase the current branch on top of incoming changes
        </Radio>
      </div>
      <div className="dfooter">
        <button
          className="btn primary"
          onClick={() => {
            localStorage.setItem("gv.updateMethod", m);
            close(m);
          }}
        >
          OK
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Git Reset

export type ResetMode = "soft" | "mixed" | "hard" | "keep";

const RESET_TEXT: Record<ResetMode, [string, string]> = {
  soft: ["Soft", "Files won't change, differences will be staged for commit."],
  mixed: ["Mixed", "Files won't change, differences won't be staged."],
  hard: ["Hard", "Files will be reverted to the state of the selected commit. Warning: any local changes will be lost."],
  keep: ["Keep", "Files will be reverted to the state of the selected commit, but local changes will be kept intact."],
};

export function showResetDialog(target: string, label: string): Promise<ResetMode | undefined> {
  return showDialog<ResetMode>("Git Reset", (close) => <ResetBody label={label} target={target} close={close} />, { width: 520 });
}

function ResetBody({ label, close }: { label: string; target: string; close: (v?: ResetMode) => void }) {
  const [m, setM] = useState<ResetMode>("mixed");
  return (
    <>
      <div className="dbody">
        <div>
          Reset current branch to <b>{label}</b>
        </div>
        {(Object.keys(RESET_TEXT) as ResetMode[]).map((k) => (
          <div key={k} className="col" style={{ gap: 2 }}>
            <Radio name="reset" checked={m === k} onChange={() => setM(k)}>
              <b>{RESET_TEXT[k][0]}</b>
            </Radio>
            <div className="dim" style={{ marginLeft: 22 }}>
              {RESET_TEXT[k][1]}
            </div>
          </div>
        ))}
      </div>
      <div className="dfooter">
        <button className="btn primary" onClick={() => close(m)}>
          Reset
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Pull

export interface PullOptions {
  remote: string;
  branch: string;
  rebase: boolean;
  ffOnly: boolean;
  noFf: boolean;
  squash: boolean;
  noCommit: boolean;
}

export function showPullDialog(): Promise<PullOptions | undefined> {
  return showDialog<PullOptions>("Pull Changes", (close) => <PullBody close={close} />, { width: 520 });
}

function PullBody({ close }: { close: (v?: PullOptions) => void }) {
  const remotes = useApp((s) => s.remotes);
  const branches = useApp((s) => s.branches);
  const status = useApp((s) => s.status);
  const upstream = status?.upstream ?? null;
  const defRemote = (upstream && remotes.find((r) => upstream.startsWith(r.name + "/"))?.name) || remotes.find((r) => r.name === "origin")?.name || remotes[0]?.name || "";
  const [remote, setRemote] = useState(defRemote);
  const remoteBranches = useMemo(() => branches.filter((b) => b.type === "remote" && b.remote === remote).map((b) => b.name.slice(remote.length + 1)), [branches, remote]);
  const defBranch = upstream && upstream.startsWith(remote + "/") ? upstream.slice(remote.length + 1) : status?.branch && remoteBranches.includes(status.branch) ? status.branch : remoteBranches[0] ?? "";
  const [branch, setBranch] = useState(defBranch);
  useEffect(() => {
    if (!remoteBranches.includes(branch)) setBranch(remoteBranches[0] ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote]);
  const [o, setO] = useState({ rebase: false, ffOnly: false, noFf: false, squash: false, noCommit: false });
  const set = (k: keyof typeof o) => (v: boolean) => setO({ ...o, [k]: v });
  return (
    <>
      <div className="dbody">
        <div className="frow">
          <label className="field" style={{ flex: 1 }}>
            Remote:
            <select className="input" value={remote} onChange={(e) => setRemote(e.target.value)}>
              {remotes.map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name} ({r.fetchUrl})
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: 1 }}>
            Branches to merge:
            <select className="input" value={branch} onChange={(e) => setBranch(e.target.value)}>
              {remoteBranches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="dim">Modify options:</div>
        <Check checked={o.rebase} onChange={set("rebase")}>
          Rebase instead of merge (--rebase)
        </Check>
        <Check checked={o.ffOnly} onChange={set("ffOnly")}>
          Fast-forward only (--ff-only)
        </Check>
        <Check checked={o.noFf} onChange={set("noFf")} disabled={o.rebase}>
          No fast-forward (--no-ff)
        </Check>
        <Check checked={o.squash} onChange={set("squash")} disabled={o.rebase}>
          Squash commit (--squash)
        </Check>
        <Check checked={o.noCommit} onChange={set("noCommit")} disabled={o.rebase}>
          No commit (--no-commit)
        </Check>
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={!remote || !branch} onClick={() => close({ remote, branch, ...o })}>
          Pull
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Merge

export interface MergeOptions {
  ref: string;
  noFf: boolean;
  ffOnly: boolean;
  squash: boolean;
  noCommit: boolean;
  message: string;
}

export function showMergeDialog(): Promise<MergeOptions | undefined> {
  return showDialog<MergeOptions>("Merge into " + (getState().status?.branch ?? "HEAD"), (close) => <MergeBody close={close} />, { width: 480 });
}

function MergeBody({ close }: { close: (v?: MergeOptions) => void }) {
  const branches = useApp((s) => s.branches);
  const status = useApp((s) => s.status);
  const refs = branches.filter((b) => !(b.type === "local" && b.current)).map((b) => b.name);
  const [ref, setRef] = useState(refs[0] ?? "");
  const [o, setO] = useState({ noFf: false, ffOnly: false, squash: false, noCommit: false });
  const [message, setMessage] = useState("");
  const set = (k: keyof typeof o) => (v: boolean) => setO({ ...o, [k]: v });
  return (
    <>
      <div className="dbody">
        <label className="field">
          Branches to merge into {status?.branch ?? "HEAD"}:
          <select className="input" value={ref} onChange={(e) => setRef(e.target.value)}>
            {refs.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <Check checked={o.noFf} onChange={set("noFf")}>
          Do not use fast-forward (--no-ff)
        </Check>
        <Check checked={o.ffOnly} onChange={set("ffOnly")}>
          Fast-forward only (--ff-only)
        </Check>
        <Check checked={o.squash} onChange={set("squash")}>
          Squash commits (--squash)
        </Check>
        <Check checked={o.noCommit} onChange={set("noCommit")}>
          No commit (--no-commit)
        </Check>
        <label className="field">
          Commit message (optional, -m):
          <input className="input" value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={!ref} onClick={() => close({ ref, ...o, message: message.trim() })}>
          Merge
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Tag

export interface TagOptions {
  name: string;
  rev: string;
  message: string;
  force: boolean;
}

export function showTagDialog(rev: string): Promise<TagOptions | undefined> {
  return showDialog<TagOptions>("Create Tag", (close) => <TagBody rev0={rev} close={close} />, { width: 460 });
}

function TagBody({ rev0, close }: { rev0: string; close: (v?: TagOptions) => void }) {
  const [name, setName] = useState("");
  const [rev, setRev] = useState(rev0);
  const [message, setMessage] = useState("");
  const [force, setForce] = useState(false);
  const [fmt, setFmt] = useState<string | null | undefined>(null);
  const tagExists = useApp((s) => s.branches.some((b) => b.type === "tag" && b.name === name.trim()));
  useEffect(() => {
    const n = name.trim();
    if (!n) return setFmt(null);
    setFmt(undefined);
    let dead = false;
    const t = window.setTimeout(async () => {
      const r = n.startsWith("-") ? { code: 1 } : await repo().q(["check-ref-format", "refs/tags/" + n], { allowFail: true });
      if (!dead) setFmt(r.code === 0 ? null : `'${n}' is not a valid tag name`);
    }, 120);
    return () => {
      dead = true;
      window.clearTimeout(t);
    };
  }, [name]);
  const err = !name.trim() ? "" : fmt ? fmt : tagExists && !force ? `Tag '${name.trim()}' already exists` : fmt === undefined ? "" : null;
  return (
    <>
      <div className="dbody">
        <label className="field">
          Tag Name:
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Commit:
          <input className="input" value={rev} onChange={(e) => setRev(e.target.value)} />
        </label>
        <label className="field">
          Message (optional, creates an annotated tag):
          <textarea className="input" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <Check checked={force} onChange={setForce}>
          Overwrite existing tag
        </Check>
        {err && <div style={ERR_STYLE}>{err}</div>}
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={err !== null || !rev.trim()} onClick={() => close({ name: name.trim(), rev: rev.trim(), message: message.trim(), force })}>
          Create
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Clone

function repoNameFromUrl(url: string) {
  const m = /([^/\\:]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? m[1] : "";
}

export function showCloneDialog(): Promise<{ url: string; parent: string; name: string } | undefined> {
  return showDialog("Get from Version Control", (close) => <CloneBody close={close} />, { width: 560 });
}

function CloneBody({ close }: { close: (v?: { url: string; parent: string; name: string }) => void }) {
  const [url, setUrl] = useState("");
  const [parent, setParent] = useState(localStorage.getItem("gv.cloneDir") ?? "");
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched) setName(repoNameFromUrl(url));
  }, [url, touched]);
  return (
    <>
      <div className="dbody">
        <div className="dim">Version control: Git</div>
        <label className="field">
          URL:
          <input className="input" autoFocus placeholder="https://github.com/user/repo.git" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="field">
          Directory:
          <span className="frow">
            <input className="input" style={{ flex: 1 }} value={parent} onChange={(e) => setParent(e.target.value)} />
            <button
              className="btn"
              onClick={async () => {
                const p = await backend.pickFolder("Select parent directory");
                if (p) setParent(p.replace(/\\/g, "/"));
              }}
            >
              Browse...
            </button>
          </span>
        </label>
        <label className="field">
          Repository folder name:
          <input
            className="input"
            value={name}
            onChange={(e) => {
              setTouched(true);
              setName(e.target.value);
            }}
          />
        </label>
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={!url.trim() || !parent.trim() || !name.trim()} onClick={() => close({ url: url.trim(), parent: parent.trim().replace(/\\/g, "/").replace(/\/$/, ""), name: name.trim() })}>
          Clone
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Patch text

export function showPatchDialog(title: string, patch: string): Promise<void> {
  return showDialog<void>(
    title,
    (close) => (
      <>
        <div className="dbody" style={{ minHeight: 0 }}>
          <textarea className="input mono" readOnly style={{ flex: 1, minHeight: 280, whiteSpace: "pre", overflow: "auto" }} value={patch} />
        </div>
        <div className="dfooter">
          <button
            className="btn primary"
            onClick={async () => {
              await navigator.clipboard.writeText(patch);
              notify({ type: "info", title: "Patch copied to clipboard" });
              close();
            }}
          >
            Copy to Clipboard
          </button>
          <button className="btn" onClick={() => close()}>
            Close
          </button>
        </div>
      </>
    ),
    { width: 720, height: 480 },
  );
}

/** Dialog to paste a patch to apply. */
export function showApplyPatchDialog(initial: string): Promise<string | undefined> {
  return showDialog<string>("Apply Patch", (close) => <ApplyBody initial={initial} close={close} />, { width: 720, height: 480 });
}
function ApplyBody({ initial, close }: { initial: string; close: (v?: string) => void }) {
  const [text, setText] = useState(initial);
  return (
    <>
      <div className="dbody" style={{ minHeight: 0 }}>
        <div className="dim">Paste the patch text:</div>
        <textarea className="input mono" style={{ flex: 1, minHeight: 280, whiteSpace: "pre" }} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={!text.trim()} onClick={() => close(text.endsWith("\n") ? text : text + "\n")}>
          Apply
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ list picker

export interface PickItem {
  id: string;
  label: string;
  hint?: string;
  icon?: React.ReactNode;
}

export function pickFromList(title: string, items: PickItem[], opts: { prompt?: string; okText?: string } = {}): Promise<string | undefined> {
  return showDialog<string>(title, (close) => <PickBody items={items} opts={opts} close={close} />, { width: 560, height: 480 });
}

function PickBody({ items, opts, close }: { items: PickItem[]; opts: { prompt?: string; okText?: string }; close: (v?: string) => void }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? items.filter((i) => (i.label + " " + (i.hint ?? "")).toLowerCase().includes(t)) : items;
  }, [items, q]);
  const [sel, setSel] = useState(0);
  useEffect(() => setSel(0), [q]);
  const listRef = useRef<HTMLDivElement>(null);
  const ok = shown[sel]?.id;
  return (
    <>
      <div className="dbody" style={{ minHeight: 0 }}>
        {opts.prompt && <div>{opts.prompt}</div>}
        <input
          className="input"
          autoFocus
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              setSel((s) => Math.min(shown.length - 1, s + 1));
              e.preventDefault();
            } else if (e.key === "ArrowUp") {
              setSel((s) => Math.max(0, s - 1));
              e.preventDefault();
            }
          }}
        />
        <div ref={listRef} className="list" style={{ flex: 1, border: "1px solid var(--border-2)", borderRadius: 4 }}>
          {shown.map((i, n) => (
            <div
              key={i.id}
              className={"trow" + (n === sel ? " sel" : "")}
              style={{ height: 24, paddingLeft: 8, gap: 8 }}
              ref={(el) => {
                if (el && n === sel) el.scrollIntoView({ block: "nearest" });
              }}
              onMouseDown={() => setSel(n)}
              onDoubleClick={() => close(i.id)}
            >
              {i.icon}
              <span className="label">{i.label}</span>
              {i.hint && <span className="hint">{i.hint}</span>}
            </div>
          ))}
          {shown.length === 0 && <div className="empty-text">Nothing found</div>}
        </div>
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={!ok} onClick={() => close(ok)}>
          {opts.okText ?? "OK"}
        </button>
        {cancelBtn(close)}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ remotes

export function showRemotesDialog(): Promise<void> {
  return showDialog<void>("Git Remotes", (close) => <RemotesBody close={close} />, { width: 620, height: 380 });
}

function RemotesBody({ close }: { close: () => void }) {
  const remotes = useApp((s) => s.remotes);
  const [sel, setSel] = useState<string>("");
  const cur = remotes.find((r) => r.name === sel);
  const run = async (title: string, args: string[]) => {
    await runTask(title, async () => {
      await repo().run(args);
    });
  };
  const add = async () => {
    const name = await inputDialog("Define Remote", "Name:", remotes.length ? "" : "origin", { validate: (v) => (remotes.some((r) => r.name === v.trim()) ? "Remote already exists" : null) });
    if (!name) return;
    const url = await inputDialog("Define Remote", "URL:");
    if (!url) return;
    await run("Adding remote", ["remote", "add", name.trim(), url.trim()]);
  };
  const edit = async () => {
    if (!cur) return;
    const url = await inputDialog("Edit Remote", `URL of '${cur.name}':`, cur.fetchUrl);
    if (url) await run("Updating remote", ["remote", "set-url", cur.name, url.trim()]);
  };
  const remove = async () => {
    if (!cur) return;
    if (await confirmDialog("Remove Remote", `Remove remote '${cur.name}'?`, "Remove")) await run("Removing remote", ["remote", "remove", cur.name]);
  };
  return (
    <>
      <div className="dbody" style={{ minHeight: 0 }}>
        <div className="list" style={{ flex: 1, border: "1px solid var(--border-2)", borderRadius: 4 }}>
          {remotes.map((r) => (
            <div key={r.name} className={"trow" + (sel === r.name ? " sel" : "")} style={{ height: 26, paddingLeft: 8, gap: 12 }} onMouseDown={() => setSel(r.name)} onDoubleClick={edit}>
              <b style={{ fontWeight: 500, width: 100 }}>{r.name}</b>
              <span className="dim">{r.fetchUrl}</span>
            </div>
          ))}
          {remotes.length === 0 && <div className="empty-text">No remotes defined</div>}
        </div>
      </div>
      <div className="dfooter">
        <div className="left">
          <button className="btn" onClick={add}>
            +
          </button>
          <button className="btn" disabled={!cur} onClick={remove}>
            −
          </button>
          <button className="btn" disabled={!cur} onClick={edit}>
            Edit
          </button>
        </div>
        <button className="btn primary" onClick={() => close()}>
          OK
        </button>
      </div>
    </>
  );
}

export { errMsg };
