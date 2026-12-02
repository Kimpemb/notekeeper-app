// src/features/sharing/lib/shareMarker.test.ts

import { describe, it, expect } from "vitest";
import {
  decodeMarker,
  encodeMarker,
  markerKey,
  markerTooltip,
  sourceIdFromKey,
} from "@/features/sharing/lib/shareMarker";

describe("shareMarker", () => {
  it("builds and reads back the key", () => {
    expect(markerKey("abc")).toBe("share_marker:abc");
    expect(sourceIdFromKey("share_marker:abc")).toBe("abc");
    expect(sourceIdFromKey("share_marker:")).toBeNull();
    expect(sourceIdFromKey("published_container_id")).toBeNull();
  });
  it("encodes and decodes the people count", () => {
    expect(encodeMarker(3)).toBe("3");
    expect(encodeMarker(-2)).toBe("0");
    expect(decodeMarker("3")).toBe(3);
    expect(decodeMarker("junk")).toBe(0);
    expect(decodeMarker("-4")).toBe(0);
  });
  it("words the tooltip", () => {
    expect(markerTooltip(0)).toBe("Shared");
    expect(markerTooltip(1)).toBe("Shared with 1 person");
    expect(markerTooltip(4)).toBe("Shared with 4 people");
  });
});
