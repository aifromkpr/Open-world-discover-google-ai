import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  type GameMode,
  type GameOverReason,
  type HudSnapshot,
  type HudToast,
  type InputState,
  type MapLandmark,
  type SurfaceType,
  VEHICLE_MAP,
  type VehicleId,
} from './types';
import { createProceduralTextures, type ProceduralTextureSet } from './textures';
import { buildOpenWorld, type RoadPath, type WorldData } from './world';
import {
  buildCargoPlane,
  buildSupplyDrop,
  buildVehicleModel,
  type VehicleRig,
} from './vehicles';
import { ParticleSystem } from './particles';
import { GameAudio } from './audio';
import { loadGlbVehicleRig, type LoadedGlbVehicle } from './gltfVehicleLoader';
import { loadGlbMapWorld } from './gltfMapLoader';

interface CustomVehicleEntry {
  source: File | ArrayBuffer;
  fileName: string;
  loaded: LoadedGlbVehicle;
}

const BEST_SCORE_KEY = 'battle_drive_best_score_v1';
const GAME_DURATION = 120; // seconds
const RIVAL_COUNT = 7;

interface RivalVehicle {
  rig: VehicleRig;
  id: VehicleId;
  road: RoadPath;
  waypointIdx: number;
  dir: 1 | -1;
  laneOffset: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  targetSpeed: number;
  alive: boolean;
  respawnTimer: number;
  tumbleVy: number;
  tumbleVx: number;
  tumbleVz: number;
  tumbleSpin: number;
  tumblePitch: number;
  tumbleRoll: number;
  collisionRadius: number;
  hitCooldown: number;
}

interface SupplyDropState {
  active: boolean;
  planeActive: boolean;
  planeX: number;
  planeY: number;
  planeZ: number;
  planeDirX: number;
  planeDirZ: number;
  planeDropX: number;
  planeDropZ: number;
  crateDropped: boolean;
  crateLanded: boolean;
  crateX: number;
  crateY: number;
  crateZ: number;
  groundY: number;
  smokeTimer: number;
  ageTimer: number;
  cooldownTimer: number;
}

