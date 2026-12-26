/*
 * The places of messages in a chat and of chats in the list, kept as numbers on their rows
 * (`db.ts`), so something added in between changes no other row.
 */

const STEP = 1024;
/** Closer than this, halving a gap soon runs out of digits. */
const MIN_GAP = 1e-6;

/**
 * A place for each of `ids`, given in the order shown. `known` has the places stored now: those that
 * still fit are kept.
 */
export const assignOrders = (ids: readonly string[], known: ReadonlyMap<string, number>) => {
  const orders = new Map<string, number>();
  let previous: number | undefined;
  let waiting: string[] = [];
  let isTight = false;

  const place = (next?: number) => {
    if (!waiting.length) return;
    const from = previous ?? (next === undefined ? 0 : next - STEP * (waiting.length + 1));
    const step = next === undefined ? STEP : (next - from) / (waiting.length + 1);
    if (step < MIN_GAP) isTight = true;
    waiting.forEach((id, index) => orders.set(id, from + step * (index + 1)));
    previous = from + step * waiting.length;
    waiting = [];
  };

  for (const id of ids) {
    const order = known.get(id);
    if (order === undefined || (previous !== undefined && order <= previous)) {
      waiting.push(id);
      continue;
    }
    place(order);
    previous = order;
    orders.set(id, order);
  }
  place();
  return isTight ? new Map(ids.map((id, index) => [id, (index + 1) * STEP])) : orders;
};

/**
 * `ids` with those of `known` that it lacks, each after the one it follows now: messages another tab
 * added, which this one doesn't show, keep their places.
 */
export const withOthers = (ids: readonly string[], known: ReadonlyMap<string, number>) => {
  const isShown = new Set(ids);
  const others = [...known].filter(([id]) => !isShown.has(id)).sort(([, a], [, b]) => b - a);
  const all = [...ids];
  for (const [other, order] of others) {
    const before = all.findLastIndex((id) => (known.get(id) ?? Infinity) <= order);
    all.splice(before + 1, 0, other);
  }
  return all;
};

interface Listed {
  id: string;
  metadata: { timestamp: number };
}

/**
 * `known`, from the largest down, for the chats of `ids` it has. When they come in another order, they
 * take each other's places.
 */
export const moveListed = (ids: readonly string[], known: ReadonlyMap<string, number>) => {
  const listed = ids.filter((id) => known.has(id));
  const isListed = new Set(listed);
  const before = [...known].filter(([id]) => isListed.has(id));
  if (listed.every((id, index) => id === before[index][0])) return new Map(before);
  let previous = Infinity;
  return new Map(
    listed.map((id, index) => {
      // Two in the same place would come out in the order of their ids.
      previous = Math.min(before[index][1], previous - 1);
      return [id, previous];
    })
  );
};

/**
 * `listedAt` of the chats of a list that `known` lacks. The list goes from the largest down. Those put
 * first count down from `now`; one put further back gets its own time where that fits.
 */
export const assignListedAt = (
  chats: readonly Listed[],
  known: ReadonlyMap<string, number>,
  now: number
) => {
  const added = new Map<string, number>();
  const firstKnown = chats.findIndex(({ id }) => known.has(id));
  /** The place of the next known chat after each one. */
  const below: Array<number | undefined> = [];
  for (let index = chats.length - 1; index >= 0; index -= 1) {
    below[index] = known.get(chats[index + 1]?.id) ?? below[index + 1];
  }
  let previous = Infinity;
  chats.forEach(({ id, metadata: { timestamp } }, index) => {
    const next = below[index];
    let place = known.get(id);
    if (place === undefined) {
      if (index < firstKnown) place = Math.max(now, next! + firstKnown) - index;
      else {
        place = Math.min(timestamp, previous - 1);
        if (next !== undefined && place <= next) place = (previous + next) / 2;
      }
      added.set(id, place);
    }
    previous = place;
  });
  return added;
};
