// Elements that are not <button> but act like one: reachable with Tab, pressed with Enter or Space,
// announced by screen readers.
import type React from "react";

type Ev = React.SyntheticEvent<HTMLElement>;

const onPress = (run: (e: Ev) => void) => (e: React.KeyboardEvent<HTMLElement>) => {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  e.stopPropagation();
  run(e);
};

export const clickable = (run: (e: Ev) => void, role: "button" | "radio" | "link" = "button") => ({ role, tabIndex: 0, onClick: run, onKeyDown: onPress(run) });

/** For an element in a role="tablist". Tabs are switched when the mouse goes down, like in JetBrains. */
export const tab = (active: boolean, select: () => void) => ({ role: "tab", "aria-selected": active, tabIndex: 0, onKeyDown: onPress(select) });

/** For the rows of a role="listbox" (or "tree", with its own role). */
export const option = (selected: boolean) => ({ role: "option", "aria-selected": selected });
