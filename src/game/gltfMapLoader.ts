import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MapLandmark, SurfaceType } from './types';
import type { EnvironmentStyle, RoadPath, SupplyCandidate, WorldCollider, WorldData } from './world';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const MAX_MAP_TEX_DIM = 1024;
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'] as const;

// 5 km straight central highway running North-South (z = -2500 .. +2500)
const HIGHWAY_HALF_LEN = 2500;
const HIGHWAY_WIDTH = 24;
const HIGHWAY_CLEAR_HALF_X = 36; // strict zero-building clearance from centerline

// 5x5 district grid layout (clean grid flanking the 5km straight highway!)
const OUTER_NS_ROAD_X = [-940, -470, 470, 940];
const OUTER_NS_ROAD_WIDTH = 18;
const OUTER_NS_CLEAR_HALF_X = 26;
const OUTER_NS_HALF_LEN = 2280;

const CROSS_ROAD_Z = [-2250, -1800, -1350, -900, -450, 0, 450, 900, 1350, 1800, 2250];
const CROSS_ROAD_WIDTH = 16;
const CROSS_ROAD_CLEAR_HALF_Z = 24;

// Clean flat painted roundabout plazas at major central intersections (no blocking pillar!)
const ROUNDABOUTS: Array<{ x: number; z: number; radius: number }> = [
  { x: 0, z: -900, radius: 28 },
  { x: 0, z: 0, radius: 32 },
  { x: 0, z: 900, radius: 28 },
  { x: -470, z: 0, radius: 24 },
  { x: 470, z: 0, radius: 24 },
];

// Outer world radius covering the full 5 km straight highway + 5x5 colorful districts
const MAP_WORLD_RADIUS = 2650;
const PLAYABLE_HALF_X = 1150;
const PLAYABLE_HALF_Z = 2550;

// Rich, realistic, non-overexposed color palette for buildings & ground zones
const BUILDING_COLORS = [
  0x9c4936, // deep terracotta
  0xa87631, // warm amber ochre
  0x3b5c7d, // deep coastal slate blue
  0x8c8273, // muted limestone
  0x465e44, // deep sage olive
  0x7d322e, // classic brick red
  0x8a7455, // sandstone
  0x4d5661, // slate gunmetal
];

const ROOF_COLORS = [
  0x2c3036,
  0x3b352f,
  0x472f28,
  0x24343e,
  0x454844,
];

const DISTRICT_TINTS: Record<string, number> = {
  concrete: 0x8d877e,
  brick: 0x994233,
  yellow: 0xb88b2e,
  olive: 0x4b5e3b,
  orange: 0xb05d28,
  rust: 0x783927,
  steel: 0x526373,
  timber: 0x7a5536,
};

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function downscaleMapTexture(tex: THREE.Texture | null | undefined, maxDim: number): boolean {
  if (!tex || !tex.image) return false;
  const img = tex.image as HTMLImageElement | ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
  const w = 'width' in img ? img.width : 0;
  const h = 'height' in img ? img.height : 0;
  if (!w || !h || (w <= maxDim && h <= maxDim)) return false;
  const scale = maxDim / Math.max(w, h);
  const nw = Math.max(16, Math.round(w * scale));
  const nh = Math.max(16, Math.round(h * scale));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = nw;
    canvas.height = nh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(img as CanvasImageSource, 0, 0, nw, nh);
    tex.image = canvas;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return true;
  } catch {
    return false;
  }
}

function buildRoadSegments(points: Array<{ x: number; z: number }>, closed: boolean): RoadPath['segments'] {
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

function prepareForMerge(mesh: THREE.Mesh, matWorld: THREE.Matrix4, wantUv: boolean): THREE.BufferGeometry | null {
  const src = mesh.geometry;
  if (!src?.attributes?.position) return null;

  const nonIdx = src.index ? src.toNonIndexed() : src.clone();
  const posAttr = nonIdx.attributes.position;
  const count = posAttr.count;

  const out = new THREE.BufferGeometry();
  const posArr = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(matWorld);
    posArr[i * 3] = v.x;
    posArr[i * 3 + 1] = v.y;
    posArr[i * 3 + 2] = v.z;
  }
  out.setAttribute('position', new THREE.BufferAttribute(posArr, 3));

  const normAttr = nonIdx.attributes.normal;
  if (normAttr) {
    const nMat = new THREE.Matrix3().getNormalMatrix(matWorld);
    const normArr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(normAttr, i).applyMatrix3(nMat).normalize();
      normArr[i * 3] = v.x;
      normArr[i * 3 + 1] = v.y;
      normArr[i * 3 + 2] = v.z;
    }
    out.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  } else {
    out.computeVertexNormals();
  }

  if (wantUv) {
    const uvAttr = nonIdx.attributes.uv;
    const uvArr = new Float32Array(count * 2);
    if (uvAttr) {
      for (let i = 0; i < count; i++) {
        uvArr[i * 2] = uvAttr.getX(i);
        uvArr[i * 2 + 1] = uvAttr.getY(i);
      }
    }
    out.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  }

  nonIdx.dispose();
  return out;
}

