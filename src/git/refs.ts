/**
 * "remote/branch" → its parts. Remote names may contain slashes ("team/upstream"), so the known
 * names decide; without a match the first slash does.
 */
export function splitRemoteRef(ref: string, remotes: string[]): { remote: string; branch: string } {
  const r = remotes.filter((n) => ref.startsWith(n + "/")).sort((a, b) => b.length - a.length)[0] ?? ref.slice(0, Math.max(0, ref.indexOf("/")));
  return { remote: r, branch: r ? ref.slice(r.length + 1) : ref };
}
