import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { Play, RotateCcw, SlidersHorizontal, Smartphone, Upload, Warehouse } from 'lucide-react';
import { BattleDriveEngine } from './game/engine';
import {
  DEFAULT_TOUCH_LAYOUT,
  type HudSnapshot,
  type InputState,
  type TouchLayoutConfig,
  type VehicleId,
} from './game/types';
import { GarageMenu, type CustomModelBadge } from './components/GarageMenu';
import { DriveSyncModal } from './components/DriveSyncModal';
import { TacticalHud } from './components/TacticalHud';
import { GameOverOverlay } from './components/GameOverOverlay';
import type { IslandMapData } from './components/Minimap';
import {
  clearAllCachedAssets,
  deleteCachedAsset,
  loadAllCachedAssets,
  saveCachedAsset,
  type CachedGlbAsset,
} from './game/assetCache';
import { optimizeGlbBuffer, type GlbOptimizationStats } from './game/assetOptimizer';
import { classifyDriveGlb, type AssetSlot } from './services/googleDrive';

const TOUCH_LAYOUT_KEY = 'battle_drive_touch_layout_v1';

const INITIAL_HUD: HudSnapshot = {
  mode: 'menu',
  vehicleId: 'uaz',
  speedKmh: 0,
  rpmRatio: 0,
  gear: 'N',
  score: 0,
  bestScore: 0,
  timeLeft: 120,
  armorPct: 100,
  isDrifting: false,
  driftPoints: 0,
  driftMultiplier: 1,
  surface: 'asphalt',
  takedowns: 0,
  supplyDrops: 0,
  bestCombo: 1,
  topSpeedKmh: 0,
  distanceKm: 0,
  gameOverReason: null,
  supplyDropActive: false,
  supplyDropDistance: 0,
  supplyDropX: 0,
  supplyDropZ: 0,
  supplyDropLanded: false,
  playerX: 0,
  playerZ: 0,
  playerYaw: 0,
  rivals: [],
  muted: false,
  cameraLabel: 'Chase',
  toast: null,
  hitFlash: 0,
};

