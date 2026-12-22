// The button row of a dialog. DialogFrame relies on this markup: Enter presses the primary button,
// and macOS shows the row reversed (styles/app.css).
import type { ReactNode } from "react";

interface Props {
  /** the main button; left out when `onOk` is not given */
  ok?: ReactNode;
  onOk?: () => void;
  disabled?: boolean;
  onCancel?: () => void;
  cancel?: ReactNode;
  /** options or extra buttons on the left edge */
  left?: ReactNode;
  /** more buttons, between the main one and Cancel */
  children?: ReactNode;
}

export function DialogFooter({ ok = "OK", onOk, disabled, onCancel, cancel = "Cancel", left, children }: Props) {
  return (
    <div className="dfooter">
      {left && <div className="left">{left}</div>}
      {onOk && (
        <button className="btn primary" disabled={disabled} onClick={onOk}>
          {ok}
        </button>
      )}
      {children}
      {onCancel && (
        <button className="btn" onClick={onCancel}>
          {cancel}
        </button>
      )}
    </div>
  );
}
