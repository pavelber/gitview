// Overlay host: context menus, popups, modal dialogs and notification balloons.
import { isMod, keyLabel } from "../system/keys";
import { DialogFooter } from "./DialogFooter";
import React, { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon";

// ------------------------------------------------------------------ overlay store

interface Overlay {
  id: number;
  render: () => React.ReactNode;
}
let overlays: Overlay[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function addOverlay(render: () => React.ReactNode) {
  const id = ++seq;
  overlays = [...overlays, { id, render }];
  emit();
  return () => {
    overlays = overlays.filter((o) => o.id !== id);
    emit();
  };
}

export function OverlayHost() {
  const list = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => overlays,
  );
  return (
    <>
      {list.map((o) => (
        <React.Fragment key={o.id}>{o.render()}</React.Fragment>
      ))}
      <Balloons />
    </>
  );
}

// ------------------------------------------------------------------ menus

export type MenuItem =
  | "-"
  | { header: string }
  | {
      text: string;
      icon?: string;
      shortcut?: string;
      disabled?: boolean;
      checked?: boolean;
      hidden?: boolean;
      action?: () => void | Promise<void>;
      children?: MenuItem[];
    };

type RealItem = Exclude<MenuItem, "-" | { header: string }>;
const isReal = (i: MenuItem): i is RealItem => typeof i === "object" && "text" in i;

/** Remove hidden items, duplicate/leading/trailing separators. */
function normalize(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const i of items) {
    if (isReal(i) && i.hidden) continue;
    if (isReal(i) && i.children && normalize(i.children).length === 0) continue;
    if (i === "-" && (out.length === 0 || out[out.length - 1] === "-")) continue;
    out.push(i);
  }
  while (out[out.length - 1] === "-") out.pop();
  return out;
}

let closeActiveMenu: (() => void) | null = null;

export function showMenu(x: number, y: number, items: MenuItem[], opts: { minWidth?: number } = {}) {
  closeActiveMenu?.();
  const norm = normalize(items);
  if (!norm.length) return;
  let remove: () => void = () => {};
  const close = () => {
    remove();
    if (closeActiveMenu === close) closeActiveMenu = null;
  };
  remove = addOverlay(() => <MenuRoot x={x} y={y} items={norm} onClose={close} minWidth={opts.minWidth} />);
  closeActiveMenu = close;
}

export function showContextMenu(e: React.MouseEvent | MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  showMenu(e.clientX, e.clientY, items);
}

function MenuRoot({ x, y, items, onClose, minWidth }: { x: number; y: number; items: MenuItem[]; onClose: () => void; minWidth?: number }) {
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.(".menu")) onClose();
    };
    const onBlur = () => onClose();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [onClose]);
  // back to the list or button the menu was opened from, unless the focus has moved on
  const opener = useRef(document.activeElement as HTMLElement | null);
  useEffect(
    () => () => {
      if (!document.activeElement || document.activeElement === document.body) opener.current?.focus?.();
    },
    [],
  );
  return <MenuPanel x={x} y={y} items={items} onClose={onClose} level={0} minWidth={minWidth} />;
}

