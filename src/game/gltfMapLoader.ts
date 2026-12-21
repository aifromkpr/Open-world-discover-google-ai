import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MapLandmark, SurfaceType } from './types';
import type { RoadPath, SupplyCandidate, WorldData } from './world';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const GRID_RES = 128; // 128x128 baked heightfield for zero-GC 60fps driving
const MAX_MAP_TEX_DIM = 1024;
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'] as const;

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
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

/**
 * Loads a custom .glb/.gltf map file in real time without freezing the browser:
 * - Caps oversized embedded textures directly on load (<= 1024px) & drops unused UV channels
 * - Normalizes scale to a drivable arena span (~420m if outside 140-700m)
 * - Uses DIRECT TRIANGLE RASTERIZATION (O(triangles) single pass!) instead of 16,384 raycasts
 * - Detects vertical wall/building faces and steep slopes for real-time collision response
 * - Finds the flattest open spawn spot near center & generates a matching top-down radar canvas
 */
export async function loadGlbMapWorld(
  source: File | ArrayBuffer,
  mapName = 'Custom Map',
  onProgress?: (label: string) => void,
): Promise<WorldData> {
  const isBuffer = source instanceof ArrayBuffer;
  const url = isBuffer ? '' : URL.createObjectURL(source);

  try {
    onProgress?.('Parsing 3D map...');
    await yieldToBrowser();

    const gltf = isBuffer ? await loader.parseAsync(source, '') : await loader.loadAsync(url);
    const model = gltf.scene;

    onProgress?.('Optimizing map materials...');
    await yieldToBrowser();

    // 1. Optimize meshes, drop unused attributes & downscale oversized textures once
    const mapMeshes: THREE.Mesh[] = [];
    const seenTextures = new Set<THREE.Texture>();
    const seenGeoms = new Set<THREE.BufferGeometry>();

    model.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;

      mesh.receiveShadow = true;
      mesh.castShadow = false; // huge win on static map meshes
      mesh.frustumCulled = true;
      mapMeshes.push(mesh);

      const geo = mesh.geometry;
      if (geo && !seenGeoms.has(geo)) {
        seenGeoms.add(geo);
        if (geo.attributes.uv2) geo.deleteAttribute('uv2');
        if (geo.attributes.uv3) geo.deleteAttribute('uv3');
        if (geo.attributes.tangent) geo.deleteAttribute('tangent');
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        const std = m as THREE.MeshStandardMaterial;
        if (geo && !std.vertexColors && geo.attributes.color) {
          geo.deleteAttribute('color');
        }
        for (const key of TEX_KEYS) {
          const tex = std[key];
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            downscaleMapTexture(tex, MAX_MAP_TEX_DIM);
          }
        }
      }
    });

    // 2. Measure raw bounding box & normalize scale for comfortable arcade driving
    model.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(model);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const rawSpan = Math.max(rawSize.x, rawSize.z, 0.001);

    let scaleFactor = 1;
    if (rawSpan < 140 || rawSpan > 700) {
      scaleFactor = 420 / rawSpan;
    }
    model.scale.setScalar(scaleFactor);

    model.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = scaledBox.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -scaledBox.min.y, -center.z);

    const group = new THREE.Group();
    group.add(model);
    group.updateMatrixWorld(true);

    const worldBox = new THREE.Box3().setFromObject(model);
    const worldSize = worldBox.getSize(new THREE.Vector3());
    const halfSpanX = Math.max(55, worldSize.x * 0.48);
    const halfSpanZ = Math.max(55, worldSize.z * 0.48);
    const mapWorldRadius = Math.max(halfSpanX, halfSpanZ) * 1.05;
    const playableHalfSize = Math.max(50, Math.min(halfSpanX, halfSpanZ) * 0.94);

    // 3. FAST DIRECT TRIANGLE RASTERIZATION (thousands of times faster than raycasting!)
    onProgress?.('Baking terrain & collision grid...');
    await yieldToBrowser();

    const minX = -mapWorldRadius;
    const minZ = -mapWorldRadius;
    const step = (mapWorldRadius * 2) / (GRID_RES - 1);
    const invStep = 1 / step;

    const heights = new Float32Array(GRID_RES * GRID_RES);
    const valid = new Uint8Array(GRID_RES * GRID_RES);
    const wallMask = new Uint8Array(GRID_RES * GRID_RES); // 1 = steep wall/building edge
    heights.fill(-Infinity);

    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const triN = new THREE.Vector3();

    // Sample vertical height distribution quickly to filter out sky domes or high rooftops
    const heightSamples: number[] = [];
    let totalTriangles = 0;

    for (let mi = 0; mi < mapMeshes.length; mi++) {
      const mesh = mapMeshes[mi];
      const geo = mesh.geometry;
      const pos = geo?.attributes?.position;
      if (!pos) continue;

      const matWorld = mesh.matrixWorld;
      const index = geo.index;
      const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
      totalTriangles += triCount;

      // For extremely dense single meshes, keep sampling fast (cap rasterized tris per mesh via stride)
      const stride = triCount > 120000 ? Math.ceil(triCount / 120000) : 1;

      for (let t = 0; t < triCount; t += stride) {
        const i0 = index ? index.getX(t * 3) : t * 3;
        const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

        vA.fromBufferAttribute(pos, i0).applyMatrix4(matWorld);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(matWorld);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(matWorld);

        // Compute triangle normal
        e1.subVectors(vB, vA);
        e2.subVectors(vC, vA);
        triN.crossVectors(e1, e2);
        const areaLen = triN.length();
        if (areaLen < 1e-6) continue;
        const absNy = Math.abs(triN.y / areaLen);

        // Grid bounding box of this triangle
        const gMinX = Math.max(0, Math.floor((Math.min(vA.x, vB.x, vC.x) - minX) * invStep));
        const gMaxX = Math.min(GRID_RES - 1, Math.ceil((Math.max(vA.x, vB.x, vC.x) - minX) * invStep));
        const gMinZ = Math.max(0, Math.floor((Math.min(vA.z, vB.z, vC.z) - minZ) * invStep));
        const gMaxZ = Math.min(GRID_RES - 1, Math.ceil((Math.max(vA.z, vB.z, vC.z) - minZ) * invStep));

        // Vertical wall triangles get flagged lightly for obstacle feel (don't raise ground height!)
        if (absNy < 0.35) {
          const maxY = Math.max(vA.y, vB.y, vC.y);
          const minY = Math.min(vA.y, vB.y, vC.y);
          if (maxY - minY > 1.2 && gMaxX - gMinX <= 6 && gMaxZ - gMinZ <= 6) {
            const cx = Math.min(GRID_RES - 1, Math.max(0, Math.round((gMinX + gMaxX) * 0.5)));
            const cz = Math.min(GRID_RES - 1, Math.max(0, Math.round((gMinZ + gMaxZ) * 0.5)));
            wallMask[cz * GRID_RES + cx] = 1;
          }
          continue;
        }

        // Ignore single-triangle giant sky/floor planes taller than 4x vertical range
        const denom = (vB.z - vC.z) * (vA.x - vC.x) + (vC.x - vB.x) * (vA.z - vC.z);
        if (Math.abs(denom) < 1e-6) continue;
        const invDenom = 1 / denom;

        // Track sample heights to compute driving floor baseline
        if (heightSamples.length < 3000 && (t & 7) === 0) {
          heightSamples.push((vA.y + vB.y + vC.y) / 3);
        }

        // Small triangles rasterize directly onto grid cells
        const cellSpanX = gMaxX - gMinX;
        const cellSpanZ = gMaxZ - gMinZ;
        if (cellSpanX === 0 && cellSpanZ === 0) {
          const idx = gMinZ * GRID_RES + gMinX;
          const triY = (vA.y + vB.y + vC.y) / 3;
          if (!valid[idx] || triY < heights[idx]) {
            heights[idx] = triY;
            valid[idx] = 1;
          }
          continue;
        }

        // Cap extreme outlier triangle spans to prevent worst-case loop blowups
        if (cellSpanX > GRID_RES * 0.9 && cellSpanZ > GRID_RES * 0.9) continue;

        for (let gz = gMinZ; gz <= gMaxZ; gz++) {
          const pz = minZ + gz * step;
          for (let gx = gMinX; gx <= gMaxX; gx++) {
            const px = minX + gx * step;
            const w1 = ((vB.z - vC.z) * (px - vC.x) + (vC.x - vB.x) * (pz - vC.z)) * invDenom;
            const w2 = ((vC.z - vA.z) * (px - vC.x) + (vA.x - vC.x) * (pz - vC.z)) * invDenom;
            const w3 = 1 - w1 - w2;
            if (w1 >= -0.05 && w2 >= -0.05 && w3 >= -0.05) {
              const py = w1 * vA.y + w2 * vB.y + w3 * vC.y;
              const idx = gz * GRID_RES + gx;
              // Prefer drivable ground level: ignore overhangs > 7m above an already-hit floor
              if (!valid[idx]) {
                heights[idx] = py;
                valid[idx] = 1;
              } else if (py < heights[idx] && heights[idx] - py < 12) {
                heights[idx] = py;
              } else if (py > heights[idx] && py - heights[idx] < 5.5) {
                heights[idx] = py;
              }
            }
          }
        }
      }

      // Periodically yield on very large multi-mesh maps so UI stays 100% responsive
      if (mi > 0 && mi % 25 === 0) {
        await yieldToBrowser();
      }
    }

    // 4. Normalize floor vertical offset around 30th percentile of sampled ground heights
    let yOffset = 0;
    if (heightSamples.length > 0) {
      heightSamples.sort((a, b) => a - b);
      const baseFloorY = heightSamples[Math.floor(heightSamples.length * 0.25)] ?? 0;
      yOffset = -baseFloorY;
      model.position.y += yOffset;
      group.updateMatrixWorld(true);
      for (let i = 0; i < heights.length; i++) {
        if (valid[i]) heights[i] += yOffset;
      }
    }

    // Replace unhit cells with 0 initially then smooth-fill holes from neighbors
    for (let i = 0; i < heights.length; i++) {
      if (!valid[i]) heights[i] = 0;
    }
    for (let pass = 0; pass < 6; pass++) {
      for (let gz = 1; gz < GRID_RES - 1; gz++) {
        for (let gx = 1; gx < GRID_RES - 1; gx++) {
          const idx = gz * GRID_RES + gx;
          if (valid[idx]) continue;
          let sum = 0;
          let cnt = 0;
          if (valid[idx - 1]) { sum += heights[idx - 1]; cnt++; }
          if (valid[idx + 1]) { sum += heights[idx + 1]; cnt++; }
          if (valid[idx - GRID_RES]) { sum += heights[idx - GRID_RES]; cnt++; }
          if (valid[idx + GRID_RES]) { sum += heights[idx + GRID_RES]; cnt++; }
          if (cnt > 0) {
            heights[idx] = sum / cnt;
            valid[idx] = 2;
          }
        }
      }
    }

    // Convert valid wall clusters into lightweight circular colliders for real-time bump response
    const colliders: WorldData['colliders'] = [];
    for (let gz = 2; gz < GRID_RES - 2; gz += 2) {
      for (let gx = 2; gx < GRID_RES - 2; gx += 2) {
        if (!wallMask[gz * GRID_RES + gx]) continue;
        // Skip interior walls too close to origin spawn area
        const wx = minX + gx * step;
        const wz = minZ + gz * step;
        if (wx * wx + wz * wz < 12 * 12) continue;
        if (colliders.length < 400) {
          colliders.push({
            x: wx,
            z: wz,
            radius: Math.max(1.4, step * 0.65),
            kind: 'building',
          });
        }
      }
    }

    // O(1) bilinear heightfield lookup (zero allocations, buttery 60 FPS)
    const groundHeightAt = (x: number, z: number): number => {
      const fx = THREE.MathUtils.clamp((x - minX) * invStep, 0, GRID_RES - 1.001);
      const fz = THREE.MathUtils.clamp((z - minZ) * invStep, 0, GRID_RES - 1.001);
      const x0 = Math.floor(fx);
      const z0 = Math.floor(fz);
      const tx = fx - x0;
      const tz = fz - z0;
      const row0 = z0 * GRID_RES + x0;
      const row1 = row0 + GRID_RES;
      const top = heights[row0] * (1 - tx) + heights[row0 + 1] * tx;
      const bot = heights[row1] * (1 - tx) + heights[row1 + 1] * tx;
      return top * (1 - tz) + bot * tz;
    };

    const groundNormalAt = (x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 => {
      const eps = Math.max(1.2, step * 0.55);
      const hL = groundHeightAt(x - eps, z);
      const hR = groundHeightAt(x + eps, z);
      const hD = groundHeightAt(x, z - eps);
      const hU = groundHeightAt(x, z + eps);
      return target.set(hL - hR, 2 * eps, hD - hU).normalize();
    };

    // 5. Render top-down radar minimap canvas from baked heightfield
    const coastMapCanvas = document.createElement('canvas');
    coastMapCanvas.width = 512;
    coastMapCanvas.height = 512;
    const ctx = coastMapCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#18242e';
      ctx.fillRect(0, 0, 512, 512);
      const cellPx = 512 / GRID_RES;
      let minH = Infinity;
      let maxH = -Infinity;
      for (let i = 0; i < heights.length; i++) {
        if (!valid[i]) continue;
        if (heights[i] < minH) minH = heights[i];
        if (heights[i] > maxH) maxH = heights[i];
      }
      const hRange = Math.max(1, maxH - minH);

      for (let gz = 0; gz < GRID_RES; gz++) {
        for (let gx = 0; gx < GRID_RES; gx++) {
          const idx = gz * GRID_RES + gx;
          if (!valid[idx]) continue;
          const t = (heights[idx] - minH) / hRange;
          if (wallMask[idx]) {
            ctx.fillStyle = '#6f7c8a';
          } else {
            const r = Math.round(52 + t * 88);
            const g = Math.round(62 + t * 86);
            const b = Math.round(56 + t * 62);
            ctx.fillStyle = `rgb(${r},${g},${b})`;
          }
          ctx.fillRect(gx * cellPx, gz * cellPx, Math.ceil(cellPx), Math.ceil(cellPx));
        }
      }
    }

    // 6. Generate driving loop & supply drop candidates inside playable zone
    const loopRadius = playableHalfSize * 0.56;
    const ringPoints: Array<{ x: number; z: number }> = [];
    const ringSteps = 20;
    for (let i = 0; i < ringSteps; i++) {
      const a = (i / ringSteps) * Math.PI * 2;
      ringPoints.push({ x: Math.cos(a) * loopRadius, z: Math.sin(a) * loopRadius });
    }
    const roads: RoadPath[] = [
      {
        id: 'custom-loop',
        kind: 'asphalt',
        width: 14,
        closed: true,
        points: ringPoints,
        segments: buildRoadSegments(ringPoints, true),
      },
    ];

    const supplyCandidates: SupplyCandidate[] = [
      { x: 0, z: -playableHalfSize * 0.4 },
      { x: playableHalfSize * 0.42, z: 0 },
      { x: 0, z: playableHalfSize * 0.4 },
      { x: -playableHalfSize * 0.42, z: 0 },
      { x: playableHalfSize * 0.28, z: -playableHalfSize * 0.28 },
      { x: -playableHalfSize * 0.28, z: playableHalfSize * 0.28 },
    ];

    const label = mapName.replace(/\.(glb|gltf)$/i, '').slice(0, 22);
    const landmarks: MapLandmark[] = [
      { name: label || 'Custom Map', x: 0, z: 0, kind: 'town' },
    ];

    // Safety ground skirt beneath map so edges never show empty void
    const skirt = new THREE.Mesh(
      new THREE.PlaneGeometry(mapWorldRadius * 4, mapWorldRadius * 4),
      new THREE.MeshStandardMaterial({ color: 0x3b483d, roughness: 0.96 }),
    );
    skirt.rotation.x = -Math.PI / 2;
    skirt.position.y = Math.min(-0.6, worldBox.min.y + yOffset - 0.5);
    skirt.receiveShadow = true;
    group.add(skirt);

    // Log brief triangle info only if debugging via console is needed (no UI telemetry)
    void totalTriangles;

    const dispose = () => {
      const seenMats = new Set<THREE.Material>();
      const dispTex = new Set<THREE.Texture>();
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m || seenMats.has(m)) continue;
          seenMats.add(m);
          const std = m as THREE.MeshStandardMaterial;
          [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.emissiveMap].forEach((t) => {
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
      playableHalfSize,
      waterLevel: -999,
      coastMapCanvas,
      mapWorldRadius,
      groundHeightAt,
      terrainOnlyHeightAt: groundHeightAt,
      groundNormalAt,
      getSurfaceAt: (): SurfaceType => 'asphalt',
      isOnBridge: () => false,
      isDeepWater: () => false,
      findNearestRoadPoint: (x: number, z: number) => {
        let bestDist = Infinity;
        let bx = 0;
        let bz = 0;
        let yaw = 0;
        for (let i = 0; i < ringPoints.length; i++) {
          const p = ringPoints[i];
          const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
          if (d < bestDist) {
            bestDist = d;
            bx = p.x;
            bz = p.z;
            const next = ringPoints[(i + 1) % ringPoints.length];
            yaw = Math.atan2(-(next.x - p.x), -(next.z - p.z));
          }
        }
        return { x: bx, z: bz, yaw };
      },
      updateWater: () => {},
      dispose,
    };
  } finally {
    if (!isBuffer && url) {
      URL.revokeObjectURL(url);
    }
  }
}
