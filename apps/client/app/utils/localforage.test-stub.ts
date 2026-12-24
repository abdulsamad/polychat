// An in-memory localforage for node tests, swapped in with esbuild's
// `--alias:localforage=./apps/client/app/utils/localforage.test-stub.ts`.
export const stubStores = new Map<string, Map<string, unknown>>();

const createInstance = ({ name, storeName }: { name?: string; storeName?: string }) => {
  const id = `${name}/${storeName}`;
  const store = stubStores.get(id) ?? new Map<string, unknown>();
  stubStores.set(id, store);
  return {
    getItem: async <T>(key: string) =>
      store.has(key) ? (structuredClone(store.get(key)) as T) : null,
    setItem: async <T>(key: string, value: T) => {
      store.set(key, structuredClone(value));
      return value;
    },
    keys: async () => [...store.keys()],
    removeItem: async (key: string) => {
      store.delete(key);
    },
  };
};

export default { createInstance };
