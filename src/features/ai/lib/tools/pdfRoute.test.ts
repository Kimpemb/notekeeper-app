import { describe, it, expect } from "vitest";
import { pdfTarget } from "./pdfRoute";
import { searchPages } from "@/features/importer/lib/pdfSearch";

const forouzan = { id: "f", title: "Data Communicatons And Networking - BEHROUZ A. FOROUZAN" };
const other = { id: "o", title: "Operating System Concepts - Silberschatz" };
const pdfs = [forouzan, other];

describe("pdfTarget", () => {
  it("finds a book named loosely, despite the title's typo", () => {
    for (const q of ["what is on page 50 of data communications  by forouzan", "what is on page 50 of computer networks by forouzan"]) {
      expect(pdfTarget(q, pdfs, null)).toEqual({ candidates: [forouzan], page: 50 });
    }
  });
  it("treats 'this note' as the open PDF", () => {
    expect(pdfTarget("what is on the first page of this note", pdfs, other)?.candidates).toEqual([other]);
  });
  it("keeps the earlier book for a follow-up", () => {
    expect(pdfTarget("and page 51?", pdfs, null, ["page 50 of forouzan data communications book"]))
      .toEqual({ candidates: [forouzan], page: 51 });
  });
  it("understands a bare page follow-up", () => {
    expect(pdfTarget("and 51?", pdfs, other, ["page 50 of data communications by forouzan"]))
      .toEqual({ candidates: [forouzan], page: 51 });
    expect(pdfTarget("and 51?", pdfs, null, ["what did I write yesterday"])).toBeNull();
  });
  it("leaves ordinary questions alone", () => {
    expect(pdfTarget("explain data communications and networking", pdfs, null)).toBeNull();
    expect(pdfTarget("what did I write yesterday", pdfs, other)).toBeNull();
  });
});

describe("searchPages", () => {
  it("ranks the page about the topic first", () => {
    const pages = [{ page: 1, text: "network basics" }, { page: 2, text: "checksum and checksum errors in a network" }];
    expect(searchPages(pages, "checksum network")[0].page).toBe(2);
  });
});