function lightenMaterial(mat: THREE.Material): THREE.Material {
  const phys = mat as THREE.MeshPhysicalMaterial;
  if (phys.isMeshPhysicalMaterial && phys.transmission && phys.transmission > 0) {
    const glass = new THREE.MeshStandardMaterial({
      name: phys.name,
      color: new THREE.Color(0x93c5e8),
      roughness: 0.08,
      metalness: 0.25,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    phys.dispose();
    return glass;
  }

  const std = mat as THREE.MeshStandardMaterial;
  const keyName = (std.name ?? '').toLowerCase();
  for (const [k, hex] of Object.entries(DISTRICT_TINTS)) {
    if (keyName.includes(k) && std.color) {
      std.color.lerp(new THREE.Color(hex), 0.55);
      break;
    }
  }
  if (std.color && !std.map) {
    // Slightly deepen unmapped flat materials so sunlit roofs/walls never blow out white
    std.color.multiplyScalar(0.76);
  }
  if (std.roughness !== undefined) {
    std.roughness = Math.max(0.42, std.roughness);
  }
  for (const key of TEX_KEYS) {
    const tex = std[key];
    if (!tex) continue;
    tex.colorSpace = (key === 'map' || key === 'emissiveMap')
      ? THREE.SRGBColorSpace
      : THREE.NoColorSpace;
    tex.anisotropy = 4;
    downscaleMapTexture(tex, MAX_MAP_TEX_DIM);
  }
  return mat;
}

function createColorfulGroundTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(42077);

  // Base deep natural olive-meadow countryside ground (no bright glare!)
  ctx.fillStyle = '#3a4d2c';
  ctx.fillRect(0, 0, size, size);

  // Rich realistic 5x5 colorful field patches (forest green, deep meadow, golden wheat, earth ochre, sage)
  const palette = ['#2d4a28', '#3c592a', '#6e5c30', '#63482d', '#344f38', '#52612d', '#755331', '#3b5240'];
  const cells = 5;
  const cellW = size / cells;
  for (let gy = 0; gy < cells; gy++) {
    for (let gx = 0; gx < cells; gx++) {
      ctx.fillStyle = palette[(gx * 3 + gy * 2 + Math.floor(rand() * 2)) % palette.length];
      ctx.fillRect(gx * cellW, gy * cellW, cellW, cellW);

      // Subtle natural agricultural furrow texture
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      for (let s = 0; s < 5; s++) {
        ctx.fillRect(gx * cellW + s * (cellW / 5), gy * cellW, cellW / 12, cellW);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.07)';
      ctx.fillRect(gx * cellW + 10, gy * cellW + 10, cellW - 20, cellW - 20);
    }
  }

  // Organic fine terrain grain speckles
  for (let i = 0; i < 6000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1 + rand() * 3.5;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(235,220,175,0.08)' : 'rgba(28,38,24,0.10)';
    ctx.fillRect(x, y, r, r);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 12);
  tex.anisotropy = 4;
  return tex;
}

function createHighwayTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(9911);

  // Clean dark asphalt
  ctx.fillStyle = '#24272d';
  ctx.fillRect(0, 0, w, h);

  // Concrete shoulders left & right
  ctx.fillStyle = '#5c584e';
  ctx.fillRect(0, 0, 42, h);
  ctx.fillRect(w - 42, 0, 42, h);

  // Subtle tire wear polish strips per lane
  ctx.fillStyle = 'rgba(10,12,15,0.22)';
  [92, 188, 324, 420].forEach((lx) => {
    ctx.fillRect(lx - 26, 0, 52, h);
  });

  // Fine asphalt aggregate grain
  for (let i = 0; i < 7000; i++) {
    const x = 42 + rand() * (w - 84);
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Crisp white outer edge lines
  ctx.fillStyle = '#e8ecf2';
  ctx.fillRect(46, 0, 9, h);
  ctx.fillRect(w - 55, 0, 9, h);

  // Bold double yellow center divider
  ctx.fillStyle = '#f5bf3b';
  ctx.fillRect(w / 2 - 11, 0, 7, h);
  ctx.fillRect(w / 2 + 4, 0, 7, h);

  // Clean white dashed lane dividers (4 lanes total)
  ctx.fillStyle = '#dce2ea';
  for (let y = 0; y < h; y += 128) {
    ctx.fillRect(148, y + 18, 6, 62);
    ctx.fillRect(w - 154, y + 18, 6, 62);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 140); // crisp repeating markings along the full 5 km straight!
  tex.anisotropy = 8;
  return tex;
}

function createCrossRoadTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2a2d33';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e2e6eb';
  ctx.fillRect(14, 0, 6, h);
  ctx.fillRect(w - 20, 0, 6, h);
  ctx.fillStyle = '#f2bd3a';
  for (let y = 0; y < h; y += 96) {
    ctx.fillRect(w / 2 - 4, y + 14, 8, 46);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 60);
  tex.anisotropy = 4;
  return tex;
}

