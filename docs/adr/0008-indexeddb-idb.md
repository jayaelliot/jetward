# 0008: IndexedDB layer: idb
Status: Accepted

## Decision
**`idb`** (~1.5 kB gzip) for the offline store, plus `navigator.storage.persist()`. IndexedDB is a rebuildable cache of server state and the outbox, never the only copy of anything except queued edits.

## Consequences
Small and typed. We write our own store schema and migrations.

## Alternatives
Dexie (healthy, about 20 times larger); idb-keyval (only for tiny settings).
