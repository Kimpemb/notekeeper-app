// Works out which note a question means when titles repeat ("Lecture
// Resources" in every course) or the note is a folder of sub-notes. Pure.

export interface TreeNote { id: string; title: string; parent_id: string | null }

export interface NoteMatch { id: string; title: string; path: string; subnotes: number }

export interface NoteTarget { matches: NoteMatch[] }

const STOP = new Set(["of", "and", "the", "to", "for", "in", "a", "an"]);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

function indexTree(notes: TreeNote[]) {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const children = new Map<string, number>();
  for (const n of notes) if (n.parent_id) children.set(n.parent_id, (children.get(n.parent_id) ?? 0) + 1);

  const ancestors = (n: TreeNote): TreeNote[] => {
    const chain: TreeNote[] = [];
    for (let p = n.parent_id ? byId.get(n.parent_id) : undefined; p && chain.length < 12;
         p = p.parent_id ? byId.get(p.parent_id) : undefined) chain.unshift(p);
    return chain;
  };
  const describe = (n: TreeNote): NoteMatch => ({
    id: n.id, title: n.title,
    path: ancestors(n).map((a) => a.title).join(" / ") || "(top level)",
    subnotes: children.get(n.id) ?? 0,
  });
  return { byId, children, ancestors, describe };
}

/** How strongly the query names this title: its words, or its initials ("HCI"). */
export function namedIn(query: string, title: string): number {
  const q = words(query).filter((w) => !STOP.has(w));
  const t = words(title).filter((w) => !STOP.has(w));
  const initials = t.map((w) => w[0]).join("");
  const byInitials = q.some((w) => w.length >= 3 && t.length >= 3 && initials.includes(w)) ? 3 : 0;
  return byInitials + t.filter((w) => w.length >= 5 && q.includes(w)).length;
}

/** Narrows same-titled notes by a named course, then by where the reader is. */
export function narrow(query: string, candidates: TreeNote[], notes: TreeNote[], currentId: string | null): TreeNote[] {
  if (candidates.length < 2) return candidates;
  const { ancestors } = indexTree(notes);

  const scores = candidates.map((c) => Math.max(0, ...ancestors(c).map((a) => namedIn(query, a.title))));
  const best = Math.max(...scores);
  const named = best > 0 ? candidates.filter((_, i) => scores[i] === best) : candidates;
  if (named.length === 1 || !currentId) return named;

  // The open note: one of the matches, or above some of them, or beside one.
  const self = named.filter((c) => c.id === currentId);
  if (self.length) return self;
  const below = named.filter((c) => ancestors(c).some((a) => a.id === currentId));
  if (below.length) return below;
  const current = notes.find((n) => n.id === currentId);
  if (!current) return named;
  for (const above of ancestors(current).reverse()) {
    const near = named.filter((c) => ancestors(c).some((a) => a.id === above.id));
    if (near.length) return near;
  }
  return named;
}

/** Each note with its location and how many sub-notes it has. */
export function describeNotes(found: TreeNote[], notes: TreeNote[]): NoteMatch[] {
  return found.map(indexTree(notes).describe);
}

export function noteTarget(query: string, notes: TreeNote[], currentId: string | null): NoteTarget | null {
  const { byId, children, describe } = indexTree(notes);
  const result = (found: TreeNote[]) => (found.length ? { matches: found.map(describe) } : null);
  const folders = notes.filter((n) => children.has(n.id));
  const q = ` ${words(query).join(" ")} `;

  // A folder's title written out in the question.
  const titled = folders
    .map((n) => words(n.title).join(" "))
    .filter((t) => t.length >= 8 && q.includes(` ${t} `))
    .sort((a, b) => b.length - a.length)[0];
  if (titled) {
    const same = notes.filter((n) => words(n.title).join(" ") === titled);
    return result(narrow(query, same, notes, currentId));
  }

  const current = currentId ? byId.get(currentId) : undefined;
  if (/\bthis (note|folder)\b/i.test(query) && current && children.has(current.id)) return result([current]);

  // "what's in my HCI folder", "materials for multimedia"
  if (!/\bwhat(?:'s| is) (?:in|under|inside)\b|\b(materials|resources|folder|sub-?notes)\b/i.test(query)) return null;
  const scored = folders.map((n) => ({ n, score: namedIn(query, n.title) }));
  const best = Math.max(0, ...scored.map((s) => s.score));
  if (best === 0) return null;
  return result(narrow(query, scored.filter((s) => s.score === best).map((s) => s.n), notes, currentId).slice(0, 10));
}

export function noteHint(target: NoteTarget): string {
  const list = target.matches
    .map((m) => `- "${m.title}" in ${m.path}: ${m.subnotes} sub-notes (id ${m.id})`)
    .join("\n");
  return [
    "NOTE QUESTION.",
    target.matches.length === 1
      ? `It means this note. Read it with getNote by id, and say which one (with its location) in your answer:\n${list}`
      : `Several notes fit. Do not pick one and do not search. List them with location and sub-note count, and ask which:\n${list}`,
    "A note with sub-notes is a folder: list what is inside it, and never call it empty. Do not propose any change to notes.",
  ].join("\n");
}
