/* BookTempo — conservation des données.
   PWA : IndexedDB (transactions atomiques).
   Artifact Claude : base privée de l'artifact si disponible, sinon IndexedDB, sinon mémoire (signalé). */
(function (root) {
  'use strict';
  const COLS = ['books', 'cycles', 'sessions', 'meta'];
  const emptyState = () => ({ books: {}, cycles: {}, sessions: {}, meta: {} });

  /* ---------- IndexedDB ---------- */
  function idbBackend(name = 'booktempo') {
    let db = null;
    const open = () => new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        for (const c of [...COLS, 'snapshots']) if (!req.result.objectStoreNames.contains(c)) req.result.createObjectStore(c);
      };
      req.onsuccess = () => {
        db = req.result;
        db.onversionchange = () => { db.close(); db = null; };
        db.onclose = () => { db = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Base de données bloquée par un autre onglet.'));
    });
    const tx = async (stores, mode, work) => {
      if (!db) await open();
      return new Promise((resolve, reject) => {
        let result;
        const t = db.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('Écriture interrompue.'));
        result = work(t);
      });
    };
    return {
      kind: 'idb',
      async load() {
        await open();
        const reqs = {};
        await tx(COLS, 'readonly', (t) => {
          for (const c of COLS) { const s = t.objectStore(c); reqs[c] = { k: s.getAllKeys(), v: s.getAll() }; }
        });
        const st = emptyState();
        for (const c of COLS) reqs[c].k.result.forEach((k, i) => { st[c][k] = reqs[c].v.result[i]; });
        return st;
      },
      commit(ops) {
        return tx(COLS, 'readwrite', (t) => {
          for (const o of ops) { const s = t.objectStore(o.c); if (o.v === null) s.delete(o.id); else s.put(o.v, o.id); }
        });
      },
      saveSnapshot(data) { return tx(['snapshots'], 'readwrite', (t) => { t.objectStore('snapshots').put({ at: Date.now(), data }, 'last'); }); },
      async loadSnapshot() {
        let r;
        await tx(['snapshots'], 'readonly', (t) => { r = t.objectStore('snapshots').get('last'); });
        return r.result || null;
      },
    };
  }

  /* ---------- Base privée d'un Artifact Claude ----------
     Un document par livre (fiche + lectures + sessions) et un par réglage. */
  function claudeBackend(db, userId) {
    const col = db.collection('data/users/' + userId);
    const pick = (obj, bookId) => Object.fromEntries(Object.values(obj).filter((x) => x.bookId === bookId).map((x) => [x.id, x]));
    const retry = async (fn) => {
      try { return await fn(); } catch (e) {
        if (!e || e.code !== 'unavailable') throw e;
        await new Promise((r) => setTimeout(r, 600 + Math.random() * 600));
        return fn();
      }
    };
    const timeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('La base ne répond pas.')), 12000))]);
    let chunked = {}, metaParts = {};
    const PIECE = 180000; /* un document est limité à 256 Ko */
    return {
      kind: 'claude',
      async load() {
        const st = emptyState();
        const docs = [];
        let last = null;
        for (;;) {
          let q = col.orderBy('k').limit(1000);
          if (last !== null) q = q.where('k', '>', last);
          const snap = await timeout(retry(() => q.get()));
          snap.docs.forEach((d) => docs.push(d.data()));
          if (snap.size < 1000) break;
          last = docs[docs.length - 1].k;
        }
        chunked = {}; metaParts = {};
        const pieces = {};
        for (const d of docs) if (d.type === 'metapart') { (pieces[d.id] = pieces[d.id] || {})[d.part] = d.data; metaParts[d.id] = Math.max(metaParts[d.id] || 0, d.part); }
        for (const d of docs) {
          if (d.type === 'book') {
            if (d.part > 0) chunked[d.bookId] = Math.max(chunked[d.bookId] || 0, d.part);
            if (d.book) st.books[d.book.id] = JSON.parse(JSON.stringify(d.book));
            for (const c of ['cycles', 'sessions']) for (const x of Object.values(d[c] || {})) st[c][x.id] = JSON.parse(JSON.stringify(x));
          } else if (d.type === 'meta') {
            const value = JSON.parse(JSON.stringify(d.value));
            if (d.parts > 1) {
              const rest = Array.from({ length: d.parts - 1 }, (_, i) => (pieces[d.id] || {})[i + 1]);
              if (rest.some((x) => typeof x !== 'string')) continue; /* image incomplète : ignorée */
              value.data += rest.join('');
            }
            st.meta[d.id] = value;
          }
        }
        return st;
      },
      async commit(ops, before, after) {
        const books = new Set(), metas = new Set();
        for (const o of ops) {
          if (o.c === 'meta') metas.add(o.id);
          else if (o.c === 'books') books.add(o.id);
          else books.add((o.v || before[o.c][o.id] || {}).bookId);
        }
        books.delete(undefined);
        /* Les fiches (et sessions) avant le chronomètre : en cas de coupure, rien n'est perdu. */
        for (const id of books) {
          const book = after.books[id];
          const parts = [];
          if (book) {
            const base = () => ({ type: 'book', bookId: id, cycles: {}, sessions: {} });
            let cur = { ...base(), book, cycles: pick(after.cycles, id) };
            let size = new Blob([JSON.stringify(cur)]).size;
            for (const s of Object.values(pick(after.sessions, id))) {
              const n = new Blob([JSON.stringify(s)]).size + 60;
              if (size + n > 220000) { parts.push(cur); cur = base(); size = 200; }
              cur.sessions[s.id] = s; size += n;
            }
            parts.push(cur);
          }
          const keyOf = (i) => (i ? `b-${id}~${i}` : `b-${id}`);
          for (let i = parts.length - 1; i >= 0; i--) await retry(() => col.doc(keyOf(i)).set({ ...parts[i], part: i, k: keyOf(i) }));
          for (let i = parts.length; i <= (chunked[id] || 0); i++) await retry(() => col.doc(keyOf(i)).delete());
          if (!parts.length) await retry(() => col.doc(keyOf(0)).delete());
          chunked[id] = Math.max(0, parts.length - 1);
        }
        for (const id of metas) {
          const key = 'm-' + id, value = after.meta[id];
          const data = value && typeof value.data === 'string' && value.data.length > PIECE ? value.data : null;
          const parts = data ? Math.ceil(data.length / PIECE) : 1;
          if (value === undefined) await retry(() => col.doc(key).delete());
          else {
            for (let i = 1; i < parts; i++) {
              await retry(() => col.doc(`${key}~${i}`).set({ type: 'metapart', id, part: i, data: data.slice(i * PIECE, (i + 1) * PIECE), k: `${key}~${i}` }));
              metaParts[id] = Math.max(metaParts[id] || 0, i);
            }
            await retry(() => col.doc(key).set(data ? { type: 'meta', id, parts, value: { ...value, data: data.slice(0, PIECE) }, k: key } : { type: 'meta', id, value, k: key }));
          }
          for (let i = value === undefined ? 1 : parts; i <= (metaParts[id] || 0); i++) await retry(() => col.doc(`${key}~${i}`).delete());
          metaParts[id] = value === undefined ? 0 : parts - 1;
        }
      },
      async saveSnapshot() {},
      async loadSnapshot() { return null; },
    };
  }

  function memoryBackend() {
    let snap = null;
    return { kind: 'memory', async load() { return emptyState(); }, async commit() {}, async saveSnapshot(d) { snap = { at: Date.now(), data: d }; }, async loadSnapshot() { return snap; } };
  }

  async function createBackend(env) {
    if (env === 'artifact' && root.claude && root.claude.use) {
      try {
        const [db, user] = await Promise.all([root.claude.use('db'), root.claude.use('user')]);
        const id = user ? await user.id() : null;
        if (db && id) {
          const b = claudeBackend(db, id);
          const state = await b.load();
          return { backend: b, state };
        }
      } catch (e) {
        /* La base existe mais ne répond pas : ne surtout pas repartir d'une bibliothèque vide. */
        const err = new Error('Impossible de lire vos données (' + (e && (e.message || e.code)) + ').');
        err.fatal = true;
        throw err;
      }
    }
    try {
      const b = idbBackend();
      return { backend: b, state: await b.load() };
    } catch (e) {
      const b = memoryBackend();
      return { backend: b, state: await b.load(), error: e };
    }
  }

  const api = { createBackend, idbBackend, claudeBackend, memoryBackend };
  root.BT = root.BT || {};
  root.BT.Store = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
