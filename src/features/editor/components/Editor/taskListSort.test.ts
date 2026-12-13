// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskItem from "@tiptap/extension-task-item";
import { CheckList, TaskListSortExtension } from "./taskListSort";

type Item = [string, boolean];
function mk(items: Item[], opts: { nested?: boolean } = {}) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const taskItem = (t: string, c: boolean, extra: JSONContent[] = []): JSONContent => ({ type: "taskItem", attrs: { checked: c }, content: [{ type: "paragraph", content: [{ type: "text", text: t }] }, ...extra] });
  const list: JSONContent = { type: "taskList", content: items.map(([t, c], i) => taskItem(t, c, opts.nested && i === 0 ? [{ type: "taskList", content: [taskItem("n1", false), taskItem("n2", true)] }] : [])) };
  return new Editor({
    element: el,
    extensions: [StarterKit, CheckList, TaskItem.configure({ nested: true }), TaskListSortExtension],
    content: { type: "doc", content: [list, { type: "paragraph", content: [{ type: "text", text: "after" }] }] },
  });
}
const order = (e: Editor) => { const out: string[] = []; e.state.doc.firstChild!.forEach((c) => out.push((c.attrs.checked ? "x" : "o") + c.firstChild!.textContent)); return out.join(" "); };
const stateOf = (e: Editor) => e.state.doc.firstChild!.attrs["data-sort-state"];
const click = (e: Editor) => e.commands.sortTaskList();
const caret = (e: Editor) => { const { $from } = e.state.selection; return { inList: $from.node(1).type.name === "taskList", text: $from.parent.textContent, offset: $from.parentOffset }; };
const placeIn = (e: Editor, text: string, offset = 0) => {
  let found = -1;
  e.state.doc.descendants((n, pos) => { if (found < 0 && n.isTextblock && n.textContent === text) { found = pos + 1 + offset; return false; } });
  e.commands.setTextSelection(found);
};

describe("sortTaskList", () => {
  it("cycles original -> unchecked first -> checked first -> original and really restores the order", () => {
    const e = mk([["A", true], ["B", false], ["C", true], ["D", false]]);
    placeIn(e, "A");
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) { click(e); seen.push(`${stateOf(e)}: ${order(e)}`); }
    expect(seen).toEqual([
      "uncheckedFirst: oB oD xA xC",
      "checkedFirst: xA xC oB oD",
      "original: xA oB xC oD",
      "uncheckedFirst: oB oD xA xC",
    ]);
    expect(e.state.doc.firstChild!.attrs["data-original-order"]).toEqual([1, 3, 0, 2]);
  });

  it("keeps the caret in the same item and offset, so it stays inside the list", () => {
    const e = mk([["A", true], ["Bee", false], ["C", true], ["D", false]]);
    placeIn(e, "Bee", 2);
    for (let i = 0; i < 4; i++) {
      click(e);
      expect(caret(e)).toEqual({ inList: true, text: "Bee", offset: 2 });
    }
  });

  it("keeps a range selection inside the same items", () => {
    const e = mk([["A", true], ["B", false], ["C", true]]);
    placeIn(e, "A");
    const from = e.state.selection.from;
    e.commands.setTextSelection({ from, to: from + 1 });
    click(e);
    const { from: f, to: t } = e.state.selection;
    expect(e.state.doc.textBetween(f, t)).toBe("A");
  });

  it("advances the state even when the list is already in that order", () => {
    const e = mk([["A", false], ["B", false], ["C", true]]);
    placeIn(e, "A");
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) { expect(click(e)).toBe(true); seen.push(`${stateOf(e)}: ${order(e)}`); }
    expect(seen).toEqual([
      "uncheckedFirst: oA oB xC",
      "checkedFirst: xC oA oB",
      "original: oA oB xC",
      "uncheckedFirst: oA oB xC",
    ]);
  });

  it("sorts by original position after a box is ticked while sorted", () => {
    const e = mk([["A", false], ["B", false], ["C", true], ["D", false]]);
    placeIn(e, "A");
    click(e);                                   // uncheckedFirst: A B D C
    e.view.dispatch(e.state.tr.setNodeMarkup(1, undefined, { checked: true })); // tick the first item (A)
    click(e);                                   // checkedFirst
    expect(order(e)).toBe("xA xC oB oD");
    click(e);                                   // original, with A now ticked
    expect(order(e)).toBe("xA oB xC oD");
  });

  it("copes with items added while sorted (treats the current order as the original)", () => {
    const e = mk([["A", true], ["B", false], ["C", true]]);
    placeIn(e, "A");
    click(e);                                   // uncheckedFirst: B A C
    const list = e.state.doc.firstChild!;
    const extra = e.schema.nodes.taskItem.create({ checked: false }, e.schema.nodes.paragraph.create(null, e.schema.text("N")));
    e.view.dispatch(e.state.tr.insert(list.nodeSize - 1, extra));
    placeIn(e, "B");
    expect(() => { click(e); click(e); }).not.toThrow();   // checkedFirst, then original
    expect(stateOf(e)).toBe("original");
    expect(e.state.doc.firstChild!.childCount).toBe(4);
  });

  it("returns false outside a task list and for lists with fewer than two items", () => {
    const e = mk([["A", true], ["B", false]]);
    placeIn(e, "after");
    expect(click(e)).toBe(false);
    const one = mk([["A", true]]);
    placeIn(one, "A");
    expect(click(one)).toBe(false);
  });

  it("is a single undo step", () => {
    const e = mk([["A", true], ["B", false], ["C", true]]);
    placeIn(e, "A");
    click(e);
    expect(order(e)).toBe("oB xA xC");
    e.commands.undo();
    expect(order(e)).toBe("xA oB xC");
    expect(stateOf(e)).toBe("original");
  });

  it("sorts only the innermost list when the caret is in a nested list", () => {
    const e = mk([["A", false], ["B", false]], { nested: true });
    placeIn(e, "n1");
    click(e);
    const outer = e.state.doc.firstChild!;
    expect(outer.attrs["data-sort-state"]).toBe("original");
    const nested = outer.firstChild!.lastChild!;
    expect(nested.attrs["data-sort-state"]).toBe("uncheckedFirst");
    expect(caret(e).text).toBe("n1");
  });

  it("round-trips through HTML attributes", () => {
    const e = mk([["A", true], ["B", false], ["C", true]]);
    placeIn(e, "A");
    click(e);
    const html = e.getHTML();
    expect(html).toContain('data-sort-state="uncheckedFirst"');
    expect(html).toContain("data-original-order");
  });
});
