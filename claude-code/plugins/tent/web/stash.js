
/** @typedef {{cut: Blob | null, pasted: Blob[]}} Pics */

/** @type {Promise<IDBDatabase> | null} */
let opening = null;

function db() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("tent-held", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("pics");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

/**
 * @template T
 * @param {IDBTransactionMode} mode @param {(store: IDBObjectStore) => IDBRequest<T>} act
 * @returns {Promise<T>}
 */
async function run(mode, act) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction("pics", mode);
    const request = act(tx.objectStore("pics"));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
  });
}

/** @param {string} id @param {Pics} pics */
export const keepPics = (id, pics) => run("readwrite", (s) => s.put(pics, id)).then(() => {}, () => {});

/** @param {string} id @returns {Promise<Pics | undefined>} */
export const readPics = (id) => run("readonly", (s) => s.get(id)).catch(() => undefined);

/** @param {string} id */
export const dropPics = (id) => run("readwrite", (s) => s.delete(id)).then(() => {}, () => {});

/** @param {Blob} blob @returns {Promise<string>} */
export function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** @param {Blob} file */
export const acceptsPicture = (file) => /^image\/(png|jpeg)$/.test(file.type) && file.size <= 5 * 1024 * 1024;
