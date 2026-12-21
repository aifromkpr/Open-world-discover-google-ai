import { useState } from 'react';
import { Coins, Play, Sparkles, Warehouse } from 'lucide-react';
import type { AiDebrief, HudSnapshot } from '../game/types';
import { VEHICLE_MAP } from '../game/types';
import { requestAiDebrief } from '../services/gameAi';

interface GameOverOverlayProps {
  hud: HudSnapshot;
  onPlayAgain: () => void;
  onGarage: () => void;
}

export function GameOverOverlay({ hud, onPlayAgain, onGarage }: GameOverOverlayProps) {
  const isWrecked = hud.gameOverReason === 'wrecked';
  const vehicle = VEHICLE_MAP[hud.vehicleId];
  const isNewBest = hud.score > 0 && hud.score >= hud.bestScore;
  const [debrief, setDebrief] = useState<AiDebrief | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDebrief = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await requestAiDebrief({
        vehicleName: vehicle.name,
        score: hud.score,
        takedowns: hud.takedowns,
        supplyDrops: hud.supplyDrops,
        bestCombo: hud.bestCombo,
        topSpeedKmh: hud.topSpeedKmh,
        distanceKm: hud.distanceKm,
        runCoins: hud.runCoins,
        reason: hud.gameOverReason,
      });
      setDebrief(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load AI debrief.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-black/55 overflow-y-auto">
      <div className="hud-surface-strong rounded-lg w-full max-w-md p-6 border border-white/15 shadow-2xl">
        <div className="text-center">
          <div className={`text-xs font-medium tracking-wider uppercase ${isWrecked ? 'text-red-400' : 'text-amber-400'}`}>
            {vehicle.name} · Run Complete
          </div>
          <h2 className={`font-display font-extrabold text-5xl tracking-tight leading-none mt-1.5 ${isWrecked ? 'text-red-400' : 'text-white'}`}>
            {isWrecked ? 'WRECKED' : 'TIME UP'}
          </h2>
          <div className="mt-4 flex items-center justify-center gap-6">
            <div>
              <div className="text-xs text-slate-400">
                {isNewBest ? 'New Best Score' : 'Final Score'}
              </div>
              <div className="font-mono-num text-3xl font-bold text-amber-400 leading-tight">
                {hud.score.toLocaleString()}
              </div>
            </div>
            <div className="w-px h-9 bg-white/15" />
            <div>
              <div className="text-xs text-slate-400 flex items-center justify-center gap-1">
                <Coins className="w-3.5 h-3.5 text-amber-400" />
                <span>Coins Earned</span>
              </div>
              <div className="font-mono-num text-3xl font-bold text-white leading-tight">
                +{hud.runCoins}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-white/10">
          <div>
            <div className="text-[11px] text-slate-400">Total Bank</div>
            <div className="font-mono-num text-base font-bold text-amber-300">{hud.coins.toLocaleString()}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Best Combo</div>
            <div className="font-mono-num text-base font-bold text-white">×{hud.bestCombo}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Takedowns</div>
            <div className="font-mono-num text-base font-bold text-white">{hud.takedowns}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Supply Drops</div>
            <div className="font-mono-num text-base font-bold text-white">{hud.supplyDrops}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Top Speed</div>
            <div className="font-mono-num text-base font-bold text-white">{hud.topSpeedKmh} km/h</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Distance</div>
            <div className="font-mono-num text-base font-bold text-white">{hud.distanceKm.toFixed(2)} km</div>
          </div>
        </div>

        {/* AI Race Engineer Debrief */}
        <div className="mt-4 pt-4 border-t border-white/10">
          {debrief ? (
            <div className="bg-sky-500/10 border border-sky-400/35 rounded-md p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                <Sparkles className="w-3 h-3" />
                <span>{debrief.badge}</span>
              </div>
              <div className="text-sm font-semibold text-white mt-1">{debrief.headline}</div>
              <div className="text-xs text-slate-300 mt-1">{debrief.tip}</div>
            </div>
          ) : (
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleDebrief()}
              className="w-full flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{loading ? 'Analyzing Run...' : 'AI Race Debrief'}</span>
            </button>
          )}
          {error && <div className="text-[11px] text-rose-300 mt-1.5">{error}</div>}
        </div>

        <div className="flex items-center gap-3 mt-5">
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
