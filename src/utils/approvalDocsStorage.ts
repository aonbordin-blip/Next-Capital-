import { ApprovalDocInfo } from '../types';

const DB_NAME = 'ncap_approval_docs_db';
const DB_VERSION = 1;
const STORE_NAME = 'docs';
const MAX_PDF_BASE64_CHARS = 35 * 1024 * 1024; // ~26MB decoded PDF max

interface StoredDocRecord {
  caseId: string;
  name: string;
  size: number;
  type: string;
  dataUrl: string;
  uploadedAt: number;
}

// In-memory fallback if IndexedDB is blocked
const memoryStore = new Map<string, StoredDocRecord>();

export function sanitizePdfDataUrl(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PDF_BASE64_CHARS) return undefined;

  const match = trimmed.match(/^data:application\/pdf(?:;[^;,=]+=[^;,]+)*;base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return undefined;

  const b64 = match[1].replace(/\s+/g, '');
  if (b64.length < 16 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return undefined;

  try {
    const headerSample = b64.slice(0, 16);
    const decodedHeader =
      typeof window !== 'undefined' && typeof window.atob === 'function'
        ? window.atob(headerSample)
        : '';
    if (!decodedHeader.startsWith('%PDF-')) {
      return undefined;
    }
  } catch {
    return undefined;
  }

  return `data:application/pdf;base64,${b64}`;
}

export function sanitizePdfFilename(filename?: string, fallback = 'เอกสารการอนุมัติ.pdf'): string {
  const cleaned = String(filename || '')
    .replace(/[\r\n\t\x00-\x1f/\\<>:"|?*]+/g, '_')
    .trim()
    .slice(0, 180);
  if (!cleaned) return fallback;
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB not supported in this environment'));
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'caseId' });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open IndexedDB'));
    };
  });
}

/**
 * Save an uploaded PDF document for a case into IndexedDB
 */
export async function saveApprovalDocFile(caseId: string, file: File): Promise<ApprovalDocInfo> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = async () => {
      const safeDataUrl = sanitizePdfDataUrl(reader.result);
      if (!safeDataUrl) {
        reject(new Error('ไฟล์นี้ไม่ใช่เอกสาร PDF ที่ถูกต้อง กรุณาเลือกไฟล์ .pdf จริงเท่านั้น'));
        return;
      }

      const cleanName = sanitizePdfFilename(file.name);
      const docRecord: StoredDocRecord = {
        caseId,
        name: cleanName,
        size: file.size,
        type: 'application/pdf',
        dataUrl: safeDataUrl,
        uploadedAt: Date.now(),
      };

      try {
        const db = await openDatabase();
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(docRecord);

        tx.oncomplete = () => {
          resolve({
            name: cleanName,
            size: file.size,
            uploadedAt: docRecord.uploadedAt,
            type: docRecord.type,
          });
        };

        tx.onerror = () => {
          console.warn('IndexedDB tx error, using memory fallback:', tx.error);
          memoryStore.set(caseId, docRecord);
          resolve({
            name: cleanName,
            size: file.size,
            uploadedAt: docRecord.uploadedAt,
            type: docRecord.type,
          });
        };
      } catch (err) {
        console.warn('Failed to access IndexedDB, saving to memory:', err);
        memoryStore.set(caseId, docRecord);
        resolve({
          name: cleanName,
          size: file.size,
          uploadedAt: docRecord.uploadedAt,
          type: docRecord.type,
        });
      }
    };

    reader.onerror = () => {
      reject(new Error('ไม่สามารถอ่านไฟล์ได้ กรุณาลองใหม่อีกครั้ง'));
    };

    reader.readAsDataURL(file);
  });
}

/**
 * Persist an existing Base64 Data URL PDF (e.g. from backup JSON import) into IndexedDB
 */
