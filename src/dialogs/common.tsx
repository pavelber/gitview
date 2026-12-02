// Small shared helpers for the Git dialogs.
import React from "react";

export type Rect = { left: number; top: number; bottom: number; right: number };

export function errMsg(e: unknown): string {
  return String((e as { message?: string } | null)?.message ?? e);
}

export function Radio({ checked, onChange, children, name }: { checked: boolean; onChange: () => void; children: React.ReactNode; name?: string }) {
  return (
    <label className="check">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}

export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function Footer({ children, left }: { children: React.ReactNode; left?: React.ReactNode }) {
  return (
    <div className="dfooter">
      {left && <div className="left">{left}</div>}
      {children}
    </div>
  );
}

/** Branch-name / ref-name validation via `git check-ref-format`. */
export const ERR_STYLE: React.CSSProperties = { color: "var(--error)" };
