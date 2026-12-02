// src/features/sharing/components/SharedDocument.tsx
//
// M6 slice 6.4: the read-only document of a shared note. A TipTap editor with editable:false and
// the viewer's own extension set. The content lives in memory only and is never written anywhere
// (M6 isolation rule). Clicks: links to other notes open INSIDE the share; web links open outside
// the app; nothing else is interactive.

import { useEffect, useMemo, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import "katex/dist/katex.min.css";
import { EMPTY_DOC, prepareViewerDoc, type JsonNode } from "@/features/sharing/lib/sharedDocContent";
import { SHARE_NOTE_ATTR, knownTypesOf, viewerExtensions } from "@/features/sharing/lib/sharedViewerExtensions";
import { SHARED_NOTE_UNREADABLE } from "@/features/sharing/lib/sharedWithMeText";

interface Props {
  /** The hosted content string of the note. */
  content: string;
  /** Opens another note of the same share. */
  onNavigate: (noteId: string) => void;
}

export function SharedDocument({ content, onNavigate }: Props) {
  const extensions = useMemo(() => viewerExtensions(), []);
  const [unreadable, setUnreadable] = useState(false);

  const editor = useEditor({
    extensions,
    content: EMPTY_DOC as JsonNode,
    editable: false,
    editorProps: { attributes: { class: "tiptap", spellcheck: "false" } },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const schema = editor.schema;
    const res = prepareViewerDoc(content, knownTypesOf(schema), (block) => {
      try {
        schema.nodeFromJSON(block).check();
        return true;
      } catch {
        return false;
      }
    });
    if (!res.ok) {
      setUnreadable(true);
      editor.commands.setContent(EMPTY_DOC as JsonNode, { emitUpdate: false });
      return;
    }
    setUnreadable(false);
    editor.commands.setContent(res.doc, { emitUpdate: false });
  }, [editor, content]);

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const a = target.closest("a");
    if (a) {
      e.preventDefault();
      const href = a.getAttribute("href") ?? "";
      if (/^(https?:|mailto:)/i.test(href)) void openUrl(href).catch(() => {});
      return;
    }
    const link = target.closest(`[${SHARE_NOTE_ATTR}]`);
    if (link) {
      e.preventDefault();
      const id = link.getAttribute(SHARE_NOTE_ATTR);
      if (id) onNavigate(id);
    }
  }

  if (unreadable) {
    return <p className="text-sm text-idemora-text-muted">{SHARED_NOTE_UNREADABLE}</p>;
  }
  return (
    <div onClick={handleClick}>
      <EditorContent editor={editor} className="text-idemora-text-normal" />
    </div>
  );
}
