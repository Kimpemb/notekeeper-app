// src/features/sharing/components/SharedShareList.tsx
//
// UI-B (UI-3, UI-4): the shares in the "Shared with me" column, grouped under "@author"
// headings. Each share is one card: the title, how it reached you (only when a team is
// involved), and when it last changed. The selected share is an accordion: its tree
// (`expanded`) draws directly under its own card. Presentational only. A viewer file: it must
// not import the note store or features/notes.

import { ChevronRight } from "lucide-react";
import { relativeUpdated, type ShareGroup } from "@/features/sharing/lib/sharedColumn";
import { SHARED_UNTITLED } from "@/features/sharing/lib/sharedWithMeText";

interface Props {
  groups: readonly ShareGroup[];
  selectedRootId: string | null;
  /** True while the selected share's own root note is the one open on the right. */
  rootNoteOpen: boolean;
  onPick: (rootId: string) => void;
  /** Drawn directly under the selected card (the share's tree, or a loading line). */
  expanded: React.ReactNode;
  /** Current time in ms, for the "Updated ... ago" lines. */
  now: number;
}

export function SharedShareList({ groups, selectedRootId, rootNoteOpen, onPick, expanded, now }: Props) {
  return (
    <div>
      {groups.map((g) => (
        <section key={g.key} aria-label={`Shared by ${g.heading}`}>
          <h3 className="px-3 pt-3 pb-1 text-xs font-medium text-idemora-text-muted truncate">{g.heading}</h3>
          <ul className="flex flex-col">
            {g.shares.map((it) => {
              const selected = it.rootId === selectedRootId;
              const title = it.title || SHARED_UNTITLED;
              const updated = relativeUpdated(it.updatedAt, now);
              return (
                <li key={it.rootId}>
                  <button
                    type="button"
                    onClick={() => onPick(it.rootId)}
                    aria-expanded={selected}
                    title={title}
                    className={[
                      "relative w-full text-left pl-2.5 pr-3 py-2 flex items-start gap-1.5 transition-colors",
                      selected && rootNoteOpen ? "bg-blue-500/10" : "hover:bg-black/[0.06] dark:hover:bg-white/[0.07]",
                    ].join(" ")}
                  >
                    {selected && (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r-full bg-blue-500" />
                    )}
                    <ChevronRight
                      size={14}
                      aria-hidden
                      className={[
                        "mt-[3px] shrink-0 text-idemora-text-muted transition-transform duration-150",
                        selected ? "rotate-90" : "",
                      ].join(" ")}
                    />
                    <span className="min-w-0 flex-1 flex flex-col">
                      <span className="text-sm font-medium text-idemora-text-normal truncate">{title}</span>
                      {it.viaText && <span className="text-xs text-idemora-text-muted truncate">{it.viaText}</span>}
                      {updated && <span className="text-xs text-idemora-text-faint truncate">{updated}</span>}
                    </span>
                  </button>
                  {selected && expanded}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
