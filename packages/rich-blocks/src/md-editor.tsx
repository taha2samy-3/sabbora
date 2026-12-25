"use client";
// The Markdown source editor of blocks (spec 01 §4): CodeMirror 6 with Markdown + GFM, code
// fences highlighted in their own language (loaded on demand), right-to-left lines per line, undo
// history. Esc or Ctrl/Cmd+Enter finishes. Excalidraw doesn't see a contenteditable as a text
// field, so keys and clipboard events stay inside the editor.
import { autocompletion, type CompletionContext, completionStatus } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { imageMarkdown } from "./images.ts";
import { type LinkCompleter, linkMarkdown, linkTrigger } from "./link-complete.ts";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Esc or Ctrl/Cmd+Enter */
  onDone: () => void;
  onBlur: () => void;
  /** text to select when it opens (a template's placeholder) */
  select?: [number, number];
  minRows?: number;
  /** targets for [[board]] and @person links; without it there is no completion */
  complete?: LinkCompleter;
  /** stores a pasted or dropped image on the board and returns its path; without it images
   *  are not accepted (ADR 0038) */
  uploadImage?: (file: File) => Promise<string>;
  /** enable Notion/Obsidian-style `/` slash command menu (used in full Doc mode) */
  slashCommands?: boolean;
  /** let the editor fill its container height instead of capping at 60vh */
  fullHeight?: boolean;
};

const SLASH_ITEMS = [
  { label: "/h2", detail: "Heading 2", apply: "## " },
  { label: "/h3", detail: "Heading 3", apply: "### " },
  { label: "/note", detail: "Note callout", apply: "> [!NOTE]\n> " },
  { label: "/tip", detail: "Tip callout", apply: "> [!TIP]\n> " },
  { label: "/warning", detail: "Warning callout", apply: "> [!WARNING]\n> " },
  {
    label: "/mermaid",
    detail: "Mermaid diagram",
    apply:
      "```mermaid\nsequenceDiagram\n  Client->>Server: Request\n  Server-->>Client: Response\n```\n",
  },
  {
    label: "/plantuml",
    detail: "PlantUML diagram",
    apply: "```plantuml\n@startuml\nAlice -> Bob: Hello\n@enduml\n```\n",
  },
  { label: "/math", detail: "Math equation", apply: "$$\nE = mc^2\n$$\n" },
  {
    label: "/table",
    detail: "GFM table",
    apply: "| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |\n",
  },
  { label: "/code", detail: "Code block", apply: "```ts\n\n```\n" },
  { label: "/embed", detail: "Embed board (![[board:...]])", apply: "![[board:scn_]]" },
];

const theme = EditorView.theme({
  "&": { fontSize: "13px", maxHeight: "60vh" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    lineHeight: "1.5",
  },
  ".cm-content": { padding: "10px 0" },
  ".cm-line": { padding: "0 12px" },
});

