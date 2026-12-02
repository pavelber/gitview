// Monaco setup: core editor + Monarch syntax highlighting only (no heavy language services),
// which keeps memory low. Theme approximates the IntelliJ "Dark" (New UI) editor scheme.
import * as monaco from "monaco-editor/editor/editor.api";
import "./monacoFeatures";
import EditorWorker from "../../node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker";

(self as any).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

monaco.editor.defineTheme("intellij-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "", foreground: "BCBEC4" },
    { token: "comment", foreground: "7A7E85", fontStyle: "italic" },
    { token: "comment.doc", foreground: "5F826B", fontStyle: "italic" },
    { token: "keyword", foreground: "CF8E6D" },
    { token: "keyword.flow", foreground: "CF8E6D" },
    { token: "storage", foreground: "CF8E6D" },
    { token: "string", foreground: "6AAB73" },
    { token: "string.escape", foreground: "CF8E6D" },
    { token: "number", foreground: "2AACB8" },
    { token: "regexp", foreground: "42C3D4" },
    { token: "type", foreground: "BCBEC4" },
    { token: "type.identifier", foreground: "BCBEC4" },
    { token: "identifier", foreground: "BCBEC4" },
    { token: "annotation", foreground: "B3AE60" },
    { token: "metatag", foreground: "B3AE60" },
    { token: "tag", foreground: "D5B778" },
    { token: "attribute.name", foreground: "BABABA" },
    { token: "attribute.value", foreground: "6AAB73" },
    { token: "delimiter", foreground: "BCBEC4" },
    { token: "key", foreground: "C77DBB" },
    { token: "string.key.json", foreground: "C77DBB" },
    { token: "string.value.json", foreground: "6AAB73" },
    { token: "variable", foreground: "C77DBB" },
    { token: "predefined", foreground: "56A8F5" },
    { token: "constant", foreground: "C77DBB" },
  ],
  colors: {
    "editor.background": "#1E1F22",
    "editor.foreground": "#BCBEC4",
    "editorLineNumber.foreground": "#4B5059",
    "editorLineNumber.activeForeground": "#A1A3AB",
    "editor.lineHighlightBackground": "#26282E",
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": "#214283",
    "editor.inactiveSelectionBackground": "#214283AA",
    "editorCursor.foreground": "#CED0D6",
    "editorIndentGuide.background1": "#313438",
    "editorIndentGuide.activeBackground1": "#45484D",
    "editorWhitespace.foreground": "#3B3E43",
    "editorGutter.background": "#1E1F22",
    "editor.findMatchBackground": "#32593D",
    "editor.findMatchHighlightBackground": "#2D543F88",
    "editorBracketMatch.background": "#43454A",
    "editorBracketMatch.border": "#00000000",
    "scrollbarSlider.background": "#4B4D5266",
    "scrollbarSlider.hoverBackground": "#5E6066AA",
    "diffEditor.insertedLineBackground": "#294436B0",
    "diffEditor.removedLineBackground": "#4A3335B0",
    "diffEditor.insertedTextBackground": "#3B6B4A80",
    "diffEditor.removedTextBackground": "#7A3E3E80",
    "diffEditor.diagonalFill": "#2B2D3080",
    "diffEditorGutter.insertedLineBackground": "#294436",
    "diffEditorGutter.removedLineBackground": "#4A3335",
    "diffEditor.unchangedRegionBackground": "#2B2D30",
    "diffEditor.unchangedRegionForeground": "#8C8F96",
    "editorWidget.background": "#2B2D30",
    "editorWidget.border": "#393B40",
    "input.background": "#1E1F22",
    "input.border": "#4E5157",
    "focusBorder": "#3574F0",
    "editorOverviewRuler.border": "#00000000",
  },
});
monaco.editor.setTheme("intellij-dark");

export { monaco };

/** Guess the Monaco language id from a file path. */
export function languageFor(path: string): string {
  const name = path.split("/").pop()!.toLowerCase();
  const special: Record<string, string> = {
    dockerfile: "dockerfile",
    makefile: "shell",
    "cmakelists.txt": "cmake",
    ".gitignore": "ini",
    ".gitattributes": "ini",
    ".editorconfig": "ini",
  };
  if (special[name]) return special[name];
  const ext = name.includes(".") ? "." + name.split(".").pop() : "";
  for (const l of monaco.languages.getLanguages()) {
    if (l.extensions?.includes(ext) || l.filenames?.some((f) => f.toLowerCase() === name)) return l.id;
  }
  const extra: Record<string, string> = { ".json": "javascript", ".jsonc": "javascript", ".kts": "kotlin", ".gradle": "groovy", ".vue": "html", ".svelte": "html", ".toml": "ini", ".lock": "plaintext", ".csproj": "xml", ".props": "xml" };
  return extra[ext] || "plaintext";
}

export const EDITOR_OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  fontFamily: '"JetBrains Mono", Consolas, monospace',
  fontSize: 13,
  lineHeight: 20,
  fontLigatures: false,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  renderLineHighlight: "line",
  automaticLayout: true,
  contextmenu: false,
  glyphMargin: false,
  folding: true,
  lineDecorationsWidth: 12,
  lineNumbersMinChars: 4,
  smoothScrolling: false,
  stickyScroll: { enabled: false },
  guides: { indentation: true },
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
  overviewRulerLanes: 2,
  fixedOverflowWidgets: true,
  unicodeHighlight: { ambiguousCharacters: false },
};
