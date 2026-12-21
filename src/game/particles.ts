import * as THREE from 'three';
import type { ProceduralTextureSet } from './textures';

interface DustParticle {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  opacity: number;
  color: THREE.Color;
}

interface SparkParticle {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale: number;
  color: THREE.Color;
}

interface SkidMark {
  alive: boolean;
  age: number;
  life: number;
}

const _dummy = new THREE.Object3D();
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();

/**
 * Zero-GC pooled particle & decal system:
 * - Billowing tire dust, exhaust smoke & tall red supply-drop flare smoke
 * - Additive glowing sparks (bloom-ready)
 * - Persistent fading tire skid marks laid flush on ground
 */
export class ParticleSystem {
  private readonly dustCount = 260;
  private readonly sparkCount = 140;
  private readonly skidCount = 260;

  private dustMesh: THREE.InstancedMesh;
  private dustPool: DustParticle[] = [];
  private dustCursor = 0;

  private sparkMesh: THREE.InstancedMesh;
  private sparkPool: SparkParticle[] = [];
  private sparkCursor = 0;

  private skidMesh: THREE.InstancedMesh;
  private skidPool: SkidMark[] = [];
  private skidCursor = 0;

  public readonly group = new THREE.Group();

  constructor(textures: ProceduralTextureSet) {
    // Dust & smoke clouds (using plane billboards updated to face camera)
    const dustGeo = new THREE.PlaneGeometry(1, 1);
    const dustMat = new THREE.MeshBasicMaterial({
      map: textures.smokeSprite,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
      vertexColors: false,
      side: THREE.DoubleSide,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, this.dustCount);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.renderOrder = 3;
    const defaultColor = new THREE.Color(0xcab693);
    for (let i = 0; i < this.dustCount; i++) {
      this.dustPool.push({
        alive: false,
        x: 0, y: -999, z: 0,
        vx: 0, vy: 0, vz: 0,
        age: 0, life: 1,
        startScale: 0.5, endScale: 2,
        opacity: 0.6,
        color: defaultColor.clone(),
      });
      _dummy.position.set(0, -999, 0);
      _dummy.scale.set(0.001, 0.001, 0.001);
      _dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, _dummy.matrix);
      this.dustMesh.setColorAt(i, defaultColor);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
    this.group.add(this.dustMesh);

    // Sparks (additive glowing particles -> pick up UnrealBloom!)
    const sparkGeo = new THREE.PlaneGeometry(0.42, 0.42);
    const sparkMat = new THREE.MeshBasicMaterial({
      map: textures.sparkSprite,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.sparkCount);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 5;
    const sparkCol = new THREE.Color(2.2, 1.3, 0.3);
    for (let i = 0; i < this.sparkCount; i++) {
      this.sparkPool.push({
        alive: false,
        x: 0, y: -999, z: 0,
        vx: 0, vy: 0, vz: 0,
        age: 0, life: 0.5,
        scale: 1,
        color: sparkCol.clone(),
      });
      _dummy.position.set(0, -999, 0);
      _dummy.scale.set(0.001, 0.001, 0.001);
      _dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, _dummy.matrix);
      this.sparkMesh.setColorAt(i, sparkCol);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    this.group.add(this.sparkMesh);

    // Tire skid marks laid flat on road/terrain
    const skidGeo = new THREE.PlaneGeometry(0.42, 1.35);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x161412,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, this.skidCount);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    const skidCol = new THREE.Color(0x1e1a16);
    for (let i = 0; i < this.skidCount; i++) {
      this.skidPool.push({ alive: false, age: 0, life: 16 });
      _dummy.position.set(0, -999, 0);
      _dummy.scale.set(0.001, 0.001, 0.001);
      _dummy.updateMatrix();
      this.skidMesh.setMatrixAt(i, _dummy.matrix);
      this.skidMesh.setColorAt(i, skidCol);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) this.skidMesh.instanceColor.needsUpdate = true;
    this.group.add(this.skidMesh);
  }

  public spawnDust(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    startScale: number,
    endScale: number,
    life: number,
    brightness = 1.0,
  ): void {
    const p = this.dustPool[this.dustCursor];
    this.dustCursor = (this.dustCursor + 1) % this.dustCount;
    p.alive = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.life = life;
    p.startScale = startScale;
    p.endScale = endScale;
    p.color.setHex(colorHex).multiplyScalar(brightness);
  }

  public spawnSparkBurst(x: number, y: number, z: number, count: number, power: number, colorHex = 0xffb347): void {
    for (let i = 0; i < count; i++) {
      const p = this.sparkPool[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.sparkCount;
      const angle = Math.random() * Math.PI * 2;
      const speed = (3 + Math.random() * 11) * power;
      p.alive = true;
      p.x = x + (Math.random() - 0.5) * 0.6;
      p.y = y + Math.random() * 0.5;
      p.z = z + (Math.random() - 0.5) * 0.6;
      p.vx = Math.cos(angle) * speed;
      p.vy = (2.5 + Math.random() * 7.5) * power;
      p.vz = Math.sin(angle) * speed;
      p.age = 0;
      p.life = 0.28 + Math.random() * 0.38;
      p.scale = 0.65 + Math.random() * 1.15;
      // HDR-boosted color so UnrealBloom catches sparks cleanly
      p.color.setHex(colorHex).multiplyScalar(2.2);
    }
  }

  public spawnSkidMark(
    x: number,
    y: number,
    z: number,
    yaw: number,
    normal: THREE.Vector3,
    isDirt: boolean,
  ): void {
    const idx = this.skidCursor;
    this.skidCursor = (this.skidCursor + 1) % this.skidCount;
    const s = this.skidPool[idx];
    s.alive = true;
    s.age = 0;
    s.life = 14;

    _dummy.position.set(x, y + 0.06, z);
    _tmpQuat.setFromUnitVectors(_up, normal);
    _dummy.quaternion.copy(_tmpQuat);
    _dir.set(0, yaw, 0);
    _tmpQuat.setFromAxisAngle(_up, yaw);
    _dummy.quaternion.multiply(_tmpQuat);
    _dummy.scale.set(isDirt ? 1.25 : 0.9, 1, 1);
    _dummy.updateMatrix();
    this.skidMesh.setMatrixAt(idx, _dummy.matrix);
    this.skidMesh.setColorAt(idx, new THREE.Color(isDirt ? 0x4d3720 : 0x121214));
    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) this.skidMesh.instanceColor.needsUpdate = true;
  }

  public update(dt: number, camera: THREE.Camera): void {
    const camQuat = camera.quaternion;

    // Update dust/smoke clouds
    let dustDirty = false;
    for (let i = 0; i < this.dustCount; i++) {
      const p = this.dustPool[i];
      if (!p.alive) continue;
      dustDirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0.001, 0.001, 0.001);
        _dummy.updateMatrix();
        this.dustMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.pow(0.32, dt);
      p.vz *= Math.pow(0.32, dt);
      p.vy += 0.38 * dt;

      const fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      const scale = p.startScale + (p.endScale - p.startScale) * Math.pow(t, 0.65);

      _dummy.position.set(p.x, p.y, p.z);
      _dummy.quaternion.copy(camQuat);
      _dummy.scale.set(scale * (0.65 + fade * 0.35), scale * (0.65 + fade * 0.35), 1);
      _dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, _dummy.matrix);
      this.dustMesh.setColorAt(i, p.color);
    }
    if (dustDirty) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
      if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
    }

    // Update sparks
    let sparkDirty = false;
    for (let i = 0; i < this.sparkCount; i++) {
      const p = this.sparkPool[i];
      if (!p.alive) continue;
      sparkDirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0.001, 0.001, 0.001);
        _dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      const t = p.age / p.life;
      p.vy -= 22 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const fade = 1 - t;
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.quaternion.copy(camQuat);
      _dummy.scale.set(p.scale * (0.4 + fade * 0.9), p.scale * (0.4 + fade * 1.4), 1);
      _dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, _dummy.matrix);
      this.sparkMesh.setColorAt(i, p.color);
    }
    if (sparkDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // Age skid marks
    let skidDirty = false;
    for (let i = 0; i < this.skidCount; i++) {
      const s = this.skidPool[i];
      if (!s.alive) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.alive = false;
        skidDirty = true;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0.001, 0.001, 0.001);
        _dummy.updateMatrix();
        this.skidMesh.setMatrixAt(i, _dummy.matrix);
      }
    }
    if (skidDirty) {
      this.skidMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public clearSkids(): void {
    for (let i = 0; i < this.skidCount; i++) {
      this.skidPool[i].alive = false;
      _dummy.position.set(0, -999, 0);
      _dummy.scale.set(0.001, 0.001, 0.001);
      _dummy.updateMatrix();
      this.skidMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.dustMesh.geometry.dispose();
    (this.dustMesh.material as THREE.Material).dispose();
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.skidMesh.geometry.dispose();
    (this.skidMesh.material as THREE.Material).dispose();
  }
}
