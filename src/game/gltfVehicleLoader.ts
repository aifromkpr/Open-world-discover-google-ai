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
  buggy: 4.4,
  dacia: 5.0,
  mirado: 5.4,
};

export interface LoadedGlbVehicle {
  rig: VehicleRig;
  wheelCount: number;
  modelWrapper: THREE.Group;
  flipped: boolean;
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

    // 2. Enable shadows & detect wheel meshes/groups by common Sketchfab/Blender names
    model.updateMatrixWorld(true);
    const foundWheels: THREE.Object3D[] = [];
    const seenSet = new Set<THREE.Object3D>();

    model.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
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

    root.updateMatrixWorld(true);
    const wheelEntries = foundWheels.map((wheel) => {
      wheel.getWorldPosition(worldPos);
      return { wheel, z: worldPos.z, x: worldPos.x };
    });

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

    // Create dummy emissive materials to satisfy VehicleRig interface cleanly
    const brakeLightsMat = new THREE.MeshStandardMaterial({ color: 0xff2b2b, emissive: 0xff1c1c, emissiveIntensity: 1.8 });
    const reverseLightsMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.1 });
    const headlightMat = new THREE.MeshStandardMaterial({ color: 0xfff8e2, emissive: 0xffe4a3, emissiveIntensity: 2.4 });

    const halfWB = p.wheelBase * 0.5;
    const halfTW = p.trackWidth * 0.5;
    const rig: VehicleRig = {
      root,
      body,
      frontWheelPivots,
      wheelSpinners,
      brakeLightsMat,
      reverseLightsMat,
      headlightMat,
      exhaustTips: [new THREE.Vector3(-0.55, 0.45, halfWB + 0.65), new THREE.Vector3(0.55, 0.45, halfWB + 0.65)],
      rearWheelOffsets: [new THREE.Vector3(-halfTW, 0.08, halfWB), new THREE.Vector3(halfTW, 0.08, halfWB)],
      contactShadow,
    };

    return {
      rig,
      wheelCount: foundWheels.length,
      modelWrapper,
      flipped: flip180,
    };
  } finally {
    if (isFile) {
      URL.revokeObjectURL(url);
    }
  }
}