function MenuPanel({ x, y, items, onClose, level, minWidth, parentWidth, keyboard, onBack }: { x: number; y: number; items: MenuItem[]; onClose: () => void; level: number; minWidth?: number; parentWidth?: number; keyboard?: boolean; onBack?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [pos, setPos] = useState({ x, y });
  const [hl, setHl] = useState(() => (keyboard ? items.findIndex((i) => isReal(i) && !i.disabled) : -1));
  const [sub, setSub] = useState<{ idx: number; x: number; y: number; w: number; keyboard: boolean } | null>(null);
  const subTimer = useRef<number>(0);

  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    let nx = x,
      ny = y;
    if (nx + r.width > window.innerWidth - 4) nx = level > 0 && parentWidth ? x - r.width - parentWidth + 4 : window.innerWidth - r.width - 4;
    if (ny + r.height > window.innerHeight - 4) ny = Math.max(4, window.innerHeight - r.height - 4);
    setPos({ x: Math.max(4, nx), y: ny });
    if (level === 0 || keyboard) el.focus();
  }, [x, y, level, parentWidth, keyboard]);

  const openSub = (idx: number, el: HTMLElement, keyboard = false) => {
    const r = el.getBoundingClientRect();
    setSub({ idx, x: r.right + 2, y: r.top - 6, w: r.width, keyboard });
  };

  const activate = (i: number, el?: HTMLElement | null, keyboard = false) => {
    const it = items[i];
    if (!isReal(it) || it.disabled) return;
    if (it.children) {
      if (el) openSub(i, el, keyboard);
      return;
    }
    onClose();
    if (it.action) Promise.resolve().then(() => it.action!());
  };

  const move = (d: number) => {
    let i = hl;
    for (let n = 0; n < items.length; n++) {
      i = (i + d + items.length) % items.length;
      const it = items[i];
      if (isReal(it) && !it.disabled) break;
    }
    setHl(i);
  };

  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "Escape") onClose();
    else if (e.key === "ArrowLeft" && onBack) onBack();
    else if (e.key === "Enter" || e.key === " " || e.key === "ArrowRight") {
      const it = items[hl];
      if (it && isReal(it) && (e.key !== "ArrowRight" || it.children)) activate(hl, ref.current?.querySelector<HTMLElement>(`[data-idx="${hl}"]`), true);
    } else return;
    e.preventDefault();
  };

  return (
    <>
      <div
        ref={ref}
        className="menu"
        role="menu"
        aria-activedescendant={hl >= 0 ? id + hl : undefined}
        tabIndex={-1}
        style={{ left: pos.x, top: pos.y, minWidth }}
        onKeyDown={onKey}
        onContextMenu={(e) => e.preventDefault()}
      >
        {items.map((it, i) => {
          if (it === "-") return <div key={i} className="msep" role="separator" />;
          if (!isReal(it)) return <div key={i} className="mheader">{it.header}</div>;
          return (
            <div
              key={i}
              data-idx={i}
              id={id + i}
              role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={it.checked}
              aria-disabled={it.disabled}
              aria-haspopup={it.children ? "menu" : undefined}
              aria-expanded={it.children ? sub?.idx === i : undefined}
              className={"mi" + (hl === i ? " hl" : "") + (it.disabled ? " disabled" : "")}
              onMouseEnter={(e) => {
                setHl(i);
                window.clearTimeout(subTimer.current);
                const el = e.currentTarget;
                if (it.children && !it.disabled) subTimer.current = window.setTimeout(() => openSub(i, el), 120);
                else subTimer.current = window.setTimeout(() => setSub(null), 200);
              }}
              onClick={(e) => activate(i, e.currentTarget)}
            >
              <span className="micon">{it.checked ? "✓" : it.icon ? <Icon name={it.icon} /> : null}</span>
              <span className="mtext">{it.text}</span>
              {it.shortcut && <span className="mshort">{keyLabel(it.shortcut)}</span>}
              {it.children && <span className="msub">▶</span>}
            </div>
          );
        })}
      </div>
      {sub && isReal(items[sub.idx]) && (items[sub.idx] as RealItem).children && (
        <MenuPanel
          key={sub.idx}
          x={sub.x}
          y={sub.y}
          parentWidth={sub.w}
          items={normalize((items[sub.idx] as RealItem).children!)}
          onClose={onClose}
          level={level + 1}
          keyboard={sub.keyboard}
          onBack={() => {
            setSub(null);
            ref.current?.focus();
          }}
        />
      )}
    </>
  );
}

// ------------------------------------------------------------------ popups (non-modal, anchored)

export function showPopup(anchor: { x: number; y: number }, render: (close: () => void) => React.ReactNode) {
  let remove: () => void = () => {};
  const close = () => remove();
  remove = addOverlay(() => (
    <PopupFrame x={anchor.x} y={anchor.y} onClose={close}>
      {render(close)}
    </PopupFrame>
  ));
  return close;
}

