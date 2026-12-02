import React, { useRef, useState } from "react";

/**
 * Two-pane resizable split. `size` is the size of the first pane in px (or the second pane
 * if `second` is set). The size is persisted under `persistKey`.
 */
export function Split({
  dir,
  initial,
  min = 60,
  second = false,
  persistKey,
  children,
  style,
}: {
  dir: "h" | "v";
  initial: number;
  min?: number;
  second?: boolean;
  persistKey?: string;
  children: [React.ReactNode, React.ReactNode];
  style?: React.CSSProperties;
}) {
  const [size, setSize] = useState<number>(() => {
    const s = persistKey && localStorage.getItem("split:" + persistKey);
    return s ? +s : initial;
  });
  const ref = useRef<HTMLDivElement>(null);
  const [a, b] = children;
  if (a == null || a === false) return <div className={`split ${dir}`} style={style}><div className="pane grow">{b}</div></div>;
  if (b == null || b === false) return <div className={`split ${dir}`} style={style}><div className="pane grow">{a}</div></div>;

  const onDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const rect = ref.current!.getBoundingClientRect();
    const total = dir === "h" ? rect.width : rect.height;
    const onMove = (ev: MouseEvent) => {
      const pos = dir === "h" ? ev.clientX - rect.left : ev.clientY - rect.top;
      let s = second ? total - pos : pos;
      s = Math.max(min, Math.min(total - min, s));
      setSize(s);
      if (persistKey) localStorage.setItem("split:" + persistKey, String(Math.round(s)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = dir === "h" ? "col-resize" : "row-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  const fixed: React.CSSProperties = dir === "h" ? { width: size, flex: "none" } : { height: size, flex: "none" };
  return (
    <div ref={ref} className={`split ${dir}`} style={style}>
      <div className="pane" style={second ? { flex: 1 } : fixed}>
        {a}
      </div>
      <div className="gutter" onMouseDown={onDown} />
      <div className="pane" style={second ? fixed : { flex: 1 }}>
        {b}
      </div>
    </div>
  );
}
