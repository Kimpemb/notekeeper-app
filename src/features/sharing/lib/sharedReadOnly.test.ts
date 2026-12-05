// M6 slice 6.6: the reader side is read-only and stays inside the sharing folder. Checked on the
// source text (these files are never imported here).
//  1. The live loaders only read: no insert, update, upsert or delete, and the only rpcs are
//     get_profiles and my_share_roots (both stable, select-only server functions).
//  2. Nothing outside src/features/sharing uses the reader stores, the reader state machines or
//     the live loaders, so shared notes cannot leak into the rest of the app.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const LOADERS = "src/features/sharing/lib/sharedWithMeLive.ts";

function codeOf(file: string): string {
  return readFileSync(resolve(process.cwd(), file), "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
    .join("\n");
}

function listSource(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listSource(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe("shared loaders are read-only (6.6)", () => {
  it("makes no write call", () => {
    const code = codeOf(LOADERS);
    for (const call of [".insert(", ".update(", ".upsert(", ".delete("]) {
      expect(code, `${LOADERS} contains ${call}`).not.toContain(call);
    }
  });

  it("calls no rpc except get_profiles and my_share_roots", () => {
    const code = codeOf(LOADERS);
    const rpcs = Array.from(code.matchAll(/\.rpc\(\s*"([^"]+)"/g)).map((m) => m[1]);
    expect(rpcs.every((n) => n === "get_profiles" || n === "my_share_roots")).toBe(true);
    expect(code.match(/\.rpc\(/g)?.length ?? 0).toBe(rpcs.length);
  });
});

describe("shared loaders read only the tables the reader may read (M9-D)", () => {
  it("touches only notes, note_shares, team_shared_roots and teams", () => {
    const code = codeOf(LOADERS);
    const tables = Array.from(code.matchAll(/\.from\(\s*"([^"]+)"/g)).map((m) => m[1]);
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) {
      expect(["notes", "note_shares", "team_shared_roots", "teams"], `unexpected table ${t}`).toContain(t);
    }
  });
});

describe("the rest of the app does not use the reader machinery (6.6)", () => {
  const FORBIDDEN = [
    "useSharedReaderStore",
    "useSharedWithMeStore",
    "sharedReaderCore",
    "sharedWithMeStoreCore",
    "sharedWithMeLive",
  ];
  const root = resolve(process.cwd(), "src");
  const sharingDir = join(root, "features", "sharing") + sep;
  const outside = listSource(root).filter((f) => !f.startsWith(sharingDir));

  it("finds files outside the sharing folder to check", () => {
    expect(outside.length).toBeGreaterThan(10);
  });

  for (const word of FORBIDDEN) {
    it(`nothing outside features/sharing mentions ${word}`, () => {
      const hits = outside.filter((f) => readFileSync(f, "utf8").includes(word));
      expect(hits).toEqual([]);
    });
  }
});
