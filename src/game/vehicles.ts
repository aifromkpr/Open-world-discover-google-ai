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
  reverseLightsMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  exhaustTips: THREE.Vector3[]; // Local coords relative to root for exhaust smoke
  rearWheelOffsets: THREE.Vector3[]; // Local coords for dust & skid marks
  steeringWheel?: THREE.Object3D;
  contactShadow: THREE.Mesh;
}

function makePaintMat(color: number, roughness: number, metalness: number, clearcoat = 0.55): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness: 0.22,
  });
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
  radialSegments = 10,
): THREE.Mesh {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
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
  const tireMat = makeMat(0x18191d, 0.92, 0.05);
  const rimMat = makeMat(rimColor, 0.28, 0.84);
  const brakeDiscMat = makeMat(0x5d646d, 0.36, 0.88);
  const caliperMat = makeMat(0xc93b2e, 0.4, 0.5);
  const hubMat = makeMat(0x282c33, 0.42, 0.78);

  // Outer tire cylinder oriented along X axis
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 22);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  g.add(tire);

  // Rounded sidewall torus rings for fuller profile
  const sideGeo = new THREE.TorusGeometry(radius * 0.76, radius * 0.16, 10, 22);
  sideGeo.rotateY(Math.PI / 2);
  const sL = new THREE.Mesh(sideGeo, tireMat);
  sL.position.x = -width * 0.39;
  const sR = new THREE.Mesh(sideGeo, tireMat);
  sR.position.x = width * 0.39;
  g.add(sL, sR);

  // Inner brake disc & red caliper visible behind spokes
  const discGeo = new THREE.CylinderGeometry(radius * 0.42, radius * 0.42, width * 0.35, 14);
  discGeo.rotateZ(Math.PI / 2);
  g.add(new THREE.Mesh(discGeo, brakeDiscMat));
  const caliper = new THREE.Mesh(new THREE.BoxGeometry(width * 0.5, radius * 0.24, radius * 0.22), caliperMat);
  caliper.position.set(0, radius * 0.34, 0);
  g.add(caliper);

  // Deep alloy rim lip rings
  const lipGeo = new THREE.TorusGeometry(radius * 0.56, radius * 0.055, 8, 20);
  lipGeo.rotateY(Math.PI / 2);
  const lipL = new THREE.Mesh(lipGeo, rimMat);
  lipL.position.x = -width * 0.49;
  const lipR = new THREE.Mesh(lipGeo, rimMat);
  lipR.position.x = width * 0.49;
  g.add(lipL, lipR);

  // 6-spoke recessed rim bars for strong rolling motion read
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.04, radius * 1.0, radius * 0.12),
      rimMat,
    );
    spoke.rotation.x = a;
    g.add(spoke);
  }

  // Center lug cap
  const hubGeo = new THREE.CylinderGeometry(radius * 0.19, radius * 0.22, width + 0.09, 12);
  hubGeo.rotateZ(Math.PI / 2);
  g.add(new THREE.Mesh(hubGeo, hubMat));

  // Aggressive off-road tread lugs
  if (knobby) {
    const lugCount = 14;
    const lugMat = makeMat(0x131417, 0.96, 0.02);
    for (let i = 0; i < lugCount; i++) {
      const a = (i / lugCount) * Math.PI * 2;
      const lug = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.94, 0.065, 0.12),
        lugMat,
      );
      lug.position.set(0, Math.sin(a) * radius, Math.cos(a) * radius);
      lug.rotation.x = -a;
      g.add(lug);
    }
  }
  return g;
}

function addSuspensionCoil(
  parent: THREE.Object3D,
  x: number,
  yBottom: number,
  yTop: number,
  z: number,
  color: number,
): void {
  const springMat = makeMat(color, 0.35, 0.65);
  const rodMat = makeMat(0xb8c0c8, 0.18, 0.92);
  addTube(parent, [x, yBottom, z], [x, yTop, z], 0.032, rodMat, 8);
  const coils = 4;
  for (let i = 0; i < coils; i++) {
    const y = yBottom + ((i + 0.6) / (coils + 0.4)) * (yTop - yBottom);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.02, 6, 12), springMat);
    ring.rotation.x = Math.PI / 2 + 0.15;
    ring.position.set(x, y, z);
    parent.add(ring);
  }
}

