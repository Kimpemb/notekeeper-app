// src/features/ui/components/SidebarRail.tsx

import { useCallback } from "react";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { navigateInCurrentPane } from "@/features/ui/lib/openInActivePane";
import { useCalendarStore } from "@/features/calendar/store/useCalendarStore";

// Badge colour priority:
//   red    — any yellow events (unresolved past obligations, needs verdict)
//   amber  — any blue events due today (on track but not done yet)
//   green  — no yellow, no blue today (everything done or nothing due)
//   none   — no events in either count
type BadgeColour = "red" | "amber" | "green" | null;

function RailButton({
  label,
  active,
  accent,
  onClick,
  children,
  badgeColour,
}: {
  label: string;
  active?: boolean;
  accent?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  badgeColour?: BadgeColour;
}) {
  const dotClass: Record<NonNullable<BadgeColour>, string> = {
    red:   "bg-red-500",
    amber: "bg-amber-400",
    green: "bg-green-500",
  };

  return (
    <button
      onClick={onClick}
      title={label}
      className={[
        "relative w-8 h-8 flex items-center justify-center rounded-lg",
        "transition-colors duration-150 cursor-pointer",
        active
          ? accent
            ? "text-blue-400 bg-blue-500/10"
            : "text-idemora-text-normal bg-idemora-bg-secondary"
          : "text-idemora-text-muted hover:bg-black/[0.06] dark:hover:bg-white/[0.07]",
      ].join(" ")}
    >
      {active && (
        <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r-full bg-blue-500" />
      )}
      {badgeColour && (
        <span className={`absolute top-0.5 right-0.5 w-2 h-2 rounded-full ${dotClass[badgeColour]}`} />
      )}
      {children}
    </button>
  );
}

export function SidebarRail() {
  const openSettings          = useUIStore((s) => s.openSettings);
   
  const graphOpen             = useUIStore((s) => s.graphOpen);
  const openGraph             = useUIStore((s) => s.openGraph);
  const closeGraph            = useUIStore((s) => s.closeGraph);
  const createOrOpenDailyNote = useNoteStore((s) => s.createOrOpenDailyNote);
  const calendarOpen          = useUIStore((s) => s.calendarOpen);
  const openCalendar          = useUIStore((s) => s.openCalendar);
  const closeCalendar         = useUIStore((s) => s.closeCalendar);
  const sharedOpen            = useUIStore((s) => s.sharedOpen);
  const openShared            = useUIStore((s) => s.openShared);
  const closeShared           = useUIStore((s) => s.closeShared);
  const yellowCount           = useCalendarStore((s) => s.yellowCount);
  const todayBlueCount        = useCalendarStore((s) => s.todayBlueCount);
  const goalsOpen             = useUIStore((s) => s.activeSidebarPanel === "goals");
  const chatHistoryOpen       = useUIStore((s) => s.activeSidebarPanel === "chatHistory");
  const toggleSidebarPanel    = useUIStore((s) => s.toggleSidebarPanel);

  // Derive the most dire badge colour
  const calendarBadge: BadgeColour =
    yellowCount > 0      ? "red"   :
    todayBlueCount > 0   ? "amber" :
    null;
  // Note: green dot (all done) intentionally omitted for now —
  // it would require knowing total events in window, not just blue/yellow counts.
  // Add in a future pass if desired.

  const createNewCanvas = useCallback(async () => {
    const note = await useNoteStore.getState().createCanvasNote("Untitled");
    navigateInCurrentPane(note.id);
  }, []);

  return (
    <div className="flex flex-col items-center w-12 h-full shrink-0 py-1.5 gap-1 bg-idemora-bg-secondary border-r border-idemora-border z-10">
      <RailButton label="Graph (Ctrl+Shift+G)" active={graphOpen} accent onClick={() => graphOpen ? closeGraph() : openGraph()}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="2.5"/>
          <circle cx="5" cy="6" r="2"/>
          <circle cx="19" cy="6" r="2"/>
          <circle cx="5" cy="18" r="2"/>
          <circle cx="19" cy="18" r="2"/>
          <path d="M12 12L5 6M12 12l7-6M12 12l-7 6M12 12l7 6"/>
        </svg>
      </RailButton>

      {/* Calendar — badge reflects most dire state */}
      <RailButton
        label="Calendar"
        active={calendarOpen}
        accent
        badgeColour={calendarBadge}
        onClick={() => calendarOpen ? closeCalendar() : openCalendar()}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
          <line x1="8" y1="2" x2="8" y2="6"/>
          <line x1="16" y1="2" x2="16" y2="6"/>
          <line x1="3" y1="10" x2="21" y2="10"/>
        </svg>
      </RailButton>

      {/* Goals */}
      <RailButton
        label="Goals"
        active={goalsOpen}
        accent
        onClick={() => toggleSidebarPanel("goals")}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10"/>
          <circle cx="12" cy="12" r="6"/>
          <circle cx="12" cy="12" r="2"/>
        </svg>
      </RailButton>
      {/* Chat History */}
      <RailButton
        label="Chat History"
        active={chatHistoryOpen}
        accent
        onClick={() => toggleSidebarPanel("chatHistory")}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9"/>
          <polyline points="12 7 12 12 15.5 14"/>
        </svg>
      </RailButton>

      {/* Shared with me (M6): a note with a small person */}
      <RailButton label="Shared with me (Ctrl+Shift+M)" active={sharedOpen} accent onClick={() => sharedOpen ? closeShared() : openShared()}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4"/>
          <path d="M13 3l5 5v2"/>
          <line x1="7.5" y1="9" x2="10.5" y2="9"/>
          <line x1="7.5" y1="13" x2="9.5" y2="13"/>
          <circle cx="17" cy="15" r="2.2"/>
          <path d="M12.8 21.5c.4-2.2 2.1-3.3 4.2-3.3s3.8 1.1 4.2 3.3"/>
        </svg>
      </RailButton>

      <RailButton label="Today's note" onClick={() => createOrOpenDailyNote().catch(console.error)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
          <line x1="8" y1="2" x2="8" y2="6"/>
          <line x1="16" y1="2" x2="16" y2="6"/>
          <line x1="3" y1="10" x2="21" y2="10"/>
          <text x="12" y="18" textAnchor="middle" fontSize="8" fontWeight="bold" fill="currentColor">
            {new Date().getDate()}
          </text>
        </svg>
      </RailButton>

      <RailButton label="New canvas" onClick={createNewCanvas}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="3" width="9" height="9" rx="1.5"/>
          <rect x="13" y="3" width="9" height="5" rx="1.5"/>
          <rect x="13" y="12" width="9" height="9" rx="1.5"/>
          <rect x="2" y="16" width="9" height="5" rx="1.5"/>
        </svg>
      </RailButton>

        

      <RailButton label="Settings (Ctrl+,)" onClick={openSettings}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3"/>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
        </svg>
      </RailButton>
    </div>
  );
}