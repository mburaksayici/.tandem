// Diff mode's editor: VS Code's own editor core (Monaco) with only what a diff needs - no workbench, no language servers.
// Syntax colours are the lazy Monarch grammars; the diff is computed in one small worker.
import "monaco-editor/basic-languages/monaco.contribution";
import "monaco-editor/features/bracketMatching/register";
import "monaco-editor/features/clipboard/register";
import "monaco-editor/features/codicon/register";
import "monaco-editor/features/contextmenu/register";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/find/register";
import "monaco-editor/features/folding/register";
import * as monaco from "monaco-editor/editor/editor.api";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { useEffect, useRef } from "react";
import { api } from "../lib/api";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

/** tandem's tokens painted onto the editor, the same surfaces the VS Code windows get. Monaco takes only #rrggbb(aa). */
function applyTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (t: string) => css.getPropertyValue(`--${t}`).trim().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, "#$1$1$2$2$3$3");
  const light = document.documentElement.dataset.theme === "light";
  // halfway from the quiet text to the full one: a comment must still read on a changed line
  const comment = [1, 3, 5].map((i) => Math.round((parseInt(v("text-dim").slice(i, i + 2), 16) + parseInt(v("text").slice(i, i + 2), 16)) / 2).toString(16).padStart(2, "0")).join("");
  const colors = {
    "editor.background": v("bg"), "editorGutter.background": v("bg"), "editor.foreground": v("text"),
    "editorLineNumber.foreground": v("text-faint"), "editorLineNumber.activeForeground": v("text"),
    "editorWidget.background": v("surface-2"), "editorWidget.border": v("border"), "diffEditor.border": v("border"), "focusBorder": v("accent"),
    // added and removed in tandem's own green and red; the changed words carry the tint twice
    "diffEditor.insertedLineBackground": v("ok") + "1a", "diffEditor.insertedTextBackground": v("ok") + "1a",
    "diffEditor.removedLineBackground": v("err") + "1a", "diffEditor.removedTextBackground": v("err") + "1a",
    "diffEditorOverview.insertedForeground": v("ok") + "99", "diffEditorOverview.removedForeground": v("err") + "99",
    "editor.selectionBackground": v("accent") + "4d", "editor.lineHighlightBorder": "#00000000", "editor.lineHighlightBackground": v("text") + "0a",
    ...(light && { "editorBracketHighlight.foreground2": v("text") }), // Monaco's own green is too pale on a changed line
    "scrollbar.shadow": "#00000000", "scrollbarSlider.background": v("text") + "14", "scrollbarSlider.hoverBackground": v("text") + "33", "scrollbarSlider.activeBackground": v("text") + "47",
  };
  monaco.editor.defineTheme("tandem", { base: light ? "vs" : "vs-dark", inherit: true, rules: [{ token: "comment", foreground: comment }], colors: Object.fromEntries(Object.entries(colors).filter(([, c]) => /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(c))) });
  monaco.editor.setTheme("tandem");
}

/** The selected lines, as the VS Code bridge reports them: a selection ending at column 1 stops on the line above. */
function selectedLines(ed: monaco.editor.ICodeEditor, wholeLineIfEmpty: boolean) {
  const sel = ed.getSelection(), model = ed.getModel();
  if (!sel || !model || (sel.isEmpty() && !wholeLineIfEmpty)) return null;
  const start = sel.startLineNumber;
  const end = sel.endColumn === 1 && sel.endLineNumber > start ? sel.endLineNumber - 1 : sel.endLineNumber;
  return { start, end, text: sel.isEmpty() ? model.getLineContent(start) : model.getValueInRange(sel) };
}

let generation = 0; // each file's models get fresh URIs, so a model being disposed never clashes with its successor

/** One diff view, reused for every file. `absPath` is set when the right side is the file on disk: its selections go to the chat. */
export function DiffEditor(props: { before: string; after: string; path: string; absPath: string | null; panelId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);

  useEffect(() => {
    applyTheme();
    const ed = monaco.editor.createDiffEditor(host.current!, {
      readOnly: true, automaticLayout: true, scrollBeyondLastLine: false, renderSideBySide: true,
      fontFamily: "'JetBrains Mono Variable', monospace", fontSize: 14,
    });
    editor.current = ed;
    const watch = new MutationObserver(applyTheme);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-style"] });
    return () => {
      watch.disconnect();
      const m = ed.getModel();
      ed.dispose();
      m?.original.dispose();
      m?.modified.dispose();
    };
  }, []);

  useEffect(() => {
    const ed = editor.current!, old = ed.getModel(), n = ++generation;
    const uri = (side: string) => monaco.Uri.from({ scheme: "tandem", path: `/${side}/${n}/${props.path}` }); // the extension picks the grammar
    ed.setModel({ original: monaco.editor.createModel(props.before, undefined, uri("before")), modified: monaco.editor.createModel(props.after, undefined, uri("after")) });
    old?.original.dispose();
    old?.modified.dispose();
  }, [props.before, props.after, props.path]);

  // like a VS Code window: 2+ selected lines become a pill on paste, ⌘L adds them to the chat
  const { absPath, panelId } = props;
  useEffect(() => {
    if (!absPath) return;
    const ed = editor.current!.getModifiedEditor();
    const post = (lines: ReturnType<typeof selectedLines>, add?: true) => {
      if (lines) void api("POST /api/code/selection", { body: { panelId, path: absPath, ...lines, ...(add && { add }) } }).catch((err: Error) => console.error("[diff] selection:", err));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = ed.onDidChangeCursorSelection(() => {
      clearTimeout(timer);
      timer = setTimeout(() => { const l = selectedLines(ed, false); if (l && l.end > l.start) post(l); }, 150);
    });
    const add = ed.addAction({ id: "tandem.addToChat", label: "Add to message", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL], contextMenuGroupId: "navigation", run: () => post(selectedLines(ed, true), true) });
    return () => { clearTimeout(timer); sub.dispose(); add.dispose(); };
  }, [absPath, panelId]);

  return <div className="diff-editor" ref={host} />;
}
