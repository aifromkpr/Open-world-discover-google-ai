import { useRef, useState, type ChangeEvent } from 'react';
import {
  Coins,
  FlipHorizontal2,
  HardDrive,
  Map as MapIcon,
  MonitorCog,
  Play,
  RotateCcw,
  RotateCw,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  type AiMission,
  UPGRADE_META,
  type UpgradeKey,
  VEHICLE_MAP,
  type VehicleId,
  type VehicleUpgrades,
} from '../game/types';

export interface CustomModelBadge {
  fileName: string;
  wheelCount: number;
}

interface GarageMenuProps {
  selectedId: VehicleId;
  bestScore: number;
  coins: number;
  upgrades: VehicleUpgrades;
  activeMission: AiMission | null;
  missionLoading: boolean;
  missionError: string | null;
  muted: boolean;
  customModels: Partial<Record<VehicleId, CustomModelBadge>>;
  activeCustomModel: CustomModelBadge | null;
  activeMapName: string | null;
  glbStatus: { loading: boolean; error: string | null };
  mapStatus: { loading: boolean; label: string | null; error: string | null };
  onSelect: (id: VehicleId) => void;
  onStart: () => void;
  onToggleMute: () => void;
  onOpenGraphics: () => void;
  onBuyUpgrade: (key: UpgradeKey) => void;
  onGenerateMission: () => void;
  onImportGlb: (file: File) => void;
  onImportMapGlb: (file: File) => void;
  onFlipGlb: () => void;
  onClearGlb: () => void;
  onOpenDriveSync: () => void;
  onClearMap: () => void;
}

const STAT_ROWS: Array<{ key: 'speed' | 'acceleration' | 'grip' | 'drift'; label: string }> = [
  { key: 'speed', label: 'Speed' },
  { key: 'acceleration', label: 'Acceleration' },
  { key: 'grip', label: 'Grip' },
  { key: 'drift', label: 'Drift' },
];

type GarageTab = 'vehicle' | 'upgrades' | 'mission';

