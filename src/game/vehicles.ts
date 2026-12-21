import * as THREE from 'three';
import type { VehicleId } from './types';
import { VEHICLE_MAP } from './types';
import type { ProceduralTextureSet } from './textures';

export interface VehicleRig {
  root: THREE.Group; // Positioned at ground contact center (yawed toward -Z forward)
  body: THREE.Group; // Suspension-animated chassis (pitch, roll, vertical bob)
  frontWheelPivots: THREE.Group[]; // Left & right steering knuckles
  wheelSpinners: THREE.Object3D[]; // All 4 wheels for rolling rotation
  brakeLightsMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  exhaustTips: THREE.Vector3[]; // Local coords relative to root for exhaust smoke
  rearWheelOffsets: THREE.Vector3[]; // Local coords for dust & skid marks
  contactShadow: THREE.Mesh;
}

function makeMat(
  color: number,
  roughness: number,
  metalness: number,
  extras?: Partial<THREE.MeshStandardMaterialParameters>,
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    ...extras,
  });
}

function addBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  castShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addTube(
  parent: THREE.Object3D,
  a: [number, number, number],
  b: [number, number, number],
  radius: number,
  mat: THREE.Material,
): THREE.Mesh {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const geo = new THREE.CylinderGeometry(radius, radius, len, 8);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(va).add(vb).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.sub(va).normalize());
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function createWheel(
  radius: number,
  width: number,
  rimColor: number,
  knobby: boolean,
): THREE.Group {
  const g = new THREE.Group();
  const tireMat = makeMat(0x1b1c1f, 0.92, 0.05);
  const rimMat = makeMat(rimColor, 0.34, 0.78);
  const hubMat = makeMat(0x2d3138, 0.45, 0.7);

  // Outer tire cylinder oriented along X axis
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 18);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  g.add(tire);

  // Sidewall bevel ring
  const sideGeo = new THREE.TorusGeometry(radius * 0.76, radius * 0.14, 8, 18);
  sideGeo.rotateY(Math.PI / 2);
  const sL = new THREE.Mesh(sideGeo, tireMat);
  sL.position.x = -width * 0.42;
  const sR = new THREE.Mesh(sideGeo, tireMat);
  sR.position.x = width * 0.42;
  g.add(sL, sR);

  // Rim dish
  const rimGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.03, 12);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  g.add(rim);

  // 5-spoke accent bars (helps rolling speed read visually!)
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.06, radius * 0.98, radius * 0.14),
      i === 0 ? hubMat : rimMat,
    );
    spoke.rotation.x = a;
    g.add(spoke);
  }

  // Center lug cap
  const hubGeo = new THREE.CylinderGeometry(radius * 0.18, radius * 0.22, width + 0.09, 10);
  hubGeo.rotateZ(Math.PI / 2);
  g.add(new THREE.Mesh(hubGeo, hubMat));

  // Optional off-road tread lugs
  if (knobby) {
    const lugCount = 10;
    const lugMat = makeMat(0x141518, 0.96, 0.02);
    for (let i = 0; i < lugCount; i++) {
      const a = (i / lugCount) * Math.PI * 2;
      const lug = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.92, 0.06, 0.12),
        lugMat,
      );
      lug.position.set(0, Math.sin(a) * radius, Math.cos(a) * radius);
      lug.rotation.x = -a;
      g.add(lug);
    }
  }
  return g;
}

/**
 * Builds one of the 4 richly detailed PUBG-inspired vehicles:
 * Forward direction is -Z, up is +Y, bottom of tires sits flush at y = 0.
 */
