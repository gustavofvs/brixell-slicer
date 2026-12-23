/** Photos of finished prints, kept in the app's own storage on this computer. */
const DB = "brixell-learn";
const STORE = "photos";
const LARGEST = 1280;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB"));
  });
}

async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = act(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("indexedDB"));
    });
  } finally {
    db.close();
  }
}

/** A phone's photo is many megabytes; this size still shows every layer. Rejects when it is not a picture this computer reads. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, LARGEST / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!out) throw new Error("toBlob");
    return out;
  } finally {
    image.close();
  }
}

// Kept as bytes: older WebKit loses blobs stored directly.
export const savePhoto = async (id: string, photo: Blob) => {
  const bytes = await photo.arrayBuffer();
  await run("readwrite", (s) => s.put(bytes, id));
};

export const loadPhoto = async (id: string): Promise<Blob | null> => {
  const bytes = await run<ArrayBuffer | undefined>("readonly", (s) => s.get(id) as IDBRequest<ArrayBuffer | undefined>);
  return bytes ? new Blob([bytes], { type: "image/jpeg" }) : null;
};

export const deletePhoto = (id: string): Promise<void> => run("readwrite", (s) => s.delete(id)).catch(() => undefined);
