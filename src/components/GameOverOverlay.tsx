import { Play, Warehouse } from 'lucide-react';
import type { HudSnapshot } from '../game/types';
import { VEHICLE_MAP } from '../game/types';

interface GameOverOverlayProps {
  hud: HudSnapshot;
  onPlayAgain: () => void;
  onGarage: () => void;
}

export function GameOverOverlay({ hud, onPlayAgain, onGarage }: GameOverOverlayProps) {
  const isWrecked = hud.gameOverReason === 'wrecked';
  const vehicle = VEHICLE_MAP[hud.vehicleId];
  const isNewBest = hud.score > 0 && hud.score >= hud.bestScore;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-black/55">
      <div className="hud-surface-strong rounded-lg w-full max-w-md p-6 border border-white/15 shadow-2xl">
        <div className="text-center">
          <div className={`text-xs font-medium tracking-wider uppercase ${isWrecked ? 'text-red-400' : 'text-amber-400'}`}>
            {vehicle.name} · Run Complete
          </div>
          <h2 className={`font-display font-extrabold text-5xl tracking-tight leading-none mt-1.5 ${isWrecked ? 'text-red-400' : 'text-white'}`}>
            {isWrecked ? 'WRECKED' : 'TIME UP'}
          </h2>
          <div className="mt-4">
            <div className="text-xs text-slate-400">
              {isNewBest ? 'New Best Score' : 'Final Score'}
            </div>
            <div className="font-mono-num text-4xl font-bold text-amber-400 leading-tight">
              {hud.score.toLocaleString()}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mt-6 pt-5 border-t border-white/10">
          <div>
            <div className="text-[11px] text-slate-400">Best Score</div>
            <div className="font-mono-num text-lg font-bold text-white">{hud.bestScore.toLocaleString()}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Takedowns</div>
            <div className="font-mono-num text-lg font-bold text-white">{hud.takedowns}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Supply Drops</div>
            <div className="font-mono-num text-lg font-bold text-white">{hud.supplyDrops}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Best Drift Combo</div>
            <div className="font-mono-num text-lg font-bold text-amber-300">×{hud.bestCombo}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Top Speed</div>
            <div className="font-mono-num text-lg font-bold text-white">{hud.topSpeedKmh} km/h</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Distance</div>
            <div className="font-mono-num text-lg font-bold text-white">{hud.distanceKm.toFixed(2)} km</div>
          </div>
        </div>

        <div className="flex items-center gap-3 mt-6">
          <button
            type="button"
            onClick={onGarage}
            className="flex-1 flex items-center justify-center gap-2 rounded-md py-3 px-4 font-display font-bold text-lg text-slate-200 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
          >
            <Warehouse className="w-4 h-4" />
            <span>Vehicles</span>
          </button>
          <button
            type="button"
            onClick={onPlayAgain}
            className="flex-1 flex items-center justify-center gap-2 rounded-md py-3 px-4 font-display font-bold text-lg text-slate-950 bg-amber-400 hover:bg-amber-300 transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4 fill-slate-950" />
            <span>Play Again</span>
          </button>
        </div>
      </div>
    </div>
  );
}