function loadSavedTouchLayout(): TouchLayoutConfig {
  try {
    const raw = localStorage.getItem(TOUCH_LAYOUT_KEY);
    if (!raw) return DEFAULT_TOUCH_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<TouchLayoutConfig>;
    if (!parsed.slots) return DEFAULT_TOUCH_LAYOUT;
    return {
      opacity: typeof parsed.opacity === 'number' ? parsed.opacity : DEFAULT_TOUCH_LAYOUT.opacity,
      slots: {
        left: parsed.slots.left ?? DEFAULT_TOUCH_LAYOUT.slots.left,
        right: parsed.slots.right ?? DEFAULT_TOUCH_LAYOUT.slots.right,
        drift: parsed.slots.drift ?? DEFAULT_TOUCH_LAYOUT.slots.drift,
        brake: parsed.slots.brake ?? DEFAULT_TOUCH_LAYOUT.slots.brake,
        gas: parsed.slots.gas ?? DEFAULT_TOUCH_LAYOUT.slots.gas,
      },
    };
  } catch {
    return DEFAULT_TOUCH_LAYOUT;
  }
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BattleDriveEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mapData, setMapData] = useState<IslandMapData | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [touchLayout, setTouchLayout] = useState<TouchLayoutConfig>(() => loadSavedTouchLayout());
  const [editControls, setEditControls] = useState(false);
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [dismissRotate, setDismissRotate] = useState(false);
  const [customModels, setCustomModels] = useState<Partial<Record<VehicleId, CustomModelBadge>>>({});
  const [glbStatus, setGlbStatus] = useState<{ loading: boolean; error: string | null }>({
    loading: false,
    error: null,
  });
  const [isDragOver, setIsDragOver] = useState(false);
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [cachedAssets, setCachedAssets] = useState<Partial<Record<AssetSlot, CachedGlbAsset>>>({});
  const [activeMapName, setActiveMapName] = useState<string | null>(null);
  const [mapStatus, setMapStatus] = useState<{ loading: boolean; label: string | null; error: string | null }>({
    loading: false,
    label: null,
    error: null,
  });

  // Detect narrow portrait mobile viewports to gently recommend landscape play
  useEffect(() => {
    const check = () => {
      const portrait = window.innerHeight > window.innerWidth * 1.1 && window.innerWidth < 680;
      setIsPortraitMobile(portrait);
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    try {
      const engine = new BattleDriveEngine(mount, (snap) => {
        setHud(snap);
      });
      engineRef.current = engine;
      const md = engine.getWorldMapData();
      setMapData({
        coastCanvas: md.coastCanvas,
        mapWorldRadius: md.mapWorldRadius,
        landmarks: md.landmarks,
      });

      // Hydrate previously synced & optimized default .glb vehicles/map from IndexedDB
      void loadAllCachedAssets().then(async (assets) => {
        if (engineRef.current !== engine || assets.length === 0) return;
        const mapBySlot: Partial<Record<AssetSlot, CachedGlbAsset>> = {};
        const badges: Partial<Record<VehicleId, CustomModelBadge>> = {};
        for (const asset of assets) {
          mapBySlot[asset.slot] = asset;
          try {
            if (asset.slot === 'map') {
              const info = await engine.importMapGlb(asset.buffer.slice(0), asset.fileName);
              if (engineRef.current !== engine) return;
              setActiveMapName(info.mapName);
              setMapData({
                coastCanvas: info.coastCanvas,
                mapWorldRadius: info.mapWorldRadius,
                landmarks: info.landmarks,
              });
            } else {
              const info = await engine.importVehicleGlb(
                asset.slot,
                asset.buffer.slice(0),
                asset.fileName,
                Boolean(asset.flipped),
                true,
              );
              badges[asset.slot] = { fileName: info.fileName, wheelCount: info.wheelCount };
            }
          } catch {
            // Skip any corrupted cache entry safely
          }
        }
        setCachedAssets(mapBySlot);
        if (Object.keys(badges).length > 0) {
          setCustomModels((prev) => ({ ...prev, ...badges }));
        }
      });
    } catch {
      setWebglError('WebGL is unavailable in this browser. Please enable hardware acceleration and reload.');
    }

    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleChangeTouchLayout = useCallback((next: TouchLayoutConfig) => {
    setTouchLayout(next);
    try {
      localStorage.setItem(TOUCH_LAYOUT_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  }, []);

  const handleSetEditControls = useCallback((editing: boolean) => {
    setEditControls(editing);
    if (editing && hud.mode === 'playing') {
      engineRef.current?.togglePause();
    } else if (!editing && hud.mode === 'paused') {
      engineRef.current?.togglePause();
    }
  }, [hud.mode]);

  const handleSelectVehicle = useCallback((id: VehicleId) => {
    setGlbStatus({ loading: false, error: null });
    engineRef.current?.setVehicle(id);
  }, []);

  const handleSaveAndApplyAsset = useCallback(async (
    slot: AssetSlot,
    fileName: string,
    optimizedBuffer: ArrayBuffer,
    stats: GlbOptimizationStats,
  ) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (slot === 'map') {
      const info = await engine.importMapGlb(optimizedBuffer.slice(0), fileName);
      setActiveMapName(info.mapName);
      setMapData({
        coastCanvas: info.coastCanvas,
        mapWorldRadius: info.mapWorldRadius,
        landmarks: info.landmarks,
      });
      const entry: CachedGlbAsset = {
        slot: 'map',
        fileName,
        buffer: optimizedBuffer,
        stats,
        savedAt: Date.now(),
      };
      await saveCachedAsset(entry);
      setCachedAssets((prev) => ({ ...prev, map: entry }));
    } else {
      const info = await engine.importVehicleGlb(slot, optimizedBuffer.slice(0), fileName, false);
      setCustomModels((prev) => ({
        ...prev,
        [slot]: { fileName: info.fileName, wheelCount: info.wheelCount },
      }));
      const entry: CachedGlbAsset = {
        slot,
        fileName,
        buffer: optimizedBuffer,
        wheelCount: info.wheelCount,
        flipped: info.flipped,
        stats,
        savedAt: Date.now(),
      };
      await saveCachedAsset(entry);
      setCachedAssets((prev) => ({ ...prev, [slot]: entry }));
    }
  }, []);

  const handleImportGlb = useCallback(async (file: File) => {
    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.glb') && !ext.endsWith('.gltf')) {
      setGlbStatus({ loading: false, error: 'Please select a .glb or .gltf file.' });
      return;
    }
    const targetId = hud.vehicleId;
    const engine = engineRef.current;
    if (!engine) return;
    setGlbStatus({ loading: true, error: null });
    try {
      const raw = await file.arrayBuffer();
      const optimized = await optimizeGlbBuffer(raw, 'vehicle');
      await handleSaveAndApplyAsset(targetId, file.name, optimized.buffer, optimized.stats);
      setGlbStatus({ loading: false, error: null });
    } catch {
      setGlbStatus({ loading: false, error: 'Could not load that model. Use a valid self-contained .glb file.' });
    }
  }, [hud.vehicleId, handleSaveAndApplyAsset]);

  const handleFlipGlb = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setGlbStatus({ loading: true, error: null });
    try {
      const info = await engine.flipCustomVehicle(hud.vehicleId);
      if (info) {
        setCustomModels((prev) => ({
          ...prev,
          [hud.vehicleId]: { fileName: info.fileName, wheelCount: info.wheelCount },
        }));
        const existing = cachedAssets[hud.vehicleId];
        if (existing) {
          const updated: CachedGlbAsset = { ...existing, flipped: info.flipped };
          await saveCachedAsset(updated);
          setCachedAssets((prev) => ({ ...prev, [hud.vehicleId]: updated }));
        }
      }
      setGlbStatus({ loading: false, error: null });
    } catch {
      setGlbStatus({ loading: false, error: 'Failed to re-orient model.' });
    }
  }, [hud.vehicleId, cachedAssets]);

  const handleClearGlb = useCallback(() => {
    engineRef.current?.clearCustomVehicle(hud.vehicleId);
    setCustomModels((prev) => {
      const next = { ...prev };
      delete next[hud.vehicleId];
      return next;
    });
    setCachedAssets((prev) => {
      const next = { ...prev };
      delete next[hud.vehicleId];
      return next;
    });
    void deleteCachedAsset(hud.vehicleId);
    setGlbStatus({ loading: false, error: null });
  }, [hud.vehicleId]);

  const handleClearMap = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const md = engine.clearCustomMap();
    setActiveMapName(null);
    setMapData({
      coastCanvas: md.coastCanvas,
      mapWorldRadius: md.mapWorldRadius,
      landmarks: md.landmarks,
    });
    setCachedAssets((prev) => {
      const next = { ...prev };
      delete next.map;
      return next;
    });
    void deleteCachedAsset('map');
  }, []);

  const handleRemoveCachedAsset = useCallback(async (slot: AssetSlot) => {
    if (slot === 'map') {
      handleClearMap();
      return;
    }
    engineRef.current?.clearCustomVehicle(slot);
    setCustomModels((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
    setCachedAssets((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
    await deleteCachedAsset(slot);
  }, [handleClearMap]);

  const handleClearAllCached = useCallback(async () => {
    const engine = engineRef.current;
    if (engine) {
      (['uaz', 'buggy', 'dacia', 'mirado'] as VehicleId[]).forEach((v) => engine.clearCustomVehicle(v));
      const md = engine.clearCustomMap();
      setMapData({
        coastCanvas: md.coastCanvas,
        mapWorldRadius: md.mapWorldRadius,
        landmarks: md.landmarks,
      });
    }
    setCustomModels({});
    setCachedAssets({});
    setActiveMapName(null);
    await clearAllCachedAssets();
  }, []);

  const handleGarageDragOver = useCallback((e: DragEvent<HTMLElement>) => {
    if (hud.mode !== 'menu') return;
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      if (!isDragOver) setIsDragOver(true);
    }
  }, [hud.mode, isDragOver]);

  const handleGarageDragLeave = useCallback((e: DragEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  }, []);

  const handleImportMapGlb = useCallback(async (file: File) => {
    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.glb') && !ext.endsWith('.gltf')) {
      setMapStatus({ loading: false, label: null, error: 'Select a .glb or .gltf map file.' });
      return;
    }
    const engine = engineRef.current;
    if (!engine) return;
    setMapStatus({ loading: true, label: `Reading ${file.name}...`, error: null });
    try {
      const raw = await file.arrayBuffer();
      setMapStatus({ loading: true, label: 'Optimizing & baking terrain...', error: null });
      const info = await engine.importMapGlb(raw.slice(0), file.name);
      setActiveMapName(info.mapName);
      setMapData({
        coastCanvas: info.coastCanvas,
        mapWorldRadius: info.mapWorldRadius,
        landmarks: info.landmarks,
      });
      // Cache raw map buffer (textures are downscaled live on boot inside gltfMapLoader)
      const entry: CachedGlbAsset = {
        slot: 'map',
        fileName: file.name,
        buffer: raw,
        stats: {
          originalBytes: raw.byteLength,
          optimizedBytes: raw.byteLength,
          triangleCount: 0,
          meshCount: 0,
          texturesDownscaled: 0,
        },
        savedAt: Date.now(),
      };
      void saveCachedAsset(entry);
      setCachedAssets((prev) => ({ ...prev, map: entry }));
      setMapStatus({ loading: false, label: null, error: null });
    } catch {
      setMapStatus({ loading: false, label: null, error: 'Could not load that map .glb file.' });
    }
  }, []);

  const handleGarageDrop = useCallback((e: DragEvent<HTMLElement>) => {
    if (hud.mode !== 'menu') return;
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (classifyDriveGlb(file.name) === 'map') {
      void handleImportMapGlb(file);
    } else {
      void handleImportGlb(file);
    }
  }, [hud.mode, handleImportGlb, handleImportMapGlb]);

  const handleStart = useCallback(() => {
    // Best-effort landscape lock on mobile browsers that support it
    try {
      const orient = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
      orient?.lock?.('landscape')?.catch(() => {});
    } catch {
      // ignore unsupported orientation lock
    }
    setEditControls(false);
    engineRef.current?.startGame();
  }, []);

  const handleReturnMenu = useCallback(() => {
    setEditControls(false);
    engineRef.current?.returnToMenu();
  }, []);

  const handleTogglePause = useCallback(() => {
    setEditControls(false);
    engineRef.current?.togglePause();
  }, []);

  const handleReset = useCallback(() => {
    engineRef.current?.resetVehicle();
  }, []);

  const handleToggleCamera = useCallback(() => {
    engineRef.current?.toggleCamera();
  }, []);

  const handleToggleMute = useCallback(() => {
    engineRef.current?.toggleMute();
  }, []);

  const handleTouchInput = useCallback((partial: Partial<InputState>) => {
    engineRef.current?.setTouchInput(partial);
  }, []);

  return (
    <main
      className="relative w-screen h-screen overflow-hidden bg-[#0b0d10]"
      onDragOver={handleGarageDragOver}
      onDragLeave={handleGarageDragLeave}
      onDrop={handleGarageDrop}
    >
      {/* Isolated WebGL canvas container */}
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />

      {isDragOver && hud.mode === 'menu' && (
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center bg-black/55 border-2 border-dashed border-amber-400">
          <div className="hud-surface-strong rounded-lg px-6 py-4 flex items-center gap-3">
            <Upload className="w-6 h-6 text-amber-400" />
            <span className="font-display font-bold text-xl text-white">
              Drop .GLB file to load vehicle or map
            </span>
          </div>
        </div>
      )}

      {webglError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0d10] p-6 text-center">
          <div className="hud-surface-strong max-w-md rounded-lg p-6">
            <h2 className="font-display font-bold text-2xl text-white">3D Renderer Unavailable</h2>
            <p className="mt-2 text-sm text-slate-300">{webglError}</p>
          </div>
        </div>
      )}

      {!webglError && hud.mode === 'menu' && (
        <GarageMenu
          selectedId={hud.vehicleId}
          bestScore={hud.bestScore}
          muted={hud.muted}
          customModels={customModels}
          activeCustomModel={customModels[hud.vehicleId] ?? null}
          activeMapName={activeMapName}
          glbStatus={glbStatus}
          mapStatus={mapStatus}
          onSelect={handleSelectVehicle}
          onStart={handleStart}
          onToggleMute={handleToggleMute}
          onImportGlb={(f) => void handleImportGlb(f)}
          onImportMapGlb={(f) => void handleImportMapGlb(f)}
          onFlipGlb={() => void handleFlipGlb()}
          onClearGlb={handleClearGlb}
          onOpenDriveSync={() => setDriveModalOpen(true)}
          onClearMap={handleClearMap}
        />
      )}

      {!webglError && (
        <DriveSyncModal
          open={driveModalOpen}
          cachedAssets={cachedAssets}
          onClose={() => setDriveModalOpen(false)}
          onSaveAndApplyAsset={handleSaveAndApplyAsset}
          onRemoveCachedAsset={handleRemoveCachedAsset}
          onClearAllCached={handleClearAllCached}
        />
      )}

      {!webglError && (hud.mode === 'playing' || hud.mode === 'paused') && (
        <TacticalHud
          hud={hud}
          mapData={mapData}
          touchLayout={touchLayout}
          editControls={editControls}
          onChangeTouchLayout={handleChangeTouchLayout}
          onSetEditControls={handleSetEditControls}
          onTouchInput={handleTouchInput}
          onReset={handleReset}
          onToggleCamera={handleToggleCamera}
          onToggleMute={handleToggleMute}
          onTogglePause={handleTogglePause}
        />
      )}

      {!webglError && hud.mode === 'paused' && !editControls && (
        <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-black/55">
          <div className="hud-surface-strong rounded-lg w-full max-w-xs p-5 text-center border border-white/15">
            <h2 className="font-display font-extrabold text-3xl text-white tracking-tight">
              PAUSED
            </h2>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleTogglePause}
                className="flex items-center justify-center gap-2 rounded-md py-2.5 font-display font-bold text-lg text-slate-950 bg-amber-400 hover:bg-amber-300 transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-slate-950" />
                <span>Resume</span>
              </button>
              <button
                type="button"
                onClick={() => setEditControls(true)}
                className="flex items-center justify-center gap-2 rounded-md py-2 font-display font-bold text-base text-amber-300 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>Customize Controls</span>
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="flex items-center justify-center gap-2 rounded-md py-2 font-display font-bold text-base text-slate-200 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                onClick={handleReturnMenu}
                className="flex items-center justify-center gap-2 rounded-md py-2 font-display font-bold text-base text-slate-200 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
              >
                <Warehouse className="w-4 h-4" />
                <span>Vehicles</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {!webglError && hud.mode === 'gameover' && (
        <GameOverOverlay
          hud={hud}
          onPlayAgain={handleStart}
          onGarage={handleReturnMenu}
        />
      )}

      {/* Gentle Rotate-to-Landscape Prompt for Narrow Portrait Phones */}
      {isPortraitMobile && !dismissRotate && !webglError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/85 text-center">
          <div className="hud-surface-strong rounded-lg max-w-xs p-6 border border-amber-400/40 flex flex-col items-center">
            <Smartphone className="w-12 h-12 text-amber-400 rotate-90 mb-3" />
            <h2 className="font-display font-bold text-2xl text-white">Rotate to Landscape</h2>
            <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
              Battle Drive is designed for wide landscape screens with customizable steering and pedal controls.
            </p>
            <button
              type="button"
              onClick={() => setDismissRotate(true)}
              className="mt-4 rounded-md px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 cursor-pointer"
            >
              Continue Anyway
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
