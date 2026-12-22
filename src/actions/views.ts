// Windows that git actions open. Those windows call actions themselves, so the actions must not
// import them: gitMenus.tsx, which knows both, fills this in at start.
export interface Views {
  fileHistory(path: string): void;
  compareBranches(branch: string, current: string): void;
  diffWithWorkingTree(ref: string): void;
  repositoryAtRevision(hash: string): void;
  conflicts(): Promise<unknown>;
  interactiveRebase(from: string, preset?: { action: "reword" | "fixup" | "squash" | "drop"; hashes: string[] }): Promise<unknown>;
}
export const views = {} as Views;
