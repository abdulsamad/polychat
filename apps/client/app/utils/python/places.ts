interface Place {
  isIn: boolean;
  isCompare?: boolean;
}

/**
 * The waiting replies that may take a place now, in the order they asked. Compare has one at a
 * time, so that its answers never slow each other's Python down while they are timed. Chats behind
 * a Compare reply that has to wait for that pass it.
 */
export const getAdmitted = <P extends Place>(places: Iterable<P>, maxPlaces: number): P[] => {
  const all = [...places];
  const held: P[] = all.filter(({ isIn }) => isIn);
  const admitted: P[] = [];
  for (const place of all) {
    if (held.length >= maxPlaces) break;
    if (place.isIn || (place.isCompare && held.some(({ isCompare }) => isCompare))) continue;
    held.push(place);
    admitted.push(place);
  }
  return admitted;
};
