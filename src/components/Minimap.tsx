import { useEffect, useRef } from 'react';
import type { MinimapEntity } from '../game/types';
import type { RoadPath } from '../game/world';

interface MinimapProps {
  roads: RoadPath[];
  playerX: number;
  playerZ: number;
  playerYaw: number;
  rivals: MinimapEntity[];
  supplyActive: boolean;
  supplyX: number;
  supplyZ: number;
  supplyDistance: number;
}

export function Minimap({
  roads,
  playerX,
  playerZ,
  playerYaw,
  rivals,
  supplyActive,
  supplyX,
  supplyZ,
  supplyDistance,
}: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 148;
    const half = size / 2;
    const range = 185; // world meters shown from center to edge
    const scale = half / range;

    ctx.clearRect(0, 0, size, size);

    // Subtle dark radar backdrop
    ctx.fillStyle = 'rgba(11, 15, 20, 0.9)';
    ctx.fillRect(0, 0, size, size);

    // Concentric range rings
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (const r of [half * 0.35, half * 0.68]) {
      ctx.beginPath();
      ctx.arc(half, half, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(half, half);
    // Rotate world so player forward (-Z) always points UP on radar
    ctx.rotate(playerYaw);

    // Draw dirt roads first
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of roads) {
      if (road.kind !== 'dirt') continue;
      ctx.beginPath();
      road.points.forEach((pt, idx) => {
        const rx = (pt.x - playerX) * scale;
        const rz = (pt.z - playerZ) * scale;
        if (idx === 0) ctx.moveTo(rx, rz);
        else ctx.lineTo(rx, rz);
      });
      if (road.closed) ctx.closePath();
      ctx.strokeStyle = 'rgba(176, 138, 92, 0.68)';
      ctx.lineWidth = Math.max(2, road.width * scale * 0.95);
      ctx.stroke();
    }

    // Draw wide 4-lane asphalt highways
    for (const road of roads) {
      if (road.kind !== 'asphalt') continue;
      ctx.beginPath();
      road.points.forEach((pt, idx) => {
        const rx = (pt.x - playerX) * scale;
        const rz = (pt.z - playerZ) * scale;
        if (idx === 0) ctx.moveTo(rx, rz);
        else ctx.lineTo(rx, rz);
      });
      if (road.closed) ctx.closePath();
      ctx.strokeStyle = 'rgba(205, 212, 222, 0.45)';
      ctx.lineWidth = Math.max(4, road.width * scale * 0.88);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(235, 184, 62, 0.55)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // Rival vehicle dots
    for (const r of rivals) {
      if (r.alive === false) continue;
      const rx = (r.x - playerX) * scale;
      const rz = (r.z - playerZ) * scale;
      if (Math.hypot(rx, rz) > half - 5) continue;
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(rx, rz, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active supply drop marker (clamped to radar edge if far away)
    if (supplyActive) {
      let sx = (supplyX - playerX) * scale;
      let sz = (supplyZ - playerZ) * scale;
      const dist = Math.hypot(sx, sz);
      if (dist > half - 9) {
        sx = (sx / dist) * (half - 9);
        sz = (sz / dist) * (half - 9);
      }
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sz, 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(sx, sz, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Fixed center player chevron pointing UP
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(half, half - 6);
    ctx.lineTo(half + 4.5, half + 5);
    ctx.lineTo(half, half + 2.5);
    ctx.lineTo(half - 4.5, half + 5);
    ctx.closePath();
    ctx.fill();
  }, [roads, playerX, playerZ, playerYaw, rivals, supplyActive, supplyX, supplyZ]);

  return (
    <div className="hud-surface rounded-md p-1.5 w-[160px] pointer-events-none">
      <div className="relative w-[148px] h-[148px] rounded overflow-hidden border border-white/10">
        <canvas ref={canvasRef} width={148} height={148} className="block w-full h-full" />
        <span className="absolute top-1 left-1.5 text-[10px] font-mono-num text-white/60">N</span>
      </div>
      {supplyActive && (
        <div className="flex items-center justify-between pt-1.5 px-1 text-[11px] font-medium">
          <span className="text-red-400">Air-Drop</span>
          <span className="font-mono-num text-slate-200">{supplyDistance} m</span>
        </div>
      )}
    </div>
  );
}
