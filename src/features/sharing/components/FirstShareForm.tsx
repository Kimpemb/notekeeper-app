// src/features/sharing/components/FirstShareForm.tsx
//
// UI-D: the body of the share dialog for a note that is not shared yet: what sharing does, the
// preview counts and the secrets warning, the people to share with, and the team tick list.
// Presentational (Q34): the dialog keeps the state and runs the lookup and the share. Hover and
// theme rules: shareStyles.ts.

import { X } from "lucide-react";
import type { PreviewSummary } from "@/features/sharing/lib/sharePreview";
import { personLabel, type Person } from "@/features/sharing/lib/sharePeople";
import type { TeamPick } from "@/features/sharing/lib/shareTeamsRun";
import { btn, chip, ICON_BTN_SM, INPUT, SECTION_LABEL } from "@/features/sharing/lib/shareStyles";
import { PreviewExtrasView } from "@/features/sharing/components/PreviewExtrasView";
import { FirstShareTeams } from "@/features/sharing/components/FirstShareTeams";

interface Props {
  /** The line from the last Unlink or Stop sharing, if any. */
  notice: string | null;
  preview: PreviewSummary | null;
  people: readonly Person[];
  onRemovePerson: (userId: string) => void;
  input: string;
  onInput: (value: string) => void;
  onAdd: () => void;
  lookupBusy: boolean;
  fieldError: string | null;
  pickedTeams: readonly TeamPick[];
  onPickTeams: (next: TeamPick[]) => void;
  onTeamsOffered: (offered: boolean) => void;
  working: boolean;
}

export function FirstShareForm(p: Props) {
  return (
    <>
      {p.notice && <p className="text-sm text-idemora-text-normal leading-relaxed mb-3">{p.notice}</p>}
      <p className="text-sm text-idemora-text-muted leading-relaxed">
        This note and everything under it. Readers get a read-only copy. Your own note stays yours.
      </p>
      {p.preview === null && <p className="text-xs text-idemora-text-muted mt-3">Counting notes&hellip;</p>}
      {p.preview !== null && !p.preview.ok && (
        <p className="text-xs text-red-500 dark:text-red-400 mt-3">{p.preview.text}</p>
      )}
      {p.preview !== null && p.preview.ok && (
        <div className="mt-3 space-y-1">
          {p.preview.lines.map((line) => (
            <p key={line} className="text-xs text-idemora-text-muted leading-relaxed">{line}</p>
          ))}
          <PreviewExtrasView extras={p.preview.extras} />
        </div>
      )}

      <p className={`${SECTION_LABEL} mt-5 mb-1.5`}>People</p>
      {p.people.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 mb-2">
          {p.people.map((person) => (
            <li key={person.userId} className={`${chip("neutral")} gap-1.5 pr-1.5 py-1 text-idemora-text-normal`}>
              <span>{personLabel(person)}</span>
              <button
                type="button"
                onClick={() => p.onRemovePerson(person.userId)}
                aria-label={`Remove ${personLabel(person)}`}
                className={ICON_BTN_SM}
              >
                <X size={11} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          value={p.input}
          onChange={(e) => p.onInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); p.onAdd(); } }}
          placeholder="Add people by @handle"
          autoFocus
          className={INPUT}
        />
        <button
          type="button"
          onClick={p.onAdd}
          disabled={p.lookupBusy || p.input.trim() === ""}
          className={btn("secondary", "lg")}
        >
          {p.lookupBusy ? "Looking up\u2026" : "Add"}
        </button>
      </div>
      {p.fieldError && <p className="text-xs text-red-500 dark:text-red-400 mt-1.5">{p.fieldError}</p>}
      <FirstShareTeams value={p.pickedTeams} onChange={p.onPickTeams} onOffered={p.onTeamsOffered} disabled={p.working} />
    </>
  );
}
