import { backend } from "../../backend";
import { CopyCommand } from "../../ui/CopyCommand";
import type { Step } from "./agents";

/** What the user has to do: text, links and commands to copy. */
export function Steps({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <ol>
      {steps.map((s, i) => (
        <li key={i}>
          {s.text}{" "}
          {s.url && (
            <button className="link" onClick={() => backend.openUrl(s.url!)}>
              {s.url}
            </button>
          )}
          {s.cmd && <CopyCommand text={s.cmd} />}
        </li>
      ))}
    </ol>
  );
}
