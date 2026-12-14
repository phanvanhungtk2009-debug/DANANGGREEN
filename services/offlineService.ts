import type { EnvironmentalReport } from '../types';

const storeName = 'reports';
export const attachmentLimit = 2_500_000;
export const attachmentTypes = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'];

function openQueue(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('dananggreen-queue', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function queueOperation<T>(mode: IDBTransactionMode, perform: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openQueue();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = perform(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Không thể lưu bản nháp.'));
    });
  } finally {
    db.close();
  }
}

export const saveOfflineReport = (report: EnvironmentalReport) =>
  queueOperation('readwrite', store => store.put(report));
export const getOfflineReports = (): Promise<EnvironmentalReport[]> =>
  queueOperation('readonly', store => store.getAll());
export const deleteOfflineReport = (id: string) =>
  queueOperation('readwrite', store => store.delete(id));

function readFile(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export async function compressImage(file: File) {
  if (!attachmentTypes.includes(file.type) || !file.size) throw new Error('Định dạng tệp không hỗ trợ.');
  if (!file.type.startsWith('image/')) {
    if (file.size > attachmentLimit) throw new Error('Video tối đa 2,5 MB.');
    return readFile(file);
  }
  if (file.size > 12_000_000) throw new Error('Ảnh gốc tối đa 12 MB.');

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Trình duyệt không thể xử lý ảnh.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob || blob.size > attachmentLimit) throw new Error('Ảnh quá lớn sau khi nén.');
    return readFile(blob);
  } finally {
    bitmap.close();
  }
}
