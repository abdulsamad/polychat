type Keys = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'
>;

const isApple = () => /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? '');

/** By its place where the layout has no Latin letters, as in Russian. */
const isK = (key: string, code: string) =>
  key.toLowerCase() === 'k' || (code === 'KeyK' && !/^[\x20-\x7e]$/.test(key));

/** On a Mac, Ctrl+K deletes to the end of the line in a text field, so there only Cmd+K counts. */
export const isPaletteShortcut = (
  { key, code, metaKey, ctrlKey, altKey, shiftKey, isComposing }: Keys,
  isMac = isApple()
) =>
  isK(key, code) &&
  (isMac ? metaKey && !ctrlKey : ctrlKey && !metaKey) &&
  !altKey &&
  !shiftKey &&
  !isComposing;

/** The shortcut as this device's keyboard has it. */
export const getPaletteShortcut = () => (isApple() ? 'Cmd+K' : 'Ctrl+K');