function PopupFrame({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
  }, [x, y]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest?.(".menu") && !t.closest?.(".modal-backdrop")) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="popup" style={{ left: pos.x, top: pos.y }}>
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ dialogs

export function showDialog<T>(
  title: string,
  render: (close: (v?: T) => void) => React.ReactNode,
  opts: { width?: number | string; height?: number | string } = {},
): Promise<T | undefined> {
  return new Promise((resolve) => {
    let remove: () => void = () => {};
    const close = (v?: T) => {
      remove();
      resolve(v);
    };
    remove = addOverlay(() => (
      <DialogFrame title={title} onClose={() => close(undefined)} width={opts.width} height={opts.height}>
        {render(close)}
      </DialogFrame>
    ));
  });
}

function DialogFrame({ title, onClose, children, width, height }: { title: string; onClose: () => void; children: React.ReactNode; width?: number | string; height?: number | string }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [off, setOff] = useState({ x: 0, y: 0 });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    const first = [...el.querySelectorAll<HTMLElement>("[autofocus], input:not([type=checkbox]):not([type=radio]), textarea, select, .btn.primary")].find((x) => !x.matches(":disabled"));
    (first || el).focus();
    return () => prev?.focus?.();
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    } else if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement) && !(e.target as HTMLElement).closest?.(".list")) {
      const primary = ref.current?.querySelector<HTMLButtonElement>(".dfooter .btn.primary:not(:disabled)");
      if (primary) {
        e.preventDefault();
        primary.click();
      }
    } else if (e.key === "Enter" && isMod(e)) {
      ref.current?.querySelector<HTMLButtonElement>(".dfooter .btn.primary:not(:disabled)")?.click();
    } else if (e.key === "Tab") {
      // the window behind a modal dialog must not be reachable
      const all = [...ref.current!.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex="0"]')].filter((x) => !x.matches(":disabled, [tabindex='-1']") && x.offsetParent);
      const [from, to] = e.shiftKey ? [all[0], all[all.length - 1]] : [all[all.length - 1], all[0]];
      if (to && (e.target === from || e.target === ref.current)) {
        e.preventDefault();
        to.focus();
      }
    }
    e.stopPropagation();
  };
  const startDrag = (e: React.MouseEvent) => {
    const sx = e.clientX - off.x,
      sy = e.clientY - off.y;
    const mm = (ev: MouseEvent) => setOff({ x: ev.clientX - sx, y: ev.clientY - sy });
    const mu = () => {
      window.removeEventListener("mousemove", mm);
      window.removeEventListener("mouseup", mu);
    };
    window.addEventListener("mousemove", mm);
    window.addEventListener("mouseup", mu);
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.stopPropagation()}>
      <div ref={ref} className="dialog" role="dialog" aria-modal aria-labelledby={titleId} tabIndex={-1} style={{ width, height, transform: `translate(${off.x}px, ${off.y}px)` }} onKeyDown={onKey}>
        <div className="dtitle" id={titleId} onMouseDown={startDrag}>
          {title}
        </div>
        {children}
      </div>
    </div>
  );
}

/** Message dialog with arbitrary buttons. Returns the key of the button pressed (or undefined on Esc). */
export function messageDialog(
  title: string,
  message: React.ReactNode,
  buttons: { key: string; text: string; primary?: boolean }[] = [{ key: "ok", text: "OK", primary: true }],
  opts: { icon?: "warning" | "error" | "question" | "info"; width?: number } = {},
): Promise<string | undefined> {
  return showDialog<string>(
    title,
    (close) => (
      <>
        <div className="dbody">
          <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
            {opts.icon && <Icon name={`general/${{ warning: "warning", error: "error", question: "question", info: "information" }[opts.icon]}Dialog`} size={32} />}
            <div className="msg">{message}</div>
          </div>
        </div>
        <DialogFooter>
          {buttons.map((b) => (
            <button key={b.key} className={"btn" + (b.primary ? " primary" : "")} onClick={() => close(b.key)}>
              {b.text}
            </button>
          ))}
        </DialogFooter>
      </>
    ),
    { width: opts.width },
  );
}