export function buildVehicleModel(
  id: VehicleId,
  textures: ProceduralTextureSet,
  overrideBodyColor?: number,
): VehicleRig {
  const spec = VEHICLE_MAP[id];
  const p = spec.physics;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const primaryHex = overrideBodyColor ?? spec.bodyColor;

  const paintMat = makeMat(
    primaryHex,
    id === 'mirado' ? 0.42 : id === 'uaz' ? 0.74 : 0.48,
    id === 'mirado' ? 0.55 : id === 'uaz' ? 0.18 : 0.4,
  );
  const darkMetal = makeMat(0x202328, 0.52, 0.76);
  const frameMat = makeMat(spec.secondaryColor, 0.55, 0.55);
  const chromeMat = makeMat(0xd4d9df, 0.16, 0.92);
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x1e2c3a,
    roughness: 0.12,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: 0.78,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d6,
    emissive: 0xffe4a3,
    emissiveIntensity: 2.4,
    roughness: 0.2,
  });
  const brakeLightsMat = new THREE.MeshStandardMaterial({
    color: 0xff2b2b,
    emissive: 0xff1e1e,
    emissiveIntensity: 1.8,
    roughness: 0.25,
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xffb347,
    emissive: 0xff9f1a,
    emissiveIntensity: 1.2,
    roughness: 0.3,
  });

  // Ground contact shadow beneath vehicle
  const shadowGeo = new THREE.PlaneGeometry(p.trackWidth * 1.95, p.wheelBase * 2.1);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: textures.shadowSprite,
      transparent: true,
      depthWrite: false,
      opacity: 0.62,
    }),
  );
  contactShadow.position.y = 0.04;
  root.add(contactShadow);

  const halfWB = p.wheelBase * 0.5;
  const halfTW = p.trackWidth * 0.5;

  const frontWheelPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Object3D[] = [];
  const knobby = id === 'uaz' || id === 'buggy';
  const rimHex = id === 'mirado' ? 0x2c2838 : id === 'buggy' ? 0xc09638 : id === 'uaz' ? 0x3b4032 : 0xc6cbd0;

  const wheelConfigs: Array<{ x: number; y: number; z: number; front: boolean; r: number; w: number }> = [
    { x: -halfTW, y: p.wheelRadiusFront, z: -halfWB, front: true, r: p.wheelRadiusFront, w: id === 'buggy' ? 0.3 : 0.36 },
    { x: halfTW, y: p.wheelRadiusFront, z: -halfWB, front: true, r: p.wheelRadiusFront, w: id === 'buggy' ? 0.3 : 0.36 },
    { x: -halfTW, y: p.wheelRadiusRear, z: halfWB, front: false, r: p.wheelRadiusRear, w: id === 'buggy' ? 0.52 : id === 'mirado' ? 0.44 : 0.38 },
    { x: halfTW, y: p.wheelRadiusRear, z: halfWB, front: false, r: p.wheelRadiusRear, w: id === 'buggy' ? 0.52 : id === 'mirado' ? 0.44 : 0.38 },
  ];

  for (const wc of wheelConfigs) {
    const pivot = new THREE.Group();
    pivot.position.set(wc.x, wc.y, wc.z);
    const wheel = createWheel(wc.r, wc.w, rimHex, knobby);
    pivot.add(wheel);
    root.add(pivot);
    wheelSpinners.push(wheel);
    if (wc.front) frontWheelPivots.push(pivot);
  }

  let exhaustTips: THREE.Vector3[] = [];

  if (id === 'uaz') {
    // Olive-drab armored SUV with roll cage, rear spare tire & roof spotlights
    addBox(body, 1.88, 0.24, 4.15, 0, 0.62, 0, darkMetal); // Heavy chassis frame
    addBox(body, 1.86, 0.62, 4.05, 0, 1.0, 0, paintMat); // Lower armored tub
    // Hood slightly stepped & louvered
    addBox(body, 1.72, 0.16, 1.38, 0, 1.36, -1.25, paintMat);
    addBox(body, 0.9, 0.05, 0.65, 0, 1.45, -1.2, darkMetal);
    // Flared wheel arches
    for (const sx of [-0.95, 0.95]) {
      addBox(body, 0.22, 0.16, 1.12, sx, 1.08, -halfWB, frameMat);
      addBox(body, 0.22, 0.16, 1.12, sx, 1.08, halfWB, frameMat);
    }
    // Front bull bar + winch bumper
    addBox(body, 2.02, 0.22, 0.28, 0, 0.72, -2.14, darkMetal);
    addTube(body, [-0.62, 0.82, -2.2], [-0.52, 1.24, -2.16], 0.045, darkMetal);
    addTube(body, [0.62, 0.82, -2.2], [0.52, 1.24, -2.16], 0.045, darkMetal);
    addTube(body, [-0.54, 1.22, -2.16], [0.54, 1.22, -2.16], 0.045, darkMetal);
    // Slotted military grille
    addBox(body, 1.28, 0.42, 0.08, 0, 1.06, -2.04, frameMat);
    for (let i = -3; i <= 3; i++) {
      addBox(body, 0.05, 0.36, 0.1, i * 0.16, 1.06, -2.05, darkMetal);
    }
    // Interior cabin tub & seats
    addBox(body, 1.62, 0.45, 2.05, 0, 1.2, 0.4, darkMetal);
    addBox(body, 0.56, 0.55, 0.5, -0.45, 1.38, -0.1, makeMat(0x3a372f, 0.88, 0.05));
    addBox(body, 0.56, 0.55, 0.5, 0.45, 1.38, -0.1, makeMat(0x3a372f, 0.88, 0.05));
    // Rear cargo packs
    addBox(body, 0.65, 0.38, 0.55, -0.42, 1.48, 1.2, makeMat(0x6b6043, 0.88, 0.05));
    addBox(body, 0.58, 0.34, 0.5, 0.42, 1.46, 1.22, makeMat(0x47503a, 0.86, 0.05));
    // Angled windshield frame + glass
    const ws = new THREE.Group();
    ws.position.set(0, 1.36, -0.62);
    ws.rotation.x = -0.3;
    addBox(ws, 1.76, 0.66, 0.09, 0, 0.33, 0, paintMat);
    addBox(ws, 1.54, 0.48, 0.11, 0, 0.33, 0, glassMat, false);
    body.add(ws);
    // Exterior roll cage tubular bars
    const cMat = makeMat(0x282b27, 0.55, 0.65);
    addTube(body, [-0.82, 1.3, -0.5], [-0.8, 2.0, -0.32], 0.045, cMat);
    addTube(body, [0.82, 1.3, -0.5], [0.8, 2.0, -0.32], 0.045, cMat);
    addTube(body, [-0.82, 1.3, 0.58], [-0.8, 2.02, 0.58], 0.045, cMat);
    addTube(body, [0.82, 1.3, 0.58], [0.8, 2.02, 0.58], 0.045, cMat);
    addTube(body, [-0.82, 1.3, 1.78], [-0.8, 2.0, 1.58], 0.045, cMat);
    addTube(body, [0.82, 1.3, 1.78], [0.8, 2.0, 1.58], 0.045, cMat);
    // Upper cage rails + crossbars
    addTube(body, [-0.8, 2.0, -0.35], [-0.8, 2.0, 1.6], 0.048, cMat);
    addTube(body, [0.8, 2.0, -0.35], [0.8, 2.0, 1.6], 0.048, cMat);
    addTube(body, [-0.8, 2.0, -0.35], [0.8, 2.0, -0.35], 0.048, cMat);
    addTube(body, [-0.8, 2.02, 0.58], [0.8, 2.02, 0.58], 0.048, cMat);
    addTube(body, [-0.8, 2.0, 1.58], [0.8, 2.0, 1.58], 0.048, cMat);
    // Diagonal rear brace
    addTube(body, [-0.8, 2.0, 0.58], [-0.8, 1.35, 1.7], 0.038, cMat);
    addTube(body, [0.8, 2.0, 0.58], [0.8, 1.35, 1.7], 0.038, cMat);
    // 4 Roof spotlights
    for (const sx of [-0.52, -0.18, 0.18, 0.52]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 0.12, 12), darkMetal);
      pot.rotation.x = Math.PI / 2;
      pot.position.set(sx, 2.13, -0.34);
      body.add(pot);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.088, 12), headlightMat);
      lens.position.set(sx, 2.13, -0.405);
      lens.rotation.y = Math.PI;
      body.add(lens);
    }
    // Rear spare tire mounted on tailgate
    const spare = createWheel(0.46, 0.34, 0x3b4032, true);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0, 1.18, 2.18);
    body.add(spare);
    // Rear bumper
    addBox(body, 1.98, 0.2, 0.24, 0, 0.68, 2.06, darkMetal);
    // Headlights & turn signals
    for (const sx of [-0.72, 0.72]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 14), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 1.07, -2.04);
      body.add(hl);
      addBox(body, 0.18, 0.1, 0.06, sx, 0.88, -2.04, amberMat, false);
    }
    // Taillights
    for (const sx of [-0.76, 0.76]) {
      addBox(body, 0.26, 0.14, 0.08, sx, 1.02, 2.05, brakeLightsMat, false);
    }
    // Whip antenna
    addTube(body, [0.84, 1.32, 1.92], [0.88, 2.65, 2.06], 0.015, darkMetal);
    exhaustTips = [new THREE.Vector3(-0.62, 0.56, 2.16)];
  } else if (id === 'buggy') {
    // Yellow/tan open-frame tubular dune buggy with exposed rear engine & wide rear tires
    addBox(body, 1.32, 0.18, 3.35, 0, 0.48, 0.05, darkMetal); // Skid plate pan
    // Angled side panels
    addBox(body, 1.36, 0.28, 1.95, 0, 0.68, -0.1, paintMat);
    // Tapered nose cone
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.26, 1.15), paintMat);
    nose.position.set(0, 0.66, -1.25);
    nose.rotation.x = 0.22;
    nose.castShadow = true;
    body.add(nose);
    // Front shock towers & suspension A-arms
    for (const sx of [-1, 1]) {
      addTube(body, [sx * 0.45, 0.48, -halfWB], [sx * halfTW, 0.36, -halfWB], 0.04, darkMetal);
      addTube(body, [sx * 0.42, 0.78, -halfWB], [sx * 0.72, 0.42, -halfWB], 0.036, makeMat(0xe5a93c, 0.45, 0.5));
      addTube(body, [sx * 0.55, 0.52, halfWB], [sx * halfTW, 0.52, halfWB], 0.048, darkMetal);
    }
    // Yellow/tan tubular roll cage (iconic dune buggy silhouette)
    const cageMat = paintMat;
    addTube(body, [-0.55, 0.66, -1.55], [-0.48, 1.05, -0.68], 0.048, cageMat);
    addTube(body, [0.55, 0.66, -1.55], [0.48, 1.05, -0.68], 0.048, cageMat);
    addTube(body, [-0.48, 1.05, -0.68], [-0.52, 1.72, 0.02], 0.052, cageMat);
    addTube(body, [0.48, 1.05, -0.68], [0.52, 1.72, 0.02], 0.052, cageMat);
    addTube(body, [-0.52, 1.72, 0.02], [0.52, 1.72, 0.02], 0.052, cageMat);
    addTube(body, [-0.52, 1.72, 0.02], [-0.58, 1.68, 0.88], 0.052, cageMat);
    addTube(body, [0.52, 1.72, 0.02], [0.58, 1.68, 0.88], 0.052, cageMat);
    addTube(body, [-0.58, 1.68, 0.88], [0.58, 1.68, 0.88], 0.052, cageMat);
    // Rear engine cage braces
    addTube(body, [-0.58, 1.68, 0.88], [-0.62, 0.66, 1.85], 0.046, cageMat);
    addTube(body, [0.58, 1.68, 0.88], [0.62, 0.66, 1.85], 0.046, cageMat);
    addTube(body, [-0.62, 0.66, 1.85], [0.62, 0.66, 1.85], 0.046, darkMetal);
    addTube(body, [-0.64, 0.68, -0.65], [-0.64, 0.68, 1.15], 0.042, darkMetal);
    addTube(body, [0.64, 0.68, -0.65], [0.64, 0.68, 1.15], 0.042, darkMetal);
    // Lower side nerf bars
    addTube(body, [-0.64, 0.56, -0.6], [-0.82, 0.56, 0.6], 0.036, darkMetal);
    addTube(body, [0.64, 0.56, -0.6], [0.82, 0.56, 0.6], 0.036, darkMetal);
    // Bucket seats
    for (const sx of [-0.34, 0.34]) {
      addBox(body, 0.44, 0.14, 0.46, sx, 0.68, 0.08, makeMat(0x28292c, 0.86, 0.05));
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.66, 0.12), makeMat(0x28292c, 0.86, 0.05));
      seatBack.position.set(sx, 1.0, 0.32);
      seatBack.rotation.x = -0.22;
      body.add(seatBack);
    }
    // Exposed rear V-engine block + twin chrome exhaust pipes
    addBox(body, 0.72, 0.56, 0.85, 0, 0.86, 1.28, makeMat(0x5a6069, 0.38, 0.82));
    addBox(body, 0.84, 0.16, 0.72, 0, 1.12, 1.28, chromeMat);
    addTube(body, [-0.42, 0.96, 1.15], [-0.52, 1.16, 1.98], 0.055, chromeMat);
    addTube(body, [0.42, 0.96, 1.15], [0.52, 1.16, 1.98], 0.055, chromeMat);
    // Rear fuel cell tank
    addBox(body, 0.76, 0.28, 0.32, 0, 1.32, 0.84, makeMat(0x3a3f44, 0.6, 0.4));
    // Roof LED bar + nose headlights
    addBox(body, 0.92, 0.1, 0.12, 0, 1.79, -0.02, darkMetal);
    addBox(body, 0.82, 0.06, 0.05, 0, 1.79, -0.08, headlightMat, false);
    for (const sx of [-0.34, 0.34]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 0.74, -1.78);
      body.add(hl);
    }
    // Rear brake bar lights
    for (const sx of [-0.48, 0.48]) {
      addBox(body, 0.26, 0.1, 0.08, sx, 0.92, 1.86, brakeLightsMat, false);
    }
    exhaustTips = [new THREE.Vector3(-0.52, 1.16, 2.02), new THREE.Vector3(0.52, 1.16, 2.02)];
  } else if (id === 'dacia') {
    // Weathered classic blue 4-door sedan (Dacia 1300)
    addBox(body, 1.74, 0.56, 4.22, 0, 0.72, 0, paintMat); // Lower classic body
    addBox(body, 1.66, 0.1, 4.18, 0, 0.44, 0, darkMetal); // Undercarriage sill
    // Sculpted roof cabin greenhouse
    addBox(body, 1.54, 0.54, 1.98, 0, 1.24, 0.16, paintMat);
    // Windshield & rear glass
    const ws = addBox(body, 1.44, 0.48, 0.08, 0, 1.22, -0.84, glassMat, false);
    ws.rotation.x = -0.34;
    const rw = addBox(body, 1.42, 0.46, 0.08, 0, 1.22, 1.14, glassMat, false);
    rw.rotation.x = 0.34;
    // Side windows
    addBox(body, 1.57, 0.38, 1.58, 0, 1.24, 0.15, glassMat, false);
    // B-pillars
    addBox(body, 1.59, 0.44, 0.08, 0, 1.24, 0.1, paintMat);
    // Chrome beltline trim & bumpers
    addBox(body, 1.78, 0.045, 4.16, 0, 0.96, 0, chromeMat);
    addBox(body, 1.84, 0.14, 0.22, 0, 0.56, -2.14, chromeMat);
    addBox(body, 1.84, 0.14, 0.22, 0, 0.56, 2.14, chromeMat);
    // Hood crease & dark grille
    addBox(body, 1.52, 0.06, 1.18, 0, 1.01, -1.36, paintMat);
    addBox(body, 1.18, 0.26, 0.08, 0, 0.78, -2.1, darkMetal);
    addBox(body, 0.22, 0.12, 0.1, 0, 0.78, -2.11, chromeMat);
    // Classic side mirrors
    for (const sx of [-0.94, 0.94]) {
      addBox(body, 0.14, 0.1, 0.08, sx, 1.06, -0.68, chromeMat);
    }
    // Dual classic round headlights
    for (const sx of [-0.66, 0.66]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 0.78, -2.12);
      body.add(hl);
      addBox(body, 0.14, 0.08, 0.06, sx, 0.65, -2.12, amberMat, false);
    }
    // Classic rectangular taillights
    for (const sx of [-0.62, 0.62]) {
      addBox(body, 0.34, 0.15, 0.08, sx, 0.78, 2.12, brakeLightsMat, false);
    }
    // Rear license plate
    addBox(body, 0.44, 0.14, 0.06, 0, 0.74, 2.12, makeMat(0xe5e0cf, 0.65, 0.1));
    // Roof rack bars (rugged utility look)
    addTube(body, [-0.66, 1.56, -0.2], [0.66, 1.56, -0.2], 0.025, chromeMat);
    addTube(body, [-0.66, 1.56, 0.6], [0.66, 1.56, 0.6], 0.025, chromeMat);
    exhaustTips = [new THREE.Vector3(-0.56, 0.4, 2.18)];
  } else {
    // MIRADO: Matte black classic muscle car with deep purple accent stripes & shaker hood
    const purpleMat = makeMat(spec.secondaryColor, 0.32, 0.68);
    addBox(body, 1.94, 0.52, 4.55, 0, 0.66, 0, paintMat); // Wide low muscle body
    addBox(body, 1.88, 0.12, 4.48, 0, 0.38, 0, darkMetal);
    // Twin purple racing stripes down hood, roof & trunk
    for (const sx of [-0.22, 0.22]) {
      addBox(body, 0.18, 0.03, 4.56, sx, 0.93, 0, purpleMat);
      addBox(body, 0.18, 0.03, 1.88, sx, 1.36, 0.28, purpleMat);
    }
    // Raised hood scoop / supercharger blower intake
    addBox(body, 0.72, 0.15, 1.25, 0, 0.98, -1.25, paintMat);
    addBox(body, 0.48, 0.1, 0.32, 0, 1.07, -1.22, chromeMat);
    addBox(body, 0.42, 0.08, 0.08, 0, 1.07, -1.39, makeMat(0x8b5cf6, 0.3, 0.5, { emissive: 0x6d28d9, emissiveIntensity: 1.4 }), false);
    // Fastback roofline
    addBox(body, 1.66, 0.44, 1.72, 0, 1.13, 0.25, paintMat);
    const ws = addBox(body, 1.56, 0.44, 0.08, 0, 1.1, -0.68, glassMat, false);
    ws.rotation.x = -0.52;
    const fb = addBox(body, 1.6, 0.08, 1.15, 0, 1.12, 1.46, paintMat);
    fb.rotation.x = 0.38;
    const rw = addBox(body, 1.44, 0.06, 0.88, 0, 1.17, 1.32, glassMat, false);
    rw.rotation.x = 0.38;
    // Side windows
    addBox(body, 1.68, 0.32, 1.35, 0, 1.14, 0.28, glassMat, false);
    // Side skirts with purple accent pinstripe
    for (const sx of [-0.98, 0.98]) {
      addBox(body, 0.06, 0.07, 2.35, sx, 0.42, 0, purpleMat, false);
    }
    // Wide rear fenders & aggressive lip spoiler
    addBox(body, 2.02, 0.22, 1.25, 0, 0.78, 1.45, paintMat);
    addBox(body, 1.88, 0.08, 0.26, 0, 1.04, 2.18, darkMetal);
    addBox(body, 1.88, 0.04, 0.08, 0, 1.08, 2.28, purpleMat);
    addBox(body, 0.08, 0.16, 0.2, -0.78, 0.94, 2.12, darkMetal);
    addBox(body, 0.08, 0.16, 0.2, 0.78, 0.94, 2.12, darkMetal);
    // Aggressive front grille & splitter
    addBox(body, 1.98, 0.08, 0.26, 0, 0.36, -2.32, darkMetal);
    addBox(body, 1.54, 0.26, 0.1, 0, 0.66, -2.26, darkMetal);
    // Quad headlights
    for (const sx of [-0.74, -0.54, 0.54, 0.74]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.08, 12), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 0.68, -2.28);
      body.add(hl);
    }
    // Full-width muscle taillight bar
    addBox(body, 1.72, 0.12, 0.08, 0, 0.74, 2.28, darkMetal);
    for (const sx of [-0.62, -0.34, 0.34, 0.62]) {
      addBox(body, 0.22, 0.09, 0.09, sx, 0.74, 2.29, brakeLightsMat, false);
    }
    // Dual chrome exhaust tips
    addTube(body, [-0.52, 0.38, 2.02], [-0.52, 0.38, 2.38], 0.055, chromeMat);
    addTube(body, [0.52, 0.38, 2.02], [0.52, 0.38, 2.38], 0.055, chromeMat);
    exhaustTips = [new THREE.Vector3(-0.52, 0.38, 2.42), new THREE.Vector3(0.52, 0.38, 2.42)];
  }

  const rearWheelOffsets = [
    new THREE.Vector3(-halfTW, 0.08, halfWB),
    new THREE.Vector3(halfTW, 0.08, halfWB),
  ];

  return {
    root,
    body,
    frontWheelPivots,
    wheelSpinners,
    brakeLightsMat,
    headlightMat,
    exhaustTips,
    rearWheelOffsets,
    contactShadow,
  };
}

