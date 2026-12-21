import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  DriveApiError,
  downloadDriveFile,
  googleDriveSignIn,
  googleDriveSignOut,
  initDriveAuth,
  scanRacingFolder,
  searchAllDriveGlbs,
  type AssetSlot,
  type DriveGlbFile,
} from '../services/googleDrive';
import {
  formatBytes,
  optimizeGlbBuffer,
  triggerGlbDownload,
  type GlbOptimizationStats,
} from '../game/assetOptimizer';
import type { CachedGlbAsset } from '../game/assetCache';

export interface DriveSyncModalProps {
  open: boolean;
  cachedAssets: Partial<Record<AssetSlot, CachedGlbAsset>>;
  onClose: () => void;
  onSaveAndApplyAsset: (
    slot: AssetSlot,
    fileName: string,
    optimizedBuffer: ArrayBuffer,
    stats: GlbOptimizationStats,
  ) => Promise<void>;
  onRemoveCachedAsset: (slot: AssetSlot) => Promise<void>;
  onClearAllCached: () => Promise<void>;
}

const SLOT_OPTIONS: Array<{ value: AssetSlot | 'skip'; label: string }> = [
  { value: 'skip', label: 'Skip' },
  { value: 'uaz', label: 'UAZ 4X4' },
  { value: 'buggy', label: 'Buggy' },
  { value: 'dacia', label: 'Dacia 1300' },
  { value: 'mirado', label: 'Mirado' },
  { value: 'map', label: 'Game Map' },
];

