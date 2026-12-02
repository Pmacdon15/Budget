/** A stand-in for `cookies()`: one jar per test, emptied in the setup file. */
const store = new Map<string, string>();

export const cookieJar = {
  get: (name: string) =>
    store.has(name) ? { name, value: store.get(name) as string } : undefined,
  has: (name: string) => store.has(name),
  set: (name: string, value: string) => {
    store.set(name, value);
  },
  delete: (name: string) => {
    store.delete(name);
  },
  clear: () => store.clear(),
};
