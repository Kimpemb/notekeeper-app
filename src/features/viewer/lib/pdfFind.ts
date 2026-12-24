// Find-in-document. Spaces and line breaks are ignored on both sides, so a
// phrase is found across lines, and the page's stored text and its on-screen
// text layer count matches the same way.

export const squash = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** Start offsets of each match in already squashed text. */
export function findIn(squashed: string, query: string): number[] {
  const q = squash(query);
  const starts: number[] = [];
  if (!q) return starts;
  for (let i = squashed.indexOf(q); i !== -1; i = squashed.indexOf(q, i + q.length)) starts.push(i);
  return starts;
}

/** A range over the text layer for each match, in the same order as findIn. */
export function matchRanges(layer: Node, query: string): Range[] {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const at: [Text, number][] = [];
  let text = "";
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (let i = 0; i < node.data.length; i++) {
      const c = squash(node.data[i]);
      for (let k = 0; k < c.length; k++) at.push([node, i]);
      text += c;
    }
  }
  const length = squash(query).length;
  return findIn(text, query).map((start) => {
    const range = document.createRange();
    const [first, from] = at[start];
    const [last, to] = at[start + length - 1];
    range.setStart(first, from);
    range.setEnd(last, to + 1);
    return range;
  });
}