/**
 * Builds high-detail composite 3D vehicles (~20-35 parts each, ~15% larger hero presence
 * on wide roads, metallic clearcoat paints, interiors, steering wheels, visible suspension,
 * brake/reverse lights, and detailed alloy wheels). Forward = -Z, bottom = y=0.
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
  const paintMat = makePaintMat(
    primaryHex,
    id === 'mirado' ? 0.34 : id === 'uaz' ? 0.68 : 0.38,
    id === 'mirado' ? 0.62 : id === 'uaz' ? 0.22 : 0.46,
    id === 'uaz' ? 0.22 : 0.85,
  );
  const darkMetal = makeMat(0x1f2228, 0.5, 0.78);
  const mattePlastic = makeMat(0x282b31, 0.86, 0.08);
  const frameMat = makeMat(spec.secondaryColor, 0.48, 0.58);
  const chromeMat = makeMat(0xdce2e8, 0.14, 0.94);
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x162433,
    roughness: 0.08,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 0.74,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e2,
    emissive: 0xffe4a3,
    emissiveIntensity: 2.6,
    roughness: 0.18,
  });
  const brakeLightsMat = new THREE.MeshStandardMaterial({
    color: 0xff2b2b,
    emissive: 0xff1c1c,
    emissiveIntensity: 1.8,
    roughness: 0.22,
  });
  const reverseLightsMat = new THREE.MeshStandardMaterial({
    color: 0xeef2f6,
    emissive: 0xffffff,
    emissiveIntensity: 0.1,
    roughness: 0.25,
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xffb347,
    emissive: 0xff9f1a,
    emissiveIntensity: 1.3,
    roughness: 0.28,
  });

  // Ground contact shadow beneath vehicle
  const shadowGeo = new THREE.PlaneGeometry(p.trackWidth * 1.9, p.wheelBase * 2.05);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: textures.shadowSprite,
      transparent: true,
      depthWrite: false,
      opacity: 0.68,
    }),
  );
  contactShadow.position.y = 0.04;
  root.add(contactShadow);

  const halfWB = p.wheelBase * 0.5;
  const halfTW = p.trackWidth * 0.5;

  const frontWheelPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Object3D[] = [];
  const knobby = id === 'uaz' || id === 'buggy';
  const rimHex = id === 'mirado' ? 0x3b354a : id === 'buggy' ? 0xc79b38 : id === 'uaz' ? 0x424737 : 0xcbd1d8;

  const wheelConfigs: Array<{ x: number; y: number; z: number; front: boolean; r: number; w: number }> = [
    { x: -halfTW, y: p.wheelRadiusFront, z: -halfWB, front: true, r: p.wheelRadiusFront, w: id === 'buggy' ? 0.36 : 0.42 },
    { x: halfTW, y: p.wheelRadiusFront, z: -halfWB, front: true, r: p.wheelRadiusFront, w: id === 'buggy' ? 0.36 : 0.42 },
    { x: -halfTW, y: p.wheelRadiusRear, z: halfWB, front: false, r: p.wheelRadiusRear, w: id === 'buggy' ? 0.62 : id === 'mirado' ? 0.52 : 0.44 },
    { x: halfTW, y: p.wheelRadiusRear, z: halfWB, front: false, r: p.wheelRadiusRear, w: id === 'buggy' ? 0.62 : id === 'mirado' ? 0.52 : 0.44 },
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
  let steeringWheel: THREE.Object3D | undefined;

  if (id === 'uaz') {
    const s = 1.14;
    const grp = new THREE.Group();
    grp.scale.setScalar(s);
    body.add(grp);

    // Armored chassis frame + skid plate
    addBox(grp, 1.9, 0.24, 4.18, 0, 0.62, 0, darkMetal);
    addBox(grp, 1.2, 0.14, 0.72, 0, 0.52, -1.85, mattePlastic);
    addBox(grp, 1.88, 0.62, 4.08, 0, 1.0, 0, paintMat);

    // Sculpted side door seams & heavy hinges
    for (const sx of [-0.955, 0.955]) {
      addBox(grp, 0.03, 0.48, 0.96, sx, 1.02, -0.1, frameMat);
      addBox(grp, 0.03, 0.48, 0.85, sx, 1.02, 0.94, frameMat);
      // Heavy steel mudflaps behind rear wheels
      addBox(grp, 0.36, 0.34, 0.05, sx * 0.96, 0.44, 1.84, mattePlastic);
      // Wide bolted wheel arch flares
      addBox(grp, 0.24, 0.16, 1.18, sx * 1.02, 1.08, -1.35, mattePlastic);
      addBox(grp, 0.24, 0.16, 1.18, sx * 1.02, 1.08, 1.35, mattePlastic);
      // Side running boards
      addBox(grp, 0.24, 0.08, 1.72, sx * 1.06, 0.56, 0.02, darkMetal);
    }

    // Stepped armored hood + louver vents + tie-down latches
    addBox(grp, 1.74, 0.18, 1.4, 0, 1.36, -1.24, paintMat);
    addBox(grp, 0.95, 0.06, 0.68, 0, 1.46, -1.18, darkMetal);
    addBox(grp, 0.12, 0.06, 0.12, -0.68, 1.43, -1.82, chromeMat);
    addBox(grp, 0.12, 0.06, 0.12, 0.68, 1.43, -1.82, chromeMat);

    // Front bull bar, winch drum & red tow hooks
    addBox(grp, 2.06, 0.24, 0.3, 0, 0.72, -2.16, darkMetal);
    addBox(grp, 0.54, 0.2, 0.22, 0, 0.85, -2.14, mattePlastic);
    addTube(grp, [-0.64, 0.82, -2.22], [-0.54, 1.28, -2.18], 0.05, darkMetal);
    addTube(grp, [0.64, 0.82, -2.22], [0.54, 1.28, -2.18], 0.05, darkMetal);
    addTube(grp, [-0.56, 1.26, -2.18], [0.56, 1.26, -2.18], 0.05, darkMetal);
    const towMat = makeMat(0xc93b2e, 0.4, 0.6);
    addBox(grp, 0.12, 0.12, 0.14, -0.58, 0.68, -2.32, towMat);
    addBox(grp, 0.12, 0.12, 0.14, 0.58, 0.68, -2.32, towMat);

    // Visible front & rear coil suspension shocks
    addSuspensionCoil(grp, -0.78, 0.48, 0.96, -1.35, 0xe59a38);
    addSuspensionCoil(grp, 0.78, 0.48, 0.96, -1.35, 0xe59a38);
    addSuspensionCoil(grp, -0.78, 0.48, 0.96, 1.35, 0xe59a38);
    addSuspensionCoil(grp, 0.78, 0.48, 0.96, 1.35, 0xe59a38);

    // Slotted military grille
    addBox(grp, 1.28, 0.44, 0.08, 0, 1.06, -2.05, frameMat);
    for (let i = -3; i <= 3; i++) {
      addBox(grp, 0.055, 0.36, 0.11, i * 0.16, 1.06, -2.06, darkMetal);
    }

    // Detailed cabin interior, seats, dashboard & steering wheel
    addBox(grp, 1.64, 0.45, 2.08, 0, 1.2, 0.4, mattePlastic);
    addBox(grp, 1.56, 0.3, 0.38, 0, 1.38, -0.58, mattePlastic);
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.032, 8, 16), darkMetal);
    sw.position.set(-0.42, 1.48, -0.4);
    sw.rotation.x = 0.55;
    grp.add(sw);
    steeringWheel = sw;
    addBox(grp, 0.56, 0.58, 0.5, -0.45, 1.4, -0.08, makeMat(0x3a372f, 0.88, 0.05));
    addBox(grp, 0.56, 0.58, 0.5, 0.45, 1.4, -0.08, makeMat(0x3a372f, 0.88, 0.05));

    // Rear cargo gear + red jerry can
    addBox(grp, 0.65, 0.4, 0.58, -0.42, 1.5, 1.22, makeMat(0x6b6043, 0.88, 0.05));
    addBox(grp, 0.58, 0.36, 0.5, 0.42, 1.48, 1.24, makeMat(0x47503a, 0.86, 0.05));
    addBox(grp, 0.24, 0.44, 0.36, -0.92, 1.2, 1.88, towMat); // side-mounted fuel jerry can

    // Windshield frame + wipers + glass
    const ws = new THREE.Group();
    ws.position.set(0, 1.36, -0.62);
    ws.rotation.x = -0.3;
    addBox(ws, 1.78, 0.68, 0.09, 0, 0.34, 0, paintMat);
    addBox(ws, 1.56, 0.5, 0.11, 0, 0.34, 0, glassMat, false);
    addBox(ws, 0.42, 0.03, 0.13, -0.3, 0.16, 0, darkMetal);
    addBox(ws, 0.42, 0.03, 0.13, 0.28, 0.16, 0, darkMetal);
    grp.add(ws);

    // Exterior heavy roll cage + roof cargo rack
    const cMat = makeMat(0x262925, 0.52, 0.68);
    addTube(grp, [-0.84, 1.3, -0.5], [-0.82, 2.02, -0.32], 0.048, cMat);
    addTube(grp, [0.84, 1.3, -0.5], [0.82, 2.02, -0.32], 0.048, cMat);
    addTube(grp, [-0.84, 1.3, 0.58], [-0.82, 2.04, 0.58], 0.048, cMat);
    addTube(grp, [0.84, 1.3, 0.58], [0.82, 2.04, 0.58], 0.048, cMat);
    addTube(grp, [-0.84, 1.3, 1.8], [-0.82, 2.02, 1.6], 0.048, cMat);
    addTube(grp, [0.84, 1.3, 1.8], [0.82, 2.02, 1.6], 0.048, cMat);
    addTube(grp, [-0.82, 2.02, -0.35], [-0.82, 2.02, 1.62], 0.05, cMat);
    addTube(grp, [0.82, 2.02, -0.35], [0.82, 2.02, 1.62], 0.05, cMat);
    addTube(grp, [-0.82, 2.02, -0.35], [0.82, 2.02, -0.35], 0.05, cMat);
    addTube(grp, [-0.82, 2.04, 0.58], [0.82, 2.04, 0.58], 0.05, cMat);
    addTube(grp, [-0.82, 2.02, 1.62], [0.82, 2.02, 1.62], 0.05, cMat);
    addTube(grp, [-0.82, 2.02, 0.58], [-0.82, 1.36, 1.72], 0.04, cMat);
    addTube(grp, [0.82, 2.02, 0.58], [0.82, 1.36, 1.72], 0.04, cMat);

    // 4 Roof spotlights
    for (const sx of [-0.54, -0.18, 0.18, 0.54]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.095, 0.14, 14), darkMetal);
      pot.rotation.x = Math.PI / 2;
      pot.position.set(sx, 2.16, -0.34);
      grp.add(pot);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.096, 14), headlightMat);
      lens.position.set(sx, 2.16, -0.415);
      lens.rotation.y = Math.PI;
      grp.add(lens);
    }

    // Rear full-size spare tire
    const spare = createWheel(0.47, 0.36, 0x424737, true);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0, 1.2, 2.2);
    grp.add(spare);
    addBox(grp, 2.02, 0.22, 0.24, 0, 0.68, 2.08, darkMetal);

    // Headlights, turn signals, taillights & reverse lights
    for (const sx of [-0.74, 0.74]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 16), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 1.08, -2.06);
      grp.add(hl);
      addBox(grp, 0.2, 0.1, 0.06, sx, 0.88, -2.06, amberMat, false);
      addBox(grp, 0.28, 0.15, 0.08, sx, 1.04, 2.06, brakeLightsMat, false);
      addBox(grp, 0.14, 0.1, 0.08, sx * 0.74, 0.86, 2.06, reverseLightsMat, false);
    }
    // Whip antenna
    addTube(grp, [0.86, 1.32, 1.94], [0.92, 2.75, 2.1], 0.016, darkMetal);
    exhaustTips = [new THREE.Vector3(-0.7, 0.62, 2.45)];
  } else if (id === 'buggy') {
    const s = 1.15;
    const grp = new THREE.Group();
    grp.scale.setScalar(s);
    body.add(grp);

    addBox(grp, 1.38, 0.2, 3.45, 0, 0.48, 0.05, darkMetal);
    addBox(grp, 1.4, 0.28, 2.0, 0, 0.68, -0.1, paintMat);

    // Sculpted tapered nose & aluminum front skid plate
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.26, 1.2), paintMat);
    nose.position.set(0, 0.66, -1.28);
    nose.rotation.x = 0.22;
    nose.castShadow = true;
    grp.add(nose);
    const skid = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.06, 0.72), chromeMat);
    skid.position.set(0, 0.5, -1.68);
    skid.rotation.x = 0.52;
    grp.add(skid);

    // Visible heavy-duty A-arms & long-travel coilover shocks!
    for (const sx of [-1, 1]) {
      addTube(grp, [sx * 0.48, 0.48, -1.28], [sx * 0.98, 0.36, -1.28], 0.044, darkMetal);
      addTube(grp, [sx * 0.48, 0.62, -1.28], [sx * 0.94, 0.42, -1.28], 0.036, darkMetal);
      addSuspensionCoil(grp, sx * 0.72, 0.42, 0.92, -1.28, 0x38bdf8);
      addTube(grp, [sx * 0.56, 0.52, 1.28], [sx * 0.98, 0.52, 1.28], 0.052, darkMetal);
      addSuspensionCoil(grp, sx * 0.74, 0.54, 1.15, 1.28, 0x38bdf8);
    }

    // Thick tubular yellow/tan roll cage
    const cageMat = paintMat;
    addTube(grp, [-0.56, 0.66, -1.58], [-0.48, 1.06, -0.68], 0.052, cageMat);
    addTube(grp, [0.56, 0.66, -1.58], [0.48, 1.06, -0.68], 0.052, cageMat);
    addTube(grp, [-0.48, 1.06, -0.68], [-0.52, 1.74, 0.02], 0.056, cageMat);
    addTube(grp, [0.48, 1.06, -0.68], [0.52, 1.74, 0.02], 0.056, cageMat);
    addTube(grp, [-0.52, 1.74, 0.02], [0.52, 1.74, 0.02], 0.056, cageMat);
    addTube(grp, [-0.52, 1.74, 0.02], [-0.58, 1.7, 0.9], 0.056, cageMat);
    addTube(grp, [0.52, 1.74, 0.02], [0.58, 1.7, 0.9], 0.056, cageMat);
    addTube(grp, [-0.58, 1.7, 0.9], [0.58, 1.7, 0.9], 0.056, cageMat);
    addTube(grp, [-0.58, 1.7, 0.9], [-0.62, 0.66, 1.9], 0.05, cageMat);
    addTube(grp, [0.58, 1.7, 0.9], [0.62, 0.66, 1.9], 0.05, cageMat);
    addTube(grp, [-0.62, 0.66, 1.9], [0.62, 0.66, 1.9], 0.05, darkMetal);
    addTube(grp, [-0.65, 0.68, -0.65], [-0.65, 0.68, 1.18], 0.045, darkMetal);
    addTube(grp, [0.65, 0.68, -0.65], [0.65, 0.68, 1.18], 0.045, darkMetal);
    addTube(grp, [-0.66, 0.56, -0.6], [-0.84, 0.56, 0.6], 0.04, darkMetal);
    addTube(grp, [0.66, 0.56, -0.6], [0.84, 0.56, 0.6], 0.04, darkMetal);
    // Roof panel sunshield
    addBox(grp, 1.08, 0.05, 0.92, 0, 1.77, 0.45, darkMetal);

    // Steering wheel & dash gauges
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.028, 8, 16), darkMetal);
    sw.position.set(-0.34, 1.02, -0.58);
    sw.rotation.x = 0.5;
    grp.add(sw);
    steeringWheel = sw;

    // Sport bucket seats
    for (const sx of [-0.34, 0.34]) {
      addBox(grp, 0.44, 0.14, 0.46, sx, 0.68, 0.08, mattePlastic);
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.68, 0.12), mattePlastic);
      seatBack.position.set(sx, 1.02, 0.32);
      seatBack.rotation.x = -0.22;
      grp.add(seatBack);
    }

    // Exposed twin-header rear V-engine + cooling fan + chrome exhaust pipes
    addBox(grp, 0.78, 0.6, 0.9, 0, 0.88, 1.28, makeMat(0x5a6069, 0.36, 0.84));
    addBox(grp, 0.88, 0.16, 0.76, 0, 1.15, 1.28, chromeMat);
    const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 12), makeMat(0xc93b2e, 0.4, 0.5));
    fan.rotation.x = Math.PI / 2;
    fan.position.set(0, 1.28, 0.86);
    grp.add(fan);
    addTube(grp, [-0.42, 0.98, 1.15], [-0.54, 1.22, 2.02], 0.058, chromeMat);
    addTube(grp, [0.42, 0.98, 1.15], [0.54, 1.22, 2.02], 0.058, chromeMat);

    // Roof LED bar + nose headlights + rear brake/reverse bars
    addBox(grp, 0.98, 0.11, 0.14, 0, 1.84, -0.02, darkMetal);
    addBox(grp, 0.86, 0.065, 0.05, 0, 1.84, -0.09, headlightMat, false);
    for (const sx of [-0.34, 0.34]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 14), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 0.75, -1.82);
      grp.add(hl);
    }
    for (const sx of [-0.48, 0.48]) {
      addBox(grp, 0.28, 0.11, 0.08, sx, 0.94, 1.9, brakeLightsMat, false);
    }
    addBox(grp, 0.28, 0.08, 0.08, 0, 0.78, 1.9, reverseLightsMat, false);
    exhaustTips = [new THREE.Vector3(-0.62, 1.4, 2.35), new THREE.Vector3(0.62, 1.4, 2.35)];
  } else if (id === 'dacia') {
    const s = 1.14;
    const grp = new THREE.Group();
    grp.scale.setScalar(s);
    body.add(grp);

    // Classic 4-door boxy sedan body with chrome bumpers & beltline
    addBox(grp, 1.76, 0.56, 4.26, 0, 0.72, 0, paintMat);
    addBox(grp, 1.68, 0.12, 4.2, 0, 0.44, 0, darkMetal);
    addBox(grp, 1.56, 0.54, 2.02, 0, 1.24, 0.16, paintMat);
    const ws = addBox(grp, 1.46, 0.5, 0.08, 0, 1.22, -0.85, glassMat, false);
    ws.rotation.x = -0.34;
    const rw = addBox(grp, 1.44, 0.48, 0.08, 0, 1.22, 1.15, glassMat, false);
    rw.rotation.x = 0.34;
    addBox(grp, 1.58, 0.39, 1.6, 0, 1.24, 0.15, glassMat, false);
    addBox(grp, 1.6, 0.45, 0.09, 0, 1.24, 0.1, paintMat);

    // Subtle interior seats & steering wheel visible through clear glass
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 8, 14), darkMetal);
    sw.position.set(-0.38, 1.16, -0.52);
    sw.rotation.x = 0.45;
    grp.add(sw);
    steeringWheel = sw;

    // Chrome trim, door handles, mirrors & bumpers
    addBox(grp, 1.8, 0.048, 4.2, 0, 0.96, 0, chromeMat);
    addBox(grp, 1.88, 0.16, 0.24, 0, 0.56, -2.16, chromeMat);
    addBox(grp, 1.88, 0.16, 0.24, 0, 0.56, 2.16, chromeMat);
    for (const sx of [-0.94, 0.94]) {
      addBox(grp, 0.15, 0.11, 0.09, sx, 1.06, -0.68, chromeMat);
      addBox(grp, 0.04, 0.04, 0.18, sx * 0.95, 0.92, -0.05, chromeMat);
      addBox(grp, 0.04, 0.04, 0.18, sx * 0.95, 0.92, 0.78, chromeMat);
      addBox(grp, 0.3, 0.22, 0.04, sx * 0.85, 0.38, 1.68, mattePlastic); // mudflaps
    }
    // Hood crease & classic ribbed grille
    addBox(grp, 1.54, 0.06, 1.22, 0, 1.02, -1.36, paintMat);
    addBox(grp, 1.2, 0.28, 0.08, 0, 0.78, -2.12, darkMetal);
    addBox(grp, 0.24, 0.13, 0.1, 0, 0.78, -2.14, chromeMat);
    // Quad classic round headlights
    for (const sx of [-0.7, -0.48, 0.48, 0.7]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.08, 14), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 0.78, -2.14);
      grp.add(hl);
    }
    for (const sx of [-0.68, 0.68]) {
      addBox(grp, 0.18, 0.08, 0.06, sx, 0.64, -2.14, amberMat, false);
      addBox(grp, 0.36, 0.16, 0.08, sx, 0.78, 2.14, brakeLightsMat, false);
    }
    addBox(grp, 0.28, 0.1, 0.08, 0, 0.78, 2.14, reverseLightsMat, false);
    addBox(grp, 0.44, 0.14, 0.06, 0, 0.74, 2.15, makeMat(0xe5e0cf, 0.65, 0.1));
    // Roof rack with strapped spare tire
    addTube(grp, [-0.68, 1.57, -0.25], [0.68, 1.57, -0.25], 0.028, chromeMat);
    addTube(grp, [-0.68, 1.57, 0.62], [0.68, 1.57, 0.62], 0.028, chromeMat);
    exhaustTips = [new THREE.Vector3(-0.64, 0.45, 2.5)];
  } else {
    // MIRADO: Matte black classic muscle car with deep purple metallic racing stripes & blower
    const s = 1.15;
    const grp = new THREE.Group();
    grp.scale.setScalar(s);
    body.add(grp);

    const purpleMat = makePaintMat(spec.secondaryColor, 0.24, 0.78, 0.9);
    addBox(grp, 1.96, 0.52, 4.58, 0, 0.66, 0, paintMat);
    addBox(grp, 1.9, 0.12, 4.52, 0, 0.38, 0, darkMetal);

    // Twin metallic purple racing stripes
    for (const sx of [-0.23, 0.23]) {
      addBox(grp, 0.19, 0.032, 4.6, sx, 0.935, 0, purpleMat);
      addBox(grp, 0.19, 0.032, 1.88, sx, 1.365, 0.28, purpleMat);
    }
    // Raised supercharger shaker scoop
    addBox(grp, 0.74, 0.16, 1.28, 0, 0.99, -1.25, paintMat);
    addBox(grp, 0.5, 0.12, 0.34, 0, 1.09, -1.22, chromeMat);
    addBox(
      grp,
      0.44,
      0.085,
      0.08,
      0,
      1.09,
      -1.4,
      makeMat(0x9b6bff, 0.25, 0.5, { emissive: 0x7c3aed, emissiveIntensity: 1.8 }),
      false,
    );

    // Fastback roofline + side louvers + rear window
    addBox(grp, 1.68, 0.44, 1.74, 0, 1.13, 0.25, paintMat);
    const ws = addBox(grp, 1.58, 0.44, 0.08, 0, 1.1, -0.68, glassMat, false);
    ws.rotation.x = -0.52;
    const fb = addBox(grp, 1.62, 0.08, 1.18, 0, 1.12, 1.48, paintMat);
    fb.rotation.x = 0.38;
    const rw = addBox(grp, 1.46, 0.06, 0.88, 0, 1.17, 1.32, glassMat, false);
    rw.rotation.x = 0.38;
    addBox(grp, 1.7, 0.32, 1.38, 0, 1.14, 0.28, glassMat, false);

    // Side skirts with purple accent neon strip + rear diffuser
    for (const sx of [-0.99, 0.99]) {
      addBox(grp, 0.065, 0.07, 2.38, sx, 0.42, 0, purpleMat, false);
      addBox(grp, 0.12, 0.1, 0.18, sx * 0.94, 0.92, -0.56, paintMat); // sport mirrors
    }

    // Wide flared rear fenders & raised wing spoiler
    addBox(grp, 2.06, 0.24, 1.28, 0, 0.78, 1.45, paintMat);
    addBox(grp, 1.94, 0.085, 0.28, 0, 1.07, 2.19, darkMetal);
    addBox(grp, 1.94, 0.04, 0.08, 0, 1.11, 2.29, purpleMat);
    addBox(grp, 0.08, 0.18, 0.22, -0.8, 0.95, 2.13, darkMetal);
    addBox(grp, 0.08, 0.18, 0.22, 0.8, 0.95, 2.13, darkMetal);

    // Front splitter & aggressive grille
    addBox(grp, 2.02, 0.08, 0.28, 0, 0.36, -2.33, darkMetal);
    addBox(grp, 1.56, 0.26, 0.1, 0, 0.66, -2.27, darkMetal);
    for (const sx of [-0.74, -0.54, 0.54, 0.74]) {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 14), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, 0.68, -2.29);
      grp.add(hl);
    }

    // Full-width taillight bar + center reverse strip
    addBox(grp, 1.76, 0.13, 0.08, 0, 0.74, 2.29, darkMetal);
    for (const sx of [-0.64, -0.36, 0.36, 0.64]) {
      addBox(grp, 0.22, 0.095, 0.09, sx, 0.74, 2.3, brakeLightsMat, false);
    }
    addBox(grp, 0.22, 0.07, 0.09, 0, 0.74, 2.3, reverseLightsMat, false);
    // Quad chrome exhaust tips
    addTube(grp, [-0.56, 0.38, 2.04], [-0.56, 0.38, 2.42], 0.056, chromeMat);
    addTube(grp, [-0.42, 0.38, 2.04], [-0.42, 0.38, 2.4], 0.052, chromeMat);
    addTube(grp, [0.42, 0.38, 2.04], [0.42, 0.38, 2.4], 0.052, chromeMat);
    addTube(grp, [0.56, 0.38, 2.04], [0.56, 0.38, 2.42], 0.056, chromeMat);
    exhaustTips = [new THREE.Vector3(-0.6, 0.44, 2.8), new THREE.Vector3(0.6, 0.44, 2.8)];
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
    reverseLightsMat,
    headlightMat,
    exhaustTips,
    rearWheelOffsets,
    steeringWheel,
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

  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 24, 12), hullMat);
  fuse.rotation.x = Math.PI / 2;
  group.add(fuse);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 10), hullMat);
  nose.scale.set(1, 0.9, 1.5);
  nose.position.z = -12;
  group.add(nose);
  const tailCone = new THREE.Mesh(new THREE.ConeGeometry(2.2, 8.5, 12), hullMat);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.z = 15.5;
  group.add(tailCone);

  addBox(group, 36, 0.72, 4.8, 0, 2.0, -1.2, wingMat, false);
  addBox(group, 13, 0.46, 2.9, 0, 2.3, 15.8, wingMat, false);
  addBox(group, 0.6, 7.6, 4.0, 0, 5.4, 16.2, wingMat, false);

  const leftNav = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), beaconMat);
  leftNav.position.set(-18, 2.1, -1.2);
  group.add(leftNav);
  const rightNav = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), beaconMat);
  rightNav.position.set(18, 2.1, -1.2);
  group.add(rightNav);

  const propellers: THREE.Object3D[] = [];
  for (const ex of [-12, -6, 6, 12]) {
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.64, 3.6, 10), darkMat);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(ex, 1.5, -3.3);
    group.add(nacelle);
    const prop = new THREE.Group();
    prop.position.set(ex, 1.5, -5.2);
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3.8, 0.08), darkMat);
    const b2 = new THREE.BoxGeometry(3.8, 0.3, 0.08);
    prop.add(b1, new THREE.Mesh(b2, darkMat));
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

  const crateMat = new THREE.MeshStandardMaterial({
    map: textures.crateMap,
    roughness: 0.52,
    metalness: 0.35,
  });
  const crate = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.0, 2.5), crateMat);
  crate.position.y = 1.0;
  crate.castShadow = true;
  crate.receiveShadow = true;
  group.add(crate);

  const flareMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff2211,
    emissiveIntensity: 3.6,
    roughness: 0.2,
  });
  const flare = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.6, 8), flareMat);
  flare.position.set(1.5, 0.3, 0.9);
  group.add(flare);

  const beamGeo = new THREE.CylinderGeometry(0.7, 2.5, 84, 12, 1, true);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xff3b30,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const beaconBeam = new THREE.Mesh(beamGeo, beamMat);
  beaconBeam.position.y = 42;
  group.add(beaconBeam);

  const ringGeo = new THREE.RingGeometry(9.2, 11.2, 44);
  ringGeo.rotateX(-Math.PI / 2);
  const zoneRing = new THREE.Mesh(
    ringGeo,
    new THREE.MeshBasicMaterial({
      color: 0xff453a,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  zoneRing.position.y = 0.24;
  group.add(zoneRing);

  const flareLight = new THREE.PointLight(0xff4030, 9, 32, 1.5);
  flareLight.position.set(1.4, 2.4, 0.9);
  group.add(flareLight);

  const chuteGroup = new THREE.Group();
  chuteGroup.position.y = 2.05;
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0xd94336,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(5.8, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.45),
    canopyMat,
  );
  canopy.position.y = 5.8;
  chuteGroup.add(canopy);
  const cordMat = new THREE.LineBasicMaterial({ color: 0xe6e0d2 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pts = [
      new THREE.Vector3(Math.cos(a) * 1.0, 0, Math.sin(a) * 1.0),
      new THREE.Vector3(Math.cos(a) * 5.4, 6.6, Math.sin(a) * 5.4),
    ];
    chuteGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cordMat));
  }
  group.add(chuteGroup);

  return { group, chuteGroup, zoneRing, flareLight, beaconBeam };
}