// Reusable scratch math objects (zero GC in loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3(0, 1, 0);
const _smoothNormal = new THREE.Vector3(0, 1, 0);
const _qGround = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _camDesired = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _headlightTargetPos = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class BattleDriveEngine {
  private container: HTMLElement;
  private onHudUpdate: (snap: HudSnapshot) => void;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private headlightL: THREE.SpotLight | null = null;
  private headlightR: THREE.SpotLight | null = null;
  private headlightTarget = new THREE.Object3D();

  private textures: ProceduralTextureSet;
  private world: WorldData;
  private builtInWorld!: WorldData;
  private customWorld: WorldData | null = null;
  private particles: ParticleSystem;
  private audio: GameAudio;

  // Menu preview turntable pad
  private turntablePad: THREE.Mesh;
  private menuYaw = 0.65;
  private menuPitch = 0.24;
  private menuDragging = false;
  private menuLastX = 0;

  // Player state
  private mode: GameMode = 'menu';
  private selectedVehicle: VehicleId = 'uaz';
  private playerRig!: VehicleRig;
  private customVehicles: Partial<Record<VehicleId, CustomVehicleEntry>> = {};
  private playerX = 0;
  private playerY = 0;
  private playerZ = 18;
  private playerYaw = 0; // 0 faces -Z
  private playerVx = 0;
  private playerVz = 0;
  private playerSteerAngle = 0;
  private wheelSpinAngle = 0;
  private chassisPitch = 0;
  private chassisRoll = 0;
  private chassisBob = 0;
  private chassisBobVel = 0;
  private surface: SurfaceType = 'asphalt';
  private armor = 100;
  private armorMax = 100;

  // Gameplay scoring / drift / timer
  private score = 0;
  private bestScore = 0;
  private timeLeft = GAME_DURATION;
  private isDrifting = false;
  private driftTime = 0;
  private driftPoints = 0;
  private driftMultiplier = 1;
  private driftGraceTimer = 0;
  private takedowns = 0;
  private supplyDropsCollected = 0;
  private bestCombo = 1;
  private topSpeedKmh = 0;
  private distanceMeters = 0;
  private gameOverReason: GameOverReason = null;

  // Effects
  private cameraPreset: 0 | 1 = 0; // 0 = Chase, 1 = Close
  private camShake = 0;
  private slowMoTimer = 0;
  private timeScale = 1;
  private hitFlash = 0;
  private toast: HudToast | null = null;
  private toastTimer = 0;
  private toastSeq = 0;
  private dustTimer = 0;
  private skidTimer = 0;
  private exhaustTimer = 0;
  private impactCooldown = 0;
  private rpmRatio = 0;
  private hudEmitTimer = 0;

  // Entities
  private rivals: RivalVehicle[] = [];
  private cargoPlane!: { group: THREE.Group; propellers: THREE.Object3D[] };
  private supplyDropObj!: {
    group: THREE.Group;
    chuteGroup: THREE.Group;
    zoneRing: THREE.Mesh;
    flareLight: THREE.PointLight;
    beaconBeam: THREE.Mesh;
  };
  private supplyState: SupplyDropState = {
    active: false,
    planeActive: false,
    planeX: 0,
    planeY: 56,
    planeZ: 0,
    planeDirX: 1,
    planeDirZ: 0,
    planeDropX: 0,
    planeDropZ: -120,
    crateDropped: false,
    crateLanded: false,
    crateX: 0,
    crateY: 56,
    crateZ: 0,
    groundY: 0,
    smokeTimer: 0,
    ageTimer: 0,
    cooldownTimer: 3.5,
  };

  // Input state
  private keys: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    handbrake: false,
    steerAxis: 0,
    throttleAxis: 0,
    brakeAxis: 0,
  };
  private touch: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    handbrake: false,
    steerAxis: 0,
    throttleAxis: 0,
    brakeAxis: 0,
  };

  // Loop & lifecycle
  private frameId = 0;
  private lastTime = 0;
  private disposed = false;

  constructor(container: HTMLElement, onHudUpdate: (snap: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.audio = new GameAudio();

    try {
      const saved = localStorage.getItem(BEST_SCORE_KEY);
      if (saved) this.bestScore = parseInt(saved, 10) || 0;
    } catch {
      // ignore storage errors
    }

    // 1. Renderer setup
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Golden-Hour Fog & Studio Environment Reflection
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdfb888);
    this.scene.fog = new THREE.FogExp2(0xdcb486, 0.00215);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // 3. Camera
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.35, 950);
    this.camera.position.set(5, 2.8, 7.5);

    // 4. Golden-hour lighting rig (warm low sunset key + cool sky hemisphere fill + rim)
    const hemi = new THREE.HemisphereLight(0x9bb8d6, 0x8f6b47, 0.92);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffd296, 2.35);
    sun.position.set(110, 48, -95);
    sun.castShadow = !this.isSoftwareGl;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    const sd = 75;
    sun.shadow.camera.left = -sd;
    sun.shadow.camera.right = sd;
    sun.shadow.camera.top = sd;
    sun.shadow.camera.bottom = -sd;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 260;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;

    const rim = new THREE.DirectionalLight(0x88b4e6, 0.55);
    rim.position.set(-80, 36, 70);
    this.scene.add(rim);

    // Dynamic vehicle headlights (on GPU for crisp golden-hour asphalt pools)
    if (!this.isSoftwareGl) {
      this.scene.add(this.headlightTarget);
      const hlL = new THREE.SpotLight(0xfff0c8, 16, 46, Math.PI / 5.5, 0.55, 1.4);
      const hlR = new THREE.SpotLight(0xfff0c8, 16, 46, Math.PI / 5.5, 0.55, 1.4);
      hlL.target = this.headlightTarget;
      hlR.target = this.headlightTarget;
      this.scene.add(hlL, hlR);
      this.headlightL = hlL;
      this.headlightR = hlR;
    }

    // 5. Post-processing UnrealBloom (skips on software WebGL for smooth speed)
    if (!this.isSoftwareGl) {
      const composer = new EffectComposer(this.renderer);
      composer.addPass(new RenderPass(this.scene, this.camera));
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.floor(width / 2), Math.floor(height / 2)),
        0.42, // subtle cinematic glow on headlights, taillights, beacons & sparks
        0.5,
        0.92,
      );
      composer.addPass(bloomPass);
      this.composer = composer;
      this.bloomPass = bloomPass;
    }

    // 6. Procedural Textures, Open World, Particles, Air-Drop & Rivals
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.builtInWorld = buildOpenWorld(this.textures);
    this.world = this.builtInWorld;
    this.scene.add(this.world.group);

    this.particles = new ParticleSystem(this.textures);
    this.scene.add(this.particles.group);

    // Scenic garage turntable pad centered cleanly on the wide highway junction
    const padGeo = new THREE.CylinderGeometry(4.4, 4.75, 0.14, 40);
    const padMat = new THREE.MeshStandardMaterial({
      map: this.textures.turntableMap,
      roughness: 0.58,
      metalness: 0.4,
    });
    this.turntablePad = new THREE.Mesh(padGeo, padMat);
    this.turntablePad.position.set(0, this.world.groundHeightAt(0, 0) + 0.18, 0);
    this.turntablePad.receiveShadow = true;
    this.scene.add(this.turntablePad);

    // Build initial player vehicle
    this.setVehicle(this.selectedVehicle, false);

    // Spawn Cargo Plane & Supply Drop objects
    this.cargoPlane = buildCargoPlane();
    this.cargoPlane.group.visible = false;
    this.scene.add(this.cargoPlane.group);

    this.supplyDropObj = buildSupplyDrop(this.textures);
    this.supplyDropObj.group.visible = false;
    this.scene.add(this.supplyDropObj.group);

    // Spawn AI Patrol / Rival Vehicles on highways & dirt trails
    this.spawnRivals();

    // Pre-compile shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    this.bindEvents();
    this.positionMenuView();
    this.emitHud(true);

    this.lastTime = performance.now();
    this.scheduleNextFrame();
  }

  public getWorldRoads(): RoadPath[] {
    return this.world.roads;
  }

  public getWorldMapData(): {
    coastCanvas: HTMLCanvasElement;
    mapWorldRadius: number;
    landmarks: MapLandmark[];
    roads: RoadPath[];
  } {
    return {
      coastCanvas: this.world.coastMapCanvas,
      mapWorldRadius: this.world.mapWorldRadius,
      landmarks: this.world.landmarks,
      roads: this.world.roads,
    };
  }

  public setVehicle(id: VehicleId, playSfx = true): void {
    this.selectedVehicle = id;
    if (playSfx) {
      this.audio.unlock();
      this.audio.playClick();
    }
    if (this.playerRig) {
      this.scene.remove(this.playerRig.root);
    }
    const custom = this.customVehicles[id];
    this.playerRig = custom ? custom.loaded.rig : buildVehicleModel(id, this.textures);
    this.scene.add(this.playerRig.root);
    this.armorMax = VEHICLE_MAP[id].physics.armorMax;
    this.armor = this.armorMax;
    if (this.mode === 'menu') {
      this.positionMenuView();
    }
    this.emitHud(true);
  }

  public async importVehicleGlb(
    id: VehicleId,
    source: File | ArrayBuffer,
    fileName?: string,
    flip180 = false,
    silent = false,
  ): Promise<{ fileName: string; wheelCount: number; flipped: boolean }> {
    const resolvedName = fileName ?? (source instanceof File ? source.name : `${id}.glb`);
    const prev = this.customVehicles[id];
    const loaded = await loadGlbVehicleRig(id, source, this.textures, flip180);
    if (this.disposed) {
      this.disposeVehicleRig(loaded.rig, true);
      throw new Error('Engine disposed');
    }
    if (prev) {
      if (this.playerRig === prev.loaded.rig) {
        this.scene.remove(prev.loaded.rig.root);
      }
      this.disposeVehicleRig(prev.loaded.rig, true);
    }
    this.customVehicles[id] = { source, fileName: resolvedName, loaded };
    if (!silent) {
      this.audio.unlock();
      this.audio.playClick();
    }
    this.setVehicle(id, false);
    return {
      fileName: resolvedName,
      wheelCount: loaded.wheelCount,
      flipped: loaded.flipped,
    };
  }

  public async flipCustomVehicle(
    id: VehicleId,
  ): Promise<{ fileName: string; wheelCount: number; flipped: boolean } | null> {
    const entry = this.customVehicles[id];
    if (!entry) return null;
    const nextFlipped = !entry.loaded.flipped;
    const loaded = await loadGlbVehicleRig(id, entry.source, this.textures, nextFlipped);
    if (this.disposed) {
      this.disposeVehicleRig(loaded.rig, true);
      return null;
    }
    if (this.playerRig === entry.loaded.rig) {
      this.scene.remove(entry.loaded.rig.root);
    }
    this.disposeVehicleRig(entry.loaded.rig, true);
    this.customVehicles[id] = { source: entry.source, fileName: entry.fileName, loaded };
    this.audio.unlock();
    this.audio.playClick();
    this.setVehicle(id, false);
    return {
      fileName: entry.fileName,
      wheelCount: loaded.wheelCount,
      flipped: loaded.flipped,
    };
  }

  public async importMapGlb(
    source: File | ArrayBuffer,
    mapName: string,
  ): Promise<{ mapName: string; landmarks: MapLandmark[]; coastCanvas: HTMLCanvasElement; mapWorldRadius: number }> {
    const nextWorld = await loadGlbMapWorld(source, mapName);
    if (this.disposed) {
      nextWorld.dispose();
      throw new Error('Engine disposed');
    }
    this.scene.remove(this.world.group);
    if (this.customWorld) {
      this.customWorld.dispose();
    }
    this.customWorld = nextWorld;
    this.world = nextWorld;
    this.scene.add(this.world.group);
    this.respawnRivalsForCurrentWorld();
    if (this.mode === 'menu') {
      this.positionMenuView();
    } else {
      this.startGame();
    }
    this.emitHud(true);
    return {
      mapName,
      landmarks: nextWorld.landmarks,
      coastCanvas: nextWorld.coastMapCanvas,
      mapWorldRadius: nextWorld.mapWorldRadius,
    };
  }

  public clearCustomMap(): { landmarks: MapLandmark[]; coastCanvas: HTMLCanvasElement; mapWorldRadius: number } {
    if (this.customWorld) {
      this.scene.remove(this.customWorld.group);
      this.customWorld.dispose();
      this.customWorld = null;
    }
    this.world = this.builtInWorld;
    if (this.world.group.parent !== this.scene) {
      this.scene.add(this.world.group);
    }
    this.respawnRivalsForCurrentWorld();
    if (this.mode === 'menu') {
      this.positionMenuView();
    }
    this.emitHud(true);
    return {
      landmarks: this.world.landmarks,
      coastCanvas: this.world.coastMapCanvas,
      mapWorldRadius: this.world.mapWorldRadius,
    };
  }

  private respawnRivalsForCurrentWorld(): void {
    for (const r of this.rivals) {
      this.scene.remove(r.rig.root);
    }
    this.rivals = [];
    this.spawnRivals();
  }

  public clearCustomVehicle(id: VehicleId): void {
    const entry = this.customVehicles[id];
    if (!entry) return;
    if (this.playerRig === entry.loaded.rig) {
      this.scene.remove(entry.loaded.rig.root);
    }
    this.disposeVehicleRig(entry.loaded.rig, true);
    delete this.customVehicles[id];
    this.setVehicle(id, true);
  }

  private disposeVehicleRig(rig: VehicleRig, disposeTextures: boolean): void {
    rig.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (disposeTextures && mesh !== rig.contactShadow) {
          const std = mat as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          std.emissiveMap?.dispose();
        }
        mat.dispose();
      }
    });
    rig.brakeLightsMat.dispose();
    rig.reverseLightsMat.dispose();
    rig.headlightMat.dispose();
  }

  public startGame(): void {
    this.audio.unlock();
    this.audio.playClick();
    this.mode = 'playing';
    this.turntablePad.visible = false;
    this.gameOverReason = null;
    this.score = 0;
    this.timeLeft = GAME_DURATION;
    this.armorMax = VEHICLE_MAP[this.selectedVehicle].physics.armorMax;
    this.armor = this.armorMax;
    this.isDrifting = false;
    this.driftTime = 0;
    this.driftPoints = 0;
    this.driftMultiplier = 1;
    this.driftGraceTimer = 0;
    this.takedowns = 0;
    this.supplyDropsCollected = 0;
    this.bestCombo = 1;
    this.topSpeedKmh = 0;
    this.distanceMeters = 0;
    this.slowMoTimer = 0;
    this.timeScale = 1;
    this.camShake = 0;
    this.hitFlash = 0;
    this.toast = null;
    this.toastTimer = 0;
    this.particles.clearSkids();

    // Spawn on wide central 4-lane highway (or center origin on custom .glb map)
    this.playerX = this.customWorld ? 0 : -3.4;
    this.playerZ = this.customWorld ? 0 : -28;
    this.playerY = this.world.groundHeightAt(this.playerX, this.playerZ) + 0.08;
    this.playerYaw = Math.PI; // facing +Z (south toward Port Harbor & bridges)
    this.playerVx = 0;
    this.playerVz = 0;
    this.playerSteerAngle = 0;
    this.chassisPitch = 0;
    this.chassisRoll = 0;
    this.chassisBob = 0;
    this.chassisBobVel = 0;
    _smoothNormal.set(0, 1, 0);

    // Snap camera behind player looking toward the shimmering ocean channel & bridges
    this.camera.position.set(this.playerX, this.playerY + 4.4, this.playerZ - 11.8);
    this.camera.lookAt(this.playerX, this.playerY + 1.4, this.playerZ + 18);

    // Schedule first air-drop quickly so player sees the plane & red flare right away!
    this.supplyState.active = false;
    this.supplyState.planeActive = false;
    this.supplyState.crateDropped = false;
    this.supplyState.crateLanded = false;
    this.supplyState.cooldownTimer = 2.6;
    this.cargoPlane.group.visible = false;
    this.supplyDropObj.group.visible = false;

    this.resetRivals();
    this.emitHud(true);
  }

  public returnToMenu(): void {
    this.audio.playClick();
    this.mode = 'menu';
    this.turntablePad.visible = true;
    this.playerVx = 0;
    this.playerVz = 0;
    this.audio.updateVehicleAudio(false, 0, 0, 0, 'asphalt', VEHICLE_MAP[this.selectedVehicle].physics, 0);
    this.positionMenuView();
    this.emitHud(true);
  }

  public togglePause(): void {
    if (this.mode === 'playing') {
      this.mode = 'paused';
      this.audio.updateVehicleAudio(false, 0, 0, 0, 'asphalt', VEHICLE_MAP[this.selectedVehicle].physics, 0);
      this.emitHud(true);
    } else if (this.mode === 'paused') {
      this.mode = 'playing';
      this.lastTime = performance.now();
      this.emitHud(true);
    }
  }

  public resetVehicle(): void {
    if (this.mode !== 'playing') return;
    const nearest = this.world.findNearestRoadPoint(this.playerX, this.playerZ);
    this.playerX = nearest.x;
    this.playerZ = nearest.z;
    this.playerY = this.world.groundHeightAt(nearest.x, nearest.z) + 0.25;
    this.playerYaw = nearest.yaw;
    this.playerVx = 0;
    this.playerVz = 0;
    this.chassisPitch = 0;
    this.chassisRoll = 0;
    this.chassisBob = 0;
    this.isDrifting = false;
    this.driftPoints = 0;
    this.driftMultiplier = 1;
    this.showToast('VEHICLE RESET', 'Back on highway', 'blue');
    this.emitHud(true);
  }

  public toggleCamera(): void {
    this.cameraPreset = this.cameraPreset === 0 ? 1 : 0;
    this.audio.unlock();
    this.audio.playClick();
    this.emitHud(true);
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.isMuted());
    this.emitHud(true);
  }

  public setTouchInput(partial: Partial<InputState>): void {
    this.audio.unlock();
    Object.assign(this.touch, partial);
  }

  private positionMenuView(): void {
    const gy = this.world.groundHeightAt(0, 0) + 0.25;
    this.playerX = 0;
    this.playerZ = 0;
    this.playerY = gy;
    this.playerRig.root.position.set(0, gy, 0);
    this.playerRig.root.rotation.set(0, this.menuYaw, 0);
    this.playerRig.body.position.set(0, 0, 0);
    this.playerRig.body.rotation.set(0, 0, 0);
    this.playerRig.frontWheelPivots.forEach((p) => {
      p.rotation.y = 0.2;
    });
    this.turntablePad.visible = true;
    this.turntablePad.position.set(0, gy - 0.08, 0);
  }

  private spawnRivals(): void {
    const colors = [0x8b3a3a, 0x3b6073, 0x736345, 0x464a52, 0xb88f3d, 0x5c426b, 0x4c6148];
    const types: VehicleId[] = ['dacia', 'uaz', 'buggy', 'mirado'];
    const roadChoices = this.world.roads;

    for (let i = 0; i < RIVAL_COUNT; i++) {
      const id = types[i % types.length];
      const rawIdx = i < 4 ? 0 : i < 6 ? 1 + (i % 2) : 3 + (i % 2);
      const road = roadChoices[rawIdx % roadChoices.length];
      const rig = buildVehicleModel(id, this.textures, colors[i % colors.length]);
      this.scene.add(rig.root);

      const rival: RivalVehicle = {
        rig,
        id,
        road,
        waypointIdx: Math.floor((i / RIVAL_COUNT) * road.points.length) % road.points.length,
        dir: i % 2 === 0 ? 1 : -1,
        laneOffset: road.kind === 'asphalt' ? (i % 2 === 0 ? 4.4 : -4.4) : 0,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        speed: 14,
        targetSpeed: road.kind === 'asphalt' ? 18 + (i % 3) * 4 : 13 + (i % 2) * 3,
        alive: true,
        respawnTimer: 0,
        tumbleVy: 0,
        tumbleVx: 0,
        tumbleVz: 0,
        tumbleSpin: 0,
        tumblePitch: 0,
        tumbleRoll: 0,
        collisionRadius: VEHICLE_MAP[id].physics.collisionRadius,
        hitCooldown: 0,
      };
      this.placeRivalAtWaypoint(rival);
      this.rivals.push(rival);
    }
  }

  private resetRivals(): void {
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      r.alive = true;
      r.respawnTimer = 0;
      r.hitCooldown = 0;
      r.waypointIdx = Math.floor(((i + 0.5) / this.rivals.length) * r.road.points.length) % r.road.points.length;
      r.rig.root.visible = true;
      this.placeRivalAtWaypoint(r);
    }
  }

  private placeRivalAtWaypoint(r: RivalVehicle): void {
    const pts = r.road.points;
    const p = pts[r.waypointIdx];
    const nextIdx = (r.waypointIdx + r.dir + pts.length) % pts.length;
    const n = pts[nextIdx];
    const dx = n.x - p.x;
    const dz = n.z - p.z;
    const len = Math.max(1e-4, Math.hypot(dx, dz));
    const nx = -dz / len;
    const nz = dx / len;
    r.x = p.x + nx * r.laneOffset;
    r.z = p.z + nz * r.laneOffset;
    r.y = this.world.groundHeightAt(r.x, r.z) + 0.1;
    r.yaw = Math.atan2(-dx, -dz);
    r.speed = r.targetSpeed * 0.7;
    r.rig.root.position.set(r.x, r.y, r.z);
    r.rig.root.rotation.set(0, r.yaw, 0);
    r.rig.body.rotation.set(0, 0, 0);
    r.rig.body.position.set(0, 0, 0);
  }

  private showToast(title: string, subtitle: string | undefined, tone: HudToast['tone']): void {
    this.toastSeq += 1;
    this.toast = { id: this.toastSeq, title, subtitle, tone };
    this.toastTimer = 2.2;
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('webglcontextlost', this.handleContextLost, false);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored, false);
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
  };

  private handleContextRestored = (): void => {
    this.lastTime = performance.now();
    this.scheduleNextFrame();
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.mode !== 'menu') return;
    this.menuDragging = true;
    this.menuLastX = e.clientX;
    this.audio.unlock();
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.menuDragging || this.mode !== 'menu') return;
    const dx = e.clientX - this.menuLastX;
    this.menuLastX = e.clientX;
    this.menuYaw += dx * 0.008;
  };

  private handlePointerUp = (): void => {
    this.menuDragging = false;
  };

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(Math.floor(w / 2), Math.floor(h / 2));
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
    this.audio.unlock();
    if (code === 'KeyW' || code === 'ArrowUp') this.keys.forward = true;
    if (code === 'KeyS' || code === 'ArrowDown') this.keys.backward = true;
    if (code === 'KeyA' || code === 'ArrowLeft') this.keys.left = true;
    if (code === 'KeyD' || code === 'ArrowRight') this.keys.right = true;
    if (code === 'Space') this.keys.handbrake = true;
    if (code === 'KeyR' && !e.repeat) this.resetVehicle();
    if (code === 'KeyC' && !e.repeat) this.toggleCamera();
    if (code === 'KeyM' && !e.repeat) this.toggleMute();
    if ((code === 'Escape' || code === 'KeyP') && !e.repeat && (this.mode === 'playing' || this.mode === 'paused')) {
      this.togglePause();
    }
    if (code === 'Enter' && !e.repeat && this.mode === 'menu') {
      this.startGame();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    if (code === 'KeyW' || code === 'ArrowUp') this.keys.forward = false;
    if (code === 'KeyS' || code === 'ArrowDown') this.keys.backward = false;
    if (code === 'KeyA' || code === 'ArrowLeft') this.keys.left = false;
    if (code === 'KeyD' || code === 'ArrowRight') this.keys.right = false;
    if (code === 'Space') this.keys.handbrake = false;
  };

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.slowMoTimer > 0) {
      this.slowMoTimer -= rawDt;
      this.timeScale = THREE.MathUtils.damp(this.timeScale, this.slowMoTimer > 0 ? 0.3 : 1.0, 12, rawDt);
    } else {
      this.timeScale = THREE.MathUtils.damp(this.timeScale, 1.0, 10, rawDt);
    }
    const dt = rawDt * this.timeScale;

    if (this.toastTimer > 0) {
      this.toastTimer -= rawDt;
      if (this.toastTimer <= 0) this.toast = null;
    }
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - rawDt * 2.4);
    }

    // Animate golden-hour ocean ripples continuously
    this.world.updateWater(now * 0.001);

    if (this.mode === 'menu') {
      this.updateMenuPreview(rawDt);
    } else if (this.mode === 'playing') {
      this.updateGameplay(dt, rawDt);
    } else if (this.mode === 'gameover') {
      // Gentle dramatic slow orbit around the wrecked/finished car
      this.menuYaw += rawDt * 0.25;
      const dist = 10.5;
      _camDesired.set(
        this.playerX + Math.sin(this.menuYaw) * dist,
        this.playerY + 4.2,
        this.playerZ + Math.cos(this.menuYaw) * dist,
      );
      this.camera.position.lerp(_camDesired, 1 - Math.exp(-3 * rawDt));
      this.camera.lookAt(this.playerX, this.playerY + 1.0, this.playerZ);
      this.particles.update(rawDt, this.camera);
    }

    // Keep shadow frustum centered around active vehicle for crisp shadows everywhere
    this.sunLight.position.set(this.playerX + 100, 52, this.playerZ - 92);
    this.sunLight.target.position.set(this.playerX, 0, this.playerZ);
    this.sunLight.target.updateMatrixWorld();

    // Update GPU headlights
    if (this.headlightL && this.headlightR) {
      const fwdX = -Math.sin(this.playerYaw);
      const fwdZ = -Math.cos(this.playerYaw);
      const rightX = Math.cos(this.playerYaw);
      const rightZ = -Math.sin(this.playerYaw);
      const active = this.mode === 'playing' || this.mode === 'menu';
      this.headlightL.visible = active;
      this.headlightR.visible = active;
      if (active) {
        this.headlightL.position.set(this.playerX + fwdX * 1.9 - rightX * 0.65, this.playerY + 1.05, this.playerZ + fwdZ * 1.9 - rightZ * 0.65);
        this.headlightR.position.set(this.playerX + fwdX * 1.9 + rightX * 0.65, this.playerY + 1.05, this.playerZ + fwdZ * 1.9 + rightZ * 0.65);
        _headlightTargetPos.set(this.playerX + fwdX * 18, this.playerY - 0.5, this.playerZ + fwdZ * 18);
        this.headlightTarget.position.copy(_headlightTargetPos);
        this.headlightTarget.updateMatrixWorld();
      }
    }

    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    this.hudEmitTimer += rawDt;
    if (this.hudEmitTimer >= 0.05) {
      this.hudEmitTimer = 0;
      this.emitHud(false);
    }

    this.scheduleNextFrame();
  };

  private updateMenuPreview(dt: number): void {
    if (!this.menuDragging) {
      this.menuYaw += dt * 0.34;
    }
    const gy = this.world.groundHeightAt(0, 0) + 0.25;
    this.playerRig.root.position.set(0, gy, 0);
    this.playerRig.root.rotation.set(0, this.menuYaw, 0);

    // Subtle idle engine vibration
    this.playerRig.body.position.y = Math.sin(performance.now() * 0.025) * 0.008;

    // Frame the hero vehicle slightly offset right-of-center so left-side selector rail never covers it!
    const isNarrow = this.container.clientWidth < 900;
    const camDist = isNarrow ? 7.8 : 6.7;
    const targetX = isNarrow ? 0 : -1.05;
    const targetY = gy + (isNarrow ? 1.15 : 1.02);
    _camDesired.set(
      targetX + Math.sin(0.32) * camDist * 0.45,
      gy + 1.95 + this.menuPitch * 1.4,
      camDist * 0.92,
    );
    this.camera.position.lerp(_camDesired, 1 - Math.exp(-5 * dt));
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 46, 5, dt);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(targetX, targetY, 0);

    // Ambient rivals driving gently in the background highway for living world feel!
    this.updateRivals(dt, false);
    this.particles.update(dt, this.camera);
  }

  private updateGameplay(dt: number, rawDt: number): void {
    const p = VEHICLE_MAP[this.selectedVehicle].physics;

    // Countdown timer
    this.timeLeft = Math.max(0, this.timeLeft - rawDt);
    if (this.timeLeft <= 0) {
      this.triggerGameOver('timeout');
      return;
    }

    if (this.impactCooldown > 0) this.impactCooldown -= rawDt;

    // Merged keyboard + touch inputs
    const throttle = Math.max(
      this.keys.forward ? 1 : 0,
      this.touch.forward ? 1 : 0,
      this.touch.throttleAxis,
    );
    const brake = Math.max(
      this.keys.backward ? 1 : 0,
      this.touch.backward ? 1 : 0,
      this.touch.brakeAxis,
    );
    const keySteer = (this.keys.left || this.touch.left ? 1 : 0) - (this.keys.right || this.touch.right ? 1 : 0);
    const steerInput = THREE.MathUtils.clamp(keySteer !== 0 ? keySteer : this.touch.steerAxis, -1, 1);
    const handbrake = this.keys.handbrake || this.touch.handbrake;

    // Surface classification under vehicle
    this.surface = this.world.getSurfaceAt(this.playerX, this.playerZ);
    const isOffroad = this.surface === 'dirt' || this.surface === 'grass';

    // Basis vectors (forward is -sin(yaw), -cos(yaw); right is cos(yaw), -sin(yaw))
    const fwdX = -Math.sin(this.playerYaw);
    const fwdZ = -Math.cos(this.playerYaw);
    const rightX = Math.cos(this.playerYaw);
    const rightZ = -Math.sin(this.playerYaw);

    let forwardSpeed = this.playerVx * fwdX + this.playerVz * fwdZ;
    let lateralSpeed = this.playerVx * rightX + this.playerVz * rightZ;
    const speedMag = Math.hypot(this.playerVx, this.playerVz);

    // Top speed scaled by terrain surface
    const surfaceSpeedMult = this.surface === 'asphalt' ? 1.0 : this.surface === 'shoulder' ? 0.96 : p.offroadSpeedMult;
    const effectiveMaxSpeed = p.maxSpeed * surfaceSpeedMult;

    // Longitudinal acceleration & braking / reverse
    let accel = 0;
    if (throttle > 0.01) {
      const ratio = Math.max(0, forwardSpeed / effectiveMaxSpeed);
      const torqueCurve = Math.max(0.28, 1 - ratio * ratio * 0.72);
      accel += p.accelForce * throttle * torqueCurve;
    }
    if (brake > 0.01) {
      if (forwardSpeed > 1.5) {
        accel -= p.brakeForce * brake;
      } else if (forwardSpeed > -p.reverseMaxSpeed) {
        accel -= p.accelForce * 0.72 * brake;
      }
    }
    if (handbrake && Math.abs(forwardSpeed) > 1.5) {
      // Handbrake scrubs forward speed lightly so drifts stay fast & fun
      accel -= Math.sign(forwardSpeed) * 5.2;
    }

    // Rolling resistance & aerodynamic drag
    const surfaceRollDrag = this.surface === 'grass' ? 0.65 : this.surface === 'dirt' ? 0.35 : 0.12;
    forwardSpeed += accel * dt;
    forwardSpeed *= Math.exp(-(surfaceRollDrag + Math.abs(forwardSpeed) * p.drag) * dt);
    if (Math.abs(forwardSpeed) < 0.08 && throttle < 0.01 && brake < 0.01) forwardSpeed = 0;
    forwardSpeed = THREE.MathUtils.clamp(forwardSpeed, -p.reverseMaxSpeed, effectiveMaxSpeed * 1.15);

    // Steering & arcade-weighty drift yaw
    const speedFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 7.5, 0, 1);
    const highSpeedTrim = 1 - Math.min(0.32, (Math.abs(forwardSpeed) / 56) * 0.32);
    const dirSign = forwardSpeed >= -0.4 ? 1 : -1;
    let yawRate = steerInput * p.turnRate * speedFactor * highSpeedTrim * dirSign;

    // Power-slide yaw kick when holding Spacebar OR swinging muscle car hard on dirt
    const autoDirtSlide = isOffroad && p.gripDirt < 5.0 && Math.abs(steerInput) > 0.65 && speedMag > 14;
    const sliding = (handbrake || autoDirtSlide) && speedMag > 6.5;
    if (sliding && Math.abs(steerInput) > 0.08) {
      yawRate *= p.driftYawBoost;
    }
    this.playerYaw += yawRate * dt;

    // Recompute basis after yaw update
    const nFwdX = -Math.sin(this.playerYaw);
    const nFwdZ = -Math.cos(this.playerYaw);
    const nRightX = Math.cos(this.playerYaw);
    const nRightZ = -Math.sin(this.playerYaw);

    // Lateral grip / slip model
    let baseGrip = p.gripAsphalt;
    if (this.surface === 'shoulder') baseGrip = (p.gripAsphalt + p.gripDirt) * 0.5;
    else if (this.surface === 'dirt') baseGrip = p.gripDirt;
    else if (this.surface === 'grass') baseGrip = p.gripGrass;

    const lateralGrip = sliding ? baseGrip * p.driftGripMult : baseGrip;
    lateralSpeed *= Math.exp(-lateralGrip * dt);

    // Subtle outward tail whip during power-slide initiation
    if (handbrake && Math.abs(steerInput) > 0.15 && forwardSpeed > 8) {
      lateralSpeed += steerInput * 5.2 * dt;
    }

    // Reconstruct world velocity
    this.playerVx = nFwdX * forwardSpeed + nRightX * lateralSpeed;
    this.playerVz = nFwdZ * forwardSpeed + nRightZ * lateralSpeed;

    // Integrate position
    const moveX = this.playerVx * dt;
    const moveZ = this.playerVz * dt;
    this.playerX += moveX;
    this.playerZ += moveZ;
    this.distanceMeters += Math.hypot(moveX, moveZ);

    // Natural island boundary + shallow water shoreline pushback (bridges stay fully drivable!)
    const maxCoord = this.world.playableHalfSize;
    if (Math.abs(this.playerX) > maxCoord) {
      this.playerX = Math.sign(this.playerX) * maxCoord;
      this.playerVx *= -0.4;
    }
    if (Math.abs(this.playerZ) > maxCoord) {
      this.playerZ = Math.sign(this.playerZ) * maxCoord;
      this.playerVz *= -0.4;
    }
    if (this.world.isDeepWater(this.playerX, this.playerZ)) {
      // Push gently back toward shore with sea spray splash
      this.playerX -= moveX * 1.45;
      this.playerZ -= moveZ * 1.45;
      this.playerVx *= -0.35;
      this.playerVz *= -0.35;
      this.particles.spawnDust(this.playerX, this.world.waterLevel + 0.5, this.playerZ, 0, 3.2, 0, 0xd8eef5, 1.0, 3.6, 0.72, 1.05);
    }

    // World static obstacle collision (buildings, towers, rocks, trees, barriers)
    const playerRadius = p.collisionRadius;
    for (let i = 0; i < this.world.colliders.length; i++) {
      const c = this.world.colliders[i];
      const dx = this.playerX - c.x;
      const dz = this.playerZ - c.z;
      const minD = playerRadius + c.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 1e-5) {
        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = minD - d;
        this.playerX += nx * overlap;
        this.playerZ += nz * overlap;

        const impactSpeed = -(this.playerVx * nx + this.playerVz * nz);
        if (impactSpeed > 0) {
          this.playerVx += nx * impactSpeed * 1.38;
          this.playerVz += nz * impactSpeed * 1.38;
          this.playerVx *= 0.72;
          this.playerVz *= 0.72;
          if (impactSpeed > 6.5 && this.impactCooldown <= 0) {
            const norm = Math.min(1, impactSpeed / 32);
            const dmg = Math.round(norm * (c.kind === 'building' || c.kind === 'tower' ? 18 : 11));
            this.applyDamage(dmg, impactSpeed, nx, nz);
            this.impactCooldown = 0.28;
            // Hard crash cancels active unbanked drift
            if (this.driftPoints > 0 && impactSpeed > 15) {
              this.driftPoints = 0;
              this.driftMultiplier = 1;
              this.driftTime = 0;
              this.isDrifting = false;
              this.showToast('DRIFT LOST', 'Hard collision', 'red');
            }
          }
        }
      }
    }

    // Flexible 4-wheel terrain sampling (smooth bridge ramps & bumpy off-road hill climbing!)
    const hWB = p.wheelBase * 0.5;
    const hTW = p.trackWidth * 0.5;
    const flX = this.playerX + nFwdX * hWB - nRightX * hTW;
    const flZ = this.playerZ + nFwdZ * hWB - nRightZ * hTW;
    const frX = this.playerX + nFwdX * hWB + nRightX * hTW;
    const frZ = this.playerZ + nFwdZ * hWB + nRightZ * hTW;
    const rlX = this.playerX - nFwdX * hWB - nRightX * hTW;
    const rlZ = this.playerZ - nFwdZ * hWB - nRightZ * hTW;
    const rrX = this.playerX - nFwdX * hWB + nRightX * hTW;
    const rrZ = this.playerZ - nFwdZ * hWB + nRightZ * hTW;
    const hFL = this.world.groundHeightAt(flX, flZ);
    const hFR = this.world.groundHeightAt(frX, frZ);
    const hRL = this.world.groundHeightAt(rlX, rlZ);
    const hRR = this.world.groundHeightAt(rrX, rrZ);

    const targetY = (hFL + hFR + hRL + hRR) * 0.25 + 0.08;
    const prevY = this.playerY;
    this.playerY = THREE.MathUtils.damp(this.playerY, targetY, 22, dt);
    const verticalVel = (this.playerY - prevY) / Math.max(0.001, dt);

    // Exact surface plane normal from 4 tire contacts
    const pitchSlope = ((hFL + hFR) - (hRL + hRR)) * 0.5;
    const rollSlope = ((hFR + hRR) - (hFL + hRL)) * 0.5;
    _v1.set(nFwdX * p.wheelBase, pitchSlope, nFwdZ * p.wheelBase);
    _v2.set(nRightX * p.trackWidth, rollSlope, nRightZ * p.trackWidth);
    _normal.crossVectors(_v2, _v1).normalize();
    if (_normal.y < 0) _normal.negate();
    _smoothNormal.lerp(_normal, 1 - Math.exp(-11 * dt)).normalize();

    // Update suspension pitch, roll & bounce (Buggy bounces eagerly on terrain!)
    const targetPitch = -accel * 0.003 * p.bodyPitchFactor * 14;
    const targetRoll = THREE.MathUtils.clamp(-lateralSpeed * 0.016 * p.bodyRollFactor * 12, -0.2, 0.2);
    this.chassisPitch = THREE.MathUtils.damp(this.chassisPitch, THREE.MathUtils.clamp(targetPitch, -0.14, 0.14), 8.5, dt);
    this.chassisRoll = THREE.MathUtils.damp(this.chassisRoll, targetRoll, 9.5, dt);

    const terrainBump = (Math.abs(verticalVel) * 0.045 + (isOffroad ? Math.sin(performance.now() * 0.032) * 0.014 * speedFactor : 0)) * p.suspensionBounce;
    const springF = -p.suspensionStiffness * this.chassisBob - p.suspensionDamping * this.chassisBobVel;
    this.chassisBobVel += (springF + terrainBump * 13) * dt;
    this.chassisBob = THREE.MathUtils.clamp(this.chassisBob + this.chassisBobVel * dt, -0.2, 0.24);

    // Apply transforms to vehicle model
    this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
    _qGround.setFromUnitVectors(_up, _smoothNormal);
    _qYaw.setFromAxisAngle(_up, this.playerYaw);
    this.playerRig.root.quaternion.copy(_qGround).multiply(_qYaw);

    this.playerRig.body.position.y = this.chassisBob;
    this.playerRig.body.rotation.set(this.chassisPitch, 0, this.chassisRoll);

    // Front wheel steering visuals, interior steering wheel & rolling wheel spin
    this.playerSteerAngle = THREE.MathUtils.damp(this.playerSteerAngle, steerInput * 0.52, 13, dt);
    for (const pivot of this.playerRig.frontWheelPivots) {
      pivot.rotation.y = this.playerSteerAngle;
    }
    if (this.playerRig.steeringWheel) {
      this.playerRig.steeringWheel.rotation.z = -this.playerSteerAngle * 2.2;
    }
    this.wheelSpinAngle += (forwardSpeed / p.wheelRadiusRear) * dt;
    for (const w of this.playerRig.wheelSpinners) {
      w.rotation.x = -this.wheelSpinAngle;
    }

    // Dynamic brake light & reverse light bloom intensity
    const brakingVisual = brake > 0.1 || handbrake;
    this.playerRig.brakeLightsMat.emissiveIntensity = brakingVisual ? 4.6 : 1.7;
    this.playerRig.reverseLightsMat.emissiveIntensity = forwardSpeed < -0.6 ? 3.4 : 0.1;

    // Speed & RPM calculation
    const speedKmh = Math.round(speedMag * 3.6);
    if (speedKmh > this.topSpeedKmh) this.topSpeedKmh = speedKmh;
    const speedNorm = Math.min(1, speedMag / p.maxSpeed);
    const gearNorm = (speedNorm * 4.9) % 1;
    this.rpmRatio = speedMag < 1 ? throttle * 0.3 : 0.28 + gearNorm * 0.65 + throttle * 0.1;

    // Drift & Combo System (UP TO x8 COMBO!)
    const slipAngle = speedMag > 5 ? Math.abs(Math.atan2(lateralSpeed, Math.max(2, Math.abs(forwardSpeed)))) : 0;
    const activeDriftNow = (slipAngle > 0.2 && speedMag > 9) || (handbrake && Math.abs(lateralSpeed) > 3.2 && speedMag > 8);
    if (activeDriftNow) {
      this.isDrifting = true;
      this.driftGraceTimer = 0.72;
      this.driftTime += rawDt;
      const mult = Math.min(8, 1 + Math.floor(this.driftTime / 0.85));
      this.driftMultiplier = mult;
      if (mult > this.bestCombo) this.bestCombo = mult;
      this.driftPoints += (speedMag * (2.6 + slipAngle * 5.2)) * rawDt * 1.45;
    } else if (this.isDrifting) {
      this.driftGraceTimer -= rawDt;
      if (this.driftGraceTimer <= 0) {
        this.bankDrift();
      }
    }

    // Particle FX: Dust clouds, tire skid marks, exhaust smoke
    this.emitVehicleParticles(rawDt, speedMag, forwardSpeed, throttle, activeDriftNow || handbrake);

    // Update AI Rivals & check Vehicle Takedown collisions
    this.updateRivals(dt, true);

    // Update Cargo Plane & Supply Drop Zones
    this.updateSupplyDrop(dt, rawDt);

    // Update pooled particles
    this.particles.update(dt, this.camera);

    // Update Procedural Web Audio
    const planeDist = this.supplyState.planeActive
      ? Math.hypot(this.supplyState.planeX - this.playerX, this.supplyState.planeZ - this.playerZ)
      : 9999;
    const planeProx = Math.max(0, 1 - planeDist / 210);
    const driftAudio = activeDriftNow ? Math.min(1, slipAngle * 1.65) : handbrake && speedMag > 6 ? 0.55 : 0;
    this.audio.updateVehicleAudio(true, this.rpmRatio, throttle, driftAudio, this.surface, p, planeProx);

    // Smooth Chase Camera with FOV Speed Boost & Impact Shake
    const camDist = this.cameraPreset === 0 ? 10.6 : 7.6;
    const camHeight = this.cameraPreset === 0 ? 4.15 : 2.95;
    const lagYaw = this.playerYaw - THREE.MathUtils.clamp(lateralSpeed * 0.015, -0.22, 0.22);
    const chX = this.playerX + Math.sin(lagYaw) * camDist;
    const chZ = this.playerZ + Math.cos(lagYaw) * camDist;
    const chGround = this.world.groundHeightAt(chX, chZ);
    const chY = Math.max(chGround + 1.5, this.playerY + camHeight);

    _camDesired.set(chX, chY, chZ);
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _camDesired.x, 7.5, rawDt);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _camDesired.y, 6.2, rawDt);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _camDesired.z, 7.5, rawDt);

    // Impact shake
    if (this.camShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.camShake * 0.9;
      this.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.6;
      this.camShake *= Math.exp(-10 * rawDt);
    }

    // Dynamic FOV boost at high speed!
    const targetFov = (this.cameraPreset === 0 ? 58 : 62) + speedNorm * 16;
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 4.8, rawDt);
    this.camera.updateProjectionMatrix();

    _camLookTarget.set(
      this.playerX + nFwdX * (this.cameraPreset === 0 ? 7.5 : 9.5),
      this.playerY + 1.35,
      this.playerZ + nFwdZ * (this.cameraPreset === 0 ? 7.5 : 9.5),
    );
    this.camera.lookAt(_camLookTarget);
  }

  private emitVehicleParticles(
    dt: number,
    speedMag: number,
    forwardSpeed: number,
    throttle: number,
    drifting: boolean,
  ): void {
    const isDirt = this.surface === 'dirt' || this.surface === 'grass' || this.surface === 'shoulder';

    // Exhaust smoke puffs
    this.exhaustTimer += dt;
    if (this.exhaustTimer > (throttle > 0.2 ? 0.085 : 0.22)) {
      this.exhaustTimer = 0;
      for (const tip of this.playerRig.exhaustTips) {
        _v1.copy(tip).applyQuaternion(this.playerRig.root.quaternion).add(this.playerRig.root.position);
        this.particles.spawnDust(
          _v1.x,
          _v1.y,
          _v1.z,
          (Math.random() - 0.5) * 0.8,
          0.9 + Math.random() * 0.6,
          (Math.random() - 0.5) * 0.8,
          0x484b52,
          0.26,
          0.95,
          0.55,
          throttle > 0.4 ? 0.85 : 0.65,
        );
      }
    }

    // Tire dust clouds (heavy golden ochre on dirt, light warm haze on asphalt)
    this.dustTimer += dt;
    const dustInterval = drifting ? 0.025 : isDirt && speedMag > 5 ? 0.045 : 0.095;
    if (this.dustTimer >= dustInterval && (speedMag > 6 || drifting)) {
      this.dustTimer = 0;
      const dustCol = isDirt ? 0xc29c6d : 0xb5b3ac;
      const scaleBase = isDirt ? (drifting ? 1.05 : 0.72) : drifting ? 0.78 : 0.35;
      const scaleEnd = isDirt ? (drifting ? 3.8 : 2.6) : drifting ? 2.8 : 1.3;
      const life = isDirt ? 0.85 : 0.58;
      for (const offset of this.playerRig.rearWheelOffsets) {
        _v1.copy(offset).applyQuaternion(this.playerRig.root.quaternion).add(this.playerRig.root.position);
        this.particles.spawnDust(
          _v1.x + (Math.random() - 0.5) * 0.35,
          _v1.y + 0.15,
          _v1.z + (Math.random() - 0.5) * 0.35,
          -this.playerVx * 0.08 + (Math.random() - 0.5) * 2.1,
          0.7 + Math.random() * 1.6,
          -this.playerVz * 0.08 + (Math.random() - 0.5) * 2.1,
          dustCol,
          scaleBase,
          scaleEnd,
          life,
          isDirt ? 1.0 : 0.9,
        );
      }
    }

    // Skid marks during drifting or hard braking
    this.skidTimer += dt;
    if (drifting && this.skidTimer >= 0.03 && Math.abs(forwardSpeed) > 3.5) {
      this.skidTimer = 0;
      for (const offset of this.playerRig.rearWheelOffsets) {
        _v1.copy(offset).applyQuaternion(this.playerRig.root.quaternion).add(this.playerRig.root.position);
        this.world.groundNormalAt(_v1.x, _v1.z, _v2);
        this.particles.spawnSkidMark(
          _v1.x,
          this.world.groundHeightAt(_v1.x, _v1.z),
          _v1.z,
          this.playerYaw,
          _v2,
          isDirt,
        );
      }
    }
  }

  private bankDrift(): void {
    const banked = Math.round(this.driftPoints * this.driftMultiplier);
    if (banked >= 25) {
      this.score += banked;
      this.updateBestScore();
      this.audio.playBankDrift(this.driftMultiplier);
      // Smooth drift-exit turbo kick!
      const fwdX = -Math.sin(this.playerYaw);
      const fwdZ = -Math.cos(this.playerYaw);
      const kick = Math.min(7.5, 2.2 + this.driftMultiplier * 0.7);
      this.playerVx += fwdX * kick;
      this.playerVz += fwdZ * kick;
      this.showToast(
        `+${banked} DRIFT`,
        this.driftMultiplier > 1 ? `×${this.driftMultiplier} combo · Boost!` : 'Clean power-slide',
        'gold',
      );
    }
    this.isDrifting = false;
    this.driftPoints = 0;
    this.driftMultiplier = 1;
    this.driftTime = 0;
  }

  private applyDamage(amount: number, impactSpeed: number, nx: number, nz: number): void {
    if (amount <= 0) return;
    this.armor = Math.max(0, this.armor - amount);
    this.camShake = Math.min(1.5, impactSpeed / 16);
    this.hitFlash = Math.min(0.7, amount / 24);
    this.audio.playImpact(Math.min(1, impactSpeed / 26));
    this.particles.spawnSparkBurst(
      this.playerX - nx * 1.4,
      this.playerY + 0.9,
      this.playerZ - nz * 1.4,
      14,
      0.85,
      0xffb347,
    );
    if (this.armor <= 0) {
      this.triggerGameOver('wrecked');
    }
  }

  private updateRivals(dt: number, checkCollisions: boolean): void {
    const playerSpeed = Math.hypot(this.playerVx, this.playerVz);
    const pRadius = VEHICLE_MAP[this.selectedVehicle].physics.collisionRadius;

    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      if (!r.alive) {
        // Tumbling wrecked physics!
        r.respawnTimer -= dt;
        r.tumbleVy -= 20 * dt;
        r.x += r.tumbleVx * dt;
        r.y += r.tumbleVy * dt;
        r.z += r.tumbleVz * dt;
        const gy = this.world.groundHeightAt(r.x, r.z);
        if (r.y < gy + 0.2) {
          r.y = gy + 0.2;
          r.tumbleVy = Math.abs(r.tumbleVy) * 0.35;
          r.tumbleVx *= 0.72;
          r.tumbleVz *= 0.72;
        }
        r.tumblePitch += r.tumbleSpin * dt;
        r.tumbleRoll += r.tumbleSpin * 0.7 * dt;
        r.rig.root.position.set(r.x, r.y, r.z);
        r.rig.body.rotation.set(r.tumblePitch, 0, r.tumbleRoll);
        if (Math.random() < 0.22) {
          this.particles.spawnDust(r.x, r.y + 1.0, r.z, 0, 2.2, 0, 0x363434, 0.7, 2.5, 0.75, 0.9);
        }
        if (r.respawnTimer <= 0) {
          r.alive = true;
          r.tumblePitch = 0;
          r.tumbleRoll = 0;
          r.waypointIdx = (r.waypointIdx + 8) % r.road.points.length;
          this.placeRivalAtWaypoint(r);
        }
        continue;
      }

      if (r.hitCooldown > 0) r.hitCooldown -= dt;

      // Navigate along road waypoints
      const pts = r.road.points;
      const wp = pts[r.waypointIdx];
      const nextIdx = (r.waypointIdx + r.dir + pts.length) % pts.length;
      const np = pts[nextIdx];
      const sdx = np.x - wp.x;
      const sdz = np.z - wp.z;
      const sLen = Math.max(1e-4, Math.hypot(sdx, sdz));
      const nx = -sdz / sLen;
      const nz = sdx / sLen;

      const tx = wp.x + nx * r.laneOffset;
      const tz = wp.z + nz * r.laneOffset;
      const toX = tx - r.x;
      const toZ = tz - r.z;
      const dist = Math.hypot(toX, toZ);
      if (dist < 10) {
        if (!r.road.closed && (r.waypointIdx === 0 || r.waypointIdx === pts.length - 1)) {
          r.dir = r.dir === 1 ? -1 : 1;
        }
        r.waypointIdx = (r.waypointIdx + r.dir + pts.length) % pts.length;
      }

      const desiredYaw = Math.atan2(-toX, -toZ);
      let dYaw = desiredYaw - r.yaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      r.yaw += THREE.MathUtils.clamp(dYaw, -2.2 * dt, 2.2 * dt);

      r.speed = THREE.MathUtils.damp(r.speed, r.targetSpeed, 2.5, dt);
      r.x += -Math.sin(r.yaw) * r.speed * dt;
      r.z += -Math.cos(r.yaw) * r.speed * dt;
      r.y = this.world.groundHeightAt(r.x, r.z) + 0.1;

      r.rig.root.position.set(r.x, r.y, r.z);
      this.world.groundNormalAt(r.x, r.z, _normal);
      _qGround.setFromUnitVectors(_up, _normal);
      _qYaw.setFromAxisAngle(_up, r.yaw);
      r.rig.root.quaternion.copy(_qGround).multiply(_qYaw);
      for (const w of r.rig.wheelSpinners) {
        w.rotation.x -= (r.speed / 0.4) * dt;
      }

      // Check collision / Takedown with player
      if (checkCollisions && r.hitCooldown <= 0) {
        const dx = this.playerX - r.x;
        const dz = this.playerZ - r.z;
        const minD = pRadius + r.collisionRadius;
        const dSq = dx * dx + dz * dz;
        if (dSq < minD * minD && dSq > 1e-5) {
          const d = Math.sqrt(dSq);
          const cnx = dx / d;
          const cnz = dz / d;
          const overlap = minD - d;
          this.playerX += cnx * overlap * 0.55;
          this.playerZ += cnz * overlap * 0.55;
          r.x -= cnx * overlap * 0.45;
          r.z -= cnz * overlap * 0.45;

          const rVx = -Math.sin(r.yaw) * r.speed;
          const rVz = -Math.cos(r.yaw) * r.speed;
          const relSpeed = Math.hypot(this.playerVx - rVx, this.playerVz - rVz);

          if (playerSpeed >= 13.5 && relSpeed >= 12.0) {
            // TAKEDOWN! Reward aggressive high-speed ram!
            r.alive = false;
            r.respawnTimer = 6.5;
            r.tumbleVx = -cnx * Math.max(16, playerSpeed * 0.85) + (Math.random() - 0.5) * 6;
            r.tumbleVz = -cnz * Math.max(16, playerSpeed * 0.85) + (Math.random() - 0.5) * 6;
            r.tumbleVy = 8.5 + Math.random() * 4;
            r.tumbleSpin = (Math.random() > 0.5 ? 1 : -1) * (4.5 + Math.random() * 3.5);

            this.playerVx *= 0.82;
            this.playerVz *= 0.82;
            this.score += 150;
            this.takedowns += 1;
            this.updateBestScore();
            this.armor = Math.max(1, this.armor - 4); // small graze damage for thrilling risk/reward
            this.slowMoTimer = 0.24; // juicy slow-mo impact feel!
            this.camShake = 1.4;
            this.hitFlash = 0.25;
            this.audio.playTakedown();
            this.particles.spawnSparkBurst(
              (this.playerX + r.x) * 0.5,
              this.playerY + 1.1,
              (this.playerZ + r.z) * 0.5,
              34,
              1.35,
              0xffcb57,
            );
            this.showToast('VEHICLE TAKEDOWN', '+150 PTS', 'gold');
          } else {
            // Minor bump
            r.hitCooldown = 0.5;
            this.playerVx += cnx * 6.5;
            this.playerVz += cnz * 6.5;
            this.applyDamage(6, relSpeed + 8, cnx, cnz);
          }
        }
      }
    }
  }

  private launchSupplyDrop(): void {
    const candidates = this.world.supplyCandidates;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    const angle = Math.random() * Math.PI * 2;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);

    this.supplyState.active = true;
    this.supplyState.planeActive = true;
    this.supplyState.planeDropX = pick.x;
    this.supplyState.planeDropZ = pick.z;
    this.supplyState.planeDirX = dirX;
    this.supplyState.planeDirZ = dirZ;
    this.supplyState.planeX = pick.x - dirX * 260;
    this.supplyState.planeZ = pick.z - dirZ * 260;
    this.supplyState.planeY = 58;
    this.supplyState.crateDropped = false;
    this.supplyState.crateLanded = false;
    this.supplyState.crateX = pick.x;
    this.supplyState.crateZ = pick.z;
    this.supplyState.crateY = 56;
    this.supplyState.groundY = this.world.groundHeightAt(pick.x, pick.z);
    this.supplyState.ageTimer = 0;

    this.cargoPlane.group.visible = true;
    this.cargoPlane.group.rotation.y = Math.atan2(-dirX, -dirZ);
    this.supplyDropObj.group.visible = false;
    this.supplyDropObj.chuteGroup.visible = true;
    this.showToast('AIR-DROP INBOUND', 'Follow the red flare', 'red');
  }

  private updateSupplyDrop(dt: number, rawDt: number): void {
    const s = this.supplyState;
    if (!s.active) {
      s.cooldownTimer -= rawDt;
      if (s.cooldownTimer <= 0) {
        this.launchSupplyDrop();
      }
      return;
    }

    // Move cargo plane overhead
    if (s.planeActive) {
      const planeSpeed = 52;
      s.planeX += s.planeDirX * planeSpeed * dt;
      s.planeZ += s.planeDirZ * planeSpeed * dt;
      this.cargoPlane.group.position.set(s.planeX, s.planeY, s.planeZ);
      for (const prop of this.cargoPlane.propellers) {
        prop.rotation.z += dt * 32;
      }

      if (!s.crateDropped) {
        const distToDrop = Math.hypot(s.planeX - s.planeDropX, s.planeZ - s.planeDropZ);
        if (distToDrop < 12) {
          s.crateDropped = true;
          s.crateX = s.planeX;
          s.crateZ = s.planeZ;
          s.crateY = s.planeY - 3;
          s.groundY = this.world.groundHeightAt(s.crateX, s.crateZ);
          this.supplyDropObj.group.visible = true;
          this.supplyDropObj.chuteGroup.visible = true;
        }
      }

      if (Math.hypot(s.planeX - s.planeDropX, s.planeZ - s.planeDropZ) > 360) {
        s.planeActive = false;
        this.cargoPlane.group.visible = false;
      }
    }

    if (!s.crateDropped) return;

    s.ageTimer += rawDt;

    if (!s.crateLanded) {
      // Gentle billowing parachute descent
      s.crateY -= 8.8 * dt;
      this.supplyDropObj.chuteGroup.rotation.z = Math.sin(performance.now() * 0.0028) * 0.14;
      if (s.crateY <= s.groundY + 0.08) {
        s.crateY = s.groundY + 0.08;
        s.crateLanded = true;
        this.supplyDropObj.chuteGroup.visible = false;
        this.particles.spawnDust(s.crateX, s.crateY + 0.4, s.crateZ, 0, 1.5, 0, 0xcab087, 1.8, 5.2, 1.1, 1.0);
      }
    }

    this.supplyDropObj.group.position.set(s.crateX, s.crateY, s.crateZ);
    // Pulse glowing ring & flare beacon slightly
    const pulse = 1 + Math.sin(performance.now() * 0.006) * 0.08;
    this.supplyDropObj.zoneRing.scale.set(pulse, 1, pulse);
    this.supplyDropObj.flareLight.intensity = 7 + Math.sin(performance.now() * 0.015) * 2.5;

    // Emit tall rising crimson-red smoke flare plume
    s.smokeTimer += rawDt;
    if (s.smokeTimer >= 0.095) {
      s.smokeTimer = 0;
      this.particles.spawnDust(
        s.crateX + 1.2 + (Math.random() - 0.5) * 0.6,
        s.crateY + 1.0,
        s.crateZ + 0.8 + (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * 1.4,
        8.2 + Math.random() * 2.6,
        (Math.random() - 0.5) * 1.4,
        0xe8312a,
        1.1,
        4.6,
        2.3,
        1.15,
      );
    }

    // Check pickup zone collision (awards +500 PTS, +10s bonus time, +40% armor!)
    const pDist = Math.hypot(this.playerX - s.crateX, this.playerZ - s.crateZ);
    if (s.crateY - s.groundY < 5.5 && pDist <= 10.6) {
      this.score += 500;
      this.timeLeft += 10;
      this.supplyDropsCollected += 1;
      this.armor = Math.min(this.armorMax, this.armor + this.armorMax * 0.4);
      this.updateBestScore();
      this.audio.playSupplyPickup();
      this.particles.spawnSparkBurst(s.crateX, s.crateY + 1.4, s.crateZ, 28, 1.2, 0xff5a4a);
      this.showToast('SUPPLY DROP +500', '+10s Time · +40% Armor', 'red');
      s.active = false;
      s.cooldownTimer = 21;
      this.supplyDropObj.group.visible = false;
      return;
    }

    // Despawn stale drop after 44s so a fresh one arrives elsewhere
    if (s.ageTimer > 44) {
      s.active = false;
      s.cooldownTimer = 6;
      this.supplyDropObj.group.visible = false;
    }
  }

  private triggerGameOver(reason: GameOverReason): void {
    if (this.isDrifting) this.bankDrift();
    this.mode = 'gameover';
    this.gameOverReason = reason;
    this.updateBestScore();
    this.audio.updateVehicleAudio(false, 0, 0, 0, 'asphalt', VEHICLE_MAP[this.selectedVehicle].physics, 0);
    if (reason === 'wrecked') {
      this.particles.spawnSparkBurst(this.playerX, this.playerY + 1.2, this.playerZ, 40, 1.4, 0xff6b35);
      this.particles.spawnDust(this.playerX, this.playerY + 1.4, this.playerZ, 0, 3.2, 0, 0x262424, 1.6, 5.5, 1.6, 1.0);
    }
    this.emitHud(true);
  }

  private updateBestScore(): void {
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      try {
        localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
      } catch {
        // ignore
      }
    }
  }

  private emitHud(force: boolean): void {
    if (!force && this.disposed) return;
    const speedMag = Math.hypot(this.playerVx, this.playerVz);
    const speedKmh = Math.round(speedMag * 3.6);
    const fwdX = -Math.sin(this.playerYaw);
    const fwdZ = -Math.cos(this.playerYaw);
    const fwdSpeed = this.playerVx * fwdX + this.playerVz * fwdZ;
    let gear: number | 'R' | 'N' = 'N';
    if (fwdSpeed < -0.8) gear = 'R';
    else if (speedKmh > 1) gear = Math.min(6, Math.max(1, Math.ceil(speedKmh / 32)));

    const supplyActive = this.supplyState.active && this.supplyState.crateDropped;
    const supplyDist = supplyActive
      ? Math.round(Math.hypot(this.supplyState.crateX - this.playerX, this.supplyState.crateZ - this.playerZ))
      : 0;

    this.onHudUpdate({
      mode: this.mode,
      vehicleId: this.selectedVehicle,
      speedKmh,
      rpmRatio: this.rpmRatio,
      gear,
      score: this.score,
      bestScore: this.bestScore,
      timeLeft: this.timeLeft,
      armorPct: Math.round((this.armor / this.armorMax) * 100),
      isDrifting: this.isDrifting,
      driftPoints: Math.round(this.driftPoints),
      driftMultiplier: this.driftMultiplier,
      surface: this.surface,
      takedowns: this.takedowns,
      supplyDrops: this.supplyDropsCollected,
      bestCombo: this.bestCombo,
      topSpeedKmh: this.topSpeedKmh,
      distanceKm: this.distanceMeters / 1000,
      gameOverReason: this.gameOverReason,
      supplyDropActive: supplyActive,
      supplyDropDistance: supplyDist,
      supplyDropX: this.supplyState.crateX,
      supplyDropZ: this.supplyState.crateZ,
      supplyDropLanded: this.supplyState.crateLanded,
      playerX: this.playerX,
      playerZ: this.playerZ,
      playerYaw: this.playerYaw,
      rivals: this.rivals.map((r) => ({ x: r.x, z: r.z, yaw: r.yaw, alive: r.alive })),
      muted: this.audio.isMuted(),
      cameraLabel: this.cameraPreset === 0 ? 'Chase' : 'Close',
      toast: this.toast,
      hitFlash: this.hitFlash,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);

    Object.values(this.customVehicles).forEach((entry) => {
      if (entry) {
        this.scene.remove(entry.loaded.rig.root);
        this.disposeVehicleRig(entry.loaded.rig, true);
      }
    });
    this.customVehicles = {};

    this.audio.dispose();
    this.particles.dispose();
    if (this.customWorld) {
      this.customWorld.dispose();
      this.customWorld = null;
    }
    this.builtInWorld.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
