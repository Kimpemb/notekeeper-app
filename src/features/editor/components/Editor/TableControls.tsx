// src/features/editor/components/Editor/TableControls.tsx
//
// Table controls that sit where you are working, so nothing depends on being at
// the top of a long table:
//   - row and column handles for the hovered cell (or the cell with the cursor);
//     the column handle stays pinned to the top of the view
//   - "+" strips on the right and bottom edges to append a column or row
//   - right-click menu (Shift+right-click, or right-click with text selected,
//     gives the normal system menu)

import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { Selection, TextSelection } from "@tiptap/pm/state";

interface Box { top: number; left: number; width: number; height: number }
interface Geometry { row: Box | null; col: Box | null; addCol: Box | null; addRow: Box | null }
type MenuKind = "row" | "column" | "all";
// `cell` is fixed when the menu opens; null means "act on the selected cells".
interface Menu { x: number; y: number; kind: MenuKind; cell: HTMLTableCellElement | null }

const HANDLE = 14;
const STRIP = 16;

function scrollParent(el: HTMLElement): HTMLElement {
  let node = el.parentElement;
  while (node) {
    const overflow = window.getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
    node = node.parentElement;
  }
  return document.documentElement;
}

function measure(cell: HTMLTableCellElement): Geometry | null {
  const table = cell.closest("table");
  const row = cell.parentElement;
  if (!table || !row) return null;

  const view = scrollParent(table).getBoundingClientRect();
  const t = table.getBoundingClientRect();
  const w = (table.closest(".tableWrapper") ?? table).getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const c = cell.getBoundingClientRect();

  const top = Math.max(t.top, view.top);
  const bottom = Math.min(t.bottom, view.bottom);
  if (bottom - top < HANDLE) return null;

  // Wide tables scroll sideways inside the wrapper.
  const left = Math.max(t.left, w.left);
  const right = Math.min(t.right, w.right);
  const colX = c.left + c.width / 2;
  const rowY = r.top + r.height / 2;

  return {
    row: rowY > view.top && rowY < view.bottom
      ? { top: rowY - 14, left: left - HANDLE / 2, width: HANDLE, height: 28 }
      : null,
    col: colX > left && colX < right
      ? { top: Math.max(t.top - HANDLE / 2, view.top + 2), left: colX - 14, width: 28, height: HANDLE }
      : null,
    addCol: { top, left: right + 4, width: STRIP, height: bottom - top },
    addRow: t.bottom + STRIP < view.bottom && t.bottom > view.top
      ? { top: t.bottom + 3, left, width: right - left, height: STRIP }
      : null,
  };
}