/**
 * Procedural C-130 style tactical cargo plane with 4 spinning propellers.
 */
export function buildCargoPlane(): { group: THREE.Group; propellers: THREE.Object3D[] } {
  const group = new THREE.Group();
  const hullMat = makeMat(0x505951, 0.62, 0.45);
  const wingMat = makeMat(0x3f4740, 0.68, 0.42);
  const darkMat = makeMat(0x232724, 0.6, 0.6);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff2d20,
    emissiveIntensity: 3.5,
  });

  // Fuselage (forward along -Z)
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.3, 22, 12), hullMat);
  fuse.rotation.x = Math.PI / 2;
  group.add(fuse);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(2.1, 12, 10), hullMat);
  nose.scale.set(1, 0.9, 1.5);
  nose.position.z = -11;
  group.add(nose);
  const tailCone = new THREE.Mesh(new THREE.ConeGeometry(2.1, 8, 12), hullMat);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.z = 14.5;
  group.add(tailCone);

  // Main high wing
  addBox(group, 34, 0.7, 4.6, 0, 1.9, -1.2, wingMat, false);
  // Horizontal & vertical tail stabilizers
  addBox(group, 12.5, 0.45, 2.8, 0, 2.2, 14.8, wingMat, false);
  addBox(group, 0.55, 7.2, 3.8, 0, 5.2, 15.2, wingMat, false);

  // Flashing/glowing nav beacons on wingtips & tail
  const leftNav = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), beaconMat);
  leftNav.position.set(-17, 2.0, -1.2);
  group.add(leftNav);
  const rightNav = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), beaconMat);
  rightNav.position.set(17, 2.0, -1.2);
  group.add(rightNav);

  // 4 turboprop engines + spinning props
  const propellers: THREE.Object3D[] = [];
  for (const ex of [-11.5, -5.8, 5.8, 11.5]) {
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.62, 3.4, 10), darkMat);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(ex, 1.45, -3.2);
    group.add(nacelle);
    const prop = new THREE.Group();
    prop.position.set(ex, 1.45, -5.05);
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.6, 0.08), darkMat);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.28, 0.08), darkMat);
    prop.add(b1, b2);
    group.add(prop);
    propellers.push(prop);
  }

  return { group, propellers };
}

