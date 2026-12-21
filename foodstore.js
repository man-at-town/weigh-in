// Keeps foods and their photos in this browser's own database (IndexedDB).
let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('weighin', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('foods', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}

// Resolves when the whole change is saved, not only queued.
async function run(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const change = db.transaction('foods', mode);
    const request = work(change.objectStore('foods'));
    change.oncomplete = () => resolve(request?.result);
    change.onabort = () => reject(change.error);
  });
}

// Photos are stored as plain bytes, because private windows on iPhone refuse
// to store Blobs. Photos saved before that are still Blobs, and stay as they are.
const pack = async (photo) => (photo instanceof Blob ? { type: photo.type, bytes: await photo.arrayBuffer() } : photo);
const unpack = (photo) => (photo && !(photo instanceof Blob) ? new Blob([photo.bytes], { type: photo.type }) : photo);

export const allFoods = async () => (await run('readonly', (foods) => foods.getAll()))
  .map((food) => ({ ...food, photo: unpack(food.photo), label: unpack(food.label) }));
export async function putFoods(list) {
  const packed = await Promise.all(list.map(async (food) => ({ ...food, photo: await pack(food.photo), label: await pack(food.label) })));
  await run('readwrite', (foods) => { for (const food of packed) foods.put(food); });
}
export const removeFood = (id) => run('readwrite', (foods) => foods.delete(id));

// Phone photos are several MB. This makes them much smaller, and drops hidden
// data such as the place where the photo was taken.
export async function shrink(file, longest) {
  // An image element turns photos upright in every browser.
  const picture = new Image();
  const url = URL.createObjectURL(file);
  picture.src = url;
  try { await picture.decode(); } catch (error) { URL.revokeObjectURL(url); throw error; }
  const { naturalWidth: width, naturalHeight: height } = picture;
  const scale = Math.min(1, longest / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(url);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No picture'))), 'image/jpeg', 0.8);
  });
}

export const toDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
export const fromDataUrl = async (url) => (await fetch(url)).blob();
