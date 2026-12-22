import React from "react";
import { parseMarkdown } from "../util/markdown";

/** Text of an agent. `code` may turn an inline `code` span into something else, e.g. a link. */
export function Markdown({ text, code }: { text: string; code?: (code: string) => React.ReactNode }) {
  const inline = (s: string): React.ReactNode[] =>
    s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((p, i) => {
      if (p.length > 2 && p.startsWith("`") && p.endsWith("`")) return <React.Fragment key={i}>{code?.(p.slice(1, -1)) ?? <code>{p.slice(1, -1)}</code>}</React.Fragment>;
      if (p.length > 4 && p.startsWith("**") && p.endsWith("**")) return <b key={i}>{inline(p.slice(2, -2))}</b>;
      return <React.Fragment key={i}>{p}</React.Fragment>;
    });
  return (
    <div className="md md-text">
      {parseMarkdown(text).map((b, i) => {
        if (b.t === "code") return <pre key={i}>{b.text}</pre>;
        if (b.t === "h") return <h3 key={i}>{inline(b.text)}</h3>;
        if (b.t === "p") return <p key={i}>{inline(b.text)}</p>;
        const items = b.items.map((x, j) => (
          <li key={j} style={x.depth ? { marginLeft: x.depth * 16, listStyleType: "circle" } : undefined}>
            {inline(x.text)}
          </li>
        ));
        return b.ordered ? (
          <ol key={i} start={b.start}>
            {items}
          </ol>
        ) : (
          <ul key={i}>{items}</ul>
        );
      })}
    </div>
  );
}
