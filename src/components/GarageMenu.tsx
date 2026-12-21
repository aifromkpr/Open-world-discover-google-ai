import { Volume2, VolumeX, Play, RotateCw } from 'lucide-react';
import { VEHICLES, VEHICLE_MAP, type VehicleId } from '../game/types';

interface GarageMenuProps {
  selectedId: VehicleId;
  bestScore: number;
  muted: boolean;
  onSelect: (id: VehicleId) => void;
  onStart: () => void;
  onToggleMute: () => void;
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
  onSelect,
  onStart,
  onToggleMute,
}: GarageMenuProps) {
  const active = VEHICLE_MAP[selectedId];

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 sm:p-6">
      {/* Top Bar: Clean Wordmark + Best Score + Mute */}
      <div className="flex items-start justify-between gap-4">
        <div className="pointer-events-auto">
          <h1 className="font-display font-extrabold tracking-tight text-4xl sm:text-5xl leading-none text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]">
            OPEN WORLD: <span className="text-amber-400">BATTLE DRIVE</span>
          </h1>
          <p className="mt-1.5 text-xs sm:text-sm text-slate-200/90 drop-shadow-[0_1px_6px_rgba(0,0,0,0.75)] flex items-center gap-2">
            <span>4-Lane Highways</span>
            <span aria-hidden="true">·</span>
            <span>Off-Road Trails</span>
            <span aria-hidden="true">·</span>
            <span>Supply Drops &amp; Takedowns</span>
          </p>
        </div>

        <div className="pointer-events-auto flex items-center gap-3 shrink-0">
          {bestScore > 0 && (
            <div className="hud-surface rounded-md px-3.5 py-2 text-right">
              <div className="text-[11px] text-slate-400 leading-none">Best Score</div>
              <div className="font-mono-num text-base font-bold text-amber-400 mt-0.5 leading-none">
                {bestScore.toLocaleString()}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="hud-surface hover:bg-white/10 transition-colors rounded-md p-2.5 text-slate-200 cursor-pointer"
          >
            {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Middle / Bottom Split: Left Vehicle Selector Rail, Center Open for 3D Preview, Right Action */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mt-auto">
        {/* Vehicle Selection Rail */}
        <div className="pointer-events-auto w-full lg:w-[320px] flex flex-col gap-2">
          <div className="grid grid-cols-2 lg:grid-cols-1 gap-2">
            {VEHICLES.map((v) => {
              const isSelected = v.id === selectedId;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onSelect(v.id)}
                  className="text-left rounded-md px-3.5 py-2.5 transition-all cursor-pointer border"
                  style={{
                    background: isSelected ? 'rgba(18, 22, 30, 0.94)' : 'rgba(11, 14, 19, 0.78)',
                    borderColor: isSelected ? v.accentHex : 'rgba(255,255,255,0.1)',
                    boxShadow: isSelected ? `0 0 0 1px ${v.accentHex}33` : 'none',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-lg tracking-wide text-white leading-none whitespace-nowrap">
                      {v.name}
                    </span>
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: v.accentHex }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 truncate">
                    {v.tagline}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Vehicle Stat Bars */}
          <div className="hud-surface-strong rounded-md p-3.5">
            <div className="flex items-baseline justify-between mb-2.5">
              <span className="font-display font-bold text-lg tracking-wide text-white">
                {active.name}
              </span>
              <span className="font-mono-num text-xs text-slate-300">
                Top {Math.round(active.physics.maxSpeed * 3.6)} km/h
              </span>
            </div>
            <div className="space-y-2">
              {STAT_ROWS.map((row) => {
                const value = active.stats[row.key];
                return (
                  <div key={row.key} className="flex items-center gap-3">
                    <span className="text-xs text-slate-300 w-20 shrink-0">{row.label}</span>
                    <div className="flex-1 h-2 bg-white/10 rounded-sm overflow-hidden">
                      <div
                        className="h-full transition-all duration-300 rounded-sm"
                        style={{
                          width: `${value}%`,
                          backgroundColor: active.accentHex,
                        }}
                      />
                    </div>
                    <span className="font-mono-num text-[11px] text-slate-300 w-7 text-right">
                      {value}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom-Right Primary CTA & Controls Hint */}
        <div className="pointer-events-auto flex flex-col items-stretch lg:items-end gap-3">
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-200/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]">
            <RotateCw className="w-3.5 h-3.5 text-amber-400" />
            <span>Drag vehicle to inspect</span>
          </div>

          <button
            type="button"
            onClick={onStart}
            className="flex items-center justify-center gap-2.5 rounded-md px-8 py-3.5 font-display font-bold text-xl tracking-wide text-slate-950 bg-amber-400 hover:bg-amber-300 active:scale-[0.98] transition-all shadow-lg cursor-pointer whitespace-nowrap"
          >
            <Play className="w-5 h-5 fill-slate-950" />
            <span>Start Drive</span>
          </button>

          <div className="hud-surface rounded-md px-3.5 py-2 text-[11px] text-slate-300 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
            <span><strong className="text-white">WASD / Arrows</strong> Drive</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span><strong className="text-white">Space</strong> Drift</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span><strong className="text-white">R</strong> Reset</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span><strong className="text-white">C</strong> Camera</span>
          </div>
        </div>
      </div>
    </div>
  );
}
