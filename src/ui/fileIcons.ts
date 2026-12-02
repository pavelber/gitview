// File-type icon names (resolved by <Icon/> against the vendored expui icon set; falls back to a glyph).
const BY_EXT: Record<string, string> = {
  java: "fileTypes/java",
  kt: "fileTypes/kotlin",
  kts: "fileTypes/kotlin",
  js: "fileTypes/javaScript",
  mjs: "fileTypes/javaScript",
  cjs: "fileTypes/javaScript",
  jsx: "fileTypes/javaScript",
  ts: "fileTypes/typeScript",
  tsx: "fileTypes/typeScript",
  json: "fileTypes/json",
  xml: "fileTypes/xml",
  html: "fileTypes/html",
  htm: "fileTypes/html",
  css: "fileTypes/css",
  scss: "fileTypes/css",
  less: "fileTypes/css",
  md: "fileTypes/markdown",
  yml: "fileTypes/yaml",
  yaml: "fileTypes/yaml",
  properties: "fileTypes/properties",
  txt: "fileTypes/text",
  sql: "fileTypes/sql",
  py: "fileTypes/python",
  sh: "fileTypes/shell",
  ps1: "fileTypes/powershell",
  bat: "fileTypes/shell",
  cmd: "fileTypes/shell",
  png: "fileTypes/image",
  jpg: "fileTypes/image",
  jpeg: "fileTypes/image",
  gif: "fileTypes/image",
  svg: "fileTypes/image",
  ico: "fileTypes/image",
  rs: "fileTypes/rust",
  go: "fileTypes/go",
  cs: "fileTypes/csharp",
  c: "fileTypes/c",
  h: "fileTypes/c",
  cpp: "fileTypes/cpp",
  gradle: "fileTypes/gradle",
  toml: "fileTypes/toml",
  csv: "fileTypes/csv",
};

export function fileIcon(path: string): string {
  const name = path.split("/").pop()!.toLowerCase();
  if (name === ".gitignore" || name === ".gitattributes") return "fileTypes/ignored";
  const ext = name.includes(".") ? name.split(".").pop()! : "";
  return BY_EXT[ext] || "fileTypes/text";
}
