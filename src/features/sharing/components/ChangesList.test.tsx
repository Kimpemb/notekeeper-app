// src/features/sharing/components/ChangesList.test.tsx
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { ChangesList } from "@/features/sharing/components/ChangesList";
import { NO_BASE_LINE, type ChangeRow } from "@/features/sharing/lib/changesList";

const strip = (s: string) => s.replace(/<!-- -->/g, "");
const row = (over: Partial<ChangeRow>): ChangeRow => ({
  key: "a", title: "Idemora patches", kind: "existing", headline: "Source changed", details: ["3 blocks changed in the source"],
  tone: "source", overwritesCopyEdits: false, needsReview: false, blockLines: ["New in source: \u201Cx\u201D"], selectable: true, ...over,
});

describe("ChangesList", () => {
  it("shows a tick box, the title, a status chip and a collapsed snippet toggle", () => {
    const html = strip(renderToString(<ChangesList rows={[row({})]} selected={new Set()} onToggle={() => {}} />));
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("Idemora patches");
    expect(html).toContain("Source changed");
    expect(html).toContain("Show changes (1)");
    expect(html).toContain("3 blocks changed in the source");
  });
  it("leaves the repeated no-base line out of each row", () => {
    const html = strip(renderToString(<ChangesList rows={[row({ details: [NO_BASE_LINE, "1 block changed on both sides"] })]} onToggle={() => {}} />));
    expect(html).not.toContain(NO_BASE_LINE);
    expect(html).toContain("1 block changed on both sides");
  });
  it("offers the version choice only for a ticked note that needs review", () => {
    const r = row({ needsReview: true, tone: "review", headline: "Needs review" });
    const off = strip(renderToString(<ChangesList rows={[r]} selected={new Set()} onToggle={() => {}} onTake={() => {}} />));
    const on = strip(renderToString(<ChangesList rows={[r]} selected={new Set(["a"])} onToggle={() => {}} onTake={() => {}} />));
    expect(off).not.toContain("Take the source");
    expect(on).toContain("Take the source\u2019s version");
    expect(on).toContain("Keep the copy\u2019s version");
  });
  it("a note that cannot be picked has no tick box and warns about overwriting", () => {
    const html = strip(renderToString(<ChangesList rows={[row({ selectable: false, overwritesCopyEdits: true })]} onToggle={() => {}} />));
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain("Publish all would overwrite the edits in the copy.");
  });
  it("shows the read-only line when there is no toggle, and nothing for no rows", () => {
    expect(strip(renderToString(<ChangesList rows={[row({})]} />))).toContain("Nothing is changed");
    expect(renderToString(<ChangesList rows={[]} />)).toBe("");
  });
});
