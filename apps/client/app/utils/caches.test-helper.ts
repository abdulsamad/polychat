// Cache Storage for node tests, with what Chromium does: a deleted cache keeps its space while a page
// has it open, unless its entries were deleted too.
const origin = 'https://polychat.test';
export const stores = new Map<string, Map<string, Response>>();
let opened: Map<string, Response>[] = [];

const toUrl = (key: string | Request) =>
  new URL(typeof key === 'string' ? key : key.url, origin).href;

export const fakeCaches = {
  open: async (name: string) => {
    let store = stores.get(name);
    if (!store) {
      store = new Map();
      stores.set(name, store);
      opened.push(store);
    }
    const entries = store;
    return {
      match: async (key: string | Request) => entries.get(toUrl(key))?.clone(),
      put: async (key: string, response: Response) => void entries.set(toUrl(key), response),
      delete: async (key: string | Request) => entries.delete(toUrl(key)),
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
    };
  },
  delete: async (name: string) => stores.delete(name),
};

/** How many entries still take space. */
export const getCacheSize = () => opened.reduce((total, { size }) => total + size, 0);

export const resetCaches = () => {
  stores.clear();
  opened = [];
  Object.assign(globalThis, { caches: fakeCaches });
};
