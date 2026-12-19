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

export const allFoods = () => run('readonly', (foods) => foods.getAll());
export const putFoods = (list) => run('readwrite', (foods) => { for (const food of list) foods.put(food); });
export const removeFood = (id) => run('readwrite', (foods) => foods.delete(id));

// Phone photos are several MB. This makes them much smaller, and drops hidden
// data such as the place where the photo was taken.
export async function shrink(file, longest) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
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
