import { describe, it, expect, beforeEach, vi } from "vitest";

// The write executors pull in the whole app (db, stores). The gate only calls them when a
// write is confirmed, which these tests never do.
vi.mock("./writeTools", () => ({}));

import { useConfirmationGate } from "./confirmationGate";

// The review modal's "decide later" memory must live in the store, not in a component:
// the chat embedded in the Thought Graph unmounts whenever you leave thought mode.
describe("confirmation gate: dismissed batches", () => {
  beforeEach(() => useConfirmationGate.getState().clearAll());

  it("remembers a dismissed batch", () => {
    useConfirmationGate.getState().dismissBatch("b1");
    expect(useConfirmationGate.getState().dismissedBatchIds.has("b1")).toBe(true);
    expect(useConfirmationGate.getState().dismissedBatchIds.has("b2")).toBe(false);
  });

  it("dismissing twice does not change the set", () => {
    useConfirmationGate.getState().dismissBatch("b1");
    const first = useConfirmationGate.getState().dismissedBatchIds;
    useConfirmationGate.getState().dismissBatch("b1");
    expect(useConfirmationGate.getState().dismissedBatchIds).toBe(first);
  });

  it("clearAll forgets dismissals along with the pending writes", () => {
    useConfirmationGate.getState().dismissBatch("b1");
    useConfirmationGate.getState().clearAll();
    expect(useConfirmationGate.getState().dismissedBatchIds.size).toBe(0);
  });
});