function createGantrySignTexture(label: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#122620';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 66);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Checks if an (x, z) point sits cleanly outside the 5 km straight highway,
 * all parallel North-South boulevards, all cross-avenues, and intersection roundabouts.
 */
function isOnCleanRoad(x: number, z: number, extraPad = 0): boolean {
  if (Math.abs(x) < HIGHWAY_CLEAR_HALF_X + extraPad) return true;
  for (const rx of OUTER_NS_ROAD_X) {
    if (Math.abs(x - rx) < OUTER_NS_CLEAR_HALF_X + extraPad && Math.abs(z) < OUTER_NS_HALF_LEN + extraPad) {
      return true;
    }
  }
  for (const rz of CROSS_ROAD_Z) {
    if (Math.abs(z - rz) < CROSS_ROAD_CLEAR_HALF_Z + extraPad) return true;
  }
  for (const rb of ROUNDABOUTS) {
    if (Math.hypot(x - rb.x, z - rb.z) < rb.radius + 14 + extraPad) return true;
  }
  return false;
}

/**
 * Loads a custom .glb/.gltf town map (like `Battle Royale Town.glb`) and expands it into
 * a vibrant 5×5 open-world map featuring:
 * - Rich multi-colored 5×5 ground zones (meadow green, golden fields, ochre, sage)
 * - Clean straight 5 KM (5,000 m) 4-lane central highway down the middle with distance gantries & lamps
 * - 5 clean horizontal cross-avenues connecting all 25 sectors (zero buildings on roads!)
 * - Distance-culled hero copies of the detailed .glb town flanking the 5 km highway
 * - Hundreds of colorful instanced multi-story buildings & lush trees across the 5×5 grid
 */
export async function loadGlbMapWorld(
  source: File | ArrayBuffer,
  mapName = 'Custom Map',
  onProgress?: (label: string) => void,
): Promise<WorldData> {
  const isBuffer = source instanceof ArrayBuffer;
  const url = isBuffer ? '' : URL.createObjectURL(source);

  try {
    onProgress?.('Parsing 3D town map...');
    await yieldToBrowser();

    const gltf = isBuffer ? await loader.parseAsync(source, '') : await loader.loadAsync(url);
    const model = gltf.scene;

    onProgress?.('Optimizing materials & merging draw calls...');
    await yieldToBrowser();

    // 1. Scale raw GLB cleanly (Battle Royale Town.glb is ~70m real-world meters -> 1.25x feels epic!)
    model.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(model);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const rawSpan = Math.max(rawSize.x, rawSize.z, 0.001);

    let scaleFactor = 1.0;
    if (rawSpan < 25) scaleFactor = 160 / rawSpan;
    else if (rawSpan < 110) scaleFactor = 1.25;
    else if (rawSpan > 700) scaleFactor = 460 / rawSpan;
    model.scale.setScalar(scaleFactor);

    model.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = scaledBox.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -scaledBox.min.y, -center.z);
    model.updateMatrixWorld(true);

    // 2. Optimize materials & eliminate heavy KHR_materials_transmission glass pass
    const lightMatCache = new Map<THREE.Material, THREE.Material>();
    const rawMeshes: THREE.Mesh[] = [];
    const seenGeoms = new Set<THREE.BufferGeometry>();

    model.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.frustumCulled = true;
      rawMeshes.push(mesh);

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const nextMats = mats.map((m) => {
        if (!m) return m;
        const cached = lightMatCache.get(m);
        if (cached) return cached;
        const light = lightenMaterial(m);
        lightMatCache.set(m, light);
        return light;
      });
      mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];

      const geo = mesh.geometry;
      if (geo && !seenGeoms.has(geo)) {
        seenGeoms.add(geo);
        if (geo.attributes.uv2) geo.deleteAttribute('uv2');
        if (geo.attributes.uv3) geo.deleteAttribute('uv3');
        if (geo.attributes.tangent) geo.deleteAttribute('tangent');
      }
    });

    // 3. Batch-merge the imported town into ~16 shared BufferGeometries (1x VRAM for ALL hero clones!)
    const sharedParts: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> = [];
    const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

    for (let i = 0; i < rawMeshes.length; i++) {
      const mesh = rawMeshes[i];
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat) continue;
      const std = mat as THREE.MeshStandardMaterial;
      const wantUv = Boolean(std.map || std.normalMap || std.roughnessMap || std.metalnessMap || std.aoMap || std.emissiveMap);
      const baked = prepareForMerge(mesh, mesh.matrixWorld, wantUv);
      if (!baked) continue;
      let list = buckets.get(mat);
      if (!list) {
        list = [];
        buckets.set(mat, list);
      }
      list.push(baked);
      if (i > 0 && i % 200 === 0) await yieldToBrowser();
    }

    buckets.forEach((geoms, mat) => {
      if (geoms.length === 0) return;
      const hasUv = Boolean(geoms[0].attributes.uv);
      const compatible = geoms.filter((g) => Boolean(g.attributes.uv) === hasUv);
      let mergedOk = false;
      try {
        const merged = mergeGeometries(compatible, false);
        if (merged) {
          sharedParts.push({ geometry: merged, material: mat });
          mergedOk = true;
        }
      } catch {
        mergedOk = false;
      }
      if (mergedOk) {
        for (const g of geoms) g.dispose();
      } else {
        for (const g of compatible) sharedParts.push({ geometry: g, material: mat });
      }
    });
    seenGeoms.forEach((g) => g.dispose());

    onProgress?.('Expanding 5×5 colorful map & 5 km highway...');
    await yieldToBrowser();

    const group = new THREE.Group();

    // 3b. Lightweight Atmospheric Sky Dome (Day / Sunset / Night) moving with player along the 5 km straight!
    const skyGeo = new THREE.SphereGeometry(2800, 28, 16);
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
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
          float c1 = sin(dir.x * 7.5 + dir.z * 3.1) * cos(dir.z * 6.2 - dir.x * 2.4);
          float cloud = smoothstep(0.25, 0.85, c1) * smoothstep(0.06, 0.35, h) * (1.0 - smoothstep(0.65, 0.95, h));
          col = mix(col, mix(horizonColor, vec3(0.95, 0.97, 1.0), 0.55), cloud * (0.22 * (1.0 - starStrength * 0.8)));
          float sunAmt = max(dot(dir, sunDir), 0.0);
          col += sunColor * pow(sunAmt, 7.0) * 0.26;
          col += sunColor * pow(sunAmt, 48.0) * 0.5;
          col += sunColor * 1.4 * smoothstep(0.9965, 0.9988, sunAmt);
          if (starStrength > 0.01) {
            float s = fract(sin(dot(floor(dir * 260.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
            col += vec3(0.85, 0.92, 1.0) * step(0.9968, s) * starStrength * smoothstep(0.08, 0.45, h);
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    group.add(skyMesh);

    // 4. Vibrant 5x5 PUBG-inspired natural green & terrain ground plane covering full 5.3km x 5.3km world
    const groundTex = createColorfulGroundTexture();
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.94,
      metalness: 0.02,
    });
    const groundPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(MAP_WORLD_RADIUS * 2.25, MAP_WORLD_RADIUS * 2.25),
      groundMat,
    );
    groundPlane.rotation.x = -Math.PI / 2;
    groundPlane.position.y = -0.06;
    groundPlane.receiveShadow = true;
    group.add(groundPlane);

    // 5. CLEAN 5 KM STRAIGHT CENTRAL HIGHWAY (z = -2500 .. +2500, x = 0, width 24m)
    const highwayTex = createHighwayTexture();
    const highwayMat = new THREE.MeshStandardMaterial({
      map: highwayTex,
      roughness: 0.84,
      metalness: 0.08,
    });
    const highwayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(HIGHWAY_WIDTH, HIGHWAY_HALF_LEN * 2),
      highwayMat,
    );
    highwayMesh.rotation.x = -Math.PI / 2;
    highwayMesh.position.y = 0.03;
    highwayMesh.receiveShadow = true;
    group.add(highwayMesh);

    // Crisp red & white racing curb shoulders along start/finish ends of the 5 km straight
    const capMat = new THREE.MeshStandardMaterial({ color: 0xe8483a, roughness: 0.6 });
    const startLine = new THREE.Mesh(new THREE.PlaneGeometry(HIGHWAY_WIDTH - 4, 2.5), capMat);
    startLine.rotation.x = -Math.PI / 2;
    startLine.position.set(0, 0.05, -HIGHWAY_HALF_LEN + 8);
    group.add(startLine);
    const finishLine = new THREE.Mesh(
      new THREE.PlaneGeometry(HIGHWAY_WIDTH - 4, 2.5),
      new THREE.MeshStandardMaterial({ color: 0xf4c430, roughness: 0.6 }),
    );
    finishLine.rotation.x = -Math.PI / 2;
    finishLine.position.set(0, 0.05, HIGHWAY_HALF_LEN - 8);
    group.add(finishLine);

    // 11 clean horizontal cross-avenues connecting every sector across the 5x5 grid
    const crossRoadTex = createCrossRoadTexture();
    const crossMat = new THREE.MeshStandardMaterial({
      map: crossRoadTex,
      roughness: 0.86,
      metalness: 0.06,
    });
    const crossSpanX = PLAYABLE_HALF_X * 1.92;
    const crossGeo = new THREE.PlaneGeometry(CROSS_ROAD_WIDTH, crossSpanX);
    crossGeo.rotateX(-Math.PI / 2);
    crossGeo.rotateY(Math.PI / 2);
    for (const rz of CROSS_ROAD_Z) {
      const cr = new THREE.Mesh(crossGeo, crossMat);
      cr.position.set(0, 0.015, rz);
      cr.receiveShadow = true;
      group.add(cr);
    }

    // 4 parallel North-South outer boulevards connecting the entire 5x5 city
    const outerNsGeo = new THREE.PlaneGeometry(OUTER_NS_ROAD_WIDTH, OUTER_NS_HALF_LEN * 2);
    outerNsGeo.rotateX(-Math.PI / 2);
    for (const rx of OUTER_NS_ROAD_X) {
      const blvd = new THREE.Mesh(outerNsGeo, crossMat);
      blvd.position.set(rx, 0.02, 0);
      blvd.receiveShadow = true;
      group.add(blvd);
    }

    // Painted flat intersection roundabouts (zero obstacles, crisp golden racing rings)
    const rbAsphaltMat = new THREE.MeshStandardMaterial({ color: 0x25282f, roughness: 0.85, metalness: 0.06 });
    const rbRingMat = new THREE.MeshBasicMaterial({ color: 0xf5bf3b });
    const rbInnerMat = new THREE.MeshBasicMaterial({ color: 0x3b5d36 });
    for (const rb of ROUNDABOUTS) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(rb.radius, 36), rbAsphaltMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(rb.x, 0.036, rb.z);
      group.add(disc);

      const outerLine = new THREE.Mesh(new THREE.RingGeometry(rb.radius - 1.2, rb.radius - 0.3, 36), rbRingMat);
      outerLine.rotation.x = -Math.PI / 2;
      outerLine.position.set(rb.x, 0.044, rb.z);
      group.add(outerLine);

      const midLine = new THREE.Mesh(new THREE.RingGeometry(rb.radius * 0.48, rb.radius * 0.52, 36), rbRingMat);
      midLine.rotation.x = -Math.PI / 2;
      midLine.position.set(rb.x, 0.045, rb.z);
      group.add(midLine);

      const centerDot = new THREE.Mesh(new THREE.CircleGeometry(rb.radius * 0.24, 24), rbInnerMat);
      centerDot.rotation.x = -Math.PI / 2;
      centerDot.position.set(rb.x, 0.043, rb.z);
      group.add(centerDot);
    }

    // 6. Overhead Highway Distance Gantries every 500 m along the 5 km straight!
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x3b434d, metalness: 0.55, roughness: 0.45 });
    const postGeo = new THREE.BoxGeometry(0.65, 9.5, 0.65);
    const beamGeo = new THREE.BoxGeometry(HIGHWAY_WIDTH + 6, 0.75, 0.75);
    const signGeo = new THREE.PlaneGeometry(9.5, 2.4);

    for (let km = 0; km <= 5; km += 0.5) {
      const gz = -HIGHWAY_HALF_LEN + km * 1000;
      const gantry = new THREE.Group();
      const postL = new THREE.Mesh(postGeo, steelMat);
      postL.position.set(-(HIGHWAY_WIDTH * 0.5 + 2.4), 4.75, 0);
      const postR = new THREE.Mesh(postGeo, steelMat);
      postR.position.set(HIGHWAY_WIDTH * 0.5 + 2.4, 4.75, 0);
      const beam = new THREE.Mesh(beamGeo, steelMat);
      beam.position.set(0, 9.2, 0);

      const label = km === 0 ? 'START · 0.0 KM' : km === 5 ? 'FINISH · 5.0 KM' : `${km.toFixed(1)} KM`;
      const accent = km === 0 || km === 5 ? '#f5bf3b' : '#45d4a8';
      const signTex = createGantrySignTexture(label, accent);
      const signMat = new THREE.MeshBasicMaterial({ map: signTex });
      const signF = new THREE.Mesh(signGeo, signMat);
      signF.position.set(0, 9.2, 0.42);
      const signB = new THREE.Mesh(signGeo, signMat);
      signB.position.set(0, 9.2, -0.42);
      signB.rotation.y = Math.PI;

      gantry.add(postL, postR, beam, signF, signB);
      gantry.position.set(0, 0, gz);
      group.add(gantry);
    }

    // Highway street lamps every 125 m on both clean shoulders (instanced -> 2 draw calls!)
    const lampCount = Math.floor((HIGHWAY_HALF_LEN * 2) / 125) * 2;
    const lampPoleGeo = new THREE.CylinderGeometry(0.14, 0.2, 7.6, 6);
    const lampBulbGeo = new THREE.BoxGeometry(1.5, 0.28, 0.45);
    const lampPoleInst = new THREE.InstancedMesh(lampPoleGeo, steelMat, lampCount);
    const lampBulbInst = new THREE.InstancedMesh(
      lampBulbGeo,
      new THREE.MeshStandardMaterial({ color: 0xffd280, emissive: 0xffb347, emissiveIntensity: 0.9 }),
      lampCount,
    );
    const dummy = new THREE.Object3D();
    let li = 0;
    for (let z = -HIGHWAY_HALF_LEN + 60; z <= HIGHWAY_HALF_LEN - 60 && li + 1 < lampCount; z += 125) {
      for (const side of [-1, 1]) {
        const lx = side * (HIGHWAY_WIDTH * 0.5 + 2.8);
        dummy.position.set(lx, 3.8, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lampPoleInst.setMatrixAt(li, dummy.matrix);

        dummy.position.set(lx - side * 0.75, 7.6, z);
        dummy.updateMatrix();
        lampBulbInst.setMatrixAt(li, dummy.matrix);
        li++;
      }
    }
    lampPoleInst.count = li;
    lampBulbInst.count = li;
    lampPoleInst.instanceMatrix.needsUpdate = true;
    lampBulbInst.instanceMatrix.needsUpdate = true;
    group.add(lampPoleInst, lampBulbInst);

    // Clean gravel road shoulders along both edges of the 5 km central highway
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0x7c7466,
      roughness: 0.96,
      metalness: 0.02,
    });
    const shoulderGeo = new THREE.PlaneGeometry(4.4, HIGHWAY_HALF_LEN * 2);
    shoulderGeo.rotateX(-Math.PI / 2);
    const shoulderL = new THREE.Mesh(shoulderGeo, shoulderMat);
    shoulderL.position.set(-(HIGHWAY_WIDTH * 0.5 + 2.2), 0.022, 0);
    shoulderL.receiveShadow = true;
    const shoulderR = new THREE.Mesh(shoulderGeo, shoulderMat);
    shoulderR.position.set(HIGHWAY_WIDTH * 0.5 + 2.2, 0.022, 0);
    shoulderR.receiveShadow = true;
    group.add(shoulderL, shoulderR);

    // Instanced concrete roadside jersey barriers & yellow/black marker signboards (outside road lanes!)
    const nearCrossRoad = (z: number) =>
      CROSS_ROAD_Z.some((rz) => Math.abs(z - rz) < 44) ||
      ROUNDABOUTS.some((rb) => Math.abs(rb.x) < 30 && Math.abs(z - rb.z) < rb.radius + 14);

    const barrierPositions: Array<{ x: number; z: number }> = [];
    for (let z = -HIGHWAY_HALF_LEN + 50; z <= HIGHWAY_HALF_LEN - 50; z += 48) {
      if (nearCrossRoad(z)) continue;
      barrierPositions.push({ x: -(HIGHWAY_WIDTH * 0.5 + 4.4), z });
      barrierPositions.push({ x: HIGHWAY_WIDTH * 0.5 + 4.4, z });
    }
    if (barrierPositions.length > 0) {
      const barrierGeo = new THREE.BoxGeometry(0.65, 0.95, 7.2);
      const barrierMat = new THREE.MeshStandardMaterial({
        color: 0xb7b2a6,
        roughness: 0.9,
        metalness: 0.05,
      });
      const barrierInst = new THREE.InstancedMesh(barrierGeo, barrierMat, barrierPositions.length);
      const stripeGeo = new THREE.BoxGeometry(0.7, 0.22, 7.2);
      const stripeMat = new THREE.MeshStandardMaterial({
        color: 0xe5a82e,
        roughness: 0.65,
        metalness: 0.05,
      });
      const stripeInst = new THREE.InstancedMesh(stripeGeo, stripeMat, barrierPositions.length);
      barrierPositions.forEach((bp, idx) => {
        dummy.position.set(bp.x, 0.475, bp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        barrierInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(bp.x, 0.72, bp.z);
        dummy.updateMatrix();
        stripeInst.setMatrixAt(idx, dummy.matrix);
      });
      barrierInst.instanceMatrix.needsUpdate = true;
      stripeInst.instanceMatrix.needsUpdate = true;
      group.add(barrierInst, stripeInst);
    }

    // Highway chevron / speed marker signboards flanking both sides every 180 m
    const signBoardPositions: Array<{ x: number; z: number; side: number }> = [];
    for (let z = -HIGHWAY_HALF_LEN + 90; z <= HIGHWAY_HALF_LEN - 90; z += 180) {
      if (nearCrossRoad(z)) continue;
      signBoardPositions.push({ x: -(HIGHWAY_WIDTH * 0.5 + 5.1), z, side: -1 });
      signBoardPositions.push({ x: HIGHWAY_WIDTH * 0.5 + 5.1, z, side: 1 });
    }
    if (signBoardPositions.length > 0) {
      const spGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.4, 5);
      const spPostInst = new THREE.InstancedMesh(spGeo, steelMat, signBoardPositions.length);
      const sbGeo = new THREE.BoxGeometry(1.15, 0.85, 0.12);
      const sbMat = new THREE.MeshStandardMaterial({
        color: 0xf4c430,
        roughness: 0.45,
        metalness: 0.1,
      });
      const sbInst = new THREE.InstancedMesh(sbGeo, sbMat, signBoardPositions.length);
      signBoardPositions.forEach((sp, idx) => {
        dummy.position.set(sp.x, 1.2, sp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        spPostInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(sp.x, 2.25, sp.z);
        dummy.rotation.set(0, sp.side < 0 ? 0.15 : -0.15, 0);
        dummy.updateMatrix();
        sbInst.setMatrixAt(idx, dummy.matrix);
      });
      spPostInst.instanceMatrix.needsUpdate = true;
      sbInst.instanceMatrix.needsUpdate = true;
      group.add(spPostInst, sbInst);
    }

    // 7. Hero detailed copies of `Battle Royale Town.glb` flanking the 5 km straight highway
    //    (distance-culled via updateNearPlayer so only nearest 2-3 render at once!)
    const heroSpots: Array<{ x: number; z: number; rotY: number }> = [
      { x: -82, z: -140, rotY: Math.PI / 2 },
      { x: 82, z: 140, rotY: -Math.PI / 2 },
      { x: -82, z: -1080, rotY: Math.PI / 2 },
      { x: 82, z: -760, rotY: -Math.PI / 2 },
      { x: -82, z: 760, rotY: Math.PI / 2 },
      { x: 82, z: 1080, rotY: -Math.PI / 2 },
      { x: -82, z: -1950, rotY: Math.PI / 2 },
      { x: 82, z: 1950, rotY: -Math.PI / 2 },
    ];

    const heroGroups: Array<{ group: THREE.Group; x: number; z: number }> = [];
    const colliders: WorldCollider[] = [];

    for (const spot of heroSpots) {
      const hg = new THREE.Group();
      for (const part of sharedParts) {
        const m = new THREE.Mesh(part.geometry, part.material);
        m.receiveShadow = true;
        m.castShadow = false;
        m.frustumCulled = true;
        hg.add(m);
      }
      hg.position.set(spot.x, -0.04, spot.z);
      hg.rotation.y = spot.rotY;
      hg.visible = Math.hypot(spot.x, spot.z) < 880;
      group.add(hg);
      heroGroups.push({ group: hg, x: spot.x, z: spot.z });

      // Compact perimeter box colliders matching the hero town's building block side
      colliders.push({ x: spot.x + (spot.x < 0 ? -12 : 12), z: spot.z, radius: 18, kind: 'building' });
    }

    // 8. Multiply vibrant colorful buildings across ALL 5×5 sectors (INSTANCED — 3 draw calls total!)
    const rand = seededRand(20261221);
    const bldgData: Array<{ x: number; z: number; sx: number; sy: number; sz: number; rot: number; color: number; roof: number }> = [];

    // 5×5 sector grid spanning x in [-1050, +1050], z in [-2200, +2200]
    const sectorCols = [-820, -470, -185, 185, 470, 820];
    const sectorRows = [-2150, -1350, -450, 450, 1350, 2150];

    for (const rz of sectorRows) {
      for (const cx of sectorCols) {
        // Spawn a lively colorful town cluster of 10-16 buildings per sector
        const clusterCount = 12 + Math.floor(rand() * 6);
        for (let b = 0; b < clusterCount; b++) {
          const bx = cx + (rand() - 0.5) * 260;
          const bz = rz + (rand() - 0.5) * 320;
          // Strictly keep ALL roads 100% clean!
          if (isOnCleanRoad(bx, bz, 18)) continue;
          // Keep clear of hero GLB town footprints
          if (heroSpots.some((h) => Math.hypot(bx - h.x, bz - h.z) < 62)) continue;

          const sx = 12 + rand() * 18;
          const sz = 10 + rand() * 18;
          const sy = 6 + Math.pow(rand(), 1.4) * 24;
          const rot = Math.floor(rand() * 2) * (Math.PI / 2);
          bldgData.push({
            x: bx,
            z: bz,
            sx,
            sy,
            sz,
            rot,
            color: BUILDING_COLORS[Math.floor(rand() * BUILDING_COLORS.length)],
            roof: ROOF_COLORS[Math.floor(rand() * ROOF_COLORS.length)],
          });
        }
      }
    }

    const wallGeo = new THREE.BoxGeometry(1, 1, 1);
    const roofGeo = new THREE.BoxGeometry(1.04, 0.7, 1.04);
    const winGeo = new THREE.BoxGeometry(1.02, 0.16, 1.02);

    const wallMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.08 });
    const winMat = new THREE.MeshStandardMaterial({
      color: 0x243442,
      metalness: 0.65,
      roughness: 0.22,
      emissive: 0xc98d3c,
      emissiveIntensity: 0.16,
    });
    const wallInst = new THREE.InstancedMesh(wallGeo, wallMat, bldgData.length);
    const roofInst = new THREE.InstancedMesh(
      roofGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.25 }),
      bldgData.length,
    );
    const winInst = new THREE.InstancedMesh(winGeo, winMat, bldgData.length);

    const tmpColor = new THREE.Color();
    for (let i = 0; i < bldgData.length; i++) {
      const b = bldgData[i];
      dummy.position.set(b.x, b.sy * 0.5, b.z);
      dummy.rotation.set(0, b.rot, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      wallInst.setMatrixAt(i, dummy.matrix);
      wallInst.setColorAt(i, tmpColor.setHex(b.color));

      dummy.position.set(b.x, b.sy + 0.3, b.z);
      dummy.scale.set(b.sx, 1, b.sz);
      dummy.updateMatrix();
      roofInst.setMatrixAt(i, dummy.matrix);
      roofInst.setColorAt(i, tmpColor.setHex(b.roof));

      dummy.position.set(b.x, Math.max(3.2, b.sy * 0.65), b.z);
      dummy.scale.set(b.sx, 1, b.sz);
      dummy.updateMatrix();
      winInst.setMatrixAt(i, dummy.matrix);

      // Register compact collision for inner nearby town buildings
      if (Math.abs(b.x) < 360 && colliders.length < 480) {
        colliders.push({
          x: b.x,
          z: b.z,
          radius: Math.max(b.sx, b.sz) * 0.5,
          kind: 'building',
        });
      }
    }
    wallInst.instanceMatrix.needsUpdate = true;
    roofInst.instanceMatrix.needsUpdate = true;
    winInst.instanceMatrix.needsUpdate = true;
    if (wallInst.instanceColor) wallInst.instanceColor.needsUpdate = true;
    if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true;
    wallInst.receiveShadow = true;
    roofInst.receiveShadow = true;
    group.add(wallInst, roofInst, winInst);

    // 9. Lush colorful trees lining the shoulders & green sectors (2 draw calls total!)
    const treePositions: Array<{ x: number; z: number; s: number; c: number }> = [];
    const treeColors = [0x1f4a29, 0x2c5c30, 0x3b5f2a, 0x7a5b28, 0x244f3c];

    // Neat avenue trees flanking the 5 km straight highway safely outside the shoulder
    for (let z = -HIGHWAY_HALF_LEN + 35; z <= HIGHWAY_HALF_LEN - 35; z += 55) {
      for (const side of [-1, 1]) {
        const tx = side * (25 + rand() * 5);
        if (CROSS_ROAD_Z.some((rz) => Math.abs(z - rz) < 22)) continue;
        treePositions.push({
          x: tx,
          z: z + (rand() - 0.5) * 14,
          s: 0.9 + rand() * 0.55,
          c: treeColors[Math.floor(rand() * 3)],
        });
      }
    }
    // Scattered colorful woodland groves across the 5x5 countryside
    for (let i = 0; i < 650; i++) {
      const tx = (rand() - 0.5) * 2100;
      const tz = (rand() - 0.5) * 4800;
      if (isOnCleanRoad(tx, tz, 10)) continue;
      if (heroSpots.some((h) => Math.hypot(tx - h.x, tz - h.z) < 55)) continue;
      treePositions.push({
        x: tx,
        z: tz,
        s: 0.9 + rand() * 1.1,
        c: treeColors[Math.floor(rand() * treeColors.length)],
      });
    }

    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.45, 3.2, 6);
    const crownGeo = new THREE.ConeGeometry(2.6, 7.2, 7);
    const trunkInst = new THREE.InstancedMesh(
      trunkGeo,
      new THREE.MeshStandardMaterial({ color: 0x5e422e, roughness: 0.95 }),
      treePositions.length,
    );
    const crownInst = new THREE.InstancedMesh(
      crownGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.85 }),
      treePositions.length,
    );
    for (let i = 0; i < treePositions.length; i++) {
      const t = treePositions[i];
      dummy.position.set(t.x, 1.6 * t.s, t.z);
      dummy.rotation.set(0, rand() * Math.PI, 0);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, 6.1 * t.s, t.z);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);
      crownInst.setColorAt(i, tmpColor.setHex(t.c));
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    group.add(trunkInst, crownInst);

    // 10. Clean driving roads for rivals, coin lines & radar minimap
    const highwayPts: Array<{ x: number; z: number }> = [];
    for (let z = -HIGHWAY_HALF_LEN + 80; z <= HIGHWAY_HALF_LEN - 80; z += 160) {
      highwayPts.push({ x: 0, z });
    }
    const roads: RoadPath[] = [
      {
        id: 'highway-5km',
        kind: 'asphalt',
        width: HIGHWAY_WIDTH,
        closed: false,
        points: highwayPts,
        segments: buildRoadSegments(highwayPts, false),
      },
      ...OUTER_NS_ROAD_X.map((rx, idx) => {
        const pts: Array<{ x: number; z: number }> = [];
        for (let z = -OUTER_NS_HALF_LEN + 80; z <= OUTER_NS_HALF_LEN - 80; z += 240) {
          pts.push({ x: rx, z });
        }
        return {
          id: `boulevard-ns-${idx}`,
          kind: 'asphalt' as const,
          width: OUTER_NS_ROAD_WIDTH,
          closed: false,
          points: pts,
          segments: buildRoadSegments(pts, false),
        };
      }),
      ...CROSS_ROAD_Z.map((rz, idx) => {
        const pts = [
          { x: -1020, z: rz },
          { x: -470, z: rz },
          { x: 0, z: rz },
          { x: 470, z: rz },
          { x: 1020, z: rz },
        ];
        return {
          id: `cross-${idx}`,
          kind: 'asphalt' as const,
          width: CROSS_ROAD_WIDTH,
          closed: false,
          points: pts,
          segments: buildRoadSegments(pts, false),
        };
      }),
    ];

    const supplyCandidates: SupplyCandidate[] = [
      { x: 0, z: -600 },
      { x: 0, z: 600 },
      { x: 0, z: -1400 },
      { x: 0, z: 1400 },
      { x: -240, z: 0 },
      { x: 240, z: 0 },
    ];

    const shortTitle = mapName.replace(/\.(glb|gltf)$/i, '').slice(0, 18) || 'Battle Town';
    const landmarks: MapLandmark[] = [
      { name: '0 KM START', x: 0, z: -HIGHWAY_HALF_LEN + 100, kind: 'base' },
      { name: '5 KM HIGHWAY', x: 0, z: -900, kind: 'town' },
      { name: shortTitle, x: 0, z: 0, kind: 'base' },
      { name: 'SOUTH PLAZA', x: 0, z: 900, kind: 'town' },
      { name: '5 KM FINISH', x: 0, z: HIGHWAY_HALF_LEN - 100, kind: 'base' },
      { name: 'WEST SECTOR', x: -520, z: 0, kind: 'factory' },
      { name: 'EAST SECTOR', x: 520, z: 0, kind: 'port' },
    ];

    // 11. Render crisp colorful 5×5 radar minimap canvas + 5 km straight central highway
    const coastMapCanvas = document.createElement('canvas');
    coastMapCanvas.width = 512;
    coastMapCanvas.height = 512;
    const ctx = coastMapCanvas.getContext('2d');
    if (ctx) {
      const worldToPx = (wx: number, wz: number) => ({
        x: ((wx + MAP_WORLD_RADIUS) / (MAP_WORLD_RADIUS * 2)) * 512,
        y: ((wz + MAP_WORLD_RADIUS) / (MAP_WORLD_RADIUS * 2)) * 512,
      });

      // Draw colorful 5x5 ground tiles
      const sectorColors = ['#3d5c38', '#4e6939', '#7d6b42', '#73573b', '#415746'];
      const tilePx = 512 / 5;
      for (let gy = 0; gy < 5; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          ctx.fillStyle = sectorColors[(gx + gy * 2) % sectorColors.length];
          ctx.fillRect(gx * tilePx, gy * tilePx, tilePx + 1, tilePx + 1);
        }
      }

      // Colorful building dots across the 5x5 grid
      for (const b of bldgData) {
        const p = worldToPx(b.x, b.z);
        ctx.fillStyle = `#${b.color.toString(16).padStart(6, '0')}`;
        ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      }

      // Hero GLB town highlights
      ctx.fillStyle = '#e8d8b7';
      for (const h of heroSpots) {
        const p = worldToPx(h.x, h.z);
        ctx.fillRect(p.x - 4, p.y - 5, 8, 10);
      }

      // Clean horizontal cross-avenues
      ctx.strokeStyle = '#383d45';
      ctx.lineWidth = 2.6;
      for (const rz of CROSS_ROAD_Z) {
        const pL = worldToPx(-PLAYABLE_HALF_X, rz);
        const pR = worldToPx(PLAYABLE_HALF_X, rz);
        ctx.beginPath();
        ctx.moveTo(pL.x, pL.y);
        ctx.lineTo(pR.x, pR.y);
        ctx.stroke();
      }

      // 4 Parallel North-South outer boulevards
      ctx.strokeStyle = '#404752';
      ctx.lineWidth = 3.2;
      for (const rx of OUTER_NS_ROAD_X) {
        const pT = worldToPx(rx, -OUTER_NS_HALF_LEN);
        const pB = worldToPx(rx, OUTER_NS_HALF_LEN);
        ctx.beginPath();
        ctx.moveTo(pT.x, pT.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.stroke();
      }

      // Painted roundabout intersection markers
      for (const rb of ROUNDABOUTS) {
        const p = worldToPx(rb.x, rb.z);
        ctx.fillStyle = '#25282f';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f5bf3b';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Bold straight 5 KM central highway
      const pTop = worldToPx(0, -HIGHWAY_HALF_LEN);
      const pBot = worldToPx(0, HIGHWAY_HALF_LEN);
      ctx.strokeStyle = '#1f2228';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(pTop.x, pTop.y);
      ctx.lineTo(pBot.x, pBot.y);
      ctx.stroke();
      ctx.strokeStyle = '#f5bf3b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(pTop.x, pTop.y);
      ctx.lineTo(pBot.x, pBot.y);
      ctx.stroke();
    }

    // Distance-cull heavy 470k-tri hero towns as the player zooms down the 5 km highway!
    let lastCullX = 0;
    let lastCullZ = 0;
    let heroCullDist = 920;
    const updateNearPlayer = (px: number, pz: number) => {
      skyMesh.position.set(px, 0, pz);
      if (Math.abs(px - lastCullX) < 35 && Math.abs(pz - lastCullZ) < 35) return;
      lastCullX = px;
      lastCullZ = pz;
      for (const h of heroGroups) {
        const dist = Math.hypot(px - h.x, pz - h.z);
        h.group.visible = dist < heroCullDist;
      }
    };

    const applyEnvironmentStyle = (style: EnvironmentStyle) => {
      heroCullDist = style.drawDistance === 'near' ? 500 : style.drawDistance === 'far' ? 1600 : 920;
      lastCullX = 99999;

      const skyBase = new THREE.Color(style.skyColor);
      const fogBase = new THREE.Color(style.fogColor);
      if (style.timeOfDay === 'night') {
        skyUniforms.topColor.value.set(0x071022);
        skyUniforms.midColor.value.copy(skyBase).multiplyScalar(0.18).lerp(new THREE.Color(0x0d1b36), 0.65);
        skyUniforms.horizonColor.value.copy(fogBase).multiplyScalar(0.22);
        skyUniforms.sunColor.value.set(0x9abcf0);
        skyUniforms.sunDir.value.set(-0.48, 0.45, -0.75).normalize();
        skyUniforms.starStrength.value = 1.0;
        winMat.emissiveIntensity = 1.35;
      } else if (style.timeOfDay === 'sunset') {
        skyUniforms.topColor.value.copy(skyBase).multiplyScalar(0.55).lerp(new THREE.Color(0x284369), 0.5);
        skyUniforms.midColor.value.set(0xc28a66);
        skyUniforms.horizonColor.value.copy(fogBase).lerp(new THREE.Color(0xe6b67d), 0.55);
        skyUniforms.sunColor.value.set(0xffe0a8);
        skyUniforms.sunDir.value.set(0.72, 0.2, -0.66).normalize();
        skyUniforms.starStrength.value = 0.0;
        winMat.emissiveIntensity = 0.55;
      } else {
        skyUniforms.topColor.value.copy(skyBase).multiplyScalar(0.78);
        skyUniforms.midColor.value.copy(skyBase).lerp(new THREE.Color(0xffffff), 0.26);
        skyUniforms.horizonColor.value.copy(fogBase);
        skyUniforms.sunColor.value.set(0xfff6e0);
        skyUniforms.sunDir.value.set(0.55, 0.62, -0.56).normalize();
        skyUniforms.starStrength.value = 0.0;
        winMat.emissiveIntensity = 0.16;
      }

      // Live ground tint blending user grass & terrain colors
      const gCol = new THREE.Color(style.grassColor);
      const tCol = new THREE.Color(style.terrainColor);
      groundMat.color.copy(gCol).lerp(tCol, 0.28).lerp(new THREE.Color(0xffffff), 0.45);

      // Live road tint
      const rCol = new THREE.Color(style.roadColor);
      highwayMat.color.copy(rCol).lerp(new THREE.Color(0xffffff), 0.45);
      crossMat.color.copy(rCol).lerp(new THREE.Color(0xffffff), 0.45);
      rbAsphaltMat.color.copy(rCol);

      // Live building & military structure tint
      const bCol = new THREE.Color(style.buildingColor);
      wallMat.color.copy(bCol).lerp(new THREE.Color(0xffffff), 0.35);
    };

    const dispose = () => {
      const seenMats = new Set<THREE.Material>();
      const seenGeoms2 = new Set<THREE.BufferGeometry>();
      const dispTex = new Set<THREE.Texture>();
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (mesh.geometry && !seenGeoms2.has(mesh.geometry)) {
          seenGeoms2.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m || seenMats.has(m)) continue;
          seenMats.add(m);
          const std = m as THREE.MeshStandardMaterial;
          [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.emissiveMap, std.aoMap].forEach((t) => {
            if (t && !dispTex.has(t)) {
              dispTex.add(t);
              t.dispose();
            }
          });
          m.dispose();
        }
      });
    };

    return {
      group,
      roads,
      colliders,
      supplyCandidates,
      landmarks,
      bridges: [],
      playableHalfSize: PLAYABLE_HALF_Z,
      waterLevel: -999,
      coastMapCanvas,
      mapWorldRadius: MAP_WORLD_RADIUS,
      groundHeightAt: () => 0,
      terrainOnlyHeightAt: () => 0,
      groundNormalAt: (_x: number, _z: number, target = new THREE.Vector3()) => target.set(0, 1, 0),
      getSurfaceAt: (x: number, z: number): SurfaceType => {
        if (Math.abs(x) <= HIGHWAY_WIDTH * 0.5 + 0.6 && Math.abs(z) <= HIGHWAY_HALF_LEN) return 'asphalt';
        for (const rx of OUTER_NS_ROAD_X) {
          if (Math.abs(x - rx) <= OUTER_NS_ROAD_WIDTH * 0.5 + 0.6 && Math.abs(z) <= OUTER_NS_HALF_LEN) return 'asphalt';
        }
        for (const rz of CROSS_ROAD_Z) {
          if (Math.abs(z - rz) <= CROSS_ROAD_WIDTH * 0.5 + 0.6 && Math.abs(x) <= PLAYABLE_HALF_X) return 'asphalt';
        }
        for (const rb of ROUNDABOUTS) {
          if (Math.hypot(x - rb.x, z - rb.z) <= rb.radius) return 'asphalt';
        }
        if (Math.abs(x) <= HIGHWAY_WIDTH * 0.5 + 4.8 && Math.abs(z) <= HIGHWAY_HALF_LEN) return 'gravel';
        for (const rx of OUTER_NS_ROAD_X) {
          if (Math.abs(x - rx) <= OUTER_NS_ROAD_WIDTH * 0.5 + 3.2 && Math.abs(z) <= OUTER_NS_HALF_LEN) return 'gravel';
        }
        if (Math.abs(x) > 880 || (z > 1350 && Math.abs(x) > 260)) return 'sand';
        return 'grass';
      },
      isOnBridge: () => false,
      isDeepWater: () => false,
      findNearestRoadPoint: (x: number, z: number) => {
        // Snap cleanly onto the central 5 km straight highway!
        const clampedZ = THREE.MathUtils.clamp(z, -HIGHWAY_HALF_LEN + 40, HIGHWAY_HALF_LEN - 40);
        return { x: Math.abs(x) < 120 ? 0 : Math.sign(x) * 4, z: clampedZ, yaw: Math.PI };
      },
      updateWater: () => {},
      updateNearPlayer,
      applyEnvironmentStyle,
      dispose,
    };
  } finally {
    if (!isBuffer && url) {
      URL.revokeObjectURL(url);
    }
  }
}
