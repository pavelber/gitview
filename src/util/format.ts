// Date and text formatting helpers (JetBrains-like relative dates in the Log).

export function formatDate(unixSeconds: number, short = false): string {
  const d = new Date(unixSeconds * 1000);
  if (short) return d.toLocaleDateString(undefined, { year: "2-digit", month: "2-digit", day: "2-digit" });
  return d.toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" }) + ", " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** "Today 14:02", "Yesterday 09:11", "3 minutes ago", or a full date. */
export function formatLogDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const now = new Date();
  const diff = (now.getTime() - d.getTime()) / 1000;
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (diff >= 0 && diff < 60) return "A moment ago";
  if (diff >= 0 && diff < 3600) {
    const m = Math.floor(diff / 60);
    return `${m} minute${m === 1 ? "" : "s"} ago`;
  }
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return `Today ${time}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return `Yesterday ${time}`;
  return formatDate(unixSeconds);
}

export const shortHash = (h: string) => h.slice(0, 8);

export function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** First line of a commit message. */
export const subjectOf = (msg: string) => msg.split("\n")[0];
