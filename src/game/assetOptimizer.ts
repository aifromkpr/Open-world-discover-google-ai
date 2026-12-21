import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export interface GlbOptimizationStats {
  originalBytes: number;
  optimizedBytes: number;
  triangleCount: number;
  meshCount: number;
  texturesDownscaled: number;
}

export interface OptimizedGlbResult {
  buffer: ArrayBuffer;
  stats: GlbOptimizationStats;
}

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'alphaMap',
] as const;

function downscaleTexture(texture: THREE.Texture | null | undefined, maxDim: number): boolean {
  if (!texture || !texture.image) return false;
  const img = texture.image as HTMLImageElement | ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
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
    texture.image = canvas;
    texture.needsUpdate = true;
    return true;
  } catch {
    return false;
  }
}

function createLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

/**
 * Optimizes a raw .glb/.gltf buffer in-browser:
 * - Downscales oversized embedded textures (vehicles: 512px, maps: 1024px)
 * - Strips unused vertex attributes (tangent/color/uv2 when unneeded)
 * - Re-exports a compact binary .glb ready for IndexedDB caching and instant boot
 */
export async function optimizeGlbBuffer(
  rawBuffer: ArrayBuffer,
  kind: 'vehicle' | 'map',
): Promise<OptimizedGlbResult> {
  const maxTexDim = kind === 'vehicle' ? 512 : 1024;
  const originalBytes = rawBuffer.byteLength;

  const loader = createLoader();
  const gltf = await loader.parseAsync(rawBuffer, '');
  const root = gltf.scene;

  let triangleCount = 0;
  let meshCount = 0;
  let texturesDownscaled = 0;
  const seenTextures = new Set<THREE.Texture>();
  const seenGeoms = new Set<THREE.BufferGeometry>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshCount++;

    const geo = mesh.geometry;
    if (geo && !seenGeoms.has(geo)) {
      seenGeoms.add(geo);
      if (geo.index) {
        triangleCount += geo.index.count / 3;
      } else if (geo.attributes.position) {
        triangleCount += geo.attributes.position.count / 3;
      }

      // Drop extra unused UV/attribute channels to reduce memory footprint
      if (geo.attributes.uv2) geo.deleteAttribute('uv2');
      if (geo.attributes.uv3) geo.deleteAttribute('uv3');
      if (geo.attributes.tangent) geo.deleteAttribute('tangent');
    }

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const std = mat as THREE.MeshStandardMaterial;

      // Remove unused vertex colors if material doesn't read them
      if (geo && !std.vertexColors && geo.attributes.color) {
        geo.deleteAttribute('color');
      }

      for (const key of TEXTURE_KEYS) {
        const tex = std[key];
        if (tex && !seenTextures.has(tex)) {
          seenTextures.add(tex);
          if (downscaleTexture(tex, maxTexDim)) {
            texturesDownscaled++;
          }
        }
      }
    }
  });

  // Yield to keep browser UI responsive before heavy export step
  await new Promise((r) => setTimeout(r, 0));

  // Binary .glb re-export is great for vehicles & small maps,
  // but skipping it for large maps (> 6 MB) prevents main-thread freezes while
  // gltfMapLoader still downscales all embedded textures directly on load.
  const shouldReexport = kind === 'vehicle' || originalBytes <= 6 * 1024 * 1024;
  let outputBuffer = rawBuffer;
  try {
    if (shouldReexport) {
      const exporter = new GLTFExporter();
      const exported = await exporter.parseAsync(root, {
        binary: true,
        maxTextureSize: maxTexDim,
      });
      if (exported instanceof ArrayBuffer && exported.byteLength > 0 && exported.byteLength <= rawBuffer.byteLength * 1.05) {
        outputBuffer = exported;
      }
    }
  } catch {
    // Keep original buffer if a rare material extension blocks re-export
    outputBuffer = rawBuffer;
  } finally {
    // Free temporary parsing resources
    seenGeoms.forEach((g) => g.dispose());
    seenTextures.forEach((t) => t.dispose());
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => m?.dispose());
    });
  }

  return {
    buffer: outputBuffer,
    stats: {
      originalBytes,
      optimizedBytes: outputBuffer.byteLength,
      triangleCount: Math.round(triangleCount),
      meshCount,
      texturesDownscaled,
    },
  };
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function triggerGlbDownload(buffer: ArrayBuffer, fileName: string): void {
  const safeName = fileName.toLowerCase().endsWith('.glb')
    ? fileName.replace(/\.glb$/i, '.light.glb')
    : `${fileName}.light.glb`;
  const blob = new Blob([buffer], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
