import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Warehouse } from 'lucide-react';
import { BattleDriveEngine } from './game/engine';
import type { HudSnapshot, InputState, VehicleId } from './game/types';
import type { RoadPath } from './game/world';
import { GarageMenu } from './components/GarageMenu';
import { TacticalHud } from './components/TacticalHud';
import { GameOverOverlay } from './components/GameOverOverlay';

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

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BattleDriveEngine | null>(null);
  const roadsRef = useRef<RoadPath[]>([]);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [roads, setRoads] = useState<RoadPath[]>([]);
  const [webglError, setWebglError] = useState<string | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    try {
      const engine = new BattleDriveEngine(mount, (snap) => {
        setHud(snap);
      });
      engineRef.current = engine;
      const r = engine.getWorldRoads();
      roadsRef.current = r;
      setRoads(r);
    } catch {
      setWebglError('WebGL is unavailable in this browser. Please enable hardware acceleration and reload.');
    }

    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleSelectVehicle = useCallback((id: VehicleId) => {
    engineRef.current?.setVehicle(id);
  }, []);

  const handleStart = useCallback(() => {
    engineRef.current?.startGame();
  }, []);

  const handleReturnMenu = useCallback(() => {
    engineRef.current?.returnToMenu();
  }, []);

  const handleTogglePause = useCallback(() => {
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
    <main className="relative w-screen h-screen overflow-hidden bg-[#0b0d10]">
      {/* Isolated WebGL canvas container */}
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />

      {webglError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b0d10] p-6 text-center">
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
          onSelect={handleSelectVehicle}
          onStart={handleStart}
          onToggleMute={handleToggleMute}
        />
      )}

      {!webglError && (hud.mode === 'playing' || hud.mode === 'paused') && (
        <TacticalHud
          hud={hud}
          roads={roads}
          onTouchInput={handleTouchInput}
          onReset={handleReset}
          onToggleCamera={handleToggleCamera}
          onToggleMute={handleToggleMute}
          onTogglePause={handleTogglePause}
        />
      )}

      {!webglError && hud.mode === 'paused' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-black/55">
          <div className="hud-surface-strong rounded-lg w-full max-w-xs p-6 text-center border border-white/15">
            <h2 className="font-display font-extrabold text-4xl text-white tracking-tight">
              PAUSED
            </h2>
            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleTogglePause}
                className="flex items-center justify-center gap-2 rounded-md py-3 font-display font-bold text-lg text-slate-950 bg-amber-400 hover:bg-amber-300 transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-slate-950" />
                <span>Resume</span>
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="flex items-center justify-center gap-2 rounded-md py-2.5 font-display font-bold text-base text-slate-200 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                onClick={handleReturnMenu}
                className="flex items-center justify-center gap-2 rounded-md py-2.5 font-display font-bold text-base text-slate-200 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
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
    </main>
  );
}
