// What GitViewer keeps on this computer about pull requests: explanations and conversations.
import { backend } from "../../backend";
import { forgetChats } from "./ask";
import { cacheDir } from "./run";
import { forgetExplanations } from "./store";

export async function deleteAiData() {
  const dir = await cacheDir();
  const parent = dir.replace(/[\\/][^\\/]+$/, "");
  if ((await backend.listDir(parent).catch(() => [])).some((e) => dir.endsWith(e.name))) await backend.removePath(dir);
  forgetExplanations();
  forgetChats();
}
