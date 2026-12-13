// src/features/editor/components/Editor/taskListSort.ts
//
// The task list node (CheckList) and the command behind the "Sort" pill.
//
// Each list cycles through three states:
//   original -> uncheckedFirst -> checkedFirst -> original
//
// The list remembers where its items started so the last step can really put
// them back:  data-original-order[j] is the original position of the item that
// currently sits at position j (always a permutation of 0..n-1).
//
// The command keeps the caret in the same item and at the same offset. It used
// to replace the list wholesale and let ProseMirror map the selection, which
// pushed the caret out of the list, so the Sort pill vanished after one click.

import { Extension } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import TaskList from "@tiptap/extension-task-list";

export type TaskListSortState = "original" | "uncheckedFirst" | "checkedFirst";

/** Reads a stored `data-sort-state` value, falling back to "original". */
export function readTaskListSortState(value: unknown): TaskListSortState {
  return value === "uncheckedFirst" || value === "checkedFirst" ? value : "original";
}

export function nextTaskListSortState(current: TaskListSortState): TaskListSortState {
  if (current === "original") return "uncheckedFirst";
  if (current === "uncheckedFirst") return "checkedFirst";
  return "original";
}

// Task list (checklist / to-do)
export const CheckList = TaskList.extend({
  addAttributes() {
    return {
      ...(this.parent?.() ?? {}),
      "data-sort-state": {
        default: "original",
        parseHTML: (element) => element.getAttribute("data-sort-state") || "original",
        renderHTML: (attributes) => {
          if (!attributes["data-sort-state"] || attributes["data-sort-state"] === "original") {
            return {};
          }
          return { "data-sort-state": attributes["data-sort-state"] };
        },
      },
      "data-original-order": {
        default: null,
        parseHTML: (element) => {
          const val = element.getAttribute("data-original-order");
          return val ? JSON.parse(val) : null;
        },
        renderHTML: (attributes) => {
          if (!attributes["data-original-order"]) return {};
          return { "data-original-order": JSON.stringify(attributes["data-original-order"]) };
        },
      },
    };
  },
});

function isPermutation(value: unknown, n: number): value is number[] {
  if (!Array.isArray(value) || value.length !== n) return false;
  const seen = new Set<number>();
  for (const x of value) {
    if (!Number.isInteger(x) || x < 0 || x >= n || seen.has(x)) return false;
    seen.add(x);
  }
  return true;
}

// Task list sort
export const TaskListSortExtension = Extension.create({
  name: "taskListSort",

  addCommands() {
    return {
      sortTaskList:
        () =>
        ({ state, dispatch }) => {
          const { $from } = state.selection;

          // The innermost task list around the caret.
          let listDepth = -1;
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === "taskList") { listDepth = d; break; }
          }
          if (listDepth === -1) return false;

          const list    = $from.node(listDepth);
          const listPos = $from.before(listDepth);
          const n       = list.childCount;
          if (n < 2) return false;

          const current  = readTaskListSortState(list.attrs["data-sort-state"]);
          const next     = nextTaskListSortState(current);
          const snapshot = list.attrs["data-original-order"];

          // orig[j] = original position of the item now at position j. A missing
          // or stale snapshot (items added or removed since) means the current
          // order is treated as the original.
          const orig: number[] =
            current !== "original" && isPermutation(snapshot, n)
              ? snapshot
              : Array.from({ length: n }, (_, j) => j);

          const isChecked = (j: number) => (list.child(j).attrs.checked ? 1 : 0);

          // order[k] = current position of the item that ends up at position k.
          const order = Array.from({ length: n }, (_, j) => j).sort((a, b) => {
            if (next !== "original") {
              const ca = isChecked(a);
              const cb = isChecked(b);
              if (ca !== cb) return next === "uncheckedFirst" ? ca - cb : cb - ca;
            }
            return orig[a] - orig[b];
          });

          const changed = order.some((j, k) => j !== k);
          const newAttrs = {
            ...list.attrs,
            "data-sort-state": next,
            "data-original-order": next === "original" ? null : order.map((j) => orig[j]),
          };

          if (!dispatch) return true;

          const tr = state.tr;

          if (!changed) {
            // Already in that order: only the state advances, so the cycle never
            // gets stuck on a list that happens to be sorted.
            tr.setNodeMarkup(listPos, undefined, newAttrs);
            dispatch(tr);
            return true;
          }

          const newList = list.type.create(newAttrs, order.map((j) => list.child(j)), list.marks);
          tr.replaceWith(listPos, listPos + list.nodeSize, newList);

          // Keep the selection on the same item and offset. Items move whole and
          // the list keeps its size, so positions outside the list are unchanged.
          const sel = state.selection;
          if (sel instanceof TextSelection) {
            const contentStart = listPos + 1;
            const oldStarts: number[] = [];
            let p = contentStart;
            list.forEach((child) => { oldStarts.push(p); p += child.nodeSize; });
            const contentEnd = p;

            const newStarts: number[] = new Array(n);
            let q = contentStart;
            order.forEach((j) => { newStarts[j] = q; q += list.child(j).nodeSize; });

            const mapPos = (pos: number) => {
              if (pos < contentStart || pos >= contentEnd) return pos;
              let j = 0;
              while (j + 1 < n && oldStarts[j + 1] <= pos) j++;
              return newStarts[j] + (pos - oldStarts[j]);
            };

            tr.setSelection(TextSelection.create(tr.doc, mapPos(sel.anchor), mapPos(sel.head)));
          }

          dispatch(tr);
          return true;
        },
    };
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    taskListSort: {
      sortTaskList: () => ReturnType;
    };
  }
}
