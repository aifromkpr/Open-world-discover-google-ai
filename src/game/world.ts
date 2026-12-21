import * as THREE from 'three';
import type { SurfaceType } from './types';
import type { ProceduralTextureSet } from './textures';

export interface RoadPath {
  id: string;
  kind: 'asphalt' | 'dirt';
  width: number;
  closed: boolean;
  points: Array<{ x: number; z: number }>;
  // Precomputed segment bounds for fast distance queries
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
  radius: number; // Circular approximation for smooth deflection
  hw?: number; // Half-width for OBB-free fast box check
  hd?: number;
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

export interface WorldData {
  group: THREE.Group;
  roads: RoadPath[];
  colliders: WorldCollider[];
  supplyCandidates: SupplyCandidate[];
  playableRadius: number;
  groundHeightAt: (x: number, z: number) => number;
  groundNormalAt: (x: number, z: number, target?: THREE.Vector3) => THREE.Vector3;
  getSurfaceAt: (x: number, z: number) => SurfaceType;
  findNearestRoadPoint: (x: number, z: number) => { x: number; z: number; yaw: number };
  dispose: () => void;
}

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
  const curve = new THREE.CatmullRomCurve3(vecs, closed, 'catmullrom', 0.45);
  const total = control.length * stepsPerSeg;
  const pts = curve.getPoints(total);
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

/**
 * Generates the entire Battle Drive open world with wide 4-lane highways,
 * branching off-road dirt trails, military compounds, watchtowers, warehouses,
 * rolling hills, distant mountains, instanced pine trees, boulders, and sunset sky.
 */
export function buildOpenWorld(textures: ProceduralTextureSet): WorldData {
  const group = new THREE.Group();
  const playableRadius = 290;
  const colliders: WorldCollider[] = [];
  const disposable: Array<{ dispose: () => void }> = [];

  // 1. Define Road Network
  const ringPts = sampleCatmull(
    [
      [-190, -145],
      [-95, -210],
      [95, -210],
      [190, -145],
      [215, -20],
      [195, 130],
      [115, 205],
      [-80, 210],
      [-190, 145],
      [-215, 10],
    ],
    true,
    12,
  );

  const ewPts = sampleCatmull(
    [
      [-225, 0],
      [-120, 0],
      [0, 0],
      [120, 0],
      [225, 0],
    ],
    false,
    8,
  );

  const nsPts = sampleCatmull(
    [
      [0, -225],
      [0, -110],
      [0, 0],
      [0, 110],
      [0, 225],
    ],
    false,
    8,
  );

  // Branching off-road dirt trails
  const dirtNW = sampleCatmull(
    [
      [-205, 12],
      [-145, -45],
      [-92, -108],
      [-22, -162],
      [0, -210],
    ],
    false,
    10,
  );

  const dirtSE = sampleCatmull(
    [
      [212, -10],
      [148, 52],
      [98, 108],
      [26, 152],
      [0, 210],
    ],
    false,
    10,
  );

  const dirtSW = sampleCatmull(
    [
      [-185, 140],
      [-128, 92],
      [-76, 52],
      [0, 2],
    ],
    false,
    9,
  );

  const dirtNE = sampleCatmull(
    [
      [182, -138],
      [122, -74],
      [68, -46],
      [0, -2],
    ],
    false,
    9,
  );

  const roads: RoadPath[] = [
    { id: 'highway-ring', kind: 'asphalt', width: 22, closed: true, points: ringPts, segments: buildSegments(ringPts, true) },
    { id: 'highway-ew', kind: 'asphalt', width: 20, closed: false, points: ewPts, segments: buildSegments(ewPts, false) },
    { id: 'highway-ns', kind: 'asphalt', width: 20, closed: false, points: nsPts, segments: buildSegments(nsPts, false) },
    { id: 'dirt-nw', kind: 'dirt', width: 10.5, closed: false, points: dirtNW, segments: buildSegments(dirtNW, false) },
    { id: 'dirt-se', kind: 'dirt', width: 10.5, closed: false, points: dirtSE, segments: buildSegments(dirtSE, false) },
    { id: 'dirt-sw', kind: 'dirt', width: 10.0, closed: false, points: dirtSW, segments: buildSegments(dirtSW, false) },
    { id: 'dirt-ne', kind: 'dirt', width: 10.0, closed: false, points: dirtNE, segments: buildSegments(dirtNE, false) },
  ];

  // Military compound flat pads
  const compoundPads: CompoundPad[] = [
    { x: -72, z: -138, radius: 34 }, // North-West depot
    { x: 112, z: -112, radius: 32 }, // North-East outpost
    { x: -118, z: 128, radius: 30 }, // South-West yard
    { x: 118, z: 124, radius: 28 }, // South-East relay station
  ];

  // Exact procedural terrain heightfield (flattened smoothly along roads & pads)
  function rawTerrainHeight(x: number, z: number): number {
    const r = Math.hypot(x, z);
    const hill =
      Math.sin(x * 0.011 + 0.5) * Math.cos(z * 0.01 - 0.3) * 7.8 +
      Math.sin(x * 0.023 - z * 0.019) * 3.2 +
      Math.cos(x * 0.006 + z * 0.007) * 5.2;

    // Gentle flattening near central highway hub so player spawn & intersection feel clean
    const centerFlat = smoothstep(25, 110, r);
    let h = hill * centerFlat;

    // Rolling perimeter hills & distant golden-hour mountain ring
    if (r > 245) {
      const m = smoothstep(245, 420, r);
      const ridge =
        28 +
        Math.abs(Math.sin(Math.atan2(z, x) * 6.0 + r * 0.008)) * 44 +
        Math.sin(x * 0.018 + z * 0.016) * 18;
      h += ridge * m * m * 1.15;
    }
    return h;
  }

  function roadFlattenFactor(x: number, z: number): number {
    let minRoadMargin = 999;
    for (let i = 0; i < roads.length; i++) {
      const road = roads[i];
      const d = distToPath(road, x, z);
      const half = road.width * 0.5;
      const m = (d - half) / (road.kind === 'asphalt' ? 18 : 12);
      if (m < minRoadMargin) minRoadMargin = m;
    }
    for (let i = 0; i < compoundPads.length; i++) {
      const p = compoundPads[i];
      const d = Math.hypot(x - p.x, z - p.z);
      const m = (d - p.radius) / 16;
      if (m < minRoadMargin) minRoadMargin = m;
    }
    if (minRoadMargin <= 0) return 0;
    if (minRoadMargin >= 1) return 1;
    return smoothstep(0, 1, minRoadMargin);
  }

  function groundHeightAt(x: number, z: number): number {
    const r = Math.hypot(x, z);
    // Keep wide roads smoothly undulating along low ground (near 0) for fast fun driving
    const flatten = r < 245 ? roadFlattenFactor(x, z) : 1;
    return rawTerrainHeight(x, z) * flatten;
  }

  const _nTmp = new THREE.Vector3();
  function groundNormalAt(x: number, z: number, target = _nTmp): THREE.Vector3 {
    const e = 1.1;
    const hL = groundHeightAt(x - e, z);
    const hR = groundHeightAt(x + e, z);
    const hD = groundHeightAt(x, z - e);
    const hU = groundHeightAt(x, z + e);
    return target.set(hL - hR, 2 * e, hD - hU).normalize();
  }

  function getSurfaceAt(x: number, z: number): SurfaceType {
    let onDirt = false;
    for (let i = 0; i < roads.length; i++) {
      const road = roads[i];
      const d = distToPath(road, x, z);
      const half = road.width * 0.5;
      if (road.kind === 'asphalt') {
        if (d <= half * 0.82) return 'asphalt';
        if (d <= half) return 'shoulder';
      } else if (d <= half) {
        onDirt = true;
      }
    }
    return onDirt ? 'dirt' : 'grass';
  }

  function findNearestRoadPoint(x: number, z: number): { x: number; z: number; yaw: number } {
    let bestSq = Infinity;
    let bx = 0;
    let bz = 0;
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

  // 2. Golden-Hour Sky Dome Shader
  const skyGeo = new THREE.SphereGeometry(720, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x2c486b) }, // cool twilight zenith blue
      midColor: { value: new THREE.Color(0xb88f72) }, // hazy golden transition
      horizonColor: { value: new THREE.Color(0xe6be8a) }, // warm amber horizon
      sunColor: { value: new THREE.Color(0xfff0c4) },
      sunDir: { value: new THREE.Vector3(0.72, 0.24, -0.65).normalize() },
    },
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
      varying vec3 vWorldDir;
      void main() {
        float h = clamp(vWorldDir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.26, h));
        col = mix(col, topColor, smoothstep(0.22, 0.85, h));
        float sunAmt = max(dot(normalize(vWorldDir), sunDir), 0.0);
        // Wide golden atmospheric haze
        col += sunColor * pow(sunAmt, 6.0) * 0.32;
        // Soft bright halo
        col += vec3(1.0, 0.88, 0.65) * pow(sunAmt, 42.0) * 0.65;
        // Crisp sunset sun disk
        col += vec3(1.8, 1.55, 1.15) * smoothstep(0.9965, 0.9988, sunAmt);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);
  disposable.push(skyGeo, skyMat);

  // 3. Build Rolling Open-World Terrain Mesh with Vertex Colors
  const terSize = 1040;
  const terSegs = 140;
  const terGeo = new THREE.PlaneGeometry(terSize, terSize, terSegs, terSegs);
  terGeo.rotateX(-Math.PI / 2);
  const posAttr = terGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const cGrassLow = new THREE.Color(0x6e6a45); // sunlit olive dry grass
  const cGrassDry = new THREE.Color(0x8e7c52); // golden steppe grass
  const cDirt = new THREE.Color(0x9b7e58); // warm ochre dirt
  const cRock = new THREE.Color(0x7c7061); // ridge sandstone/granite
  const cPeak = new THREE.Color(0x988f84); // misty distant peaks
  const _col = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = groundHeightAt(x, z);
    posAttr.setY(i, y);

    const r = Math.hypot(x, z);
    const blendNoise = 0.5 + 0.5 * Math.sin(x * 0.035) * Math.cos(z * 0.032);
    _col.copy(cGrassLow).lerp(cGrassDry, blendNoise);

    // Subtle dirt shoulders near roads
    const roadFlat = r < 245 ? roadFlattenFactor(x, z) : 1;
    if (roadFlat < 0.75) {
      _col.lerp(cDirt, (1 - roadFlat / 0.75) * 0.65);
    }

    // Elevated hills turn rocky
    if (y > 6) {
      _col.lerp(cRock, smoothstep(6, 26, y));
    }
    if (y > 32) {
      _col.lerp(cPeak, smoothstep(32, 68, y) * 0.72);
    }

    colors[i * 3] = _col.r;
    colors[i * 3 + 1] = _col.g;
    colors[i * 3 + 2] = _col.b;
  }
  terGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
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

  // 4. Build Procedural Road Ribbons (dirt first, then wide 4-lane asphalt slightly above)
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
    const yLift = road.kind === 'asphalt' ? 0.14 : 0.09;
    const uvScale = road.kind === 'asphalt' ? 0.045 : 0.085;

    for (let i = 0; i < count; i++) {
      const curr = pts[i % pts.length];
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const next = pts[(i + 1) % pts.length];

      if (i > 0) {
        vDist += Math.hypot(curr.x - prev.x, curr.z - prev.z);
      }

      let tx = 0;
      let tz = 0;
      if (i === 0 && !road.closed) {
        tx = next.x - curr.x;
        tz = next.z - curr.z;
      } else if (i === count - 1 && !road.closed) {
        tx = curr.x - prev.x;
        tz = curr.z - prev.z;
      } else {
        tx = next.x - prev.x;
        tz = next.z - prev.z;
      }
      const len = Math.max(1e-4, Math.hypot(tx, tz));
      tx /= len;
      tz /= len;
      const nx = -tz;
      const nz = tx;

      const lx = curr.x + nx * halfW;
      const lz = curr.z + nz * halfW;
      const rx = curr.x - nx * halfW;
      const rz = curr.z - nz * halfW;

      const ly = groundHeightAt(lx, lz) + yLift;
      const ry = groundHeightAt(rx, rz) + yLift;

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

  // Central highway junction concrete apron patch so cross-roads merge cleanly
  const junctionGeo = new THREE.PlaneGeometry(24, 24);
  junctionGeo.rotateX(-Math.PI / 2);
  const junctionMat = new THREE.MeshStandardMaterial({
    color: 0x36393f,
    roughness: 0.88,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const junction = new THREE.Mesh(junctionGeo, junctionMat);
  junction.position.y = groundHeightAt(0, 0) + 0.16;
  junction.receiveShadow = true;
  group.add(junction);
  disposable.push(junctionGeo, junctionMat);

  // 5. Military Compound Structures (Composite multi-part models grounded flush)
  const warehouseMat = new THREE.MeshStandardMaterial({
    map: textures.warehouseMap,
    roughness: 0.72,
    metalness: 0.42,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concreteMap,
    roughness: 0.9,
    metalness: 0.05,
  });
  const steelDark = new THREE.MeshStandardMaterial({
    color: 0x2e3330,
    roughness: 0.56,
    metalness: 0.72,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x454a46,
    roughness: 0.68,
    metalness: 0.48,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff2211,
    emissiveIntensity: 3.4,
  });
  const containerOlive = new THREE.MeshStandardMaterial({ color: 0x4f5a40, roughness: 0.7, metalness: 0.35 });
  const containerRust = new THREE.MeshStandardMaterial({ color: 0x824a36, roughness: 0.76, metalness: 0.3 });
  const containerBlue = new THREE.MeshStandardMaterial({ color: 0x385269, roughness: 0.68, metalness: 0.36 });
  disposable.push(warehouseMat, concreteMat, steelDark, roofMat, beaconMat, containerOlive, containerRust, containerBlue);

  function addWarehouse(x: number, z: number, rotY: number, w = 22, d = 13, h = 7.4): void {
    const wg = new THREE.Group();
    const gy = groundHeightAt(x, z);
    wg.position.set(x, gy, z);
    wg.rotation.y = rotY;

    // Concrete foundation apron
    const pad = new THREE.Mesh(new THREE.BoxGeometry(w + 5, 0.35, d + 5), concreteMat);
    pad.position.y = 0.05;
    pad.receiveShadow = true;
    wg.add(pad);

    // Main corrugated body
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), warehouseMat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    wg.add(body);

    // Pitched metal roof overhang
    const rL = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.45, d * 0.58), roofMat);
    rL.position.set(0, h + 1.15, -d * 0.25);
    rL.rotation.x = 0.24;
    rL.castShadow = true;
    wg.add(rL);
    const rR = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.45, d * 0.58), roofMat);
    rR.position.set(0, h + 1.15, d * 0.25);
    rR.rotation.x = -0.24;
    rR.castShadow = true;
    wg.add(rR);

    // Loading bay rollup doors
    for (const dx of [-w * 0.25, w * 0.25]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(5.6, 4.6, 0.25), steelDark);
      door.position.set(dx, 2.3, d * 0.5 + 0.06);
      wg.add(door);
      // Hazard stripe awning
      const aw = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.26, 1.4), new THREE.MeshStandardMaterial({ color: 0xb58932, roughness: 0.72 }));
      aw.position.set(dx, 4.9, d * 0.5 + 0.65);
      wg.add(aw);
    }

    // Side clerestory vents
    for (let i = -2; i <= 2; i++) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.85, 0.2), steelDark);
      vent.position.set(i * 3.8, h - 1.4, -d * 0.5 - 0.05);
      wg.add(vent);
    }

    group.add(wg);
    colliders.push({ x, z, radius: Math.max(w, d) * 0.46, kind: 'building' });
  }

  function addWatchtower(x: number, z: number, height = 14.5): void {
    const tg = new THREE.Group();
    const gy = groundHeightAt(x, z);
    tg.position.set(x, gy, z);

    // Concrete base footings
    for (const sx of [-2.4, 2.4]) {
      for (const sz of [-2.4, 2.4]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, height, 0.42), steelDark);
        leg.position.set(sx * 0.86, height * 0.5, sz * 0.86);
        leg.rotation.z = sx > 0 ? 0.045 : -0.045;
        leg.rotation.x = sz > 0 ? -0.045 : 0.045;
        leg.castShadow = true;
        tg.add(leg);
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.5, 0.95), concreteMat);
        foot.position.set(sx, 0.25, sz);
        tg.add(foot);
      }
    }

    // Cross-bracing tiers
    for (let ty = 3.2; ty < height - 1; ty += 3.8) {
      const span = 4.4 - (ty / height) * 0.9;
      for (const sz of [-span * 0.5, span * 0.5]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 0.22, 0.22), steelDark);
        beam.position.set(0, ty, sz);
        tg.add(beam);
      }
      for (const sx of [-span * 0.5, span * 0.5]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, span), steelDark);
        beam.position.set(sx, ty, 0);
        tg.add(beam);
      }
    }

    // Elevated deck & guard booth
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.35, 5.6), concreteMat);
    deck.position.y = height;
    deck.castShadow = true;
    tg.add(deck);
    const railMat = steelDark;
    for (const rpos of [
      [0, height + 0.7, 2.7, 5.6, 0.2, 0.16],
      [0, height + 0.7, -2.7, 5.6, 0.2, 0.16],
      [2.7, height + 0.7, 0, 0.16, 0.2, 5.6],
      [-2.7, height + 0.7, 0, 0.16, 0.2, 5.6],
    ]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(rpos[3], rpos[4], rpos[5]), railMat);
      r.position.set(rpos[0], rpos[1], rpos[2]);
      tg.add(r);
    }

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.5, 3.4), warehouseMat);
    cabin.position.y = height + 1.45;
    cabin.castShadow = true;
    tg.add(cabin);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.32, 4.2), roofMat);
    roof.position.y = height + 2.85;
    roof.castShadow = true;
    tg.add(roof);

    // Tall radio antenna + glowing red warning beacon
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 4.5, 6), steelDark);
    mast.position.y = height + 5.1;
    tg.add(mast);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), beaconMat);
    beacon.position.y = height + 7.45;
    tg.add(beacon);

    group.add(tg);
    colliders.push({ x, z, radius: 3.1, kind: 'tower' });
  }

  function addContainer(x: number, z: number, rotY: number, mat: THREE.Material): void {
    const cg = new THREE.Group();
    cg.position.set(x, groundHeightAt(x, z), z);
    cg.rotation.y = rotY;
    const box = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.8, 2.6), mat);
    box.position.y = 1.4;
    box.castShadow = true;
    box.receiveShadow = true;
    cg.add(box);
    group.add(cg);
    colliders.push({ x, z, radius: 3.0, kind: 'building' });
  }

  function addBarrier(x: number, z: number, rotY: number): void {
    const bg = new THREE.Group();
    bg.position.set(x, groundHeightAt(x, z), z);
    bg.rotation.y = rotY;
    const b = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.05, 0.72), concreteMat);
    b.position.y = 0.525;
    b.castShadow = true;
    b.receiveShadow = true;
    bg.add(b);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.82, 0.18, 0.74), new THREE.MeshStandardMaterial({ color: 0xc27b27, roughness: 0.78 }));
    stripe.position.y = 0.88;
    bg.add(stripe);
    group.add(bg);
    colliders.push({ x, z, radius: 1.5, kind: 'barrier' });
  }

  // Build concrete base pads for each military compound
  for (const pad of compoundPads) {
    const pGeo = new THREE.CircleGeometry(pad.radius * 0.85, 28);
    pGeo.rotateX(-Math.PI / 2);
    const pMesh = new THREE.Mesh(pGeo, concreteMat);
    pMesh.position.set(pad.x, groundHeightAt(pad.x, pad.z) + 0.06, pad.z);
    pMesh.receiveShadow = true;
    group.add(pMesh);
    disposable.push(pGeo);
  }

  // Compound 1: NW Airfield Depot
  addWarehouse(-78, -148, 0.12, 24, 13, 7.6);
  addWatchtower(-54, -124, 15);
  addContainer(-96, -126, 0.4, containerOlive);
  addContainer(-88, -121, 0.4, containerRust);
  addBarrier(-62, -112, 0.2);
  addBarrier(-56, -114, 0.2);

  // Compound 2: NE Military Outpost
  addWarehouse(116, -122, -0.22, 22, 12, 7.2);
  addWarehouse(94, -104, Math.PI * 0.4, 16, 10, 6.2);
  addWatchtower(132, -98, 16);
  addContainer(128, -116, 1.35, containerBlue);
  addBarrier(98, -88, -0.5);

  // Compound 3: SW Supply Yard
  addWarehouse(-124, 132, 0.35, 20, 12, 7.0);
  addWatchtower(-98, 146, 14);
  addContainer(-108, 118, 0.1, containerRust);
  addContainer(-126, 112, -0.4, containerOlive);
  addBarrier(-96, 118, 0.65);

  // Compound 4: SE Relay Station
  addWarehouse(124, 130, -0.45, 18, 11, 6.8);
  addWatchtower(102, 116, 17);
  addContainer(132, 114, 0.9, containerBlue);
  addBarrier(110, 104, -0.35);

  // Extra iconic watchtower flanking central straight highway horizon
  addWatchtower(24, -56, 15.5);
  addWatchtower(-26, 62, 14.5);

  // 6. Instanced Pine Trees & Angular Boulders (fast GPU draw calls, natural perimeter!)
  const rand = seededRand(90210);
  const treePositions: Array<{ x: number; y: number; z: number; s: number; rot: number; tint: number }> = [];
  const rockPositions: Array<{ x: number; y: number; z: number; s: number; ry: number; rx: number; tint: number }> = [];

  function isClearOfRoadsAndPads(x: number, z: number, extraMargin: number): boolean {
    for (let i = 0; i < roads.length; i++) {
      const road = roads[i];
      if (distToPath(road, x, z) < road.width * 0.5 + extraMargin) return false;
    }
    for (let i = 0; i < compoundPads.length; i++) {
      const p = compoundPads[i];
      if (Math.hypot(x - p.x, z - p.z) < p.radius + extraMargin * 0.5) return false;
    }
    // Keep spawn junction clear
    if (Math.hypot(x, z) < 28) return false;
    return true;
  }

  // Place 340 pine trees across rolling hills & natural outer forest perimeter
  for (let attempt = 0; attempt < 1800 && treePositions.length < 340; attempt++) {
    const angle = rand() * Math.PI * 2;
    const dist = 36 + Math.pow(rand(), 0.72) * 320;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    if (!isClearOfRoadsAndPads(x, z, 7.5)) continue;
    const y = groundHeightAt(x, z);
    if (y > 30) continue; // Keep peaks rocky/barren
    const s = 0.8 + rand() * 0.75;
    treePositions.push({ x, y, z, s, rot: rand() * Math.PI * 2, tint: rand() });
    if (dist < 260) {
      colliders.push({ x, z, radius: 0.9 * s, kind: 'tree' });
    }
  }

  // Trunk & layered pine foliage geometries
  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.48, 3.8, 7);
  trunkGeo.translate(0, 1.9, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.95, metalness: 0.02 });
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
  trunkInst.castShadow = true;
  trunkInst.receiveShadow = true;

  // Multi-whorl conifer crown built as 3 merged cones via vertex offset arrays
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
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.02 });
  const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, treePositions.length);
  crownInst.castShadow = true;
  crownInst.receiveShadow = true;

  const _dummy = new THREE.Object3D();
  const cPineA = new THREE.Color(0x2f432c);
  const cPineB = new THREE.Color(0x475633);
  for (let i = 0; i < treePositions.length; i++) {
    const tp = treePositions[i];
    _dummy.position.set(tp.x, tp.y - 0.15, tp.z);
    _dummy.rotation.set(0, tp.rot, 0);
    _dummy.scale.set(tp.s, tp.s * (0.92 + tp.tint * 0.22), tp.s);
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

  // Place 130 sculptural boulders/rocks
  for (let attempt = 0; attempt < 900 && rockPositions.length < 130; attempt++) {
    const angle = rand() * Math.PI * 2;
    const dist = 34 + rand() * 270;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    if (!isClearOfRoadsAndPads(x, z, 6.2)) continue;
    const y = groundHeightAt(x, z);
    const s = 1.2 + rand() * 2.8;
    rockPositions.push({ x, y, z, s, ry: rand() * Math.PI * 2, rx: (rand() - 0.5) * 0.3, tint: rand() });
    if (dist < 260) {
      colliders.push({ x, z, radius: s * 0.85, kind: 'rock' });
    }
  }

  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rPos = rockGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < rPos.count; i++) {
    const vx = rPos.getX(i);
    const vy = rPos.getY(i);
    const vz = rPos.getZ(i);
    const n = 0.82 + 0.3 * Math.abs(Math.sin(vx * 3.1 + vz * 2.4 + vy * 1.9));
    rPos.setXYZ(i, vx * n, vy * n * 0.72, vz * n);
  }
  rockGeo.computeVertexNormals();
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0.04 });
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockPositions.length);
  rockInst.castShadow = true;
  rockInst.receiveShadow = true;
  const cRockA = new THREE.Color(0x6e6459);
  const cRockB = new THREE.Color(0x9a8870);
  for (let i = 0; i < rockPositions.length; i++) {
    const rp = rockPositions[i];
    _dummy.position.set(rp.x, rp.y + rp.s * 0.25, rp.z);
    _dummy.rotation.set(rp.rx, rp.ry, 0);
    _dummy.scale.set(rp.s * 1.25, rp.s * 0.75, rp.s);
    _dummy.updateMatrix();
    rockInst.setMatrixAt(i, _dummy.matrix);
    rockInst.setColorAt(i, _col.copy(cRockA).lerp(cRockB, rp.tint));
  }
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  group.add(rockInst);
  disposable.push(rockGeo, rockMat);

  // Supply Drop Landing Candidates (open, accessible, scenic zones across the map)
  const supplyCandidates: SupplyCandidate[] = [
    { x: 0, z: -135 },
    { x: 0, z: 125 },
    { x: 132, z: 0 },
    { x: -132, z: 0 },
    { x: -58, z: -68 },
    { x: 64, z: 68 },
    { x: 146, z: -58 },
    { x: -146, z: 54 },
    { x: 52, z: -165 },
    { x: -52, z: 162 },
  ];

  return {
    group,
    roads,
    colliders,
    supplyCandidates,
    playableRadius,
    groundHeightAt,
    groundNormalAt,
    getSurfaceAt,
    findNearestRoadPoint,
    dispose: () => {
      for (const d of disposable) d.dispose();
    },
  };
}
