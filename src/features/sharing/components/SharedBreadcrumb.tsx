// src/features/sharing/components/SharedBreadcrumb.tsx
//
// UI-B (F140): the path from the share root to the open shared note, so a long share tree still
// gives a sense of where you are. Presentational: the parent supplies the path and the click
// handler. A viewer file: it must not import the note store, features/notes, or the editor's
// Breadcrumb (which is tied to the note store).

import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { collapseCrumbs, type Crumb } from "@/features/sharing/lib/sharedColumn";
import { SHARED_UNTITLED } from "@/features/sharing/lib/sharedWithMeText";

interface Props {
  path: readonly Crumb[];
  onSelect: (noteId: string) => void;
}

const SEGMENT =
  "px-1.5 py-0.5 rounded-md text-sm truncate max-w-[10rem] transition-colors " +
  "text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)] " +
  "hover:bg-black/[0.06] dark:hover:bg-white/[0.07]";

function Separator() {
  return <ChevronRight size={12} className="shrink-0 text-idemora-text-faint" aria-hidden />;
}

export function SharedBreadcrumb({ path, onSelect }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close the hidden-ancestors list on a click outside it.
  useEffect(() => {
    if (!menuOpen) return;
    function onDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  if (path.length === 0) return null;

  const { head, hidden, tail } = collapseCrumbs(path);
  // When the path is short everything is in `head`; when it is long the last note is in `tail`.
  const shown = [...head, ...tail];
  const current = shown[shown.length - 1];
  const label = (c: Crumb) => c.title || SHARED_UNTITLED;

  function segment(c: Crumb) {
    if (c.id === current.id) {
      return (
        <span
          key={c.id}
          aria-current="page"
          className="px-1.5 py-0.5 text-sm truncate max-w-[14rem] text-idemora-text-normal"
        >
          {label(c)}
        </span>
      );
    }
    return (
      <button key={c.id} type="button" onClick={() => onSelect(c.id)} className={SEGMENT} title={label(c)}>
        {label(c)}
      </button>
    );
  }

  const parts: React.ReactNode[] = [];
  head.forEach((c, i) => {
    if (i > 0) parts.push(<Separator key={`sh${c.id}`} />);
    parts.push(segment(c));
  });
  if (hidden.length > 0) {
    parts.push(<Separator key="sep-hidden" />);
    parts.push(
      <div key="hidden" ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          aria-label="Show hidden parts of the path"
          aria-expanded={menuOpen}
          className={SEGMENT}
        >
          …
        </button>
        {menuOpen && (
          <ul
            className="absolute left-0 top-full mt-1 z-20 min-w-[10rem] max-w-[18rem] max-h-64 overflow-y-auto rounded-md border border-idemora-border bg-idemora-bg-primary py-1 shadow-lg"
          >
            {hidden.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelect(c.id);
                  }}
                  className="w-full text-left px-3 py-1.5 text-sm truncate text-idemora-text-normal hover:bg-black/[0.06] dark:hover:bg-white/[0.07] transition-colors"
                >
                  {label(c)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  tail.forEach((c) => {
    parts.push(<Separator key={`st${c.id}`} />);
    parts.push(segment(c));
  });

  return (
    <nav aria-label="Path in this share" className="flex items-center gap-0.5 min-w-0">
      {parts}
    </nav>
  );
}