export function GarageMenu({
  selectedId,
  bestScore,
  coins,
  upgrades,
  activeMission,
  missionLoading,
  missionError,
  muted,
  activeCustomModel,
  activeMapName,
  glbStatus,
  mapStatus,
  onStart,
  onToggleMute,
  onOpenGraphics,
  onBuyUpgrade,
  onGenerateMission,
  onImportGlb,
  onImportMapGlb,
  onFlipGlb,
  onClearGlb,
  onOpenDriveSync,
  onClearMap,
}: GarageMenuProps) {
  const active = VEHICLE_MAP[selectedId];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mapInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<GarageTab>('vehicle');

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onImportGlb(file);
  };

  const handleMapFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onImportMapGlb(file);
  };

  const missionUnit =
    activeMission?.goalType === 'distance'
      ? 'km'
      : activeMission?.goalType === 'coins'
        ? 'coins'
        : activeMission?.goalType === 'takedowns'
          ? 'takedowns'
          : 'pts';

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-3 sm:p-5">
      {/* Top Bar: Clean Wordmark + Coins + Best Score + Graphics + Drive + Mute */}
      <div className="flex items-start justify-between gap-3">
        <div className="pointer-events-auto">
          <h1 className="font-display font-extrabold tracking-tight text-2xl sm:text-4xl lg:text-5xl leading-none text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]">
            OPEN WORLD: <span className="text-amber-400">BATTLE DRIVE</span>
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] sm:text-sm text-slate-200/90 drop-shadow-[0_1px_6px_rgba(0,0,0,0.75)]">
            <input
              ref={mapInputRef}
              type="file"
              accept=".glb,.gltf"
              className="hidden"
              onChange={handleMapFileChange}
            />
            {mapStatus.loading ? (
              <span className="text-amber-300 font-medium">{mapStatus.label ?? 'Loading map...'}</span>
            ) : activeMapName ? (
              <>
                <span className="text-amber-300 font-medium truncate max-w-[180px] sm:max-w-xs">{activeMapName}</span>
                <button
                  type="button"
                  onClick={() => mapInputRef.current?.click()}
                  className="text-[10px] underline text-slate-200 hover:text-white cursor-pointer"
                >
                  Replace
                </button>
                <button
                  type="button"
                  onClick={onClearMap}
                  className="text-[10px] underline text-slate-300 hover:text-white cursor-pointer"
                >
                  Built-in Island
                </button>
              </>
            ) : (
              <>
                <span>Coastal Island Map</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => mapInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] sm:text-[11px] font-medium bg-black/55 hover:bg-black/75 border border-white/15 text-amber-300 cursor-pointer"
                >
                  <MapIcon className="w-3 h-3" />
                  <span>Import Map .GLB</span>
                </button>
              </>
            )}
            {mapStatus.error && (
              <span className="text-[11px] text-rose-300">{mapStatus.error}</span>
            )}
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Banked Coins Counter */}
          <div className="hud-surface rounded-md px-2.5 sm:px-3 py-1.5 flex items-center gap-1.5">
            <Coins className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="text-right leading-none">
              <div className="text-[9px] text-slate-400">Coins</div>
              <div className="font-mono-num text-sm font-bold text-amber-300 mt-0.5">
                {coins.toLocaleString()}
              </div>
            </div>
          </div>

          {bestScore > 0 && (
            <div className="hidden sm:block hud-surface rounded-md px-3 py-1.5 text-right leading-none">
              <div className="text-[9px] text-slate-400">Best</div>
              <div className="font-mono-num text-sm font-bold text-white mt-0.5">
                {bestScore.toLocaleString()}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenGraphics}
            title="Graphics Settings"
            aria-label="Graphics Settings"
            className="hud-surface hover:bg-white/10 transition-colors rounded-md p-2 text-slate-100 cursor-pointer"
          >
            <MonitorCog className="w-4 h-4 sm:w-5 sm:h-5 text-sky-300" />
          </button>

          <button
            type="button"
            onClick={onOpenDriveSync}
            className="hud-surface hover:bg-white/10 transition-colors rounded-md px-2.5 py-2 flex items-center gap-1.5 text-xs font-medium text-slate-100 cursor-pointer whitespace-nowrap"
          >
            <HardDrive className="w-4 h-4 text-amber-400" />
            <span className="hidden md:inline">Drive Assets</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="hud-surface hover:bg-white/10 transition-colors rounded-md p-2 text-slate-200 cursor-pointer"
          >
            {muted ? <VolumeX className="w-4 h-4 sm:w-5 sm:h-5" /> : <Volume2 className="w-4 h-4 sm:w-5 sm:h-5" />}
          </button>
        </div>
      </div>

      {/* Landscape-Friendly Bottom/Left Split keeping center 3D preview wide open */}
      <div className="flex flex-row items-end justify-between gap-3 mt-auto">
        {/* Compact Single Tabbed Garage Card (Vehicle / Upgrades / AI Mission) */}
        <div className="pointer-events-auto w-[270px] sm:w-[310px] lg:w-[330px] flex flex-col gap-1.5">
          <div className="hud-surface-strong rounded-md px-3 py-2.5 border" style={{ borderColor: `${active.accentHex}55` }}>
            {/* Compact Tab Selector */}
            <div className="grid grid-cols-3 gap-1 mb-2.5 p-0.5 bg-white/5 rounded">
              <button
                type="button"
                onClick={() => setTab('vehicle')}
                className={`rounded py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  tab === 'vehicle' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                Vehicle
              </button>
              <button
                type="button"
                onClick={() => setTab('upgrades')}
                className={`flex items-center justify-center gap-1 rounded py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  tab === 'upgrades' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Wrench className="w-3 h-3" />
                <span>Upgrades</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('mission')}
                className={`flex items-center justify-center gap-1 rounded py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  tab === 'mission' ? 'bg-sky-400 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>AI Quest</span>
              </button>
            </div>

            {tab === 'vehicle' && (
              <>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: active.accentHex }} />
                    <span className="font-display font-bold text-lg tracking-wide text-white leading-none truncate">
                      {activeCustomModel ? 'CUSTOM BUGGY' : active.name}
                    </span>
                  </div>
                  <span className="font-mono-num text-[11px] text-slate-300 shrink-0">
                    {Math.round(active.physics.maxSpeed * (1 + upgrades.engine * 0.07) * 3.6)} km/h
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 mb-2 truncate">
                  {activeCustomModel ? activeCustomModel.fileName : active.tagline}
                </div>
                <div className="space-y-1.5">
                  {STAT_ROWS.map((row) => {
                    const value = Math.min(
                      100,
                      active.stats[row.key] +
                        (row.key === 'speed' || row.key === 'acceleration' ? upgrades.engine * 5 : 0) +
                        (row.key === 'drift' ? upgrades.drift * 5 : 0),
                    );
                    return (
                      <div key={row.key} className="flex items-center gap-2.5">
                        <span className="text-[11px] text-slate-300 w-18 shrink-0">{row.label}</span>
                        <div className="flex-1 h-1.5 bg-white/10 rounded-sm overflow-hidden">
                          <div
                            className="h-full transition-all duration-300 rounded-sm"
                            style={{
                              width: `${value}%`,
                              backgroundColor: active.accentHex,
                            }}
                          />
                        </div>
                        <span className="font-mono-num text-[10px] text-slate-300 w-6 text-right">
                          {value}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Custom 3D Model (.glb/.gltf) Controls: Vehicle + Map */}
                <div className="mt-2.5 pt-2 border-t border-white/10 flex flex-col gap-2">
                  <div className="flex flex-col gap-1">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".glb,.gltf"
                      className="hidden"
                      onChange={handleFileChange}
                    />
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        disabled={glbStatus.loading}
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium text-slate-100 bg-white/10 hover:bg-white/15 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3 h-3 text-amber-400" />
                        <span>{glbStatus.loading ? 'Loading...' : activeCustomModel ? 'Replace Vehicle .GLB' : 'Import Vehicle .GLB'}</span>
                      </button>

                      {activeCustomModel && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={glbStatus.loading}
                            onClick={onFlipGlb}
                            title="Flip vehicle facing 180 degrees"
                            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-200 bg-white/10 hover:bg-white/15 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <FlipHorizontal2 className="w-3 h-3" />
                            <span>Flip 180°</span>
                          </button>
                          <button
                            type="button"
                            disabled={glbStatus.loading}
                            onClick={onClearGlb}
                            title="Revert to built-in vehicle"
                            aria-label="Revert to built-in vehicle"
                            className="flex items-center rounded p-1 text-slate-300 bg-white/10 hover:bg-white/15 hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    {glbStatus.error && (
                      <div className="text-[10px] text-rose-300 leading-snug">{glbStatus.error}</div>
                    )}
                  </div>

                  <div className="pt-1.5 border-t border-white/10 flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      disabled={mapStatus.loading}
                      onClick={() => mapInputRef.current?.click()}
                      className="flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium text-slate-100 bg-white/10 hover:bg-white/15 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <MapIcon className="w-3 h-3 text-amber-400" />
                      <span>{mapStatus.loading ? 'Loading map...' : activeMapName ? 'Replace Map .GLB' : 'Import Map .GLB'}</span>
                    </button>

                    {activeMapName && (
                      <button
                        type="button"
                        disabled={mapStatus.loading}
                        onClick={onClearMap}
                        title="Revert to built-in Coastal Island map"
                        className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-200 bg-white/10 hover:bg-white/15 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Island</span>
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}

            {tab === 'upgrades' && (
              <div className="space-y-2">
                <div className="text-[10px] text-slate-300">
                  Spend coins earned on the 5 km highway to boost your ride.
                </div>
                {UPGRADE_META.map((u) => {
                  const lvl = upgrades[u.key];
                  const isMax = lvl >= 3;
                  const cost = isMax ? 0 : u.costs[lvl];
                  const canBuy = !isMax && coins >= cost;
                  return (
                    <div key={u.key} className="flex items-center justify-between gap-2 bg-white/5 rounded px-2.5 py-1.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-white">{u.label}</span>
                          <span className="font-mono-num text-[10px] text-amber-300">Lv.{lvl}/3</span>
                        </div>
                        <div className="text-[10px] text-slate-400">{u.desc}</div>
                      </div>
                      <button
                        type="button"
                        disabled={!canBuy}
                        onClick={() => onBuyUpgrade(u.key)}
                        className={`rounded px-2.5 py-1 text-[11px] font-bold font-mono-num shrink-0 transition-colors ${
                          isMax
                            ? 'bg-emerald-500/20 text-emerald-300 cursor-default'
                            : canBuy
                              ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 cursor-pointer'
                              : 'bg-white/10 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        {isMax ? 'MAX' : `${cost}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {tab === 'mission' && (
              <div className="space-y-2.5">
                {activeMission ? (
                  <div className="bg-white/5 rounded p-2.5 border border-sky-400/30">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-display font-bold text-base text-white leading-tight">
                        {activeMission.title}
                      </div>
                      <span className="font-mono-num text-[11px] font-bold text-amber-300 shrink-0">
                        +{activeMission.rewardCoins}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 mt-1 leading-snug">
                      {activeMission.description}
                    </p>
                    <div className="mt-2">
                      <div className="flex items-center justify-between text-[10px] text-slate-300 mb-1">
                        <span>{activeMission.completed ? 'Completed' : 'Progress'}</span>
                        <span className="font-mono-num">
                          {activeMission.progress} / {activeMission.target} {missionUnit}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-white/10 rounded-sm overflow-hidden">
                        <div
                          className={`h-full rounded-sm transition-all ${
                            activeMission.completed ? 'bg-emerald-400' : 'bg-sky-400'
                          }`}
                          style={{
                            width: `${Math.min(100, (activeMission.progress / Math.max(0.01, activeMission.target)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Generate a fresh driving quest tailored to your car and earn bonus coins on completion.
                  </p>
                )}

                <button
                  type="button"
                  disabled={missionLoading}
                  onClick={onGenerateMission}
                  className="w-full flex items-center justify-center gap-1.5 rounded py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{missionLoading ? 'Generating Quest...' : activeMission ? 'New AI Quest' : 'Generate AI Quest'}</span>
                </button>

                {missionError && (
                  <div className="text-[10px] text-rose-300 leading-snug">{missionError}</div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom-Right Primary CTA & Hint */}
        <div className="pointer-events-auto flex flex-col items-end gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-slate-200/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]">
            <RotateCw className="w-3.5 h-3.5 text-amber-400" />
            <span>Drag vehicle to inspect</span>
          </div>

          <button
            type="button"
            onClick={onStart}
            className="flex items-center justify-center gap-2 rounded-md px-6 sm:px-8 py-2.5 sm:py-3.5 font-display font-bold text-lg sm:text-xl tracking-wide text-slate-950 bg-amber-400 hover:bg-amber-300 active:scale-[0.98] transition-all shadow-lg cursor-pointer whitespace-nowrap"
          >
            <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-slate-950" />
            <span>Start Drive</span>
          </button>

          <div className="hidden md:flex hud-surface rounded-md px-3 py-1.5 text-[11px] text-slate-300 items-center gap-2.5">
            <span><strong className="text-white">WASD</strong> Drive</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span><strong className="text-white">Space</strong> Drift</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span><strong className="text-white">C</strong> Camera</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span><strong className="text-white">Tab</strong> Map</span>
          </div>
        </div>
      </div>
    </div>
  );
}
