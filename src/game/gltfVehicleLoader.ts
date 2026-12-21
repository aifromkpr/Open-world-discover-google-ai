import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { VEHICLE_MAP, type VehicleId } from './types';
import type { ProceduralTextureSet } from './textures';
import type { VehicleRig } from './vehicles';

/**
 * Target real-world lengths matching the Battle Drive vehicle roster.
 */
export const GLB_TARGET_LENGTHS: Record<VehicleId, number> = {
  uaz: 4.9,
  buggy: 4.65,
  dacia: 5.0,
  mirado: 5.4,
};

export interface MeasuredVehicleMetrics {
  width: number;
  height: number;
  length: number;
  wheelBase: number;
  trackWidth: number;
  wheelRadiusRear: number;
  collisionRadius: number;
}

export interface LoadedGlbVehicle {
  rig: VehicleRig;
  wheelCount: number;
  modelWrapper: THREE.Group;
  flipped: boolean;
  metrics: MeasuredVehicleMetrics;
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

function isWheelCandidate(obj: THREE.Object3D): boolean {
  const n = obj.name.toLowerCase();
  return n.includes('wheel') || n.includes('tire') || n.includes('tyre');
}

function wrapInSteerPivot(wheelObj: THREE.Object3D): THREE.Group | null {
  if (!wheelObj.parent) return null;
  const pivot = new THREE.Group();
  wheelObj.parent.add(pivot);
  pivot.position.copy(wheelObj.position);
  wheelObj.position.set(0, 0, 0);
  pivot.add(wheelObj);
  return pivot;
}

/**
 * Loads a custom .glb/.gltf vehicle file (from local File, ArrayBuffer, or valid URL),
 * normalizes its scale to match targetLength, centers & grounds tires at Y = 0,
 * enables shadow casting/receiving, and automatically detects & rigs wheel meshes
 * with parent front steering pivots so Y-axis steering never breaks X-axis rolling.
 *
 * Battle Drive vehicles face -Z by default; use `flipped` to rotate 180 deg if needed.
 */
export async function loadGlbVehicleRig(
  id: VehicleId,
  source: File | ArrayBuffer | string,
  textures: ProceduralTextureSet,
  flip180 = false,
): Promise<LoadedGlbVehicle> {
  const spec = VEHICLE_MAP[id];
  const p = spec.physics;
  const targetLength = GLB_TARGET_LENGTHS[id];

  const isBuffer = source instanceof ArrayBuffer;
  const isFile = typeof source !== 'string' && !isBuffer;
  const url = isFile ? URL.createObjectURL(source) : typeof source === 'string' ? source : '';

  try {
    const gltf = isBuffer ? await loader.parseAsync(source, '') : await loader.loadAsync(url);
    const model = gltf.scene;

    // 1. Normalize scale so every downloaded model matches real-world proportions
    const rawBox = new THREE.Box3().setFromObject(model);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const maxHoriz = Math.max(rawSize.x, rawSize.z, 0.001);
    const scaleFactor = targetLength / maxHoriz;
    model.scale.setScalar(scaleFactor);

    // Ensure longest axis runs along Z (forward/back)
    if (rawSize.x > rawSize.z * 1.15) {
      model.rotation.y += Math.PI / 2;
    }

    // Center model horizontally & seat tire bottoms flush at Y = 0
    model.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = scaledBox.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -scaledBox.min.y, -center.z);

    // Master wrapper groups matching BattleDriveEngine's VehicleRig interface
    const root = new THREE.Group();
    const body = new THREE.Group();
    const modelWrapper = new THREE.Group();
    if (flip180) modelWrapper.rotation.y = Math.PI;
    modelWrapper.add(model);
    body.add(modelWrapper);
    root.add(body);

    // Ground contact shadow beneath imported vehicle
    const shadowGeo = new THREE.PlaneGeometry(p.trackWidth * 1.9, p.wheelBase * 2.05);
    shadowGeo.rotateX(-Math.PI / 2);
    const contactShadow = new THREE.Mesh(
      shadowGeo,
      new THREE.MeshBasicMaterial({
        map: textures.shadowSprite,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      }),
    );
    contactShadow.position.y = 0.04;
    root.add(contactShadow);

    // 2. Preserve PBR textures/materials, optimize unused attributes, enable shadows & detect wheels
    model.updateMatrixWorld(true);
    const foundWheels: THREE.Object3D[] = [];
    const seenSet = new Set<THREE.Object3D>();
    const seenGeoms = new Set<THREE.BufferGeometry>();
    const seenMats = new Set<THREE.Material>();

    model.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = true;

        const geo = mesh.geometry;
        if (geo && !seenGeoms.has(geo)) {
          seenGeoms.add(geo);
          if (geo.attributes.uv2) geo.deleteAttribute('uv2');
          if (geo.attributes.uv3) geo.deleteAttribute('uv3');
          if (geo.attributes.tangent) geo.deleteAttribute('tangent');
        }

        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat || seenMats.has(mat)) continue;
          seenMats.add(mat);
          const std = mat as THREE.MeshStandardMaterial;
          if (geo && !std.vertexColors && geo.attributes.color) {
            geo.deleteAttribute('color');
          }
          if (std.map) {
            std.map.colorSpace = THREE.SRGBColorSpace;
            std.map.anisotropy = 4;
          }
          if (std.emissiveMap) {
            std.emissiveMap.colorSpace = THREE.SRGBColorSpace;
          }
          if (std.normalMap) {
            std.normalMap.colorSpace = THREE.NoColorSpace;
            std.normalMap.anisotropy = 4;
          }
          if (std.roughnessMap) std.roughnessMap.colorSpace = THREE.NoColorSpace;
          if (std.metalnessMap) std.metalnessMap.colorSpace = THREE.NoColorSpace;
          if (std.aoMap) std.aoMap.colorSpace = THREE.NoColorSpace;
          std.needsUpdate = true;
        }
      }

      if (isWheelCandidate(child)) {
        // Avoid grabbing child brake calipers/rims if an ancestor is already registered as a wheel
        let ancestor = child.parent;
        let hasWheelAncestor = false;
        while (ancestor && ancestor !== model) {
          if (seenSet.has(ancestor)) {
            hasWheelAncestor = true;
            break;
          }
          ancestor = ancestor.parent;
        }
        if (!hasWheelAncestor && !seenSet.has(child)) {
          seenSet.add(child);
          foundWheels.push(child);
        }
      }
    });

    // 3. Sort detected wheels into Front (-Z) / Rear (+Z) and Left (-X) / Right (+X)
    const frontWheelPivots: THREE.Group[] = [];
    const wheelSpinners: THREE.Object3D[] = [];
    const worldPos = new THREE.Vector3();
    const wBox = new THREE.Box3();
    const wSize = new THREE.Vector3();

    root.updateMatrixWorld(true);
    const wheelEntries = foundWheels.map((wheel) => {
      wheel.getWorldPosition(worldPos);
      wBox.setFromObject(wheel);
      wBox.getSize(wSize);
      return {
        wheel,
        z: worldPos.z,
        x: worldPos.x,
        y: worldPos.y,
        radius: Math.max(0.22, Math.min(0.85, Math.max(wSize.y, wSize.z) * 0.5)),
      };
    });

    let frontZ = -p.wheelBase * 0.5;
    let rearZ = p.wheelBase * 0.5;
    let leftX = -p.trackWidth * 0.5;
    let rightX = p.trackWidth * 0.5;
    let measuredWheelRadius = p.wheelRadiusRear;

    const frontEntries = wheelEntries.filter((e) => e.z < 0);
    const rearEntries = wheelEntries.filter((e) => e.z >= 0);

    if (frontEntries.length > 0 && rearEntries.length > 0) {
      frontZ = frontEntries.reduce((s, e) => s + e.z, 0) / frontEntries.length;
      rearZ = rearEntries.reduce((s, e) => s + e.z, 0) / rearEntries.length;
    }
    const leftEntries = wheelEntries.filter((e) => e.x < 0);
    const rightEntries = wheelEntries.filter((e) => e.x >= 0);
    if (leftEntries.length > 0 && rightEntries.length > 0) {
      leftX = leftEntries.reduce((s, e) => s + e.x, 0) / leftEntries.length;
      rightX = rightEntries.reduce((s, e) => s + e.x, 0) / rightEntries.length;
    }
    if (wheelEntries.length > 0) {
      measuredWheelRadius = wheelEntries.reduce((s, e) => s + e.radius, 0) / wheelEntries.length;
    }

    for (const entry of wheelEntries) {
      // Battle Drive forward is -Z, so negative Z = front wheels
      const isFront = entry.z < 0;
      if (isFront) {
        const pivot = wrapInSteerPivot(entry.wheel);
        if (pivot) {
          frontWheelPivots.push(pivot);
        }
      }
      wheelSpinners.push(entry.wheel);
    }

    // Measure final normalized chassis dimensions for accurate collision & suspension physics
    root.updateMatrixWorld(true);
    const normBox = new THREE.Box3().setFromObject(modelWrapper);
    const normSize = normBox.getSize(new THREE.Vector3());
    const measuredLength = Math.max(2.6, normSize.z);
    const measuredWidth = Math.max(1.4, normSize.x);
    const measuredHeight = Math.max(1.0, normSize.y);

    const hasRealWheels = frontEntries.length > 0 && rearEntries.length > 0 && leftEntries.length > 0 && rightEntries.length > 0;
    const wheelBase = hasRealWheels
      ? Math.max(1.6, Math.abs(rearZ - frontZ))
      : measuredLength * 0.6;
    const trackWidth = hasRealWheels
      ? Math.max(1.1, Math.abs(rightX - leftX))
      : measuredWidth * 0.84;
    const collisionRadius = THREE.MathUtils.clamp(Math.hypot(measuredWidth * 0.5, measuredLength * 0.5) * 0.72, 1.8, 3.6);

    // Resize contact shadow to match the real normalized footprint
    contactShadow.geometry.dispose();
    const fittedShadowGeo = new THREE.PlaneGeometry(measuredWidth * 1.28, measuredLength * 1.18);
    fittedShadowGeo.rotateX(-Math.PI / 2);
    contactShadow.geometry = fittedShadowGeo;

    // Create dummy emissive materials to satisfy VehicleRig interface cleanly
    const brakeLightsMat = new THREE.MeshStandardMaterial({ color: 0xff2b2b, emissive: 0xff1c1c, emissiveIntensity: 1.8 });
    const reverseLightsMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.1 });
    const headlightMat = new THREE.MeshStandardMaterial({ color: 0xfff8e2, emissive: 0xffe4a3, emissiveIntensity: 2.4 });

    const finalRearZ = hasRealWheels ? rearZ : wheelBase * 0.5;
    const finalHalfTW = trackWidth * 0.5;
    const rig: VehicleRig = {
      root,
      body,
      frontWheelPivots,
      wheelSpinners,
      brakeLightsMat,
      reverseLightsMat,
      headlightMat,
      exhaustTips: [
        new THREE.Vector3(-measuredWidth * 0.24, Math.min(0.55, measuredHeight * 0.28), measuredLength * 0.5 + 0.08),
        new THREE.Vector3(measuredWidth * 0.24, Math.min(0.55, measuredHeight * 0.28), measuredLength * 0.5 + 0.08),
      ],
      rearWheelOffsets: [
        new THREE.Vector3(-finalHalfTW, 0.08, finalRearZ),
        new THREE.Vector3(finalHalfTW, 0.08, finalRearZ),
      ],
      contactShadow,
    };

    return {
      rig,
      wheelCount: foundWheels.length,
      modelWrapper,
      flipped: flip180,
      metrics: {
        width: measuredWidth,
        height: measuredHeight,
        length: measuredLength,
        wheelBase,
        trackWidth,
        wheelRadiusRear: measuredWheelRadius,
        collisionRadius,
      },
    };
  } finally {
    if (isFile) {
      URL.revokeObjectURL(url);
    }
  }
}