export async function saveApprovalDocDataUrl(
  caseId: string,
  docInfo: {
    name: string;
    size?: number;
    type?: string;
    uploadedAt?: number;
    dataUrl: string;
  }
): Promise<ApprovalDocInfo | null> {
  const safeDataUrl = sanitizePdfDataUrl(docInfo.dataUrl);
  if (!safeDataUrl) {
    return null;
  }

  const uploadedAt =
    docInfo.uploadedAt && Number.isFinite(docInfo.uploadedAt) ? docInfo.uploadedAt : Date.now();
  const type = 'application/pdf';
  const cleanName = sanitizePdfFilename(docInfo.name);
  const size =
    typeof docInfo.size === 'number' && docInfo.size >= 0 ? docInfo.size : safeDataUrl.length;
  const docRecord: StoredDocRecord = {
    caseId,
    name: cleanName,
    size,
    type,
    dataUrl: safeDataUrl,
    uploadedAt,
  };

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(docRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        memoryStore.set(caseId, docRecord);
        resolve();
      };
    });
  } catch {
    memoryStore.set(caseId, docRecord);
  }

  return {
    name: cleanName,
    size,
    uploadedAt,
    type,
  };
}

/**
 * Retrieve the PDF document data (including Base64 Data URL) for viewing
 */
export async function getApprovalDocData(caseId: string): Promise<StoredDocRecord | null> {
  if (memoryStore.has(caseId)) {
    const mem = memoryStore.get(caseId)!;
    const safeUrl = sanitizePdfDataUrl(mem.dataUrl);
    return safeUrl ? { ...mem, dataUrl: safeUrl } : null;
  }

  try {
    const db = await openDatabase();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(caseId);

      req.onsuccess = () => {
        if (req.result) {
          const rec = req.result as StoredDocRecord;
          const safeUrl = sanitizePdfDataUrl(rec.dataUrl);
          resolve(safeUrl ? { ...rec, dataUrl: safeUrl } : null);
        } else {
          resolve(null);
        }
      };

      req.onerror = () => {
        console.warn('IndexedDB get error:', req.error);
        resolve(null);
      };
    });
  } catch (err) {
    console.warn('Failed to read from IndexedDB:', err);
    return null;
  }
}

/**
 * Delete an approval document for a case from IndexedDB
 */
export async function deleteApprovalDocFile(caseId: string): Promise<void> {
  memoryStore.delete(caseId);

  try {
    const db = await openDatabase();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(caseId);

      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        console.warn('IndexedDB delete error:', tx.error);
        resolve();
      };
    });
  } catch (err) {
    console.warn('Failed to delete from IndexedDB:', err);
  }
}

/**
 * Clear all locally cached PDF approval documents (used when user clears all device cases)
 */
export async function clearAllApprovalDocs(): Promise<void> {
  memoryStore.clear();

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore IndexedDB clear failure
  }
}

/**
 * Format bytes to readable string (e.g. 245 KB, 1.2 MB)
 */
export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Open PDF in an external application (e.g. mobile PDF viewer, Google Drive, browser)
 */
export function openPdfInExternalApp(dataUrl: string, _filename: string = 'เอกสารการอนุมัติ.pdf'): boolean {
  const safeDataUrl = sanitizePdfDataUrl(dataUrl);
  if (!safeDataUrl) return false;

  try {
    const base64Index = safeDataUrl.indexOf('base64,');
    const base64 = safeDataUrl.substring(base64Index + 7);
    const binaryString = window.atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);

    // Open via anchor tag to support both desktop and mobile external intent / new tab
    const a = document.createElement('a');
    a.href = blobUrl;
    a.target = '_blank';
    a.rel = 'noopener,noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
    }, 60000);
    return true;
  } catch (err) {
    console.error('Failed to open PDF in external app:', err);
    return false;
  }
}

/**
 * Download PDF directly to local storage / file system
 */
export function downloadPdfFile(dataUrl: string, filename: string = 'เอกสารการอนุมัติ.pdf'): void {
  const safeDataUrl = sanitizePdfDataUrl(dataUrl);
  if (!safeDataUrl) return;
  const safeName = sanitizePdfFilename(filename);

  try {
    const base64Index = safeDataUrl.indexOf('base64,');
    const base64 = safeDataUrl.substring(base64Index + 7);
    const binaryString = window.atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeName;
    a.rel = 'noopener,noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
    }, 60000);
  } catch (err) {
    console.error('Failed to download PDF file:', err);
  }
}