export function TableControls({ editor }: { editor: Editor }) {
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const hovered = useRef<HTMLTableCellElement | null>(null);
  const target = useRef<HTMLTableCellElement | null>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const frame = useRef<number | null>(null);

  const cursorCell = useCallback((): HTMLTableCellElement | null => {
    if (!editor.isFocused) return null;
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      const name = $from.node(d).type.name;
      if (name === "tableCell" || name === "tableHeader") {
        return editor.view.nodeDOM($from.before(d)) as HTMLTableCellElement | null;
      }
    }
    return null;
  }, [editor]);

  const refresh = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (editor.isDestroyed || !editor.isEditable) { setGeometry(null); return; }
      if (hovered.current && !hovered.current.isConnected) hovered.current = null;
      const cell = hovered.current ?? cursorCell();
      target.current = cell;
      setGeometry(cell ? measure(cell) : null);
    });
  }, [editor, cursorCell]);

  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;

    function onMouseMove(e: MouseEvent) {
      const el = e.target as HTMLElement;
      if (controlsRef.current?.contains(el)) return;
      const cell = el.closest?.("td, th") as HTMLTableCellElement | null;
      if (cell && dom.contains(cell)) {
        if (cell === hovered.current) return;
        hovered.current = cell;
      } else {
        const table = hovered.current?.closest("table");
        if (!table) return;
        const r = table.getBoundingClientRect();
        // Keep the controls while the pointer is on its way to them.
        const near = e.clientX > r.left - 24 && e.clientX < r.right + 32
          && e.clientY > r.top - 24 && e.clientY < r.bottom + 32;
        if (near) return;
        hovered.current = null;
      }
      refresh();
    }
    function onScroll() { setMenu(null); refresh(); }

    editor.on("transaction", refresh);
    editor.on("blur", refresh);
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", refresh);
    return () => {
      editor.off("transaction", refresh);
      editor.off("blur", refresh);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", refresh);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [editor, refresh]);

  // Right-click on a cell.
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;
    const cellOf = (e: MouseEvent) =>
      (e.target as HTMLElement).closest?.("td, th") as HTMLTableCellElement | null;

    // Stop a right-click from collapsing a multi-cell selection (needed for merge).
    function onMouseDown(e: MouseEvent) {
      if (e.button === 2 && cellOf(e)?.classList.contains("selectedCell")) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    function onContextMenu(e: MouseEvent) {
      const cell = cellOf(e);
      if (!cell || e.shiftKey || !editor.isEditable) return;
      const { selection } = editor.state;
      if (selection instanceof TextSelection && !selection.empty) return;
      e.preventDefault();
      hovered.current = cell;
      const onSelection = cell.classList.contains("selectedCell");
      setMenu({ x: e.clientX, y: e.clientY, kind: "all", cell: onSelection ? null : cell });
      refresh();
    }
    dom.addEventListener("mousedown", onMouseDown, true);
    dom.addEventListener("contextmenu", onContextMenu);
    return () => {
      dom.removeEventListener("mousedown", onMouseDown, true);
      dom.removeEventListener("contextmenu", onContextMenu);
    };
  }, [editor, refresh]);

  useEffect(() => {
    if (!menu) return;
    function onDown(e: MouseEvent) {
      if (!controlsRef.current?.contains(e.target as Node)) setMenu(null);
    }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setMenu(null); }
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [menu]);

  /** Put the cursor in `cell`, so the table command applies to it. */
  function selectCell(cell: HTMLTableCellElement | null) {
    if (!cell || !cell.isConnected) return;
    const pos = editor.view.posAtDOM(cell, 0);
    const near = Selection.near(editor.state.doc.resolve(pos), 1);
    editor.view.dispatch(editor.state.tr.setSelection(near));
  }

  function run(cell: HTMLTableCellElement | null, command: () => void) {
    selectCell(cell);
    command();
    editor.view.focus();
    setMenu(null);
  }

  function append(kind: "row" | "column") {
    const table = target.current?.closest("table");
    if (!table) return;
    const row = table.rows[kind === "row" ? table.rows.length - 1 : 0];
    const cell = row?.cells[row.cells.length - 1] ?? null;
    run(cell, () => {
      if (kind === "row") editor.commands.addRowAfter();
      else editor.commands.addColumnAfter();
    });
  }

  const c = editor.commands;
  const can = menu ? editor.can() : null;
  const rowItems = [
    { label: "Insert row above", run: () => c.addRowBefore() },
    { label: "Insert row below", run: () => c.addRowAfter() },
    { label: "Delete row", run: () => c.deleteRow() },
  ];
  const columnItems = [
    { label: "Insert column left", run: () => c.addColumnBefore() },
    { label: "Insert column right", run: () => c.addColumnAfter() },
    { label: "Delete column", run: () => c.deleteColumn() },
  ];
  const items = !menu ? []
    : menu.kind === "row" ? rowItems
    : menu.kind === "column" ? columnItems
    : [
        ...rowItems,
        ...columnItems,
        { label: "Merge cells", run: () => c.mergeCells(), disabled: !can?.mergeCells() },
        { label: "Split cell", run: () => c.splitCell(), disabled: !can?.splitCell() },
        { label: "Delete table", run: () => c.deleteTable(), danger: true },
      ];

  const handleClass = "fixed z-30 flex items-center justify-center rounded border border-idemora-border bg-idemora-bg-primary text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary shadow-sm cursor-pointer text-[10px] leading-none";

  function control(box: Box | null | undefined, title: string, label: string, onClick: (e: React.MouseEvent) => void) {
    if (!box) return null;
    return (
      <button
        type="button"
        title={title}
        aria-label={title}
        style={box}
        className={handleClass}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
      >
        {label}
      </button>
    );
  }

  const openMenu = (kind: MenuKind) => (e: React.MouseEvent) =>
    setMenu({ x: e.clientX, y: e.clientY, kind, cell: target.current });

  return (
    <div ref={controlsRef} onClick={(e) => e.stopPropagation()}>
      {control(geometry?.row, "Row options", "⋮", openMenu("row"))}
      {control(geometry?.col, "Column options", "⋯", openMenu("column"))}
      {control(geometry?.addCol, "Add column at the end", "+", () => append("column"))}
      {control(geometry?.addRow, "Add row at the end", "+", () => append("row"))}
      {menu && (
        <div
          className="fixed z-50 w-48 py-1 rounded-lg border border-idemora-border bg-idemora-bg-primary shadow-xl"
          style={{
            left: Math.max(8, Math.min(menu.x, window.innerWidth - 200)),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - items.length * 28 - 16)),
          }}
          onMouseDown={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={"disabled" in item && item.disabled}
              onClick={() => run(menu.cell, item.run)}
              className={`block w-full h-7 px-3 text-left text-xs hover:bg-idemora-bg-secondary disabled:opacity-40 disabled:pointer-events-none ${
                "danger" in item ? "text-red-500" : "text-idemora-text-normal"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
