/**
 * What the phone's back button (or gesture) closes, topmost last. While anything is open, one
 * CloseWatcher takes the next back press, so it closes the top layer instead of leaving the page.
 *
 * One watcher for the whole stack, never one per layer: browsers group watchers made without a tap
 * (a long press, a dialog opened by back itself), and a single press would then close two layers.
 * Nothing is added to the browser history. Browsers without CloseWatcher keep their usual back.
 */

/**
 * On something inside a dialog that ends at Escape by itself, such as an open chart tip. The
 * dialog's `onEscapeKeyDown` looks for it around the focus and stays open.
 */
export const OWN_ESCAPE_ATTRIBUTE = 'data-own-escape';

interface Watcher {
  onclose: (() => void) | null;
  destroy: () => void;
}

type WatcherConstructor = new () => Watcher;

interface Layer {
  dismiss: () => void;
  isPage: boolean;
}

const layers: Layer[] = [];
let watcher: Watcher | null = null;

const syncWatcher = () => {
  if (!layers.length) {
    watcher?.destroy();
    watcher = null;
    return;
  }

  const CloseWatcher = (globalThis as { CloseWatcher?: WatcherConstructor }).CloseWatcher;
  if (watcher || !CloseWatcher) return;

  const next = new CloseWatcher();
  next.onclose = () => {
    // A watcher works once. Layers that stay open (a cancelled crop, a "Discard?" question) or
    // sit below need another for the next press.
    watcher = null;
    try {
      layers.at(-1)?.dismiss();
    } finally {
      syncWatcher();
    }
  };
  watcher = next;
};

/**
 * Puts a layer on top of the stack. Returns the function that takes it off. A page layer is part of
 * the page itself and can open by itself under a dialog or menu, so it goes below those.
 */
export const addBackLayer = (dismiss: () => void, isPage = false) => {
  const layer: Layer = { dismiss, isPage };
  const firstOverlay = layers.findIndex((other) => !other.isPage);
  if (isPage && firstOverlay !== -1) layers.splice(firstOverlay, 0, layer);
  else layers.push(layer);
  syncWatcher();

  return () => {
    const index = layers.indexOf(layer);
    if (index === -1) return;
    layers.splice(index, 1);
    syncWatcher();
  };
};
