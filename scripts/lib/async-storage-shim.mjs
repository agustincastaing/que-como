// AsyncStorage for scripts: an in-memory map, gone when the process ends.
const store = new Map();
export default {
  getItem: async (k) => store.get(k) ?? null,
  setItem: async (k, v) => void store.set(k, v),
  removeItem: async (k) => void store.delete(k),
  multiRemove: async (ks) => ks.forEach((k) => store.delete(k)),
  getAllKeys: async () => [...store.keys()],
  multiGet: async (ks) => ks.map((k) => [k, store.get(k) ?? null]),
  multiSet: async (kvs) => kvs.forEach(([k, v]) => store.set(k, v)),
};
