import { useEffect, useState } from 'react';
import {
  Camera,
  Pause,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  type HudSnapshot,
  type InputState,
  type TouchLayoutConfig,
  VEHICLE_MAP,
} from '../game/types';
import { FullMapModal, type IslandMapData, Minimap } from './Minimap';
import { TouchControlsLayer } from './TouchControlsLayer';

interface TacticalHudProps {
  hud: HudSnapshot;
  mapData: IslandMapData | null;
  touchLayout: TouchLayoutConfig;
  editControls: boolean;
  onChangeTouchLayout: (next: TouchLayoutConfig) => void;
  onSetEditControls: (editing: boolean) => void;
  onTouchInput: (partial: Partial<InputState>) => void;
  onReset: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

export function TacticalHud({
  hud,
  mapData,
  touchLayout,
  editControls,
  onChangeTouchLayout,
  onSetEditControls,
  onTouchInput,
  onReset,
  onToggleCamera,
  onToggleMute,
  onTogglePause,
}: TacticalHudProps) {
  const [showTouch, setShowTouch] = useState(false);
  const [showFullMap, setShowFullMap] = useState(false);

  useEffect(() => {
    const isTouch =
      window.matchMedia('(pointer: coarse)').matches ||
      navigator.maxTouchPoints > 0;
    setShowTouch(isTouch);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Tab' && !editControls) {
        e.preventDefault();
        setShowFullMap((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editControls]);

  const spec = VEHICLE_MAP[hud.vehicleId];
  const speedMaxKmh = Math.round(spec.physics.maxSpeed * 3.6);
  const arcRatio = Math.max(0, Math.min(1, hud.speedKmh / Math.max(120, speedMaxKmh)));
  const radius = 52;
  const circumference = Math.PI * radius;
  const dashOffset = circumference * (1 - arcRatio);

  const armorLow = hud.armorPct <= 30;
  const timeLow = hud.timeLeft <= 20;

  const toastBorder =
    hud.toast?.tone === 'red'
      ? 'border-red-400/70 text-red-200'
      : hud.toast?.tone === 'blue'
      ? 'border-sky-400/70 text-sky-200'
      : hud.toast?.tone === 'purple'
      ? 'border-purple-400/70 text-purple-200'
      : 'border-amber-400/80 text-amber-200';

  const openEdit = () => {
    setShowTouch(true);
    setShowFullMap(false);
    onSetEditControls(true);
  };

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none">
      {/* Subtle red impact vignette */}
      {hud.hitFlash > 0.01 && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity"
          style={{
            background:
              'radial-gradient(circle, transparent 48%, rgba(220, 38, 38, 0.55) 100%)',
            opacity: hud.hitFlash,
          }}
        />
      )}

      {/* TOP ROW (kept ultra-compact for landscape mobile screens) */}
      <div className="flex items-start justify-between gap-2 p-2.5 sm:p-3.5">
        {/* Top-Left: Island Minimap Radar (tap to expand!) */}
        <div className="shrink-0">
          <Minimap
            mapData={mapData}
            playerX={hud.playerX}
            playerZ={hud.playerZ}
            playerYaw={hud.playerYaw}
            rivals={hud.rivals}
            supplyActive={hud.supplyDropActive}
            supplyX={hud.supplyDropX}
            supplyZ={hud.supplyDropZ}
            supplyDistance={hud.supplyDropDistance}
            onOpenFullMap={() => setShowFullMap(true)}
          />
        </div>

        {/* Top-Center: Score & Countdown Timer */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="hud-surface rounded-md px-3.5 sm:px-5 py-1.5 sm:py-2 flex items-center gap-3.5 sm:gap-6">
            <div className="text-center">
              <div className="text-[10px] text-slate-400 leading-none">Score</div>
              <div className="font-mono-num text-base sm:text-xl font-bold text-white leading-tight mt-0.5">
                {hud.score.toLocaleString()}
              </div>
            </div>
            <div className="w-px h-6 bg-white/15" />
            <div className="text-center">
              <div className="text-[10px] text-slate-400 leading-none">Time</div>
              <div
                className={`font-mono-num text-base sm:text-xl font-bold leading-tight mt-0.5 ${
                  timeLow ? 'text-red-400' : 'text-amber-400'
                }`}
              >
                {formatTimer(hud.timeLeft)}
              </div>
            </div>
          </div>

          {/* Live Drift Combo Banner */}
          {hud.isDrifting && hud.driftPoints >= 15 && (
            <div className="hud-surface-strong rounded-md px-3.5 py-1 border border-amber-400/70 flex items-center gap-2">
              <span className="font-display font-bold text-xs sm:text-sm tracking-wide text-amber-300">
                DRIFT
              </span>
              <span className="font-mono-num text-sm sm:text-base font-bold text-white">
                +{hud.driftPoints}
              </span>
              <span className="font-display font-extrabold text-base sm:text-lg text-amber-400 leading-none">
                ×{hud.driftMultiplier}
              </span>
            </div>
          )}
        </div>

        {/* Top-Right: Armor Bar & Quick Controls */}
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <div className="hud-surface rounded-md px-2.5 sm:px-3 py-1.5 w-[132px] sm:w-[172px]">
            <div className="flex items-center justify-between text-[11px] sm:text-xs mb-1">
              <span className={`flex items-center gap-1 font-medium ${armorLow ? 'text-red-400' : 'text-slate-200'}`}>
                <Shield className="w-3.5 h-3.5" />
                {armorLow ? 'Critical' : 'Armor'}
              </span>
              <span className={`font-mono-num font-bold ${armorLow ? 'text-red-400' : 'text-white'}`}>
                {hud.armorPct}%
              </span>
            </div>
            <div className="w-full h-1.5 sm:h-2 rounded-sm bg-white/15 overflow-hidden">
              <div
                className="h-full transition-all duration-150 rounded-sm"
                style={{
                  width: `${hud.armorPct}%`,
                  backgroundColor: armorLow ? '#ef4444' : hud.armorPct < 60 ? '#f59e0b' : '#22c55e',
                }}
              />
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowTouch((v) => !v)}
              title="Show/hide touch pedals"
              aria-label="Toggle touch controls"
              className={`hud-surface rounded-md p-1.5 sm:p-2 transition-colors cursor-pointer ${
                showTouch ? 'text-amber-400 border-amber-400/50' : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={openEdit}
              title="Move & resize buttons"
              aria-label="Customize touch controls"
              className="hud-surface hover:bg-white/10 rounded-md p-1.5 sm:p-2 text-amber-300 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={onReset}
              title="Reset vehicle (R)"
              aria-label="Reset vehicle"
              className="hud-surface hover:bg-white/10 rounded-md p-1.5 sm:p-2 text-slate-200 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleCamera}
              title="Switch camera (C)"
              aria-label="Switch camera"
              className="hud-surface hover:bg-white/10 rounded-md p-1.5 sm:p-2 text-slate-200 transition-colors cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              title="Toggle audio (M)"
              aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
              className="hud-surface hover:bg-white/10 rounded-md p-1.5 sm:p-2 text-slate-200 transition-colors cursor-pointer"
            >
              {hud.muted ? <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            </button>
            <button
              type="button"
              onClick={onTogglePause}
              title="Pause (Esc)"
              aria-label="Pause game"
              className="hud-surface hover:bg-white/10 rounded-md p-1.5 sm:p-2 text-slate-200 transition-colors cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Transient Event Toast */}
      {hud.toast && !editControls && !showFullMap && (
        <div
          key={hud.toast.id}
          className={`fixed top-[23%] left-1/2 animate-toast-pop hud-surface-strong rounded-md px-5 py-2 border text-center ${toastBorder}`}
        >
          <div className="font-display font-extrabold text-xl sm:text-2xl tracking-wide leading-none text-white">
            {hud.toast.title}
          </div>
          {hud.toast.subtitle && (
            <div className="text-[11px] font-medium mt-0.5 opacity-90">{hud.toast.subtitle}</div>
          )}
        </div>
      )}

      {/* Speedometer Gauge (shifts neatly center-bottom when touch controls are active so pedals never collide!) */}
      <div
        className={`fixed hud-surface rounded-md px-3 pt-2 pb-1.5 w-[124px] sm:w-[144px] ${
          showTouch
            ? 'bottom-2.5 left-1/2 -translate-x-1/2'
            : 'bottom-3.5 right-3.5 sm:bottom-4 sm:right-4'
        }`}
      >
        <div className="relative flex flex-col items-center">
          <svg viewBox="0 0 120 68" className="w-full h-auto overflow-visible">
            <path
              d="M 8 60 A 52 52 0 0 1 112 60"
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="7"
              strokeLinecap="round"
            />
            <path
              d="M 8 60 A 52 52 0 0 1 112 60"
              fill="none"
              stroke={spec.accentHex}
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <div className="absolute bottom-1 flex flex-col items-center">
            <span className="font-mono-num text-xl sm:text-2xl font-bold text-white leading-none">
              {hud.speedKmh}
            </span>
            <span className="text-[9px] text-slate-400 mt-0.5 leading-none">KM/H</span>
          </div>
        </div>
        <div className="flex items-center justify-between text-[10px] mt-1 pt-1 border-t border-white/10">
          <span className="text-slate-300 capitalize">{hud.surface}</span>
          <span className="font-mono-num font-bold text-amber-400">
            {hud.gear === 'R' ? 'R' : hud.gear === 'N' ? 'N' : `G${hud.gear}`}
          </span>
        </div>
      </div>

      {/* Desktop Controls Hint */}
      {!showTouch && (
        <div className="fixed bottom-3.5 left-3.5 hud-surface rounded-md px-3 py-1.5 text-[11px] text-slate-300 hidden sm:flex items-center gap-2.5">
          <span><strong className="text-white">WASD</strong> Drive</span>
          <span className="text-white/25">·</span>
          <span><strong className="text-white">Space</strong> Drift</span>
          <span className="text-white/25">·</span>
          <span><strong className="text-white">Tab</strong> Map</span>
          <span className="text-white/25">·</span>
          <span><strong className="text-white">R</strong> Reset</span>
        </div>
      )}

      {/* Draggable / Resizable Touch Controls Layer */}
      {(showTouch || editControls) && (
        <TouchControlsLayer
          layout={touchLayout}
          editMode={editControls}
          onChangeLayout={onChangeTouchLayout}
          onExitEdit={() => onSetEditControls(false)}
          onTouchInput={onTouchInput}
        />
      )}

      {/* Expandable Full Island Map Modal */}
      {showFullMap && (
        <FullMapModal
          mapData={mapData}
          playerX={hud.playerX}
          playerZ={hud.playerZ}
          playerYaw={hud.playerYaw}
          rivals={hud.rivals}
          supplyActive={hud.supplyDropActive}
          supplyX={hud.supplyDropX}
          supplyZ={hud.supplyDropZ}
          onClose={() => setShowFullMap(false)}
        />
      )}
    </div>
  );
}
