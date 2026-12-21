import { useRef, type ChangeEvent } from 'react';
import { Volume2, VolumeX, Play, RotateCw, Upload, FlipHorizontal2, RotateCcw, HardDrive, Map as MapIcon } from 'lucide-react';
import { VEHICLES, VEHICLE_MAP, type VehicleId } from '../game/types';

export interface CustomModelBadge {
  fileName: string;
  wheelCount: number;
}

interface GarageMenuProps {
  selectedId: VehicleId;
  bestScore: number;
  muted: boolean;
  customModels: Partial<Record<VehicleId, CustomModelBadge>>;
  activeCustomModel: CustomModelBadge | null;
  activeMapName: string | null;
  glbStatus: { loading: boolean; error: string | null };
  mapStatus: { loading: boolean; label: string | null; error: string | null };
  onSelect: (id: VehicleId) => void;
  onStart: () => void;
  onToggleMute: () => void;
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

export function GarageMenu({
  selectedId,
  bestScore,
  muted,
  customModels,
  activeCustomModel,
  activeMapName,
  glbStatus,
  mapStatus,
  onSelect,
  onStart,
  onToggleMute,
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

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-3 sm:p-5">
      {/* Top Bar: Clean Wordmark + Best Score + Mute */}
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

        <div className="pointer-events-auto flex items-center gap-2 shrink-0">
          {bestScore > 0 && (
            <div className="hud-surface rounded-md px-3 py-1.5 text-right">
              <div className="text-[10px] text-slate-400 leading-none">Best</div>
              <div className="font-mono-num text-sm sm:text-base font-bold text-amber-400 mt-0.5 leading-none">
                {bestScore.toLocaleString()}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={onOpenDriveSync}
            className="hud-surface hover:bg-white/10 transition-colors rounded-md px-2.5 py-2 flex items-center gap-1.5 text-xs font-medium text-slate-100 cursor-pointer whitespace-nowrap"
          >
            <HardDrive className="w-4 h-4 text-amber-400" />
            <span className="hidden sm:inline">Drive Assets</span>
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
        {/* Compact Vehicle Selector + Stats Rail */}
        <div className="pointer-events-auto w-[260px] sm:w-[300px] lg:w-[320px] flex flex-col gap-1.5 sm:gap-2">
          <div className="grid grid-cols-2 gap-1.5">
            {VEHICLES.map((v) => {
              const isSelected = v.id === selectedId;
              const hasCustom = Boolean(customModels[v.id]);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onSelect(v.id)}
                  className="text-left rounded-md px-2.5 py-2 transition-all cursor-pointer border"
                  style={{
                    background: isSelected ? 'rgba(18, 22, 30, 0.94)' : 'rgba(11, 14, 19, 0.78)',
                    borderColor: isSelected ? v.accentHex : 'rgba(255,255,255,0.1)',
                    boxShadow: isSelected ? `0 0 0 1px ${v.accentHex}33` : 'none',
                  }}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-display font-bold text-sm sm:text-base tracking-wide text-white leading-none whitespace-nowrap">
                      {v.name}
                    </span>
                    <span
                      className="w-2 h-2 rounded-sm shrink-0"
                      style={{ backgroundColor: v.accentHex }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                    {hasCustom ? 'Custom GLB' : v.tagline}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Vehicle Stat Bars + Custom .GLB Model Controls */}
          <div className="hud-surface-strong rounded-md px-3 py-2.5">
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="font-display font-bold text-base tracking-wide text-white leading-none">
                {active.name}
              </span>
              <span className="font-mono-num text-[11px] text-slate-300">
                {Math.round(active.physics.maxSpeed * 3.6)} km/h
              </span>
            </div>
            <div className="space-y-1.5">
              {STAT_ROWS.map((row) => {
                const value = active.stats[row.key];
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
              {/* Vehicle .GLB row */}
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

                {activeCustomModel && !glbStatus.error && (
                  <div className="text-[10px] text-slate-300/90 flex items-center gap-1.5 min-w-0">
                    <span className="truncate">{activeCustomModel.fileName}</span>
                    <span aria-hidden="true" className="text-white/25 shrink-0">·</span>
                    <span className="shrink-0 font-mono-num">
                      {activeCustomModel.wheelCount} {activeCustomModel.wheelCount === 1 ? 'wheel' : 'wheels'}
                    </span>
                  </div>
                )}

                {glbStatus.error && (
                  <div className="text-[10px] text-rose-300 leading-snug">
                    {glbStatus.error}
                  </div>
                )}
              </div>

              {/* Map .GLB row (matching style right alongside vehicle) */}
              <div className="pt-1.5 border-t border-white/10 flex flex-col gap-1">
                <div className="flex items-center justify-between gap-1.5">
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
                      aria-label="Revert to built-in Coastal Island map"
                      className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-200 bg-white/10 hover:bg-white/15 hover:text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Island</span>
                    </button>
                  )}
                </div>

                {mapStatus.loading && mapStatus.label && (
                  <div className="text-[10px] text-amber-300 truncate">
                    {mapStatus.label}
                  </div>
                )}

                {activeMapName && !mapStatus.loading && !mapStatus.error && (
                  <div className="text-[10px] text-slate-300/90 flex items-center gap-1.5 min-w-0">
                    <span className="truncate">{activeMapName}</span>
                    <span aria-hidden="true" className="text-white/25 shrink-0">·</span>
                    <span className="shrink-0">Custom Map</span>
                  </div>
                )}

                {mapStatus.error && (
                  <div className="text-[10px] text-rose-300 leading-snug">
                    {mapStatus.error}
                  </div>
                )}
              </div>
            </div>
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
            <span><strong className="text-white">Tab</strong> Map</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span><strong className="text-white">R</strong> Reset</span>
          </div>
        </div>
      </div>
    </div>
  );
}
