import * as THREE from 'three';
import type { MapLandmark, SurfaceType } from './types';
import type { ProceduralTextureSet } from './textures';

export interface RoadPath {
  id: string;
  kind: 'asphalt' | 'dirt';
  width: number;
  closed: boolean;
  points: Array<{ x: number; z: number }>;
  segments: Array<{
    ax: number;
    az: number;
    bx: number;
    bz: number;
    dx: number;
    dz: number;
    lenSq: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  }>;
}

export interface WorldCollider {
  x: number;
  z: number;
  radius: number;
  kind: 'building' | 'rock' | 'tree' | 'barrier' | 'tower';
}

export interface CompoundPad {
  x: number;
  z: number;
  radius: number;
}

export interface SupplyCandidate {
  x: number;
  z: number;
}

export interface BridgeSpec {
  name: string;
  x: number;
  zStart: number; // North ramp base
  zDeckStart: number;
  zDeckEnd: number;
  zEnd: number; // South ramp base
  halfWidth: number;
  deckHeight: number;
}

export interface EnvironmentStyle {
  grassColor: string;
  terrainColor: string;
  roadColor: string;
  skyColor: string;
  fogColor: string;
  buildingColor: string;
  timeOfDay: 'day' | 'sunset' | 'night';
  waterReflections: boolean;
  ambientOcclusion: boolean;
  drawDistance: 'near' | 'normal' | 'far';
}

export interface WorldData {
  group: THREE.Group;
  roads: RoadPath[];
  colliders: WorldCollider[];
  supplyCandidates: SupplyCandidate[];
  landmarks: MapLandmark[];
  bridges: BridgeSpec[];
  playableHalfSize: number;
  waterLevel: number;
  coastMapCanvas: HTMLCanvasElement; // Pre-rendered accurate top-down island/water/runway map for radar & full map!
  mapWorldRadius: number;
  groundHeightAt: (x: number, z: number) => number;
  terrainOnlyHeightAt: (x: number, z: number) => number;
  groundNormalAt: (x: number, z: number, target?: THREE.Vector3) => THREE.Vector3;
  getSurfaceAt: (x: number, z: number) => SurfaceType;
  isOnBridge: (x: number, z: number) => boolean;
  isDeepWater: (x: number, z: number) => boolean;
  findNearestRoadPoint: (x: number, z: number) => { x: number; z: number; yaw: number };
  updateWater: (timeSec: number) => void;
  updateNearPlayer?: (x: number, z: number) => void;
  applyEnvironmentStyle?: (style: EnvironmentStyle) => void;
  dispose: () => void;
}

const WATER_LEVEL = -2.2;
const MAP_WORLD_RADIUS = 335;

export const BRIDGES: BridgeSpec[] = [
  {
    name: 'West Bridge',
    x: -108,
    zStart: 62,
    zDeckStart: 88,
    zDeckEnd: 152,
    zEnd: 178,
    halfWidth: 9.2,
    deckHeight: 6.2,
  },
  {
    name: 'East Bridge',
    x: 108,
    zStart: 62,
    zDeckStart: 88,
    zDeckEnd: 152,
    zEnd: 178,
    halfWidth: 9.2,
    deckHeight: 6.2,
  },
];

function buildSegments(points: Array<{ x: number; z: number }>, closed: boolean): RoadPath['segments'] {
  const segs: RoadPath['segments'] = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    segs.push({
      ax: a.x,
      az: a.z,
      bx: b.x,
      bz: b.z,
      dx,
      dz,
      lenSq: Math.max(1e-6, dx * dx + dz * dz),
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minZ: Math.min(a.z, b.z),
      maxZ: Math.max(a.z, b.z),
    });
  }
  return segs;
}

