import { useEffect, useState } from 'react';

export const DEFAULT_DEALER_LIST: readonly string[] = [
  'ป.ยานยนต์(สนญ.)',
  'ป.ยานยนต์ (อัสสัม)',
  'ป.ยานยนต์ (เก้ากิโล)',
  'ป.ยานยนต์ (วังหิน)',
  'ป.ยานยนต์ (ชากค้า)',
  'ป.ยานยนต์ (ไร่กล้วย)',
  'ป.ยานยนต์ (อ่าวอุดม)',
  'SS เครือสหพัฒน์',
  'SS ศรีราชา',
  'แสงชัยพาณิชย์',
  'มิตรยนต์',
  'นิยมพานิช',
  'เตชอัมพร',
  'ศิริพงษ์มอเตอร์',
];

const DEALER_CATALOG_STORAGE_KEY = 'ncap_dealer_catalog_v1';
const DEALER_CATALOG_EVENT = 'ncap-dealer-catalog-updated';

function normalizeList(items: unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

export function getDealerCatalog(): string[] {
  if (typeof window === 'undefined') return [...DEFAULT_DEALER_LIST];
  try {
    const raw = localStorage.getItem(DEALER_CATALOG_STORAGE_KEY);
    if (!raw) return [...DEFAULT_DEALER_LIST];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_DEALER_LIST];
    return normalizeList(parsed);
  } catch {
    return [...DEFAULT_DEALER_LIST];
  }
}

export function saveDealerCatalog(list: string[]): string[] {
  const normalized = normalizeList(list);
  try {
    localStorage.setItem(DEALER_CATALOG_STORAGE_KEY, JSON.stringify(normalized));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(DEALER_CATALOG_EVENT, { detail: normalized }));
    }
  } catch (err) {
    console.error('Failed to save dealer catalog:', err);
  }
  return normalized;
}

export function addDealerToCatalog(name: string): {
  list: string[];
  addedName: string;
  alreadyExists: boolean;
} {
  const cleaned = name.trim();
  const current = getDealerCatalog();
  if (!cleaned) {
    return { list: current, addedName: '', alreadyExists: false };
  }
  const existing = current.find((d) => d.toLowerCase() === cleaned.toLowerCase());
  if (existing) {
    return { list: current, addedName: existing, alreadyExists: true };
  }
  const next = saveDealerCatalog([cleaned, ...current]);
  return { list: next, addedName: cleaned, alreadyExists: false };
}

export function renameDealerInCatalog(
  oldName: string,
  newName: string
): { list: string[]; updatedName: string } {
  const cleanedNew = newName.trim();
  const current = getDealerCatalog();
  if (!cleanedNew) {
    return { list: current, updatedName: oldName };
  }

  const targetLower = cleanedNew.toLowerCase();
  const duplicateOther = current.find(
    (d) => d !== oldName && d.toLowerCase() === targetLower
  );

  let nextRaw: string[];
  if (duplicateOther) {
    // Merge into existing entry without duplicating
    nextRaw = current.filter((d) => d !== oldName);
    const saved = saveDealerCatalog(nextRaw);
    return { list: saved, updatedName: duplicateOther };
  }

  nextRaw = current.map((d) => (d === oldName ? cleanedNew : d));
  if (!current.includes(oldName)) {
    nextRaw = [cleanedNew, ...current];
  }
  const saved = saveDealerCatalog(nextRaw);
  return { list: saved, updatedName: cleanedNew };
}

export function removeDealerFromCatalog(name: string): string[] {
  const current = getDealerCatalog();
  const next = current.filter((d) => d !== name);
  return saveDealerCatalog(next);
}

export function resetDealerCatalog(): string[] {
  try {
    localStorage.removeItem(DEALER_CATALOG_STORAGE_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(DEALER_CATALOG_EVENT, { detail: [...DEFAULT_DEALER_LIST] })
      );
    }
  } catch (err) {
    console.error('Failed to reset dealer catalog:', err);
  }
  return [...DEFAULT_DEALER_LIST];
}

export function isDealerCatalogCustomized(list: readonly string[]): boolean {
  if (list.length !== DEFAULT_DEALER_LIST.length) return true;
  return list.some((item, idx) => item !== DEFAULT_DEALER_LIST[idx]);
}

export function useDealerCatalog(): string[] {
  const [dealers, setDealers] = useState<string[]>(() => getDealerCatalog());

  useEffect(() => {
    const sync = () => setDealers(getDealerCatalog());
    const handleStorage = (e: StorageEvent) => {
      if (e.key === DEALER_CATALOG_STORAGE_KEY) {
        sync();
      }
    };
    window.addEventListener(DEALER_CATALOG_EVENT, sync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(DEALER_CATALOG_EVENT, sync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  return dealers;
}
