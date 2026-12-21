import { useEffect, useRef } from 'react';
import { Maximize2, X } from 'lucide-react';
import type { MapLandmark, MinimapEntity } from '../game/types';

export interface IslandMapData {
  coastCanvas: HTMLCanvasElement;
  mapWorldRadius: number;
  landmarks: MapLandmark[];
}

interface MinimapProps {
  mapData: IslandMapData | null;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  rivals: MinimapEntity[];
  supplyActive: boolean;
  supplyX: number;
  supplyZ: number;
  supplyDistance: number;
  onOpenFullMap: () => void;
}

export function Minimap({
  mapData,
  playerX,
  playerZ,
  playerYaw,
  rivals,
  supplyActive,
  supplyX,
  supplyZ,
  supplyDistance,
  onOpenFullMap,
}: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !mapData) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 144;
    const half = size / 2;
    const viewRange = 175; // meters from center to edge
    const { coastCanvas, mapWorldRadius } = mapData;
    const worldToMapPx = (coastCanvas.width * 0.5) / mapWorldRadius;
    const scale = half / viewRange;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#14344a';
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.translate(half, half);
    // Rotate so player forward (-Z) always points UP
    ctx.rotate(playerYaw);

    // Draw pre-baked island coastline, channel, bridges, runway & roads!
    const drawScale = scale / worldToMapPx;
    ctx.save();
    ctx.scale(drawScale, drawScale);
    const px = (playerX + mapWorldRadius) * worldToMapPx;
    const pz = (playerZ + mapWorldRadius) * worldToMapPx;
    ctx.drawImage(coastCanvas, -px, -pz);
    ctx.restore();

    // Rival blips
    for (const r of rivals) {
      if (r.alive === false) continue;
      const rx = (r.x - playerX) * scale;
      const rz = (r.z - playerZ) * scale;
      if (Math.hypot(rx, rz) > half - 5) continue;
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(rx, rz, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.65)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Active supply drop flare beacon (clamped to radar edge if distant)
    if (supplyActive) {
      let sx = (supplyX - playerX) * scale;
      let sz = (supplyZ - playerZ) * scale;
      const dist = Math.hypot(sx, sz);
      if (dist > half - 9) {
        sx = (sx / dist) * (half - 9);
        sz = (sz / dist) * (half - 9);
      }
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sx, sz, 7.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(sx, sz, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Crisp range ring & N marker
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.56, 0, Math.PI * 2);
    ctx.stroke();

    // Fixed white player heading chevron pointing UP
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(half, half - 6.5);
    ctx.lineTo(half + 4.8, half + 5);
    ctx.lineTo(half, half + 2.5);
    ctx.lineTo(half - 4.8, half + 5);
    ctx.closePath();
    ctx.fill();
  }, [mapData, playerX, playerZ, playerYaw, rivals, supplyActive, supplyX, supplyZ]);

  return (
    <button
      type="button"
      onClick={onOpenFullMap}
      title="Open full island map (Tab)"
      aria-label="Open full island map"
      className="pointer-events-auto hud-surface rounded-md p-1.5 w-[132px] sm:w-[156px] text-left cursor-pointer hover:border-amber-400/50 transition-colors"
    >
      <div className="relative aspect-square w-full rounded overflow-hidden border border-white/15">
        <canvas ref={canvasRef} width={144} height={144} className="block w-full h-full" />
        <span className="absolute top-1 left-1.5 text-[9px] font-mono-num font-bold text-white drop-shadow">N</span>
        <span className="absolute bottom-1 right-1 bg-black/55 rounded p-0.5 text-white/80">
          <Maximize2 className="w-3 h-3" />
        </span>
      </div>
      {supplyActive && (
        <div className="flex items-center justify-between pt-1 px-0.5 text-[10px] sm:text-[11px] font-medium">
          <span className="text-red-400">Air-Drop</span>
          <span className="font-mono-num text-slate-200">{supplyDistance} m</span>
        </div>
      )}
    </button>
  );
}

interface FullMapModalProps {
  mapData: IslandMapData | null;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  rivals: MinimapEntity[];
  supplyActive: boolean;
  supplyX: number;
  supplyZ: number;
  onClose: () => void;
}

export function FullMapModal({
  mapData,
  playerX,
  playerZ,
  playerYaw,
  rivals,
  supplyActive,
  supplyX,
  supplyZ,
  onClose,
}: FullMapModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !mapData) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 512;
    const { coastCanvas, mapWorldRadius, landmarks } = mapData;
    const toPx = (wx: number) => ((wx / mapWorldRadius + 1) * 0.5) * size;
    const toPy = (wz: number) => ((wz / mapWorldRadius + 1) * 0.5) * size;

    ctx.drawImage(coastCanvas, 0, 0, size, size);

    // Draw landmark labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px "Barlow Condensed", sans-serif';
    for (const lm of landmarks) {
      const lx = toPx(lm.x);
      const ly = toPy(lm.z);
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillText(lm.name.toUpperCase(), lx + 1, ly + 1);
      ctx.fillStyle = lm.kind === 'base' ? '#fbbf24' : lm.kind === 'bridge' ? '#93c5fd' : '#f1f5f9';
      ctx.fillText(lm.name.toUpperCase(), lx, ly);
    }

    // Draw rivals
    for (const r of rivals) {
      if (r.alive === false) continue;
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(toPx(r.x), toPy(r.z), 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Draw supply drop
    if (supplyActive) {
      const sx = toPx(supplyX);
      const sy = toPy(supplyZ);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sx, sy, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw player directional arrow
    const px = toPx(playerX);
    const py = toPy(playerZ);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-playerYaw);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }, [mapData, playerX, playerZ, playerYaw, rivals, supplyActive, supplyX, supplyZ]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-6 bg-black/75 pointer-events-auto"
      onClick={onClose}
    >
      <div
        className="hud-surface-strong rounded-lg p-3 sm:p-4 max-h-[92vh] flex flex-col gap-2 border border-white/20"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display font-bold text-xl sm:text-2xl tracking-wide text-white leading-none">
              ISLAND TACTICAL MAP
            </h2>
            <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2">
              <span>Main Island</span>
              <span aria-hidden="true">·</span>
              <span>Twin Bridges</span>
              <span aria-hidden="true">·</span>
              <span>Military Base</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close map"
            className="hud-surface hover:bg-white/15 rounded-md p-2 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="relative rounded overflow-hidden border border-white/15 aspect-square w-[min(78vw,72vh)] max-w-[520px]">
          <canvas ref={canvasRef} width={512} height={512} className="block w-full h-full" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 px-0.5">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-white inline-block" /> You
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" /> Rivals
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" /> Air-Drop
          </span>
          <span className="text-slate-400">Tap anywhere or press Tab to close</span>
        </div>
      </div>
    </div>
  );
}