function distToPath(path: RoadPath, x: number, z: number): number {
  const pad = path.width * 0.5 + 4;
  let bestSq = Infinity;
  for (let i = 0; i < path.segments.length; i++) {
    const s = path.segments[i];
    if (x < s.minX - pad || x > s.maxX + pad || z < s.minZ - pad || z > s.maxZ + pad) continue;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.lenSq));
    const px = s.ax + s.dx * t;
    const pz = s.az + s.dz * t;
    const ex = x - px;
    const ez = z - pz;
    const dSq = ex * ex + ez * ez;
    if (dSq < bestSq) bestSq = dSq;
  }
  return bestSq === Infinity ? 9999 : Math.sqrt(bestSq);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function sampleCatmull(control: Array<[number, number]>, closed: boolean, stepsPerSeg: number): Array<{ x: number; z: number }> {
  const vecs = control.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(vecs, closed, 'catmullrom', 0.4);
  const pts = curve.getPoints(control.length * stepsPerSeg);
  if (closed && pts.length > 1) pts.pop();
  return pts.map((p) => ({ x: p.x, z: p.z }));
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function bridgeElevationAt(b: BridgeSpec, z: number): number {
  if (z <= b.zStart || z >= b.zEnd) return 0;
  if (z < b.zDeckStart) {
    return b.deckHeight * smoothstep(b.zStart, b.zDeckStart, z);
  }
  if (z > b.zDeckEnd) {
    return b.deckHeight * (1 - smoothstep(b.zDeckEnd, b.zEnd, z));
  }
  return b.deckHeight;
}

/**
 * Erangel-inspired coastal island map with:
 * - Main Northern Island (forests, rolling hills, golden fields, Central Town, Power Plant, Port Harbor, Hilltop Ruins)
 * - Ocean channel & shimmering animated golden-hour water
 * - Southern Military Island with massive concrete runway, hangars, radar tower & watchtowers
 * - West & East twin steel truss bridges connecting the two islands
 * - Wide 4-lane asphalt highways & branching off-road dirt trails
 */
export function buildOpenWorld(textures: ProceduralTextureSet): WorldData {
  const group = new THREE.Group();
  const colliders: WorldCollider[] = [];
  const disposable: Array<{ dispose: () => void }> = [];

  // 1. Landmarks (original tactical names matching classic island geography)
  const landmarks: MapLandmark[] = [
    { name: 'Central Town', x: 0, z: -64, kind: 'town' },
    { name: 'Power Plant', x: -176, z: -64, kind: 'factory' },
    { name: 'Hilltop Ruins', x: 174, z: -138, kind: 'forest' },
    { name: 'Pine Ridge', x: -64, z: -186, kind: 'forest' },
    { name: 'Port Harbor', x: 14, z: 54, kind: 'port' },
    { name: 'West Bridge', x: -108, z: 120, kind: 'bridge' },
    { name: 'East Bridge', x: 108, z: 120, kind: 'bridge' },
    { name: 'Military Base', x: 0, z: 222, kind: 'base' },
  ];

  // 2. Road Network (Wide 4-lane asphalt + dirt trails spanning both islands & bridges!)
  const mainLoopPts = sampleCatmull(
    [
      [-212, -162],
      [-105, -225],
      [105, -225],
      [212, -155],
      [228, -28],
      [212, 48],
      [108, 60],
      [0, 56],
      [-108, 60],
      [-208, 46],
      [-225, -52],
    ],
    true,
    10,
  );

  // Straight highway running down Central Town to Port Harbor
  const centerNSPts = sampleCatmull(
    [
      [0, -225],
      [0, -120],
      [0, -64],
      [0, 0],
      [0, 56],
    ],
    false,
    8,
  );

  // East-West arterial highway linking Power Plant -> Central Town -> East Coast
  const centerEWPts = sampleCatmull(
    [
      [-224, -64],
      [-145, -64],
      [0, -64],
      [130, -64],
      [226, -64],
    ],
    false,
    8,
  );

  // South Island Military Loop connecting both bridge exits around the runway
  const southLoopPts = sampleCatmull(
    [
      [-108, 178],
      [-158, 206],
      [-145, 258],
      [0, 266],
      [148, 258],
      [158, 206],
      [108, 178],
      [0, 184],
    ],
    true,
    10,
  );

  // Dirt off-road trails weaving through hills, ruins, and military perimeter
  const dirtNW = sampleCatmull(
    [
      [-218, -58],
      [-156, -128],
      [-92, -162],
      [-12, -172],
    ],
    false,
    8,
  );
  const dirtNE = sampleCatmull(
    [
      [222, -62],
      [174, -138],
      [102, -176],
      [2, -196],
    ],
    false,
    8,
  );
  const dirtSW = sampleCatmull(
    [
      [-200, 40],
      [-142, -12],
      [-76, -24],
      [0, -20],
    ],
    false,
    8,
  );
  const dirtSE = sampleCatmull(
    [
      [204, 40],
      [142, -8],
      [82, -26],
      [0, -18],
    ],
    false,
    8,
  );

  const roads: RoadPath[] = [
    { id: 'main-coast', kind: 'asphalt', width: 20, closed: true, points: mainLoopPts, segments: buildSegments(mainLoopPts, true) },
    { id: 'center-ns', kind: 'asphalt', width: 19, closed: false, points: centerNSPts, segments: buildSegments(centerNSPts, false) },
    { id: 'center-ew', kind: 'asphalt', width: 19, closed: false, points: centerEWPts, segments: buildSegments(centerEWPts, false) },
    { id: 'south-loop', kind: 'asphalt', width: 18, closed: true, points: southLoopPts, segments: buildSegments(southLoopPts, true) },
    { id: 'dirt-nw', kind: 'dirt', width: 10.5, closed: false, points: dirtNW, segments: buildSegments(dirtNW, false) },
    { id: 'dirt-ne', kind: 'dirt', width: 10.5, closed: false, points: dirtNE, segments: buildSegments(dirtNE, false) },
    { id: 'dirt-sw', kind: 'dirt', width: 10.0, closed: false, points: dirtSW, segments: buildSegments(dirtSW, false) },
    { id: 'dirt-se', kind: 'dirt', width: 10.0, closed: false, points: dirtSE, segments: buildSegments(dirtSE, false) },
  ];

  // Compound flat pads
  const compoundPads: CompoundPad[] = [
    { x: 0, z: -64, radius: 34 }, // Central Town
    { x: -176, z: -64, radius: 34 }, // Power Plant
    { x: 174, z: -138, radius: 26 }, // Hilltop Ruins
    { x: 14, z: 54, radius: 28 }, // Port Harbor
    { x: 0, z: 224, radius: 52 }, // Military Base center pad
    { x: -72, z: 224, radius: 36 }, // Runway west apron
    { x: 72, z: 224, radius: 36 }, // Runway east apron
  ];

  // Smooth island mask function: positive = dry land, negative = ocean/channel
  function islandSignedElevation(x: number, z: number): number {
    // Organic shoreline noise
    const coastWobble =
      Math.sin(x * 0.017 + 0.4) * 14 +
      Math.cos(z * 0.021 - 0.5) * 12 +
      Math.sin((x + z) * 0.012) * 8;

    // Main Northern Island (elliptical peninsula spanning z: -268 .. +76)
    const nx = x / (274 + coastWobble * 0.65);
    const nz = (z + 96) / (178 + coastWobble * 0.42);
    const mainDist = 1 - Math.sqrt(nx * nx + nz * nz);

    // Southern Military Island (spanning z: +162 .. +288)
    const sx = x / (198 + coastWobble * 0.45);
    const sz = (z - 226) / (68 + coastWobble * 0.25);
    const southDist = 1 - Math.sqrt(sx * sx + sz * sz);

    const landField = Math.max(mainDist, southDist);

    // Carve crisp channel between z = 78 and z = 160 so bridges span shimmering ocean water!
    const channelCenter = 119 + Math.sin(x * 0.014) * 6;
    const channelHalf = 34;
    const channelCarve = Math.abs(z - channelCenter) - channelHalf;
    if (channelCarve < 18) {
      const cFactor = smoothstep(-8, 18, channelCarve);
      return Math.min(landField, -0.35 + cFactor * 0.55);
    }
    return landField;
  }

  function roadFlattenFactor(x: number, z: number): number {
    let minMargin = 999;
    for (let i = 0; i < roads.length; i++) {
      const road = roads[i];
      const d = distToPath(road, x, z);
      const half = road.width * 0.5;
      const m = (d - half) / (road.kind === 'asphalt' ? 16 : 11);
      if (m < minMargin) minMargin = m;
    }
    for (let i = 0; i < compoundPads.length; i++) {
      const p = compoundPads[i];
      const d = Math.hypot(x - p.x, z - p.z);
      const m = (d - p.radius) / 16;
      if (m < minMargin) minMargin = m;
    }
    // Bridge ramp approach pads stay flush at y=0
    for (const b of BRIDGES) {
      if (Math.abs(x - b.x) < b.halfWidth + 14) {
        if ((z > b.zStart - 16 && z < b.zStart + 16) || (z > b.zEnd - 16 && z < b.zEnd + 16)) {
          return 0;
        }
      }
    }
    if (minMargin <= 0) return 0;
    if (minMargin >= 1) return 1;
    return smoothstep(0, 1, minMargin);
  }

  function terrainOnlyHeightAt(x: number, z: number): number {
    const mask = islandSignedElevation(x, z);
    const hill =
      Math.sin(x * 0.013 + 0.5) * Math.cos(z * 0.012 - 0.3) * 8.2 +
      Math.sin(x * 0.025 - z * 0.022) * 3.1 +
      Math.cos(x * 0.008 + z * 0.009) * 4.5;

    // Coastal rise up to rolling inland hills
    if (mask <= -0.02) {
      // Gently sloping seabed
      return WATER_LEVEL - 0.4 + Math.max(-9, (mask + 0.02) * 26);
    }

    const landRise = smoothstep(-0.02, 0.16, mask);
    const flatten = roadFlattenFactor(x, z);
    // Slight northern mountain ridge (classic Erangel Stalber / North Ridge feel)
    const northRidge = z < -185 ? smoothstep(-185, -248, z) * 24 * (0.6 + 0.4 * Math.sin(x * 0.024)) : 0;
    const baseLand = WATER_LEVEL + 2.35; // dry roads sit cleanly ~0.15m above sea-level datum (0)
    const rawY = baseLand * (1 - landRise) * 0.15 + Math.max(0.0, hill + northRidge) * flatten * landRise;
    // Blend shoreline cleanly through water level
    return (WATER_LEVEL - 0.5) * (1 - landRise) + rawY * landRise;
  }

  function isOnBridge(x: number, z: number): boolean {
    for (const b of BRIDGES) {
      if (Math.abs(x - b.x) <= b.halfWidth && z >= b.zStart && z <= b.zEnd) {
        return true;
      }
    }
    return false;
  }

  function groundHeightAt(x: number, z: number): number {
    for (const b of BRIDGES) {
      if (Math.abs(x - b.x) <= b.halfWidth + 0.5 && z >= b.zStart && z <= b.zEnd) {
        const bY = bridgeElevationAt(b, z);
        const tY = terrainOnlyHeightAt(x, z);
        return Math.max(bY, tY);
      }
    }
    return terrainOnlyHeightAt(x, z);
  }

  function isDeepWater(x: number, z: number): boolean {
    if (isOnBridge(x, z)) return false;
    return terrainOnlyHeightAt(x, z) < WATER_LEVEL + 0.15;
  }

  const _nTmp = new THREE.Vector3();
  function groundNormalAt(x: number, z: number, target = _nTmp): THREE.Vector3 {
    const e = 1.2;
    const hL = groundHeightAt(x - e, z);
    const hR = groundHeightAt(x + e, z);
    const hD = groundHeightAt(x, z - e);
    const hU = groundHeightAt(x, z + e);
    return target.set(hL - hR, 2 * e, hD - hU).normalize();
  }

  function getSurfaceAt(x: number, z: number): SurfaceType {
    if (isOnBridge(x, z)) return 'asphalt';
    // Military base concrete runway
    if (Math.abs(x) < 88 && Math.abs(z - 224) < 14) return 'asphalt';
    let onDirt = false;
    for (let i = 0; i < roads.length; i++) {
      const road = roads[i];
      const d = distToPath(road, x, z);
      const half = road.width * 0.5;
      if (road.kind === 'asphalt') {
        if (d <= half * 0.82) return 'asphalt';
        if (d <= half) return 'gravel';
      } else if (d <= half) {
        onDirt = true;
      }
    }
    if (onDirt) return 'dirt';
    const th = terrainOnlyHeightAt(x, z);
    if (th < WATER_LEVEL + 2.4) return 'sand';
    return 'grass';
  }

  function findNearestRoadPoint(x: number, z: number): { x: number; z: number; yaw: number } {
    let bestSq = Infinity;
    let bx = 0;
    let bz = -64;
    let byaw = 0;
    for (let i = 0; i < roads.length; i++) {
      const road = roads[i];
      if (road.kind !== 'asphalt') continue;
      for (const s of road.segments) {
        const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.lenSq));
        const px = s.ax + s.dx * t;
        const pz = s.az + s.dz * t;
        const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (dSq < bestSq) {
          bestSq = dSq;
          bx = px;
          bz = pz;
          byaw = Math.atan2(-s.dx, -s.dz);
        }
      }
    }
    return { x: bx, z: bz, yaw: byaw };
  }

  // 3. Realistic Atmospheric Sky Dome (Daylight Blue / Sunset / Night)
  const skyGeo = new THREE.SphereGeometry(860, 32, 20);
  const skyUniforms = {
    topColor: { value: new THREE.Color(0x2d69a8) },
    midColor: { value: new THREE.Color(0x6fa4d4) },
    horizonColor: { value: new THREE.Color(0xb6cfe3) },
    sunColor: { value: new THREE.Color(0xfff6e0) },
    sunDir: { value: new THREE.Vector3(0.55, 0.62, -0.56).normalize() },
    starStrength: { value: 0.0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      uniform float starStrength;
      varying vec3 vWorldDir;
      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.28, h));
        col = mix(col, topColor, smoothstep(0.24, 0.88, h));
        // Soft natural cloud wisps (zero extra texture fetch!)
        float c1 = sin(dir.x * 7.5 + dir.z * 3.1) * cos(dir.z * 6.2 - dir.x * 2.4);
        float cloud = smoothstep(0.25, 0.85, c1) * smoothstep(0.06, 0.35, h) * (1.0 - smoothstep(0.65, 0.95, h));
        col = mix(col, mix(horizonColor, vec3(0.95, 0.97, 1.0), 0.55), cloud * (0.22 * (1.0 - starStrength * 0.8)));
        float sunAmt = max(dot(dir, sunDir), 0.0);
        col += sunColor * pow(sunAmt, 7.0) * 0.28;
        col += sunColor * pow(sunAmt, 48.0) * 0.55;
        col += sunColor * 1.45 * smoothstep(0.9965, 0.9988, sunAmt);
        // Subtle procedural night stars when in Night mode
        if (starStrength > 0.01) {
          float s = fract(sin(dot(floor(dir * 260.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          col += vec3(0.85, 0.92, 1.0) * step(0.9968, s) * starStrength * smoothstep(0.08, 0.45, h);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  group.add(new THREE.Mesh(skyGeo, skyMat));
  disposable.push(skyGeo, skyMat);

  // 4. Natural Coastal Ocean Surface (toggleable Fresnel sky reflection & matching fog)
  const waterGeo = new THREE.PlaneGeometry(1600, 1600, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterUniforms = {
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color(0x164a66) },
    uShallowColor: { value: new THREE.Color(0x2f7f98) },
    uSunColor: { value: new THREE.Color(0xfff1d4) },
    uFogColor: { value: new THREE.Color(0xa8c3d8) },
    uSkyColor: { value: new THREE.Color(0x6fa4d4) },
    uSunDir: { value: new THREE.Vector3(0.55, 0.62, -0.56).normalize() },
    uReflectEnabled: { value: 1.0 },
  };
  const waterMat = new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uSkyColor;
      uniform vec3 uSunDir;
      uniform float uReflectEnabled;
      varying vec3 vWorldPos;
      void main() {
        vec2 p = vWorldPos.xz;
        float w1 = sin(p.x * 0.08 + uTime * 1.1) * cos(p.y * 0.07 - uTime * 0.85);
        float w2 = sin(p.x * 0.19 - p.y * 0.15 + uTime * 1.6) * 0.5;
        vec3 n = normalize(vec3(w1 * 0.055 + w2 * 0.035, 1.0, (w1 - w2) * 0.045));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
        vec3 col = mix(uDeepColor, uShallowColor, 0.35 + fresnel * 0.42);
        if (uReflectEnabled > 0.5) {
          col = mix(col, uSkyColor, fresnel * 0.42);
          vec3 halfVec = normalize(uSunDir + viewDir);
          float spec = pow(max(dot(n, halfVec), 0.0), 96.0);
          col += uSunColor * spec * 1.05;
        }
        float dist = length(vWorldPos.xz - cameraPosition.xz);
        float fogF = smoothstep(220.0, 740.0, dist);
        col = mix(col, uFogColor, fogF * 0.88);
        gl_FragColor = vec4(col, 0.92);
      }
    `,
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WATER_LEVEL;
  group.add(waterMesh);
  disposable.push(waterGeo, waterMat);

  // 5. Rolling Island Terrain Mesh with PUBG Erangel Green Grass, Sand, Soil & Rocky Ridges
  const terSize = 720;
  const terSegs = 160;
  const terGeo = new THREE.PlaneGeometry(terSize, terSize, terSegs, terSegs);
  terGeo.rotateX(-Math.PI / 2);
  const posAttr = terGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const vKind = new Float32Array(posAttr.count); // 0=sand, 1=grass, 2=wheat/soil, 3=rock
  const vMix = new Float32Array(posAttr.count);

  const cSand = new THREE.Color(0xc2aa7d);
  const cGrass = new THREE.Color(0x4d7335);
  const cWheat = new THREE.Color(0x8f7958);
  const cDirt = new THREE.Color(0x7d6546);
  const cRock = new THREE.Color(0x6e6a61);
  const _col = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = terrainOnlyHeightAt(x, z);
    posAttr.setY(i, y);

    if (y < WATER_LEVEL + 1.35) {
      vKind[i] = 0;
      vMix[i] = 1;
      _col.copy(cSand);
    } else {
      const n = 0.5 + 0.5 * Math.sin(x * 0.025 + 1.0) * Math.cos(z * 0.024 - 0.4);
      const wheatBlend = smoothstep(0.45, 0.88, n) * (z < 60 ? 0.55 : 0.18);
      vKind[i] = 1;
      vMix[i] = wheatBlend;
      _col.copy(cGrass).lerp(cWheat, wheatBlend);
      const rf = roadFlattenFactor(x, z);
      if (rf < 0.7) {
        const dBlend = (1 - rf / 0.7) * 0.48;
        _col.lerp(cDirt, dBlend);
        vMix[i] = Math.min(1, vMix[i] + dBlend * 0.65);
      }
      if (y > 8) {
        const rBlend = smoothstep(8, 25, y);
        _col.lerp(cRock, rBlend);
        if (rBlend > 0.55) vKind[i] = 3;
      }
    }

    colors[i * 3] = _col.r;
    colors[i * 3 + 1] = _col.g;
    colors[i * 3 + 2] = _col.b;
  }
  const terColorAttr = new THREE.BufferAttribute(colors, 3);
  terGeo.setAttribute('color', terColorAttr);
  terGeo.computeVertexNormals();

  const terMat = new THREE.MeshStandardMaterial({
    map: textures.terrainMap,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });
  const terrainMesh = new THREE.Mesh(terGeo, terMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);
  disposable.push(terGeo, terMat);

  // 6. Road Ribbons (wide 4-lane asphalt + dirt trails conforming flush to terrain)
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: textures.asphaltMap,
    roughness: 0.86,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const dirtMat = new THREE.MeshStandardMaterial({
    map: textures.dirtMap,
    roughness: 0.96,
    metalness: 0.01,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposable.push(asphaltMat, dirtMat);

  for (const road of roads) {
    const pts = road.points;
    const count = road.closed ? pts.length + 1 : pts.length;
    const positions = new Float32Array(count * 2 * 3);
    const uvs = new Float32Array(count * 2 * 2);
    const indices: number[] = [];
    let vDist = 0;
    const halfW = road.width * 0.5;
    const yLift = road.kind === 'asphalt' ? 0.16 : 0.1;
    const uvScale = road.kind === 'asphalt' ? 0.045 : 0.085;

    for (let i = 0; i < count; i++) {
      const curr = pts[i % pts.length];
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const next = pts[(i + 1) % pts.length];
      if (i > 0) vDist += Math.hypot(curr.x - prev.x, curr.z - prev.z);

      let tx = i === 0 && !road.closed ? next.x - curr.x : i === count - 1 && !road.closed ? curr.x - prev.x : next.x - prev.x;
      let tz = i === 0 && !road.closed ? next.z - curr.z : i === count - 1 && !road.closed ? curr.z - prev.z : next.z - prev.z;
      const len = Math.max(1e-4, Math.hypot(tx, tz));
      tx /= len;
      tz /= len;
      const nx = -tz;
      const nz = tx;

      const lx = curr.x + nx * halfW;
      const lz = curr.z + nz * halfW;
      const rx = curr.x - nx * halfW;
      const rz = curr.z - nz * halfW;

      const ly = terrainOnlyHeightAt(lx, lz) + yLift;
      const ry = terrainOnlyHeightAt(rx, rz) + yLift;

      const vi = i * 2;
      positions[vi * 3] = lx;
      positions[vi * 3 + 1] = ly;
      positions[vi * 3 + 2] = lz;
      positions[(vi + 1) * 3] = rx;
      positions[(vi + 1) * 3 + 1] = ry;
      positions[(vi + 1) * 3 + 2] = rz;
      uvs[vi * 2] = 0;
      uvs[vi * 2 + 1] = vDist * uvScale;
      uvs[(vi + 1) * 2] = 1;
      uvs[(vi + 1) * 2 + 1] = vDist * uvScale;

      if (i < count - 1) {
        const a = vi;
        const b = vi + 1;
        const c = vi + 2;
        const d = vi + 3;
        indices.push(a, c, b, b, c, d);
      }
    }

    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    rGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    rGeo.setIndex(indices);
    rGeo.computeVertexNormals();
    const rMesh = new THREE.Mesh(rGeo, road.kind === 'asphalt' ? asphaltMat : dirtMat);
    rMesh.receiveShadow = true;
    rMesh.renderOrder = road.kind === 'asphalt' ? 1 : 0;
    group.add(rMesh);
    disposable.push(rGeo);
  }

  // 7. Build Iconic West & East Steel Truss Bridges over the ocean channel!
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.56, metalness: 0.68 });
  const rustSteelMat = new THREE.MeshStandardMaterial({ color: 0x5d4b3f, roughness: 0.66, metalness: 0.55 });
  const concreteMat = new THREE.MeshStandardMaterial({ map: textures.concreteMap, roughness: 0.88, metalness: 0.06 });
  const warehouseMat = new THREE.MeshStandardMaterial({ map: textures.warehouseMap, roughness: 0.72, metalness: 0.42 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x434845, roughness: 0.68, metalness: 0.45 });
  const brickMat = new THREE.MeshStandardMaterial({ color: 0x8f745e, roughness: 0.86, metalness: 0.04 });
  const apartmentMat = new THREE.MeshStandardMaterial({ color: 0x9b968a, roughness: 0.85, metalness: 0.05 });
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2211, emissiveIntensity: 3.4 });
  const containerOlive = new THREE.MeshStandardMaterial({ color: 0x4f5a40, roughness: 0.7, metalness: 0.35 });
  const containerRust = new THREE.MeshStandardMaterial({ color: 0x824a36, roughness: 0.76, metalness: 0.3 });
  const containerBlue = new THREE.MeshStandardMaterial({ color: 0x385269, roughness: 0.68, metalness: 0.36 });
  disposable.push(steelMat, rustSteelMat, concreteMat, warehouseMat, roofMat, brickMat, apartmentMat, beaconMat, containerOlive, containerRust, containerBlue);

  for (const b of BRIDGES) {
    const bg = new THREE.Group();
    const segs = 28;
    const width = b.halfWidth * 2;
    const posArr: number[] = [];
    const uvArr: number[] = [];
    const idxArr: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const z = b.zStart + (b.zEnd - b.zStart) * t;
      const y = bridgeElevationAt(b, z) + 0.14;
      posArr.push(b.x - b.halfWidth, y, z, b.x + b.halfWidth, y, z);
      uvArr.push(0, t * 5.2, 1, t * 5.2);
      if (i < segs) {
        const a = i * 2;
        idxArr.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const deckGeo = new THREE.BufferGeometry();
    deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
    deckGeo.setIndex(idxArr);
    deckGeo.computeVertexNormals();
    const deckMesh = new THREE.Mesh(deckGeo, asphaltMat);
    deckMesh.receiveShadow = true;
    bg.add(deckMesh);
    disposable.push(deckGeo);

    // Side structural concrete curb & thick under-deck steel girder + guardrails
    const deckLen = b.zDeckEnd - b.zDeckStart;
    const deckMidZ = (b.zDeckStart + b.zDeckEnd) * 0.5;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width + 1.4, 1.35, deckLen), concreteMat);
    slab.position.set(b.x, b.deckHeight - 0.6, deckMidZ);
    slab.castShadow = true;
    slab.receiveShadow = true;
    bg.add(slab);

    // Massive concrete piers plunging into the ocean
    for (const pz of [b.zDeckStart + 6, deckMidZ, b.zDeckEnd - 6]) {
      for (const sx of [-b.halfWidth + 2, b.halfWidth - 2]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(2.6, 14, 3.2), concreteMat);
        pier.position.set(b.x + sx, b.deckHeight - 7.5, pz);
        pier.castShadow = true;
        bg.add(pier);
      }
    }

    // Twin overhead iconic steel truss arches
    for (const sx of [-b.halfWidth - 0.4, b.halfWidth + 0.4]) {
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.7, deckLen), rustSteelMat);
      topBeam.position.set(b.x + sx, b.deckHeight + 9.2, deckMidZ);
      bg.add(topBeam);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.15, deckLen), steelMat);
      rail.position.set(b.x + sx, b.deckHeight + 0.65, deckMidZ);
      bg.add(rail);

      for (let pz = b.zDeckStart; pz <= b.zDeckEnd; pz += 10.6) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.65, 9.6, 0.65), rustSteelMat);
        post.position.set(b.x + sx, b.deckHeight + 4.6, pz);
        bg.add(post);
      }
      // Red aviation warning beacons on arch ends
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), beaconMat);
      beacon.position.set(b.x + sx, b.deckHeight + 9.8, b.zDeckStart);
      bg.add(beacon);
      const beacon2 = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), beaconMat);
      beacon2.position.set(b.x + sx, b.deckHeight + 9.8, b.zDeckEnd);
      bg.add(beacon2);
    }

    // Overhead steel cross-beams connecting left & right trusses
    for (let pz = b.zDeckStart; pz <= b.zDeckEnd; pz += 16) {
      const cross = new THREE.Mesh(new THREE.BoxGeometry(width + 1.4, 0.6, 0.6), rustSteelMat);
      cross.position.set(b.x, b.deckHeight + 9.2, pz);
      bg.add(cross);
    }

    // Subtle bridge edge guardrail colliders so cars stay cleanly on bridge!
    for (let pz = b.zDeckStart + 4; pz < b.zDeckEnd; pz += 8) {
      colliders.push({ x: b.x - b.halfWidth - 1.2, z: pz, radius: 1.5, kind: 'barrier' });
      colliders.push({ x: b.x + b.halfWidth + 1.2, z: pz, radius: 1.5, kind: 'barrier' });
    }

    group.add(bg);
  }

  // 8. Military Base Concrete Runway (Southern Island!)
  const runwayGeo = new THREE.PlaneGeometry(176, 26);
  runwayGeo.rotateX(-Math.PI / 2);
  const runwayMat = new THREE.MeshStandardMaterial({
    color: 0x4b4e52,
    roughness: 0.88,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const runway = new THREE.Mesh(runwayGeo, runwayMat);
  runway.position.set(0, terrainOnlyHeightAt(0, 224) + 0.2, 224);
  runway.receiveShadow = true;
  group.add(runway);
  disposable.push(runwayGeo, runwayMat);
  // Runway centerline dashes
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xe8e2cf });
  for (let rx = -76; rx <= 76; rx += 16) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(8, 1.0), dashMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(rx, terrainOnlyHeightAt(rx, 224) + 0.23, 224);
    group.add(dash);
  }

  // Helper builders for iconic structures
  function addWarehouse(x: number, z: number, rotY: number, w = 22, d = 13, h = 7.4): void {
    const wg = new THREE.Group();
    wg.position.set(x, terrainOnlyHeightAt(x, z), z);
    wg.rotation.y = rotY;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(w + 4, 0.35, d + 4), concreteMat);
    pad.position.y = 0.06;
    pad.receiveShadow = true;
    wg.add(pad);
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), warehouseMat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    wg.add(body);
    const rL = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.45, d * 0.58), roofMat);
    rL.position.set(0, h + 1.15, -d * 0.25);
    rL.rotation.x = 0.24;
    wg.add(rL);
    const rR = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.45, d * 0.58), roofMat);
    rR.position.set(0, h + 1.15, d * 0.25);
    rR.rotation.x = -0.24;
    wg.add(rR);
    for (const dx of [-w * 0.25, w * 0.25]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(5.4, 4.6, 0.25), steelMat);
      door.position.set(dx, 2.3, d * 0.5 + 0.06);
      wg.add(door);
    }
    group.add(wg);
    colliders.push({ x, z, radius: Math.max(w, d) * 0.45, kind: 'building' });
  }

  function addTownHouse(x: number, z: number, rotY: number, w: number, d: number, h: number, mat: THREE.Material): void {
    const hg = new THREE.Group();
    hg.position.set(x, terrainOnlyHeightAt(x, z), z);
    hg.rotation.y = rotY;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    hg.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, 0.65, d + 0.8), roofMat);
    roof.position.y = h + 0.3;
    hg.add(roof);
    const winMat = new THREE.MeshStandardMaterial({ color: 0x26323d, roughness: 0.25, metalness: 0.6 });
    const floors = Math.max(1, Math.floor(h / 3.4));
    for (let fl = 0; fl < floors; fl++) {
      for (let wx = -w * 0.3; wx <= w * 0.31; wx += w * 0.3) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.4, 0.14), winMat);
        win.position.set(wx, 2.2 + fl * 3.1, d * 0.5 + 0.05);
        hg.add(win);
      }
    }
    group.add(hg);
    colliders.push({ x, z, radius: Math.max(w, d) * 0.46, kind: 'building' });
  }

  function addWatchtower(x: number, z: number, height = 15): void {
    const tg = new THREE.Group();
    tg.position.set(x, terrainOnlyHeightAt(x, z), z);
    for (const sx of [-2.4, 2.4]) {
      for (const sz of [-2.4, 2.4]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, height, 0.42), steelMat);
        leg.position.set(sx * 0.86, height * 0.5, sz * 0.86);
        leg.rotation.z = sx > 0 ? 0.045 : -0.045;
        leg.rotation.x = sz > 0 ? -0.045 : 0.045;
        leg.castShadow = true;
        tg.add(leg);
      }
    }
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.35, 5.6), concreteMat);
    deck.position.y = height;
    tg.add(deck);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.5, 3.4), warehouseMat);
    cabin.position.y = height + 1.45;
    tg.add(cabin);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.32, 4.2), roofMat);
    roof.position.y = height + 2.85;
    tg.add(roof);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 4.5, 6), steelMat);
    mast.position.y = height + 5.1;
    tg.add(mast);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), beaconMat);
    beacon.position.y = height + 7.45;
    tg.add(beacon);
    group.add(tg);
    colliders.push({ x, z, radius: 3.1, kind: 'tower' });
  }

  function addCoolingTower(x: number, z: number): void {
    const cg = new THREE.Group();
    cg.position.set(x, terrainOnlyHeightAt(x, z), z);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 8.2, 22, 18), concreteMat);
    tower.position.y = 11;
    tower.castShadow = true;
    cg.add(tower);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.45, 8, 18), steelMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 22;
    cg.add(rim);
    group.add(cg);
    colliders.push({ x, z, radius: 7.4, kind: 'building' });
  }

  function addContainer(x: number, z: number, rotY: number, mat: THREE.Material): void {
    const cg = new THREE.Group();
    cg.position.set(x, terrainOnlyHeightAt(x, z), z);
    cg.rotation.y = rotY;
    const box = new THREE.Mesh(new THREE.BoxGeometry(7.6, 2.9, 2.7), mat);
    box.position.y = 1.45;
    box.castShadow = true;
    cg.add(box);
    group.add(cg);
    colliders.push({ x, z, radius: 3.2, kind: 'building' });
  }

  // Place Landmark Structures across the island!
  // A) Central Town (around crossroads x=0, z=-64, keeping wide roads clear!)
  addTownHouse(-24, -88, 0.05, 11, 8.5, 9.5, apartmentMat);
  addTownHouse(24, -88, -0.05, 12, 8.5, 6.8, brickMat);
  addTownHouse(-24, -38, 0.1, 10, 8, 6.4, brickMat);
  addTownHouse(25, -40, 0.0, 12, 9, 10.2, apartmentMat);
  addWatchtower(26, -18, 14.5);

  // B) Western Power Plant (around x=-176, z=-64)
  addCoolingTower(-192, -96);
  addCoolingTower(-170, -104);
  addWarehouse(-182, -32, 0.05, 24, 13, 8.5);
  addContainer(-154, -44, 0.3, containerOlive);
  addContainer(-154, -39, 0.3, containerRust);

  // C) Port Harbor on the North Channel Coast (x=14, z=54)
  addWarehouse(28, 34, 0, 20, 11, 6.8);
  addContainer(-28, 36, 0.0, containerBlue);
  addContainer(-20, 36, 0.0, containerRust);
  addWatchtower(-46, 36, 13.5);
  // Harbor concrete pier jutting slightly into the river channel
  const pier = new THREE.Mesh(new THREE.BoxGeometry(12, 2.2, 24), concreteMat);
  pier.position.set(28, WATER_LEVEL + 0.85, 76);
  group.add(pier);

  // D) Northeast Hilltop Ruins (x=174, z=-138)
  addWatchtower(174, -138, 16);
  addTownHouse(154, -148, 0.5, 12, 7, 5.2, concreteMat);
  addContainer(190, -124, -0.4, containerOlive);

  // E) Southern Military Base (around runway x=0, z=224)
  addWarehouse(-52, 250, 0, 22, 12, 8.2);
  addWarehouse(0, 252, 0, 26, 13, 8.8);
  addWarehouse(52, 250, 0, 22, 12, 8.2);
  addWatchtower(-88, 246, 18);
  addWatchtower(88, 202, 16);
  addContainer(42, 198, 0, containerOlive);
  addContainer(52, 198, 0, containerBlue);

  // 9. Instanced Pine Trees & Coastal Boulders across both islands
  const rand = seededRand(88101);
  const treePositions: Array<{ x: number; y: number; z: number; s: number; rot: number; tint: number }> = [];
  const rockPositions: Array<{ x: number; y: number; z: number; s: number; ry: number; rx: number; tint: number }> = [];

  function isClearForProp(x: number, z: number, margin: number): boolean {
    if (terrainOnlyHeightAt(x, z) < WATER_LEVEL + 1.55) return false;
    if (Math.abs(x) < 98 && Math.abs(z - 224) < 22) return false; // runway
    for (const road of roads) {
      if (distToPath(road, x, z) < road.width * 0.5 + margin) return false;
    }
    for (const p of compoundPads) {
      if (Math.hypot(x - p.x, z - p.z) < p.radius * 0.8 + margin * 0.4) return false;
    }
    for (const b of BRIDGES) {
      if (Math.abs(x - b.x) < b.halfWidth + 10 && z > b.zStart - 10 && z < b.zEnd + 10) return false;
    }
    return true;
  }

  for (let attempt = 0; attempt < 2200 && treePositions.length < 380; attempt++) {
    const x = (rand() * 2 - 1) * 265;
    const z = -255 + rand() * 525;
    if (!isClearForProp(x, z, 7.2)) continue;
    const y = terrainOnlyHeightAt(x, z);
    const s = 0.82 + rand() * 0.78;
    treePositions.push({ x, y, z, s, rot: rand() * Math.PI * 2, tint: rand() });
    colliders.push({ x, z, radius: 0.9 * s, kind: 'tree' });
  }

  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.48, 3.8, 7);
  trunkGeo.translate(0, 1.9, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.95 });
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
  trunkInst.castShadow = true;
  trunkInst.receiveShadow = true;

  const buildPineCrownGeo = (): THREE.BufferGeometry => {
    const tiers = [
      { r: 2.8, h: 4.4, y: 4.6 },
      { r: 2.2, h: 4.0, y: 6.8 },
      { r: 1.45, h: 3.4, y: 8.8 },
    ];
    const positions: number[] = [];
    const normals: number[] = [];
    for (const t of tiers) {
      const c = new THREE.ConeGeometry(t.r, t.h, 8);
      c.translate(0, t.y, 0);
      const nonIdx = c.toNonIndexed();
      const pa = nonIdx.attributes.position.array;
      const na = nonIdx.attributes.normal.array;
      for (let k = 0; k < pa.length; k++) positions.push(pa[k]);
      for (let k = 0; k < na.length; k++) normals.push(na[k]);
      c.dispose();
      nonIdx.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    return geo;
  };
  const crownGeo = buildPineCrownGeo();
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
  const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, treePositions.length);
  crownInst.castShadow = true;
  crownInst.receiveShadow = true;

  const _dummy = new THREE.Object3D();
  const cPineA = new THREE.Color(0x2d4229);
  const cPineB = new THREE.Color(0x4b5c34);
  for (let i = 0; i < treePositions.length; i++) {
    const tp = treePositions[i];
    _dummy.position.set(tp.x, tp.y - 0.15, tp.z);
    _dummy.rotation.set(0, tp.rot, 0);
    _dummy.scale.set(tp.s, tp.s * (0.9 + tp.tint * 0.25), tp.s);
    _dummy.updateMatrix();
    trunkInst.setMatrixAt(i, _dummy.matrix);
    crownInst.setMatrixAt(i, _dummy.matrix);
    crownInst.setColorAt(i, _col.copy(cPineA).lerp(cPineB, tp.tint));
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  crownInst.instanceMatrix.needsUpdate = true;
  if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
  trunkInst.computeBoundingSphere();
  crownInst.computeBoundingSphere();
  group.add(trunkInst, crownInst);
  disposable.push(trunkGeo, trunkMat, crownGeo, crownMat);

  for (let attempt = 0; attempt < 900 && rockPositions.length < 115; attempt++) {
    const x = (rand() * 2 - 1) * 265;
    const z = -255 + rand() * 525;
    if (!isClearForProp(x, z, 6.2)) continue;
    const y = terrainOnlyHeightAt(x, z);
    const s = 1.2 + rand() * 2.6;
    rockPositions.push({ x, y, z, s, ry: rand() * Math.PI * 2, rx: (rand() - 0.5) * 0.3, tint: rand() });
    colliders.push({ x, z, radius: s * 0.85, kind: 'rock' });
  }
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 });
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockPositions.length);
  rockInst.castShadow = true;
  rockInst.receiveShadow = true;
  const cRockA = new THREE.Color(0x6e6459);
  const cRockB = new THREE.Color(0x9a8870);
  for (let i = 0; i < rockPositions.length; i++) {
    const rp = rockPositions[i];
    _dummy.position.set(rp.x, rp.y + rp.s * 0.25, rp.z);
    _dummy.rotation.set(rp.rx, rp.ry, 0);
    _dummy.scale.set(rp.s * 1.25, rp.s * 0.72, rp.s);
    _dummy.updateMatrix();
    rockInst.setMatrixAt(i, _dummy.matrix);
    rockInst.setColorAt(i, _col.copy(cRockA).lerp(cRockB, rp.tint));
  }
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  group.add(rockInst);
  disposable.push(rockGeo, rockMat);

  // 10. Pre-render accurate top-down Erangel-style coastline map image for Minimap & Full Map!
  const mapRes = 512;
  const coastMapCanvas = document.createElement('canvas');
  coastMapCanvas.width = mapRes;
  coastMapCanvas.height = mapRes;
  const mctx = coastMapCanvas.getContext('2d')!;
  const img = mctx.createImageData(mapRes, mapRes);
  for (let py = 0; py < mapRes; py++) {
    for (let px = 0; px < mapRes; px++) {
      const wx = ((px / mapRes) * 2 - 1) * MAP_WORLD_RADIUS;
      const wz = ((py / mapRes) * 2 - 1) * MAP_WORLD_RADIUS;
      const y = terrainOnlyHeightAt(wx, wz);
      const idx = (py * mapRes + px) * 4;
      if (y < WATER_LEVEL) {
        // Coastal ocean blue gradient
        const shallow = Math.max(0, 1 - (WATER_LEVEL - y) / 4.5);
        img.data[idx] = Math.round(20 + shallow * 28);
        img.data[idx + 1] = Math.round(52 + shallow * 48);
        img.data[idx + 2] = Math.round(74 + shallow * 42);
        img.data[idx + 3] = 255;
      } else if (y < WATER_LEVEL + 1.35) {
        // Beach sand
        img.data[idx] = 172;
        img.data[idx + 1] = 148;
        img.data[idx + 2] = 104;
        img.data[idx + 3] = 255;
      } else {
        // Olive hills / golden fields
        const elev = Math.min(1, y / 22);
        img.data[idx] = Math.round(82 + elev * 44);
        img.data[idx + 1] = Math.round(92 + elev * 28);
        img.data[idx + 2] = Math.round(56 + elev * 22);
        img.data[idx + 3] = 255;
      }
    }
  }
  mctx.putImageData(img, 0, 0);

  // Subtle tactical grid overlay on baked map
  mctx.strokeStyle = 'rgba(255,255,255,0.08)';
  mctx.lineWidth = 1;
  for (let g = 1; g < 8; g++) {
    const pos = (g / 8) * mapRes;
    mctx.beginPath();
    mctx.moveTo(pos, 0);
    mctx.lineTo(pos, mapRes);
    mctx.moveTo(0, pos);
    mctx.lineTo(mapRes, pos);
    mctx.stroke();
  }

  const toPx = (wx: number) => ((wx / MAP_WORLD_RADIUS + 1) * 0.5) * mapRes;
  const toPy = (wz: number) => ((wz / MAP_WORLD_RADIUS + 1) * 0.5) * mapRes;

  // Draw military runway strip
  mctx.fillStyle = '#474c54';
  mctx.fillRect(toPx(-88), toPy(211), toPx(88) - toPx(-88), toPy(237) - toPy(211));

  // Draw dirt trails
  mctx.lineCap = 'round';
  mctx.lineJoin = 'round';
  for (const road of roads) {
    if (road.kind !== 'dirt') continue;
    mctx.beginPath();
    road.points.forEach((pt, i) => {
      if (i === 0) mctx.moveTo(toPx(pt.x), toPy(pt.z));
      else mctx.lineTo(toPx(pt.x), toPy(pt.z));
    });
    if (road.closed) mctx.closePath();
    mctx.strokeStyle = 'rgba(182, 146, 98, 0.85)';
    mctx.lineWidth = 4;
    mctx.stroke();
  }

  // Draw 4-lane asphalt highways
  for (const road of roads) {
    if (road.kind !== 'asphalt') continue;
    mctx.beginPath();
    road.points.forEach((pt, i) => {
      if (i === 0) mctx.moveTo(toPx(pt.x), toPy(pt.z));
      else mctx.lineTo(toPx(pt.x), toPy(pt.z));
    });
    if (road.closed) mctx.closePath();
    mctx.strokeStyle = 'rgba(215, 220, 228, 0.78)';
    mctx.lineWidth = 7.5;
    mctx.stroke();
    mctx.strokeStyle = 'rgba(235, 184, 62, 0.85)';
    mctx.lineWidth = 1.6;
    mctx.stroke();
  }

  // Draw both bridges crisply spanning the ocean channel!
  for (const b of BRIDGES) {
    mctx.strokeStyle = '#d4d8de';
    mctx.lineWidth = 10;
    mctx.beginPath();
    mctx.moveTo(toPx(b.x), toPy(b.zStart));
    mctx.lineTo(toPx(b.x), toPy(b.zEnd));
    mctx.stroke();
    mctx.strokeStyle = '#eab308';
    mctx.lineWidth = 2;
    mctx.beginPath();
    mctx.moveTo(toPx(b.x), toPy(b.zStart));
    mctx.lineTo(toPx(b.x), toPy(b.zEnd));
    mctx.stroke();
  }

  const supplyCandidates: SupplyCandidate[] = [
    { x: 0, z: -64 },
    { x: 0, z: 224 },
    { x: -120, z: -125 },
    { x: 118, z: -118 },
    { x: -165, z: -48 },
    { x: 165, z: -42 },
    { x: 0, z: -188 },
    { x: -108, z: 120 }, // Bridge drop!
    { x: 108, z: 120 }, // Bridge drop!
    { x: 12, z: 48 },
  ];

  return {
    group,
    roads,
    colliders,
    supplyCandidates,
    landmarks,
    bridges: BRIDGES,
    playableHalfSize: 275,
    waterLevel: WATER_LEVEL,
    coastMapCanvas,
    mapWorldRadius: MAP_WORLD_RADIUS,
    groundHeightAt,
    terrainOnlyHeightAt,
    groundNormalAt,
    getSurfaceAt,
    isOnBridge,
    isDeepWater,
    findNearestRoadPoint,
    updateWater: (timeSec: number) => {
      waterUniforms.uTime.value = timeSec;
    },
    applyEnvironmentStyle: (style: EnvironmentStyle) => {
      const skyBase = new THREE.Color(style.skyColor);
      const fogBase = new THREE.Color(style.fogColor);
      if (style.timeOfDay === 'night') {
        skyUniforms.topColor.value.set(0x071022);
        skyUniforms.midColor.value.copy(skyBase).multiplyScalar(0.18).lerp(new THREE.Color(0x0d1b36), 0.65);
        skyUniforms.horizonColor.value.copy(fogBase).multiplyScalar(0.22);
        skyUniforms.sunColor.value.set(0x9abcf0);
        skyUniforms.sunDir.value.set(-0.48, 0.45, -0.75).normalize();
        skyUniforms.starStrength.value = 1.0;
        waterUniforms.uFogColor.value.copy(fogBase).multiplyScalar(0.2);
        waterUniforms.uSkyColor.value.set(0x10203a);
        waterUniforms.uSunColor.value.set(0x88aee6);
      } else if (style.timeOfDay === 'sunset') {
        skyUniforms.topColor.value.copy(skyBase).multiplyScalar(0.55).lerp(new THREE.Color(0x284369), 0.5);
        skyUniforms.midColor.value.set(0xc28a66);
        skyUniforms.horizonColor.value.copy(fogBase).lerp(new THREE.Color(0xe6b67d), 0.55);
        skyUniforms.sunColor.value.set(0xffe0a8);
        skyUniforms.sunDir.value.set(0.72, 0.2, -0.66).normalize();
        skyUniforms.starStrength.value = 0.0;
        waterUniforms.uFogColor.value.copy(fogBase).lerp(new THREE.Color(0xe6b67d), 0.45);
        waterUniforms.uSkyColor.value.set(0xc28a66);
        waterUniforms.uSunColor.value.set(0xffd28a);
      } else {
        skyUniforms.topColor.value.copy(skyBase).multiplyScalar(0.78);
        skyUniforms.midColor.value.copy(skyBase).lerp(new THREE.Color(0xffffff), 0.26);
        skyUniforms.horizonColor.value.copy(fogBase);
        skyUniforms.sunColor.value.set(0xfff6e0);
        skyUniforms.sunDir.value.set(0.55, 0.62, -0.56).normalize();
        skyUniforms.starStrength.value = 0.0;
        waterUniforms.uFogColor.value.copy(fogBase);
        waterUniforms.uSkyColor.value.copy(skyBase).lerp(new THREE.Color(0xcce2f5), 0.3);
        waterUniforms.uSunColor.value.set(0xfff1d4);
      }
      waterUniforms.uReflectEnabled.value = style.waterReflections ? 1.0 : 0.0;

      // Update terrain vertex colors smoothly (grass + terrain/soil/sand)
      const gCol = new THREE.Color(style.grassColor);
      const tCol = new THREE.Color(style.terrainColor);
      const sCol = tCol.clone().lerp(new THREE.Color(0xd6c29d), 0.45);
      const rCol = new THREE.Color(0x6e6a61);
      const arr = terColorAttr.array as Float32Array;
      for (let i = 0; i < posAttr.count; i++) {
        const k = vKind[i];
        const m = vMix[i];
        if (k === 0) _col.copy(sCol);
        else if (k === 3) _col.copy(tCol).lerp(rCol, 0.65);
        else _col.copy(gCol).lerp(tCol, m);
        arr[i * 3] = _col.r;
        arr[i * 3 + 1] = _col.g;
        arr[i * 3 + 2] = _col.b;
      }
      terColorAttr.needsUpdate = true;

      // Re-tint asphalt road & building materials
      const roadBase = new THREE.Color(style.roadColor);
      asphaltMat.color.copy(roadBase).lerp(new THREE.Color(0xffffff), 0.45);
      const bCol = new THREE.Color(style.buildingColor);
      concreteMat.color.copy(bCol);
      apartmentMat.color.copy(bCol).multiplyScalar(1.04);
      brickMat.color.copy(bCol).lerp(new THREE.Color(0x8e6b54), 0.45);
      warehouseMat.color.copy(bCol).multiplyScalar(0.95);
    },
    dispose: () => {
      for (const d of disposable) d.dispose();
    },
  };
}
