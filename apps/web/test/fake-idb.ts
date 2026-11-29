/**
 * In-memory stand-in for the `idb` wrapper the data layer uses (no IndexedDB in Node, and the
 * repo has no fake-indexeddb). Covers only the calls in src/data/*.ts. Values are cloned on the
 * way in and out like real IndexedDB, and every call yields to the event loop, so tests can
 * interleave a flush with an edit the way a real device does.
 *
 * Use with:
 *   vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));
 */
type Key = string | number;

const KEY_PATHS: Record<string, string | null> = {
  flights: "id",
  alerts: "id",
  meta: null,
  outbox: "id",
};

const tables = new Map<string, Map<Key, unknown>>();
let autoId = 0;

function table(name: string): Map<Key, unknown> {
  let t = tables.get(name);
  if (!t) {
    t = new Map();
    tables.set(name, t);
  }
  return t;
}

const tickOnce = () => new Promise<void>((r) => setTimeout(r, 0));
const sortedKeys = (t: Map<Key, unknown>) =>
  [...t.keys()].sort((a, b) =>
    typeof a === "number" && typeof b === "number" ? a - b : String(a) < String(b) ? -1 : 1,
  );

function store(name: string) {
  const t = table(name);
  const keyPath = KEY_PATHS[name] ?? null;
  const keyOf = (value: Record<string, unknown>, key?: Key): Key => {
    if (key !== undefined) return key;
    if (!keyPath) throw new Error(`${name}: out-of-line key required`);
    let k = value[keyPath] as Key | undefined;
    if (k == null && name === "outbox") {
      k = ++autoId;
      value[keyPath] = k;
    }
    if (k == null) throw new Error(`${name}: missing key`);
    return k;
  };
  return {
    async get(key: Key) {
      await tickOnce();
      const v = t.get(key);
      return v === undefined ? undefined : structuredClone(v);
    },
    async getAll(_query?: unknown, count?: number) {
      await tickOnce();
      const keys = sortedKeys(t);
      return (count ? keys.slice(0, count) : keys).map((k) => structuredClone(t.get(k)));
    },
    async getAllKeys() {
      await tickOnce();
      return sortedKeys(t);
    },
    async put(value: unknown, key?: Key) {
      await tickOnce();
      const v = structuredClone(value) as Record<string, unknown>;
      const k = keyOf(v, key);
      t.set(k, v);
      return k;
    },
    async add(value: unknown, key?: Key) {
      await tickOnce();
      const v = structuredClone(value) as Record<string, unknown>;
      const k = keyOf(v, key);
      if (t.has(k)) throw new Error(`${name}: key ${k} exists`);
      t.set(k, v);
      return k;
    },
    async delete(key: Key) {
      await tickOnce();
      t.delete(key);
    },
    async clear() {
      await tickOnce();
      t.clear();
    },
    async count() {
      await tickOnce();
      return t.size;
    },
  };
}

export const fakeDb = {
  transaction(_names: string[] | string, _mode?: string) {
    return { objectStore: store, done: tickOnce() };
  },
  get: (name: string, key: Key) => store(name).get(key),
  getAll: (name: string, q?: unknown, count?: number) => store(name).getAll(q, count),
  getAllKeys: (name: string) => store(name).getAllKeys(),
  put: (name: string, value: unknown, key?: Key) => store(name).put(value, key),
  add: (name: string, value: unknown, key?: Key) => store(name).add(value, key),
  delete: (name: string, key: Key) => store(name).delete(key),
  count: (name: string) => store(name).count(),
};

/** Wipes every store (call in beforeEach). */
export function resetFakeDb() {
  tables.clear();
  autoId = 0;
}

/** Synchronous peek at a store's rows, for assertions. */
export function rows<T = Record<string, unknown>>(name: string): T[] {
  const t = table(name);
  return sortedKeys(t).map((k) => structuredClone(t.get(k)) as T);
}

/** Replacement for src/data/db.ts. */
export function dbModule() {
  return {
    idb: async () => fakeDb,
    async getMeta<T>(key: string, fallback: T): Promise<T> {
      const v = await fakeDb.get("meta", key);
      return v === undefined ? fallback : (v as T);
    },
    async setMeta(key: string, value: unknown) {
      await fakeDb.put("meta", value, key);
    },
    async clearAll() {
      for (const n of Object.keys(KEY_PATHS)) await store(n).clear();
    },
  };
}
