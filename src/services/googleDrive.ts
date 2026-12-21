import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { VehicleId } from '../game/types';

export const SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

export type AssetSlot = VehicleId | 'map';

export interface DriveGlbFile {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  modifiedTime?: string;
  folderPath: string;
  suggestedSlot: AssetSlot | 'skip';
}

// Reuse existing Firebase app if initialized elsewhere
const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

// In-memory token cache ONLY (never stored in localStorage / sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function googleDriveSignIn(): Promise<{ user: User; accessToken: string }> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getCachedDriveToken(): string | null {
  return cachedAccessToken;
}

export async function googleDriveSignOut(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export function classifyDriveGlb(fileName: string): AssetSlot | 'skip' {
  const n = fileName.toLowerCase();
  if (/(^|[^a-z])(map|track|circuit|island|erangel|terrain|world|city|arena|course|road|highway|env|environment)([^a-z]|$)/.test(n)) {
    return 'map';
  }
  if (n.includes('uaz') || n.includes('jeep') || n.includes('suv') || n.includes('4x4') || n.includes('rover')) {
    return 'uaz';
  }
  if (n.includes('buggy') || n.includes('dune') || n.includes('atv') || n.includes('sand') || n.includes('2 seater') || n.includes('2-seater') || n.includes('pubg_car')) {
    return 'buggy';
  }
  if (n.includes('dacia') || n.includes('sedan') || n.includes('lada') || n.includes('taxi') || n.includes('classic')) {
    return 'dacia';
  }
  if (n.includes('mirado') || n.includes('muscle') || n.includes('mustang') || n.includes('camaro') || n.includes('coupe') || n.includes('sports') || n.includes('gt') || n.includes('super')) {
    return 'mirado';
  }
  return 'skip';
}

class DriveApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export { DriveApiError };

async function driveJson<T>(url: string, token: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveApiError('Session expired. Please sign in with Google again.', 401);
  }
  if (!res.ok) {
    throw new DriveApiError(`Google Drive error (${res.status}).`, res.status);
  }
  return (await res.json()) as T;
}

interface DriveListResponse {
  files: Array<{
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    modifiedTime?: string;
  }>;
}

function escapeQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findChildFolder(
  token: string,
  parentId: string,
  targetName: string,
): Promise<{ id: string; name: string } | null> {
  const q = `'${escapeQueryValue(parentId)}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name)',
    pageSize: '100',
  });
  const data = await driveJson<DriveListResponse>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    token,
  );
  const lower = targetName.toLowerCase();
  return data.files.find((f) => f.name.toLowerCase() === lower) ?? null;
}

export interface RacingFolderSearchResult {
  folderId: string | null;
  folderPath: string;
  files: DriveGlbFile[];
  usedFallbackSearch: boolean;
}

/**
 * Walks My Drive -> work -> other projects -> racing to locate .glb/.gltf files.
 * Recursively inspects nested subfolders (up to depth 2) inside racing.
 */
export async function scanRacingFolder(token: string): Promise<RacingFolderSearchResult> {
  const segments = ['work', 'other projects', 'racing'];
  let currentId = 'root';
  const resolvedNames: string[] = ['My Drive'];
  let foundExact = true;

  for (const seg of segments) {
    const child = await findChildFolder(token, currentId, seg);
    if (!child) {
      foundExact = false;
      break;
    }
    currentId = child.id;
    resolvedNames.push(child.name);
  }

  if (!foundExact) {
    // Fallback: search for any folder named "racing" anywhere in Drive
    const params = new URLSearchParams({
      q: "name = 'racing' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
      fields: 'files(id,name)',
      pageSize: '20',
    });
    const fallbackData = await driveJson<DriveListResponse>(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      token,
    );
    const racingFolder = fallbackData.files.find((f) => f.name.toLowerCase() === 'racing');
    if (racingFolder) {
      const files = await collectGlbFilesRecursive(token, racingFolder.id, racingFolder.name, 0);
      return {
        folderId: racingFolder.id,
        folderPath: `My Drive/.../${racingFolder.name}`,
        files,
        usedFallbackSearch: true,
      };
    }
    return {
      folderId: null,
      folderPath: 'My Drive/work/other projects/racing',
      files: [],
      usedFallbackSearch: true,
    };
  }

  const folderPath = resolvedNames.join('/');
  const files = await collectGlbFilesRecursive(token, currentId, folderPath, 0);
  return {
    folderId: currentId,
    folderPath,
    files,
    usedFallbackSearch: false,
  };
}

/**
 * Fallback search across all of My Drive for any .glb/.gltf files.
 */
export async function searchAllDriveGlbs(token: string): Promise<DriveGlbFile[]> {
  const params = new URLSearchParams({
    q: "(name contains '.glb' or name contains '.gltf') and trashed = false",
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    pageSize: '100',
    orderBy: 'modifiedTime desc',
  });
  const data = await driveJson<DriveListResponse>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    token,
  );
  return data.files
    .filter((f) => /\.(glb|gltf)$/i.test(f.name))
    .map((f) => ({
      id: f.id,
      name: f.name,
      sizeBytes: Number(f.size ?? 0),
      mimeType: f.mimeType,
      modifiedTime: f.modifiedTime,
      folderPath: 'Google Drive',
      suggestedSlot: classifyDriveGlb(f.name),
    }));
}

async function collectGlbFilesRecursive(
  token: string,
  folderId: string,
  folderPath: string,
  depth: number,
): Promise<DriveGlbFile[]> {
  const params = new URLSearchParams({
    q: `'${escapeQueryValue(folderId)}' in parents and trashed = false`,
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    pageSize: '100',
  });
  const data = await driveJson<DriveListResponse>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    token,
  );
  const results: DriveGlbFile[] = [];
  for (const f of data.files) {
    if (f.mimeType === 'application/vnd.google-apps.folder' && depth < 2) {
      const nested = await collectGlbFilesRecursive(token, f.id, `${folderPath}/${f.name}`, depth + 1);
      results.push(...nested);
    } else if (/\.(glb|gltf)$/i.test(f.name)) {
      results.push({
        id: f.id,
        name: f.name,
        sizeBytes: Number(f.size ?? 0),
        mimeType: f.mimeType,
        modifiedTime: f.modifiedTime,
        folderPath,
        suggestedSlot: classifyDriveGlb(f.name),
      });
    }
  }
  return results;
}

export async function downloadDriveFile(token: string, fileId: string): Promise<ArrayBuffer> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveApiError('Session expired. Please sign in with Google again.', 401);
  }
  if (!res.ok) {
    throw new DriveApiError(`Download failed (${res.status}).`, res.status);
  }
  return await res.arrayBuffer();
}
