// ============================================================
// db.js —— 对 IndexedDB 的一层薄封装
// 表：words（单词+进度） logs（作答记录） meta（设置）
//     sentences（收集的好句） articles（自己导入的文章） roots（词根词缀）
// ============================================================

const DB_NAME = 'citu';
const DB_VER = 3;

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('words')) {
        const s = db.createObjectStore('words', { keyPath: 'id' });
        s.createIndex('term', 'term');
        s.createIndex('unit', 'unit');
        s.createIndex('seq', 'seq');
        s.createIndex('due', 'due');
      }
      if (!db.objectStoreNames.contains('logs')) {
        const s = db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
        s.createIndex('ts', 'ts');
        s.createIndex('wordId', 'wordId');
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'k' });
      }
      if (!db.objectStoreNames.contains('sentences')) {
        const s = db.createObjectStore('sentences', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('kind', 'kind');
      }
      if (!db.objectStoreNames.contains('articles')) {
        const s = db.createObjectStore('articles', { keyPath: 'id' });
        s.createIndex('unit', 'unit');
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('roots')) {
        const s = db.createObjectStore('roots', { keyPath: 'id' });
        s.createIndex('term', 'term');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('数据库被其他标签页占用，请关闭其他页面后重试'));
  });
  return dbPromise;
}

function readAll(storeName) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      })
  );
}

function write(storeName, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
        try {
          fn(tx.objectStore(storeName));
        } catch (err) {
          reject(err);
        }
      })
  );
}

function clearStore(storeName) {
  return write(storeName, (s) => s.clear());
}

export const allWords = () => readAll('words');
export const allLogs = () => readAll('logs');
export const allSentences = () => readAll('sentences');
export const allArticles = () => readAll('articles');
export const allRoots = () => readAll('roots');

export const saveWord = (w) => write('words', (s) => s.put(w));
export const saveWords = (list) => write('words', (s) => { for (const w of list) s.put(w); });
export const removeWord = (id) => write('words', (s) => s.delete(id));
export const clearWords = () => clearStore('words');

export const addLog = (log) => write('logs', (s) => s.add(log));
export const saveLogs = (list) => write('logs', (s) => { for (const l of list) s.add(l); });
export const clearLogs = () => clearStore('logs');

export const saveSentence = (x) => write('sentences', (s) => s.put(x));
export const saveSentences = (list) => write('sentences', (s) => { for (const x of list) s.put(x); });
export const removeSentence = (id) => write('sentences', (s) => s.delete(id));
export const clearSentences = () => clearStore('sentences');

export const saveArticle = (x) => write('articles', (s) => s.put(x));
export const removeArticle = (id) => write('articles', (s) => s.delete(id));
export const clearArticles = () => clearStore('articles');

export const saveRoot = (x) => write('roots', (s) => s.put(x));
export const saveRoots = (list) => write('roots', (s) => { for (const x of list) s.put(x); });
export const removeRoot = (id) => write('roots', (s) => s.delete(id));
export const clearRoots = () => clearStore('roots');

export function getMeta(k, fallback = null) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = db.transaction('meta', 'readonly').objectStore('meta').get(k);
        req.onsuccess = () => resolve(req.result ? req.result.v : fallback);
        req.onerror = () => reject(req.error);
      })
  );
}

export const setMeta = (k, v) => write('meta', (s) => s.put({ k, v }));

export async function wipeAll() {
  await Promise.all([clearWords(), clearLogs(), clearSentences(), clearArticles(), clearRoots()]);
  const db = await open();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.objectStore('meta').clear();
  });
}
