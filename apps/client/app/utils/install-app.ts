/** Chromium's event, which the DOM types lack. Other browsers never send it. */
export interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

const setOffer = (next: InstallPromptEvent | null) => {
  offer = next;
  listeners.forEach((listener) => listener());
};

/**
 * Keeps the browser's offer to install the app. It can come before anything is on the page, and only
 * once. The browser's own ways to install stay, so its default isn't prevented.
 */
export const watchInstallOffer = (target: EventTarget = window) => {
  target.addEventListener('beforeinstallprompt', (event) => setOffer(event as InstallPromptEvent));
  target.addEventListener('appinstalled', () => setOffer(null));
};

export const subscribeToInstallOffer = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const canInstallApp = () => offer !== null;

/** Opens the browser's install dialog, which needs a press. An offer works once. */
export const installApp = async () => {
  const current = offer;
  if (!current) return;
  setOffer(null);
  try {
    await current.prompt();
  } catch (error) {
    console.warn('The install dialog did not open', error);
  }
};