export function MarkdownEditor({
  value,
  onChange,
  onDone,
  onBlur,
  select,
  minRows = 6,
  complete,
  uploadImage,
  slashCommands = false,
  fullHeight = false,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onChange, onDone, onBlur, complete, uploadImage, slashCommands });
  handlers.current = { onChange, onDone, onBlur, complete, uploadImage, slashCommands };
  const initial = useRef({ value, select, fullHeight });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    const done = () => {
      handlers.current.onDone();
      return true;
    };
    const { value: doc, select: sel } = initial.current;
    const links = async (ctx: CompletionContext) => {
      const source = handlers.current.complete;
      if (!source) return null;
      const line = ctx.state.doc.lineAt(ctx.pos);
      const trigger = linkTrigger(line.text.slice(0, ctx.pos - line.from));
      if (!trigger) return null;
      const found = await source(trigger.kind, trigger.query).catch(() => []);
      if (ctx.aborted || !found.length) return null;
      return {
        from: line.from + trigger.from,
        filter: false, // the server already matched the query
        options: found.map((s) => ({
          label: s.label,
          detail: s.detail,
          type: trigger.kind === "board" ? "class" : "variable",
          apply: linkMarkdown(trigger.kind, s),
        })),
      };
    };
    const slash = (ctx: CompletionContext) => {
      if (!handlers.current.slashCommands) return null;
      const line = ctx.state.doc.lineAt(ctx.pos);
      const before = line.text.slice(0, ctx.pos - line.from);
      const m = /(?:^|\s)(\/[a-z0-9]*)$/i.exec(before);
      if (!m) return null;
      const token = m[1] as string;
      const from = ctx.pos - token.length;
      const matches = SLASH_ITEMS.filter((it) =>
        it.label.toLowerCase().startsWith(token.toLowerCase()),
      );
      if (!matches.length) return null;
      return {
        from,
        options: matches.map((it) => ({
          label: it.label,
          detail: it.detail,
          type: "keyword",
          apply: it.apply,
        })),
      };
    };
    const insertImages = (v: EditorView, list: FileList | undefined, at: number, e: Event) => {
      const upload = handlers.current.uploadImage;
      const files = Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
      if (!upload || !files.length) return false;
      e.preventDefault();
      let pos = at;
      for (const file of files) {
        const tag = `![Uploading ${file.name.replace(/[[\]\\]/g, "")} ${Math.random().toString(36).slice(2, 7)}…]()`;
        const text = `${pos > 0 && v.state.doc.sliceString(pos - 1, pos) !== "\n" ? "\n" : ""}${tag}\n`;
        v.dispatch({
          changes: { from: pos, insert: text },
          selection: { anchor: pos + text.length },
        });
        pos += text.length;
        const swap = (to: string) => {
          const i = v.state.doc.toString().indexOf(tag);
          if (i >= 0) v.dispatch({ changes: { from: i, to: i + tag.length, insert: to } });
        };
        upload(file).then(
          (path) => swap(imageMarkdown(file.name, path)),
          (err: unknown) =>
            swap(`[upload failed: ${file.name} (${(err as Error)?.message ?? "error"})]`),
        );
      }
      return true;
    };
    const view = new EditorView({
      parent: el,
      state: EditorState.create({
        doc,
        selection: sel ? { anchor: sel[0], head: sel[1] } : { anchor: doc.length },
        extensions: [
          Prec.highest(
            keymap.of([
              // Esc first closes an open completion list, then the editor ("pending" = a lookup still
              // running after typing: Esc finishes then, as it always did)
              {
                key: "Escape",
                run: (v) => (completionStatus(v.state) === "active" ? false : done()),
              },
              { key: "Mod-Enter", run: done },
            ]),
          ),
          history(),
          autocompletion({ override: [links, slash], activateOnTyping: true, icons: false }),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          // no auto-continued lists: Enter inserts exactly a new line
          markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false }),
          syntaxHighlighting(defaultHighlightStyle),
          EditorView.lineWrapping,
          EditorView.perLineTextDirection.of(true), // Arabic lines right-to-left, code left
          placeholder("Markdown (GFM): # Title, - [ ] task, ```mermaid …"),
          EditorView.contentAttributes.of({
            "aria-label": "Markdown source",
            "data-testid": "markdown-source",
            "aria-multiline": "true",
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) handlers.current.onChange(u.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            // destroying the view blurs it (React dev mode mounts effects twice): not a click away
            blur: () => {
              if (!disposed) handlers.current.onBlur();
            },
            paste: (e, v) =>
              insertImages(v, e.clipboardData?.files, v.state.selection.main.head, e),
            drop: (e, v) => {
              const at =
                v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head;
              return insertImages(v, e.dataTransfer?.files, at, e);
            },
          }),
          initial.current.fullHeight
            ? EditorView.theme({
                "&": { fontSize: "14px", height: "100%" },
                "&.cm-focused": { outline: "none" },
                ".cm-scroller": {
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  lineHeight: "1.65",
                },
                ".cm-content": { padding: "16px 0" },
                ".cm-line": { padding: "0 20px" },
              })
            : theme,
        ],
      }),
    });
    view.focus();
    // keys, paste, copy and cut belong to the editor, not to the board
    const keep = (e: Event) => e.stopPropagation();
    const events = ["keydown", "keyup", "paste", "copy", "cut"] as const;
    for (const t of events) el.addEventListener(t, keep);
    return () => {
      disposed = true;
      for (const t of events) el.removeEventListener(t, keep);
      view.destroy();
    };
  }, []);

  return <div ref={host} style={{ minHeight: `${minRows * 1.5 + 1.25}em` }} />;
}
