import type { AssetSlot } from '../services/googleDrive';
import type { GlbOptimizationStats } from './assetOptimizer';

const DB_NAME = 'battle_drive_assets_v1';
const DB_VERSION = 1;
const STORE_NAME = 'default_glbs';

export interface CachedGlbAsset {
  slot: AssetSlot;
  fileName: string;
  buffer: ArrayBuffer;
  wheelCount?: number;
  flipped?: boolean;
  stats: GlbOptimizationStats;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'slot' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
  });
}

export async function saveCachedAsset(asset: CachedGlbAsset): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(asset);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save asset'));
    };
  });
}

export async function loadAllCachedAssets(): Promise<CachedGlbAsset[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as CachedGlbAsset[]) ?? []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to read cached assets'));
      };
    });
  } catch {
    return [];
  }
}

export async function deleteCachedAsset(slot: AssetSlot): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(slot);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to delete asset'));
      };
    });
  } catch {
    // ignore storage errors
  }
}

export async function clearAllCachedAssets(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to clear cache'));
      };
    });
  } catch {
    // ignore storage errors
  }
}
