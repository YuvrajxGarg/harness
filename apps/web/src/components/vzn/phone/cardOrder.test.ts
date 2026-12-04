import { describe, expect, it } from "vite-plus/test";

import { nextCardOrder } from "./cardOrder";

const approval = (key: string) => ({ key, approval: true });
const question = (key: string) => ({ key, approval: false });
const keys = (order: ReturnType<typeof nextCardOrder>) => order.map((slot) => slot.key);

describe("nextCardOrder", () => {
  it("adds a new card at the bottom, however the waiting chats are sorted", () => {
    const first = nextCardOrder([], [approval("a"), question("b")]);
    const second = nextCardOrder(first, [approval("new"), question("b"), approval("a")]);
    expect(keys(second)).toEqual(["a", "b", "new"]);
    expect(nextCardOrder(second, [question("b"), approval("a"), approval("new")])).toBe(second);
  });

  it("keeps an approval after it closes, and drops a question", () => {
    const order = nextCardOrder([], [approval("a"), question("b")]);
    expect(keys(nextCardOrder(order, []))).toEqual(["a"]);
  });

  it("keeps a chat's card once it asks for approval", () => {
    const order = nextCardOrder(nextCardOrder([], [question("a")]), [approval("a")]);
    expect(keys(nextCardOrder(order, []))).toEqual(["a"]);
  });
});
