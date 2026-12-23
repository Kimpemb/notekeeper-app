// Keeps an AI insert or replace from putting a block where a list can't hold it.

type Json = { type?: string; attrs?: Record<string, unknown>; content?: Json[] };

const LIST_ITEM: Record<string, string> = {
  bulletList: "listItem", orderedList: "listItem", taskList: "taskItem",
};

function parentTypeOf(node: Json, blockId: string): string | null {
  for (const child of node.content ?? []) {
    if (child.attrs?.blockId === blockId) return node.type ?? null;
    const found = parentTypeOf(child, blockId);
    if (found) return found;
  }
  return null;
}

/**
 * The nodes to splice in next to `blockId`, or an error for the model.
 * A list of the right kind aimed at a list item is unwrapped into its items.
 */
export function fitToTarget(
  doc: unknown, blockId: string, nodes: unknown[]
): { nodes: unknown[] } | { error: string } {
  const parent = parentTypeOf(doc as Json, blockId);
  const item = parent ? LIST_ITEM[parent] : undefined;
  if (!item) return { nodes };
  const flat = (nodes as Json[]).flatMap((n) =>
    n.type && LIST_ITEM[n.type] === item ? n.content ?? [] : [n]);
  if (flat.every((n) => n.type === item)) return { nodes: flat };
  return {
    error: "invalid_position: that block is an item inside a list, which can only hold list items. " +
      "Use the block_id of the whole list instead, or write the content as items of the same list kind.",
  };
}