export function DriveSyncModal({
  open,
  cachedAssets,
  onClose,
  onSaveAndApplyAsset,
  onRemoveCachedAsset,
  onClearAllCached,
}: DriveSyncModalProps) {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState('My Drive/work/other projects/racing');
  const [usedFallback, setUsedFallback] = useState(false);
  const [files, setFiles] = useState<DriveGlbFile[]>([]);
  const [slotAssignments, setSlotAssignments] = useState<Record<string, AssetSlot | 'skip'>>({});

  const [syncing, setSyncing] = useState(false);
  const [syncProgressText, setSyncProgressText] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const runScan = useCallback(async (accessToken: string, searchWholeDrive = false) => {
    setScanning(true);
    setScanError(null);
    try {
      if (searchWholeDrive) {
        const allFiles = await searchAllDriveGlbs(accessToken);
        setFolderPath('All Google Drive (.glb / .gltf)');
        setUsedFallback(false);
        setFiles(allFiles);
        const initial: Record<string, AssetSlot | 'skip'> = {};
        for (const f of allFiles) initial[f.id] = f.suggestedSlot;
        setSlotAssignments(initial);
      } else {
        const res = await scanRacingFolder(accessToken);
        setFolderPath(res.folderPath);
        setUsedFallback(res.usedFallbackSearch);
        setFiles(res.files);
        const initial: Record<string, AssetSlot | 'skip'> = {};
        for (const f of res.files) initial[f.id] = f.suggestedSlot;
        setSlotAssignments(initial);
      }
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        setNeedsAuth(true);
        setToken(null);
        setAuthNotice('Your session expired. Sign in again to access Google Drive.');
      } else {
        setScanError(err instanceof Error ? err.message : 'Could not scan Google Drive.');
      }
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    const unsub = initDriveAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
    );
    return unsub;
  }, []);

  // Automatically scan racing folder when modal opens while signed in
  useEffect(() => {
    if (open && !needsAuth && token && files.length === 0 && !scanning && !scanError) {
      void runScan(token, false);
    }
  }, [open, needsAuth, token, files.length, scanning, scanError, runScan]);

  if (!open) return null;

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const res = await googleDriveSignIn();
      setUser(res.user);
      setToken(res.accessToken);
      setNeedsAuth(false);
      void runScan(res.accessToken, false);
    } catch {
      setAuthNotice('Sign-in was cancelled or blocked. Please allow pop-ups and try again.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await googleDriveSignOut();
    setUser(null);
    setToken(null);
    setNeedsAuth(true);
    setFiles([]);
    setScanError(null);
  };

  const handleSyncSelected = async () => {
    if (!token) return;
    const tasks = files
      .map((f) => ({ file: f, slot: slotAssignments[f.id] ?? 'skip' }))
      .filter((t): t is { file: DriveGlbFile; slot: AssetSlot } => t.slot !== 'skip');

    if (tasks.length === 0) {
      setScanError('Assign at least one .glb file to a vehicle or map slot first.');
      return;
    }

    setSyncing(true);
    setScanError(null);
    try {
      for (let i = 0; i < tasks.length; i++) {
        const { file, slot } = tasks[i];
        setSyncProgressText(`Downloading ${file.name} (${i + 1}/${tasks.length})...`);
        const raw = await downloadDriveFile(token, file.id);

        setSyncProgressText(`Optimizing ${file.name} (${formatBytes(raw.byteLength)})...`);
        const optimized = await optimizeGlbBuffer(raw, slot === 'map' ? 'map' : 'vehicle');

        setSyncProgressText(`Saving ${file.name} as default...`);
        await onSaveAndApplyAsset(slot, file.name, optimized.buffer, optimized.stats);
      }
      setSyncProgressText(null);
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        setNeedsAuth(true);
        setToken(null);
        setAuthNotice('Session expired during download. Please sign in again.');
      } else {
        setScanError(err instanceof Error ? err.message : 'Failed to import and optimize file.');
      }
    } finally {
      setSyncing(false);
      setSyncProgressText(null);
    }
  };

  const assignedCount = files.filter((f) => (slotAssignments[f.id] ?? 'skip') !== 'skip').length;
  const cachedEntries = Object.values(cachedAssets).filter((x): x is CachedGlbAsset => Boolean(x));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/75">
      <div className="hud-surface-strong rounded-lg w-full max-w-2xl max-h-[90vh] flex flex-col border border-white/15 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <HardDrive className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display font-bold text-lg sm:text-xl text-white leading-none">
                Google Drive Assets
              </h2>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">{folderPath}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!needsAuth && user && (
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 bg-white/10 hover:bg-white/15 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {isCheckingAuth ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>Checking Google sign-in...</span>
            </div>
          ) : needsAuth ? (
            <div className="py-8 flex flex-col items-center text-center max-w-md mx-auto">
              <FolderOpen className="w-10 h-10 text-amber-400 mb-3" />
              <h3 className="font-display font-bold text-xl text-white">
                Connect Google Drive
              </h3>
              <p className="mt-2 text-xs sm:text-sm text-slate-300 leading-relaxed">
                Sign in with Google so Battle Drive can read your <span className="text-white font-medium">work/other projects/racing</span> folder, optimize your vehicle and map <span className="text-white font-medium">.glb</span> files in the browser, and save them as the game's defaults.
              </p>

              {/* Official-style Sign in with Google button */}
              <button
                type="button"
                disabled={isLoggingIn}
                onClick={() => void handleLogin()}
                className="mt-5 inline-flex items-center gap-3 rounded bg-white hover:bg-slate-100 active:scale-[0.99] text-[#1f1f1f] px-4 py-2.5 text-sm font-medium shadow-md transition-all cursor-pointer disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>{isLoggingIn ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>

              {authNotice && (
                <p className="mt-3 text-xs text-rose-300">{authNotice}</p>
              )}
            </div>
          ) : (
            <>
              {/* Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={scanning || syncing || !token}
                    onClick={() => token && void runScan(token, false)}
                    className="flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                    <span>Rescan racing folder</span>
                  </button>
                  <button
                    type="button"
                    disabled={scanning || syncing || !token}
                    onClick={() => token && void runScan(token, true)}
                    className="rounded px-2.5 py-1.5 text-xs text-slate-300 bg-white/5 hover:bg-white/10 disabled:opacity-50 cursor-pointer"
                  >
                    Search all Drive
                  </button>
                </div>

                {user?.email && (
                  <span className="text-[11px] text-slate-400 truncate">{user.email}</span>
                )}
              </div>

              {usedFallback && !scanning && files.length === 0 && (
                <div className="rounded-md bg-amber-500/10 border border-amber-400/30 px-3 py-2 text-xs text-amber-200">
                  Could not find <span className="font-mono">My Drive/work/other projects/racing</span>. Try <span className="font-medium">Search all Drive</span> above.
                </div>
              )}

              {scanError && (
                <div className="rounded-md bg-rose-500/10 border border-rose-400/30 px-3 py-2 text-xs text-rose-200">
                  {scanError}
                </div>
              )}

              {/* Live Drive file list */}
              {scanning ? (
                <div className="space-y-2 py-2">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-12 rounded-md bg-white/5 animate-pulse" />
                  ))}
                </div>
              ) : files.length === 0 ? (
                <div className="rounded-md border border-white/10 bg-black/25 px-4 py-6 text-center text-xs text-slate-400">
                  No <span className="text-slate-200">.glb</span> or <span className="text-slate-200">.gltf</span> files found in this location yet.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {files.map((f) => {
                    const assigned = slotAssignments[f.id] ?? 'skip';
                    return (
                      <div
                        key={f.id}
                        className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-md bg-white/5 border border-white/10 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-sm font-medium text-white truncate">
                            {f.name}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono-num flex items-center gap-2">
                            <span>{formatBytes(f.sizeBytes)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{f.folderPath}</span>
                          </div>
                        </div>

                        <select
                          value={assigned}
                          disabled={syncing}
                          onChange={(e) =>
                            setSlotAssignments((prev) => ({
                              ...prev,
                              [f.id]: e.target.value as AssetSlot | 'skip',
                            }))
                          }
                          className="rounded bg-[#11151d] border border-white/15 px-2 py-1 text-xs text-slate-100 cursor-pointer focus:outline-none focus:border-amber-400"
                        >
                          {SLOT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Optimize & Save Action */}
              {files.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-[11px] text-slate-400">
                    {syncProgressText ? (
                      <span className="flex items-center gap-1.5 text-amber-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{syncProgressText}</span>
                      </span>
                    ) : (
                      <span>Textures auto-scaled (512px vehicles, 1024px map) & saved as defaults.</span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={syncing || assignedCount === 0}
                    onClick={() => void handleSyncSelected()}
                    className="flex items-center gap-2 rounded-md px-4 py-2 text-xs sm:text-sm font-display font-bold tracking-wide text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                  >
                    {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    <span>Optimize & Set Default ({assignedCount})</span>
                  </button>
                </div>
              )}
            </>
          )}

          {/* Saved Lightweight Defaults (always visible so users can inspect/download/reset) */}
          {cachedEntries.length > 0 && (
            <div className="pt-3 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-200">
                  Saved Default Assets ({cachedEntries.length})
                </h3>
                {!confirmClearAll ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="text-[11px] text-rose-300 hover:text-rose-200 cursor-pointer"
                  >
                    Clear all
                  </button>
                ) : (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-rose-200">Revert all to built-in?</span>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearAll(false);
                        void onClearAllCached();
                      }}
                      className="rounded px-2 py-0.5 bg-rose-500 text-white font-medium cursor-pointer"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="text-slate-300 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                {cachedEntries.map((entry) => (
                  <div
                    key={entry.slot}
                    className="flex items-center justify-between gap-2 rounded-md bg-black/30 border border-white/10 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs text-white font-medium flex items-center gap-1.5 truncate">
                        <span className="uppercase text-[10px] font-bold text-amber-400 shrink-0">
                          {entry.slot}
                        </span>
                        <span className="truncate">{entry.fileName}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono-num">
                        {formatBytes(entry.stats.originalBytes)} → {formatBytes(entry.stats.optimizedBytes)}
                        {' · '}
                        {entry.stats.triangleCount.toLocaleString()} tris
                        {entry.stats.texturesDownscaled > 0
                          ? ` · ${entry.stats.texturesDownscaled} tex resized`
                          : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => triggerGlbDownload(entry.buffer, entry.fileName)}
                        title="Download lightweight .glb"
                        className="rounded p-1.5 text-slate-200 bg-white/10 hover:bg-white/15 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRemoveCachedAsset(entry.slot)}
                        title="Remove saved default"
                        className="rounded p-1.5 text-rose-300 bg-white/10 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
