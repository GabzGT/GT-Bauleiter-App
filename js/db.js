/* Lokale Datenhaltung (IndexedDB) – alles bleibt auf dem Gerät. */
const DB = (() => {
  const NAME = 'bauleiter-app';
  const VERSION = 1;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('kv');
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('files'); // key = projectId, value = ArrayBuffer (Original-BOM)
        db.createObjectStore('items', { keyPath: 'id' }).createIndex('projectId', 'projectId');
        db.createObjectStore('deliveries', { keyPath: 'id' }).createIndex('projectId', 'projectId');
        db.createObjectStore('photos').createIndex('projectId', 'projectId'); // key = deliveryId
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function p(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function tx(stores, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      let result;
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Abbruch'));
      result = fn(t);
    });
  }

  return {
    async get(store, key) { const db = await open(); return p(db.transaction(store).objectStore(store).get(key)); },
    async all(store) { const db = await open(); return p(db.transaction(store).objectStore(store).getAll()); },
    async byProject(store, projectId) {
      const db = await open();
      return p(db.transaction(store).objectStore(store).index('projectId').getAll(projectId));
    },
    put(store, value, key) { return tx([store], 'readwrite', t => { t.objectStore(store).put(value, key); }); },
    del(store, key) { return tx([store], 'readwrite', t => { t.objectStore(store).delete(key); }); },
    putMany(store, values) { return tx([store], 'readwrite', t => { const s = t.objectStore(store); values.forEach(v => s.put(v)); }); },
    async deleteProject(projectId) {
      const [items, deliveries] = await Promise.all([this.byProject('items', projectId), this.byProject('deliveries', projectId)]);
      return tx(['projects', 'files', 'items', 'deliveries', 'photos'], 'readwrite', t => {
        t.objectStore('projects').delete(projectId);
        t.objectStore('files').delete(projectId);
        items.forEach(i => t.objectStore('items').delete(i.id));
        deliveries.forEach(d => { t.objectStore('deliveries').delete(d.id); t.objectStore('photos').delete(d.id); });
      });
    },
  };
})();
