type Keys = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'
>;

const isApple = () => /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? '');

/** On a Mac, Ctrl+K deletes to the end of the line in a text field, so there only Cmd+K counts. */
export const isPaletteShortcut = (
  { key, metaKey, ctrlKey, altKey, shiftKey, isComposing }: Keys,
  isMac = isApple()
) =>
  key.toLowerCase() === 'k' &&
  (isMac ? metaKey && !ctrlKey : ctrlKey && !metaKey) &&
  !altKey &&
  !shiftKey &&
  !isComposing;