/**
 * Supply drop crate with parachute canopy and tall glowing flare ring.
 */
export function buildSupplyDrop(textures: ProceduralTextureSet): {
  group: THREE.Group;
  chuteGroup: THREE.Group;
  zoneRing: THREE.Mesh;
  flareLight: THREE.PointLight;
  beaconBeam: THREE.Mesh;
} {
  const group = new THREE.Group();

  // Crate sitting bottom-center at y = 0
  const crateMat = new THREE.MeshStandardMaterial({
    map: textures.crateMap,
    roughness: 0.52,
    metalness: 0.35,
  });
  const crate = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.85, 2.3), crateMat);
  crate.position.y = 0.925;
  crate.castShadow = true;
  crate.receiveShadow = true;
  group.add(crate);

  // Glowing red flare canister beside crate
  const flareMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff2211,
    emissiveIntensity: 3.6,
    roughness: 0.2,
  });
  const flare = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.55, 8), flareMat);
  flare.position.set(1.35, 0.28, 0.8);
  group.add(flare);

  // Tall semi-transparent crimson beacon column visible across open world
  const beamGeo = new THREE.CylinderGeometry(0.65, 2.2, 72, 12, 1, true);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xff3b30,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const beaconBeam = new THREE.Mesh(beamGeo, beamMat);
  beaconBeam.position.y = 36;
  group.add(beaconBeam);

  // Ground pickup zone ring (11m radius)
  const ringGeo = new THREE.RingGeometry(8.8, 10.6, 40);
  ringGeo.rotateX(-Math.PI / 2);
  const zoneRing = new THREE.Mesh(
    ringGeo,
    new THREE.MeshBasicMaterial({
      color: 0xff453a,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  zoneRing.position.y = 0.22;
  group.add(zoneRing);

  const flareLight = new THREE.PointLight(0xff4030, 8, 28, 1.5);
  flareLight.position.set(1.2, 2.2, 0.8);
  group.add(flareLight);

  // Curved parachute canopy + suspension cords
  const chuteGroup = new THREE.Group();
  chuteGroup.position.y = 1.9;
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0xd94336,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(5.6, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.45),
    canopyMat,
  );
  canopy.position.y = 5.6;
  chuteGroup.add(canopy);
  const cordMat = new THREE.LineBasicMaterial({ color: 0xe6e0d2 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pts = [
      new THREE.Vector3(Math.cos(a) * 0.9, 0, Math.sin(a) * 0.9),
      new THREE.Vector3(Math.cos(a) * 5.2, 6.4, Math.sin(a) * 5.2),
    ];
    chuteGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cordMat));
  }
  group.add(chuteGroup);

  return { group, chuteGroup, zoneRing, flareLight, beaconBeam };
}
