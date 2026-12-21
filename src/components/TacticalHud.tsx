import { useEffect, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Pause,
  RotateCcw,
  Shield,
  Volume2,
  VolumeX,
  Smartphone,
} from 'lucide-react';
import type { HudSnapshot, InputState } from '../game/types';
import { VEHICLE_MAP } from '../game/types';
import type { RoadPath } from '../game/world';
import { Minimap } from './Minimap';

interface TacticalHudProps {
  hud: HudSnapshot;
  roads: RoadPath[];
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
  roads,
  onTouchInput,
  onReset,
  onToggleCamera,
  onToggleMute,
  onTogglePause,
}: TacticalHudProps) {
  const [showTouch, setShowTouch] = useState(false);

  useEffect(() => {
    const isTouch =
      window.matchMedia('(pointer: coarse)').matches ||
      navigator.maxTouchPoints > 0;
    setShowTouch(isTouch);
  }, []);

  const spec = VEHICLE_MAP[hud.vehicleId];
  const speedMaxKmh = Math.round(spec.physics.maxSpeed * 3.6);
  const arcRatio = Math.max(0, Math.min(1, hud.speedKmh / Math.max(120, speedMaxKmh)));
  const radius = 52;
  const circumference = Math.PI * radius; // semicircle arc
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

      {/* TOP ROW */}
      <div className="flex items-start justify-between gap-2 p-3 sm:p-4">
        {/* Top-Left: Mini-map Radar */}
        <div className="shrink-0">
          <Minimap
            roads={roads}
            playerX={hud.playerX}
            playerZ={hud.playerZ}
            playerYaw={hud.playerYaw}
            rivals={hud.rivals}
            supplyActive={hud.supplyDropActive}
            supplyX={hud.supplyDropX}
            supplyZ={hud.supplyDropZ}
            supplyDistance={hud.supplyDropDistance}
          />
        </div>

        {/* Top-Center: Score & Countdown Timer */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="hud-surface rounded-md px-4 sm:px-5 py-2 flex items-center gap-4 sm:gap-6">
            <div className="text-center">
              <div className="text-[10px] text-slate-400 leading-none">Score</div>
              <div className="font-mono-num text-lg sm:text-xl font-bold text-white leading-tight mt-0.5">
                {hud.score.toLocaleString()}
              </div>
            </div>
            <div className="w-px h-7 bg-white/15" />
            <div className="text-center">
              <div className="text-[10px] text-slate-400 leading-none">Time</div>
              <div
                className={`font-mono-num text-lg sm:text-xl font-bold leading-tight mt-0.5 ${
                  timeLow ? 'text-red-400' : 'text-amber-400'
                }`}
              >
                {formatTimer(hud.timeLeft)}
              </div>
            </div>
          </div>

          {/* Live Drift Combo Banner */}
          {hud.isDrifting && hud.driftPoints >= 15 && (
            <div className="hud-surface-strong rounded-md px-4 py-1.5 border border-amber-400/70 flex items-center gap-2.5">
              <span className="font-display font-bold text-sm tracking-wide text-amber-300">
                DRIFT
              </span>
              <span className="font-mono-num text-base font-bold text-white">
                +{hud.driftPoints}
              </span>
              <span className="font-display font-extrabold text-lg text-amber-400 leading-none">
                ×{hud.driftMultiplier}
              </span>
            </div>
          )}
        </div>

        {/* Top-Right: Armor Bar & Quick Tactical Controls */}
        <div className="flex flex-col items-end gap-2 shrink-0">
          <div className="hud-surface rounded-md px-3 py-2 w-[148px] sm:w-[178px]">
            <div className="flex items-center justify-between text-xs mb-1">
              <span className={`flex items-center gap-1 font-medium ${armorLow ? 'text-red-400' : 'text-slate-200'}`}>
                <Shield className="w-3.5 h-3.5" />
                {armorLow ? 'Critical' : 'Armor'}
              </span>
              <span className={`font-mono-num font-bold ${armorLow ? 'text-red-400' : 'text-white'}`}>
                {hud.armorPct}%
              </span>
            </div>
            <div className="w-full h-2 rounded-sm bg-white/15 overflow-hidden">
              <div
                className="h-full transition-all duration-150 rounded-sm"
                style={{
                  width: `${hud.armorPct}%`,
                  backgroundColor: armorLow ? '#ef4444' : hud.armorPct < 60 ? '#f59e0b' : '#22c55e',
                }}
              />
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowTouch((v) => !v)}
              title="Toggle touch pedals"
              aria-label="Toggle touch controls"
              className={`hud-surface rounded-md p-2 transition-colors cursor-pointer ${
                showTouch ? 'text-amber-400 border-amber-400/50' : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              <Smartphone className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onReset}
              title="Reset vehicle (R)"
              aria-label="Reset vehicle"
              className="hud-surface hover:bg-white/10 rounded-md p-2 text-slate-200 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleCamera}
              title="Switch camera (C)"
              aria-label="Switch camera"
              className="hud-surface hover:bg-white/10 rounded-md p-2 text-slate-200 transition-colors cursor-pointer"
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              title="Toggle audio (M)"
              aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
              className="hud-surface hover:bg-white/10 rounded-md p-2 text-slate-200 transition-colors cursor-pointer"
            >
              {hud.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onTogglePause}
              title="Pause (Esc)"
              aria-label="Pause game"
              className="hud-surface hover:bg-white/10 rounded-md p-2 text-slate-200 transition-colors cursor-pointer"
            >
              <Pause className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Transient Event Toast (Takedown, Supply Drop, Drift Banked) */}
      {hud.toast && (
        <div
          key={hud.toast.id}
          className={`fixed top-[24%] left-1/2 animate-toast-pop hud-surface-strong rounded-md px-5 py-2.5 border text-center ${toastBorder}`}
        >
          <div className="font-display font-extrabold text-2xl tracking-wide leading-none text-white">
            {hud.toast.title}
          </div>
          {hud.toast.subtitle && (
            <div className="text-xs font-medium mt-1 opacity-90">{hud.toast.subtitle}</div>
          )}
        </div>
      )}

      {/* Bottom-Right: Compact Speedometer Gauge */}
      <div
        className={`fixed right-3 sm:right-5 ${
          showTouch ? 'bottom-[142px] sm:bottom-[152px]' : 'bottom-4 sm:bottom-5'
        } hud-surface rounded-md px-3.5 pt-2.5 pb-2 w-[144px] sm:w-[158px]`}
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
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-white leading-none">
              {hud.speedKmh}
            </span>
            <span className="text-[10px] text-slate-400 mt-0.5 leading-none">KM/H</span>
          </div>
        </div>
        <div className="flex items-center justify-between text-[11px] mt-1.5 pt-1 border-t border-white/10">
          <span className="text-slate-300 capitalize">{hud.surface}</span>
          <span className="font-mono-num font-bold text-amber-400">
            {hud.gear === 'R' ? 'R' : hud.gear === 'N' ? 'N' : `G${hud.gear}`}
          </span>
        </div>
      </div>

      {/* Subtle Bottom-Left Controls Reminder on Desktop (when touch controls hidden) */}
      {!showTouch && (
        <div className="fixed bottom-4 left-4 hud-surface rounded-md px-3 py-1.5 text-[11px] text-slate-300 hidden sm:flex items-center gap-2.5">
          <span><strong className="text-white">WASD</strong> Drive</span>
          <span className="text-white/25">·</span>
          <span><strong className="text-white">Space</strong> Drift</span>
          <span className="text-white/25">·</span>
          <span><strong className="text-white">R</strong> Reset</span>
        </div>
      )}

      {/* Mobile / Touch On-Screen Steering & Pedals */}
      {showTouch && (
        <div className="fixed inset-x-3 bottom-3 sm:inset-x-5 sm:bottom-4 flex items-end justify-between pointer-events-none">
          {/* Left: Steering buttons */}
          <div className="pointer-events-auto flex items-center gap-2.5">
            <button
              type="button"
              aria-label="Steer left"
              className="touch-control hud-surface-strong active:bg-white/20 w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-xl flex items-center justify-center text-white"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                onTouchInput({ left: true });
              }}
              onPointerUp={() => onTouchInput({ left: false })}
              onPointerCancel={() => onTouchInput({ left: false })}
            >
              <ChevronLeft className="w-8 h-8" />
            </button>
            <button
              type="button"
              aria-label="Steer right"
              className="touch-control hud-surface-strong active:bg-white/20 w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-xl flex items-center justify-center text-white"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                onTouchInput({ right: true });
              }}
              onPointerUp={() => onTouchInput({ right: false })}
              onPointerCancel={() => onTouchInput({ right: false })}
            >
              <ChevronRight className="w-8 h-8" />
            </button>
          </div>

          {/* Right: Handbrake/Drift + Brake/Reverse + Gas Pedals */}
          <div className="pointer-events-auto flex items-end gap-2">
            <button
              type="button"
              aria-label="Handbrake drift"
              className="touch-control rounded-xl h-16 w-16 sm:w-[68px] sm:h-[68px] font-display font-bold text-sm tracking-wide text-amber-300 border border-amber-400/50 bg-[#14171d]/90 active:bg-amber-400 active:text-slate-950"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                onTouchInput({ handbrake: true });
              }}
              onPointerUp={() => onTouchInput({ handbrake: false })}
              onPointerCancel={() => onTouchInput({ handbrake: false })}
            >
              DRIFT
            </button>
            <button
              type="button"
              aria-label="Brake or reverse"
              className="touch-control rounded-xl h-16 w-16 sm:w-[68px] sm:h-[68px] font-display font-bold text-sm tracking-wide text-red-300 border border-red-400/45 bg-[#14171d]/90 active:bg-red-500 active:text-white"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                onTouchInput({ backward: true });
              }}
              onPointerUp={() => onTouchInput({ backward: false })}
              onPointerCancel={() => onTouchInput({ backward: false })}
            >
              BRAKE
            </button>
            <button
              type="button"
              aria-label="Gas accelerate"
              className="touch-control rounded-xl h-24 w-16 sm:w-[74px] sm:h-[104px] font-display font-extrabold text-base tracking-wide text-slate-950 bg-amber-400 active:bg-amber-300"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                onTouchInput({ forward: true });
              }}
              onPointerUp={() => onTouchInput({ forward: false })}
              onPointerCancel={() => onTouchInput({ forward: false })}
            >
              GAS
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
