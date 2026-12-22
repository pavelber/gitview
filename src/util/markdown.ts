// The small part of Markdown that coding agents use in answers. The result is data, never HTML.
export type Block = { t: "p"; text: string } | { t: "h"; text: string } | { t: "code"; text: string } | { t: "list"; ordered: boolean; start: number; items: { depth: number; text: string }[] };

export function parseMarkdown(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", text: para.join("\n") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^(\s*)(`{3,}|~{3,})/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence[2])) body.push(lines[i].startsWith(fence[1]) ? lines[i].slice(fence[1].length) : lines[i]);
      out.push({ t: "code", text: body.join("\n") });
      continue;
    }
    const head = /^#{1,6}\s+(.*)$/.exec(line);
    if (head) {
      flush();
      out.push({ t: "h", text: head[1] });
      continue;
    }
    const item = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = item[2] !== undefined;
      const depth = Math.min(3, Math.floor(item[1].length / 2));
      const last = out[out.length - 1];
      if (last?.t === "list" && (last.ordered === ordered || depth > 0)) last.items.push({ depth, text: item[3] });
      else out.push({ t: "list", ordered, start: Number(item[2] ?? 1), items: [{ depth, text: item[3] }] });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // an indented line continues the list item above it
    const last = out[out.length - 1];
    if (!para.length && last?.t === "list" && /^\s/.test(line) && lines[i - 1].trim()) last.items[last.items.length - 1].text += "\n" + line.trim();
    else para.push(line);
  }
  flush();
  return out;
}