export async function confirmDialog(title: string, message: React.ReactNode, okText = "OK", cancelText = "Cancel"): Promise<boolean> {
  return (await messageDialog(title, message, [{ key: "ok", text: okText, primary: true }, { key: "cancel", text: cancelText }], { icon: "question" })) === "ok";
}

export function inputDialog(
  title: string,
  label: string,
  initial = "",
  opts: { validate?: (v: string) => string | null; okText?: string; multiline?: boolean; extra?: React.ReactNode } = {},
): Promise<string | undefined> {
  return showDialog<string>(title, (close) => <InputDialogBody label={label} initial={initial} opts={opts} close={close} />, { width: opts.multiline ? 560 : 420 });
}

function InputDialogBody({ label, initial, opts, close }: { label: string; initial: string; opts: { validate?: (v: string) => string | null; okText?: string; multiline?: boolean; extra?: React.ReactNode }; close: (v?: string) => void }) {
  const [v, setV] = useState(initial);
  const err = opts.validate?.(v) ?? (v.trim() ? null : "");
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <>
      <div className="dbody">
        <label className="field">
          {label}
          {opts.multiline ? (
            <textarea ref={ref} className="input" rows={8} value={v} onChange={(e) => setV(e.target.value)} />
          ) : (
            <input ref={ref} className="input" value={v} onChange={(e) => setV(e.target.value)} />
          )}
        </label>
        {err && <div style={{ color: "var(--error)" }}>{err}</div>}
        {opts.extra}
      </div>
      <DialogFooter ok={opts.okText || "OK"} disabled={err !== null} onOk={() => close(v)} onCancel={() => close(undefined)} />
    </>
  );
}

// ------------------------------------------------------------------ notifications

export interface Notification {
  id: number;
  type: "info" | "success" | "warning" | "error";
  title: string;
  message?: string;
  actions?: { text: string; run: () => void }[];
  time: number;
}
let balloons: Notification[] = [];
export const notificationLog: Notification[] = [];
const bListeners = new Set<() => void>();
const bEmit = () => bListeners.forEach((l) => l());

export function notify(n: Omit<Notification, "id" | "time">) {
  const item = { ...n, id: ++seq, time: Date.now() };
  balloons = [...balloons, item].slice(-5);
  notificationLog.unshift(item);
  if (notificationLog.length > 200) notificationLog.length = 200;
  bEmit();
  const ttl = n.type === "error" || n.actions?.length ? 15000 : 6000;
  window.setTimeout(() => dismiss(item.id), ttl);
}
function dismiss(id: number) {
  balloons = balloons.filter((b) => b.id !== id);
  bEmit();
}

function Balloons() {
  const list = useSyncExternalStore(
    (cb) => {
      bListeners.add(cb);
      return () => bListeners.delete(cb);
    },
    () => balloons,
  );
  return (
    <div className="balloons" role="region" aria-label="Notifications" aria-live="polite">
      {list.map((b) => (
        <div key={b.id} className="balloon" role={b.type === "error" ? "alert" : undefined}>
          <span className="bicon">
            <Icon name={b.type} />
          </span>
          <div className="grow">
            <div className="btitle">{b.title}</div>
            {b.message && <div className="bmsg">{b.message}</div>}
            {b.actions && (
              <div className="bactions">
                {b.actions.map((a, i) => (
                  <button
                    key={i}
                    className="link"
                    onClick={() => {
                      dismiss(b.id);
                      a.run();
                    }}
                  >
                    {a.text}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="tbtn bclose" aria-label="Close notification" onClick={() => dismiss(b.id)}>
            <Icon name="close" />
          </button>
        </div>
      ))}
    </div>
  );
}
