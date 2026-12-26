import { describe, it, expect } from "vitest";
import { noteTarget, type TreeNote } from "./noteRoute";

const n = (id: string, title: string, parent_id: string | null = null): TreeNote => ({ id, title, parent_id });
const notes = [
  n("sem", "Sem-1"),
  n("hci", "Foundations of Human Computer Interaction", "sem"),
  n("mm", "Multimedia Technologies", "sem"),
  n("r1", "Lecture Resources", "hci"), n("r2", "Lecture Resources", "mm"),
  n("a", "Week 1 slides", "r1"), n("b", "Week 1 slides", "r2"),
  n("outline", "Course Outline", "hci"),
];
const ids = (q: string, current: string | null) => noteTarget(q, notes, current)?.matches.map((m) => m.id);

describe("noteTarget", () => {
  it("asks when several same-titled notes fit", () => {
    expect(ids("what's in my Lecture Resources note?", "sem")).toEqual(["r1", "r2"]);
    expect(ids("what's in my Lecture Resources note?", null)).toEqual(["r1", "r2"]);
  });
  it("understands a course named by initials or a word", () => {
    expect(ids("what are the lecture resources for HCI?", "sem")).toEqual(["r1"]);
    expect(ids("lecture resources for multimedia", null)).toEqual(["r2"]);
  });
  it("uses the open note to choose", () => {
    expect(ids("what's in lecture resources", "outline")).toEqual(["r1"]);
  });
  it("leaves ordinary questions alone", () => {
    expect(ids("explain human computer interaction", "sem")).toBeUndefined();
  });
});
