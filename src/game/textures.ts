import * as THREE from 'three';

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  dirtMap: THREE.CanvasTexture;
  terrainMap: THREE.CanvasTexture;
  warehouseMap: THREE.CanvasTexture;
  concreteMap: THREE.CanvasTexture;
  crateMap: THREE.CanvasTexture;
  smokeSprite: THREE.CanvasTexture;
  sparkSprite: THREE.CanvasTexture;
  shadowSprite: THREE.CanvasTexture;
  turntableMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureColorTexture(canvas: HTMLCanvasElement, maxAniso: number, repeat = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, Math.min(8, maxAniso));
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createProceduralTextures(maxAniso: number): ProceduralTextureSet {
  const rand = seededRand(42077);

  // 1. Wide 4-lane asphalt highway (U = across width, V = along road length)
  const [asphC, actx] = makeCanvas(512, 512);
  // Base gravel shoulders on left & right edges
  actx.fillStyle = '#8b7355';
  actx.fillRect(0, 0, 512, 512);
  // Darker asphalt roadbed (middle ~82% of width)
  actx.fillStyle = '#36393f';
  actx.fillRect(42, 0, 428, 512);

  // Asphalt subtle wear bands (4 lanes)
  const laneCenters = [108, 198, 314, 404];
  for (const cx of laneCenters) {
    const grad = actx.createLinearGradient(cx - 28, 0, cx + 28, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.3, 'rgba(20,22,26,0.28)');
    grad.addColorStop(0.5, 'rgba(65,68,75,0.12)');
    grad.addColorStop(0.7, 'rgba(20,22,26,0.28)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    actx.fillStyle = grad;
    actx.fillRect(cx - 28, 0, 56, 512);
  }

  // Fine asphalt aggregate noise & gravel edge pebbles
  for (let i = 0; i < 16000; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const isShoulder = x < 44 || x > 468;
    if (isShoulder) {
      const v = Math.floor(110 + rand() * 55);
      actx.fillStyle = `rgb(${v + 18}, ${v - 2}, ${v - 28})`;
      actx.fillRect(x, y, 2, 2);
    } else {
      const v = Math.floor(42 + rand() * 38);
      actx.fillStyle = `rgba(${v},${v + 1},${v + 4},0.48)`;
      actx.fillRect(x, y, 2, 2);
    }
  }

  // Subtle asphalt crack lines
  actx.strokeStyle = 'rgba(22, 23, 26, 0.42)';
  actx.lineWidth = 1.5;
  for (let i = 0; i < 5; i++) {
    let x = 70 + rand() * 370;
    let y = rand() * 512;
    actx.beginPath();
    actx.moveTo(x, y);
    for (let s = 0; s < 6; s++) {
      x += (rand() - 0.5) * 28;
      y += 14 + rand() * 18;
      actx.lineTo(x, y);
    }
    actx.stroke();
  }

  // Solid edge shoulder lines (slightly weathered warm white)
  actx.fillStyle = 'rgba(232, 224, 206, 0.85)';
  actx.fillRect(54, 0, 7, 512);
  actx.fillRect(451, 0, 7, 512);

  // Double amber-yellow center divider
  actx.fillStyle = 'rgba(235, 184, 62, 0.92)';
  actx.fillRect(247, 0, 6, 512);
  actx.fillRect(259, 0, 6, 512);

  // Dashed lane separators (for 4 lanes total)
  actx.fillStyle = 'rgba(232, 228, 218, 0.82)';
  for (let y = 16; y < 512; y += 128) {
    actx.fillRect(150, y, 5, 62);
    actx.fillRect(357, y, 5, 62);
  }

  // Subtle road-edge dirt fade
  const leftFade = actx.createLinearGradient(0, 0, 52, 0);
  leftFade.addColorStop(0, 'rgba(138, 114, 82, 0.95)');
  leftFade.addColorStop(1, 'rgba(138, 114, 82, 0)');
  actx.fillStyle = leftFade;
  actx.fillRect(0, 0, 52, 512);
  const rightFade = actx.createLinearGradient(512, 0, 460, 0);
  rightFade.addColorStop(0, 'rgba(138, 114, 82, 0.95)');
  rightFade.addColorStop(1, 'rgba(138, 114, 82, 0)');
  actx.fillStyle = rightFade;
  actx.fillRect(460, 0, 52, 512);

  const asphaltMap = configureColorTexture(asphC, maxAniso, true);

  // 2. Dirt off-road trail texture (U = width, V = length)
  const [dirtC, dctx] = makeCanvas(256, 256);
  dctx.fillStyle = '#9a7a52';
  dctx.fillRect(0, 0, 256, 256);
  // Subtle wheel ruts
  const rutGrad = (cx: number) => {
    const g = dctx.createLinearGradient(cx - 26, 0, cx + 26, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(84, 58, 32, 0.42)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    dctx.fillStyle = g;
    dctx.fillRect(cx - 26, 0, 52, 256);
  };
  rutGrad(86);
  rutGrad(170);
  // Center grassy tuft hint
  const centerDirt = dctx.createLinearGradient(110, 0, 146, 0);
  centerDirt.addColorStop(0, 'rgba(0,0,0,0)');
  centerDirt.addColorStop(0.5, 'rgba(128, 112, 72, 0.25)');
  centerDirt.addColorStop(1, 'rgba(0,0,0,0)');
  dctx.fillStyle = centerDirt;
  dctx.fillRect(110, 0, 36, 256);
  // Pebbles & grain
  for (let i = 0; i < 6500; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const v = rand() * 44 - 22;
    dctx.fillStyle = v > 0 ? `rgba(210,185,140,0.22)` : `rgba(72,48,24,0.24)`;
    dctx.fillRect(x, y, 2 + rand() * 2, 2 + rand() * 2);
  }
  const dirtMap = configureColorTexture(dirtC, maxAniso, true);

  // 3. Neutral high-frequency terrain micro-detail (multiplies vertex color!)
  const [terC, tctx] = makeCanvas(256, 256);
  tctx.fillStyle = '#dcdcdc';
  tctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8000; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const shade = Math.floor(190 + rand() * 62);
    tctx.fillStyle = `rgb(${shade},${shade},${shade - 6})`;
    tctx.fillRect(x, y, 3, 3);
  }
  for (let i = 0; i < 1200; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    tctx.fillStyle = 'rgba(110, 102, 82, 0.16)';
    tctx.fillRect(x, y, 1, 5);
  }
  const terrainMap = configureColorTexture(terC, maxAniso, true);
  terrainMap.repeat.set(48, 48);

  // 4. Military corrugated warehouse metal
  const [whC, wctx] = makeCanvas(256, 256);
  wctx.fillStyle = '#6f746a';
  wctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 8) {
    wctx.fillStyle = x % 16 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.14)';
    wctx.fillRect(x, 0, 4, 256);
  }
  // Rust / grime band near bottom
  const grime = wctx.createLinearGradient(0, 180, 0, 256);
  grime.addColorStop(0, 'rgba(65, 52, 38, 0)');
  grime.addColorStop(1, 'rgba(65, 52, 38, 0.55)');
  wctx.fillStyle = grime;
  wctx.fillRect(0, 180, 256, 76);
  // Subtle horizontal seam & rivets
  wctx.fillStyle = 'rgba(30,32,30,0.35)';
  wctx.fillRect(0, 126, 256, 3);
  wctx.fillStyle = 'rgba(180, 178, 165, 0.28)';
  wctx.fillRect(0, 129, 256, 1);
  const warehouseMap = configureColorTexture(whC, maxAniso, true);

  // 5. Concrete texture
  const [concC, cctx] = makeCanvas(256, 256);
  cctx.fillStyle = '#8b8a84';
  cctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const v = Math.floor(110 + rand() * 50);
    cctx.fillStyle = `rgba(${v},${v},${v - 4},0.35)`;
    cctx.fillRect(x, y, 3, 3);
  }
  cctx.strokeStyle = 'rgba(55,55,50,0.3)';
  cctx.lineWidth = 2;
  cctx.strokeRect(4, 4, 248, 248);
  cctx.beginPath();
  cctx.moveTo(0, 128);
  cctx.lineTo(256, 128);
  cctx.stroke();
  const concreteMap = configureColorTexture(concC, maxAniso, true);

  // 6. Supply drop crate texture (classic tactical blue/red air-drop crate)
  const [crC, crctx] = makeCanvas(256, 256);
  crctx.fillStyle = '#254a6b';
  crctx.fillRect(0, 0, 256, 256);
  // Red tarpaulin top band & border
  crctx.fillStyle = '#b92d29';
  crctx.fillRect(0, 0, 256, 76);
  crctx.fillStyle = '#1b364f';
  crctx.fillRect(0, 76, 256, 10);
  // Metal corner ribs
  crctx.fillStyle = '#1c242b';
  crctx.fillRect(0, 0, 18, 256);
  crctx.fillRect(238, 0, 18, 256);
  crctx.fillRect(0, 238, 256, 18);
  // Cross straps
  crctx.fillStyle = '#d4b464';
  crctx.fillRect(62, 0, 14, 256);
  crctx.fillRect(180, 0, 14, 256);
  // Tactical stencil diamond
  crctx.strokeStyle = 'rgba(255,255,255,0.65)';
  crctx.lineWidth = 4;
  crctx.strokeRect(102, 124, 52, 52);
  crctx.fillStyle = '#f59e0b';
  crctx.beginPath();
  crctx.moveTo(128, 134);
  crctx.lineTo(142, 150);
  crctx.lineTo(128, 166);
  crctx.lineTo(114, 150);
  crctx.closePath();
  crctx.fill();
  const crateMap = configureColorTexture(crC, maxAniso, false);

  // 7. Soft radial smoke / dust puff sprite
  const [smC, sctx] = makeCanvas(128, 128);
  const sGrad = sctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  sGrad.addColorStop(0, 'rgba(255,255,255,0.92)');
  sGrad.addColorStop(0.42, 'rgba(248,244,236,0.58)');
  sGrad.addColorStop(0.75, 'rgba(235,228,216,0.2)');
  sGrad.addColorStop(1, 'rgba(235,228,216,0)');
  sctx.fillStyle = sGrad;
  sctx.fillRect(0, 0, 128, 128);
  const smokeSprite = configureColorTexture(smC, 1, false);

  // 8. Bright spark / flare glow sprite
  const [spC, spctx] = makeCanvas(64, 64);
  const spGrad = spctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  spGrad.addColorStop(0, 'rgba(255,255,255,1)');
  spGrad.addColorStop(0.28, 'rgba(255,230,150,0.95)');
  spGrad.addColorStop(0.6, 'rgba(255,120,40,0.4)');
  spGrad.addColorStop(1, 'rgba(255,80,0,0)');
  spctx.fillStyle = spGrad;
  spctx.fillRect(0, 0, 64, 64);
  const sparkSprite = configureColorTexture(spC, 1, false);

  // 9. Contact shadow radial gradient
  const [shC, shctx] = makeCanvas(128, 128);
  const shGrad = shctx.createRadialGradient(64, 64, 14, 64, 64, 62);
  shGrad.addColorStop(0, 'rgba(0,0,0,0.75)');
  shGrad.addColorStop(0.58, 'rgba(0,0,0,0.42)');
  shGrad.addColorStop(1, 'rgba(0,0,0,0)');
  shctx.fillStyle = shGrad;
  shctx.fillRect(0, 0, 128, 128);
  const shadowSprite = configureColorTexture(shC, 1, false);

  // 10. Garage overlook turntable pad
  const [ttC, ttctx] = makeCanvas(512, 512);
  ttctx.fillStyle = '#2b2e33';
  ttctx.fillRect(0, 0, 512, 512);
  const tg = ttctx.createRadialGradient(256, 256, 40, 256, 256, 250);
  tg.addColorStop(0, 'rgba(85, 88, 92, 0.5)');
  tg.addColorStop(0.75, 'rgba(42, 45, 50, 0.9)');
  tg.addColorStop(1, 'rgba(22, 24, 28, 1)');
  ttctx.fillStyle = tg;
  ttctx.fillRect(0, 0, 512, 512);
  ttctx.strokeStyle = 'rgba(235, 178, 68, 0.55)';
  ttctx.lineWidth = 4;
  ttctx.beginPath();
  ttctx.arc(256, 256, 224, 0, Math.PI * 2);
  ttctx.stroke();
  ttctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ttctx.lineWidth = 2;
  ttctx.setLineDash([18, 14]);
  ttctx.beginPath();
  ttctx.arc(256, 256, 198, 0, Math.PI * 2);
  ttctx.stroke();
  ttctx.setLineDash([]);
  const turntableMap = configureColorTexture(ttC, maxAniso, false);

  return {
    asphaltMap,
    dirtMap,
    terrainMap,
    warehouseMap,
    concreteMap,
    crateMap,
    smokeSprite,
    sparkSprite,
    shadowSprite,
    turntableMap,
    dispose: () => {
      asphaltMap.dispose();
      dirtMap.dispose();
      terrainMap.dispose();
      warehouseMap.dispose();
      concreteMap.dispose();
      crateMap.dispose();
      smokeSprite.dispose();
      sparkSprite.dispose();
      shadowSprite.dispose();
      turntableMap.dispose();
    },
  };
}
