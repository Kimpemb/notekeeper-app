// M6 isolation rule, checked on the source text (these files are never imported here):
// the viewer never writes shared notes to the local database and never uses the notes store or
// the tab machinery. Shared notes live in memory only.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const FILES = [
  "src/features/sharing/lib/sharedWithMeStoreCore.ts",
  "src/features/sharing/lib/sharedWithMeLive.ts",
  "src/features/sharing/store/useSharedWithMeStore.ts",
  "src/features/sharing/components/SharedWithMeView.tsx",
  "src/features/sharing/lib/sharedReaderCore.ts",
  "src/features/sharing/lib/sharedDocContent.ts",
  "src/features/sharing/lib/sharedTreeNav.ts",
  "src/features/sharing/lib/sharedViewerExtensions.ts",
  "src/features/sharing/store/useSharedReaderStore.ts",
  "src/features/sharing/components/SharedTree.tsx",
  "src/features/sharing/components/SharedDocument.tsx",
  "src/features/sharing/components/SharedShareList.tsx",
  "src/features/sharing/components/SharedBreadcrumb.tsx",
  "src/features/sharing/lib/sharedColumn.ts",
];

const FORBIDDEN = [
  "useNoteStore",
  "features/notes/",
  "getDb",
  "setSetting",
  "openTab",
  "replaceTab",
  "openTabInPane2",
  "getEditorForNote",
  "INSERT INTO",
  "UPDATE notes",
  "note_blocks",
  "localStorage",
];

describe("shared viewer isolation (M6)", () => {
  for (const f of FILES) {
    it(`${f.split("/").pop()} uses none of the local-vault machinery`, () => {
      const text = readFileSync(resolve(process.cwd(), f), "utf8");
      const code = text
        .split("\n")
        .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
        .join("\n");
      for (const word of FORBIDDEN) expect(code, `${f} contains ${word}`).not.toContain(word);
    });
  }
});
