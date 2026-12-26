import { getDeviceStorage } from '@/utils/storage-keys';

const askedKey = 'asked-to-keep-storage';

/**
 * Asks the browser not to clear PolyChat's data when space runs low. Only ever after a press, since
 * Firefox asks the person.
 */
export const keepStorage = () => {
  void navigator.storage?.persist?.().catch(() => undefined);
};

/** The same with the first message sent, and never again: a question answered with no stays so. */
export const keepStorageOnce = () => {
  try {
    if (getDeviceStorage().getItem(askedKey)) return;
    getDeviceStorage().setItem(askedKey, 'true');
  } catch {
    // Not known whether it was asked before, so it isn't asked on every message.
    return;
  }
  keepStorage();
};
