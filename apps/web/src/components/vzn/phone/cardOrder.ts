/** A card on the phone's home. A held one stays after its request closes, until it is dismissed. */
export interface CardSlot {
  readonly key: string;
  readonly held: boolean;
}

/**
 * Keeps every card where it is and adds new ones at the bottom, so none slides under a finger.
 * Returns the same list when nothing changed.
 */
export function nextCardOrder(
  order: ReadonlyArray<CardSlot>,
  waiting: ReadonlyArray<{ readonly key: string; readonly approval: boolean }>,
): ReadonlyArray<CardSlot> {
  const byKey = new Map(waiting.map((card) => [card.key, card]));
  const known = new Set(order.map((slot) => slot.key));
  const next = [
    ...order
      .filter((slot) => slot.held || byKey.has(slot.key))
      .map((slot) =>
        !slot.held && byKey.get(slot.key)?.approval === true ? { ...slot, held: true } : slot,
      ),
    ...waiting
      .filter((card) => !known.has(card.key))
      .map((card) => ({ key: card.key, held: card.approval })),
  ];
  return next.length === order.length && next.every((slot, index) => slot === order[index])
    ? order
    : next;
}
