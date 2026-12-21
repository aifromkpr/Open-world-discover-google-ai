import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  type AiMission,
  CAMERA_MODE_LABELS,
  type CameraMode,
  type CameraSettings,
  DEFAULT_CAMERA_SETTINGS,
  DEFAULT_ENVIRONMENT_COLORS,
  DEFAULT_GRAPHICS_SETTINGS,
  DEFAULT_UPGRADES,
  type GameMode,
  type GameOverReason,
  GRAPHICS_PRESETS,
  type GraphicsSettings,
  type HudSnapshot,
  type HudToast,
  type InputState,
  type MapLandmark,
  type SurfaceType,
  VEHICLE_MAP,
  type VehicleId,
  type VehicleUpgrades,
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
const COINS_KEY = 'battle_drive_coins_v1';
const UPGRADES_KEY = 'battle_drive_upgrades_v1';
const GRAPHICS_KEY = 'battle_drive_graphics_v1';
const CAMERA_KEY = 'battle_drive_camera_v1';
const FIXED_PHYSICS_DT = 1 / 60;
const GRAVITY = 9.81;
const GAME_DURATION = 120; // seconds
const RIVAL_COUNT = 7;

interface CoinItem {
  x: number;
  y: number;
  z: number;
  bonus: boolean;
  collected: boolean;
  respawnTimer: number;
  phase: number;
  instIdx: number;
}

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
  private hemiLight!: THREE.HemisphereLight;
  private rimLight!: THREE.DirectionalLight;
  private sunOffset = new THREE.Vector3(95, 118, -75);
  private currentShadowSize = 2048;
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
  private selectedVehicle: VehicleId = 'buggy';
  private playerRig!: VehicleRig;
  private customVehicles: Partial<Record<VehicleId, CustomVehicleEntry>> = {};
  private playerX = 0;
  private playerY = 0;
  private playerZ = 18;
  private playerYaw = 0; // 0 faces -Z
  private playerVx = 0;
  private playerVy = 0;
  private playerVz = 0;
  private playerGrounded = true;
  private smoothSteer = 0;
  private playerSteerAngle = 0;
  private wheelSpinAngle = 0;
  private chassisPitch = 0;
  private chassisRoll = 0;
  private chassisBob = 0;
  private chassisBobVel = 0;
  private lastAccel = 0;
  private rolloverTimer = 0;
  private rolloverWarned = false;
  private physicsAccum = 0;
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

  // Rewards, coins, upgrades & AI missions
  private coins = 0;
  private runCoins = 0;
  private coinStreak = 0;
  private coinStreakTimer = 0;
  private upgrades: VehicleUpgrades = { ...DEFAULT_UPGRADES };
  private graphics: GraphicsSettings = { ...DEFAULT_GRAPHICS_SETTINGS };
  private activeMission: AiMission | null = null;
  private missionBaseDistance = 0;
  private coinGroup: THREE.Group = new THREE.Group();
  private coinMesh: THREE.InstancedMesh | null = null;
  private megaCoinMesh: THREE.InstancedMesh | null = null;
  private coinItems: CoinItem[] = [];
  private coinDummy = new THREE.Object3D();

  // Effects & Camera
  private cameraPreset: CameraMode = 0; // 0 = 3rd Person, 1 = Close Rear, 2 = Wide Far, 3 = Hood
  private cameraSettings: CameraSettings = { ...DEFAULT_CAMERA_SETTINGS };
  private camYaw = Math.PI;
  private camLagDist = 0;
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
  private fps = 60;
  private fpsFrames = 0;
  private fpsAccum = 0;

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
      const savedCoins = localStorage.getItem(COINS_KEY);
      if (savedCoins) this.coins = Math.max(0, parseInt(savedCoins, 10) || 0);
      const savedUpgrades = localStorage.getItem(UPGRADES_KEY);
      if (savedUpgrades) {
        this.upgrades = { ...DEFAULT_UPGRADES, ...(JSON.parse(savedUpgrades) as Partial<VehicleUpgrades>) };
      }
      const savedGraphics = localStorage.getItem(GRAPHICS_KEY);
      if (savedGraphics) {
        const parsed = JSON.parse(savedGraphics) as Partial<GraphicsSettings>;
        const presetKey = parsed.preset && GRAPHICS_PRESETS[parsed.preset] ? parsed.preset : DEFAULT_GRAPHICS_SETTINGS.preset;
        this.graphics = {
          ...DEFAULT_GRAPHICS_SETTINGS,
          ...GRAPHICS_PRESETS[presetKey],
          ...parsed,
          preset: presetKey,
          timeOfDay:
            parsed.timeOfDay === 'day' || parsed.timeOfDay === 'sunset' || parsed.timeOfDay === 'night'
              ? parsed.timeOfDay
              : DEFAULT_GRAPHICS_SETTINGS.timeOfDay,
          shadowQuality:
            parsed.shadowQuality === 'off' ||
            parsed.shadowQuality === 'low' ||
            parsed.shadowQuality === 'medium' ||
            parsed.shadowQuality === 'high'
              ? parsed.shadowQuality
              : parsed.shadows === false
                ? 'off'
                : DEFAULT_GRAPHICS_SETTINGS.shadowQuality,
          exposure:
            typeof parsed.exposure === 'number' && Number.isFinite(parsed.exposure)
              ? THREE.MathUtils.clamp(parsed.exposure, 0.55, 1.35)
              : DEFAULT_GRAPHICS_SETTINGS.exposure,
          fogDensity:
            typeof parsed.fogDensity === 'number' && Number.isFinite(parsed.fogDensity)
              ? THREE.MathUtils.clamp(parsed.fogDensity, 0, 1)
              : DEFAULT_GRAPHICS_SETTINGS.fogDensity,
          colors: {
            ...DEFAULT_ENVIRONMENT_COLORS,
            ...(parsed.colors ?? {}),
          },
        };
      }
      const savedCamera = localStorage.getItem(CAMERA_KEY);
      if (savedCamera) {
        const parsedCam = JSON.parse(savedCamera) as Partial<CameraSettings>;
        this.cameraSettings = {
          distance:
            typeof parsedCam.distance === 'number' && Number.isFinite(parsedCam.distance)
              ? THREE.MathUtils.clamp(parsedCam.distance, 5, 16)
              : DEFAULT_CAMERA_SETTINGS.distance,
          height:
            typeof parsedCam.height === 'number' && Number.isFinite(parsedCam.height)
              ? THREE.MathUtils.clamp(parsedCam.height, 2, 8)
              : DEFAULT_CAMERA_SETTINGS.height,
          angleDeg:
            typeof parsedCam.angleDeg === 'number' && Number.isFinite(parsedCam.angleDeg)
              ? THREE.MathUtils.clamp(parsedCam.angleDeg, -12, 24)
              : DEFAULT_CAMERA_SETTINGS.angleDeg,
          shakeEnabled:
            typeof parsedCam.shakeEnabled === 'boolean'
              ? parsedCam.shakeEnabled
              : DEFAULT_CAMERA_SETTINGS.shakeEnabled,
        };
      }
    } catch {
      // ignore storage errors
    }

    // 1. Renderer setup
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && this.graphics.antialiasing,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.graphics.exposure;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.graphics.shadows && this.graphics.shadowQuality !== 'off';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Rich Late-Afternoon Atmosphere & Studio Environment Reflection
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x88a4bd);
    this.scene.fog = new THREE.FogExp2(0x9cb0bd, 0.00215);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.08).texture;
    pmrem.dispose();

    // 3. Camera
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.35, 1650);
    this.camera.position.set(5, 2.8, 7.5);

    // 4. Dynamic daylight / sunset / night lighting rig (zero extra lights for high FPS)
    const hemi = new THREE.HemisphereLight(0x9bc4ec, 0x3a3225, 0.8);
    this.scene.add(hemi);
    this.hemiLight = hemi;

    const sun = new THREE.DirectionalLight(0xfff1d6, 2.0);
    sun.position.set(95, 118, -75);
    sun.castShadow = !this.isSoftwareGl;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    this.currentShadowSize = 1024;
    const sd = 75;
    sun.shadow.camera.left = -sd;
    sun.shadow.camera.right = sd;
    sun.shadow.camera.top = sd;
    sun.shadow.camera.bottom = -sd;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 280;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;

    const rim = new THREE.DirectionalLight(0x8ab4dc, 0.38);
    rim.position.set(-80, 36, 70);
    this.scene.add(rim);
    this.rimLight = rim;

    // Dynamic vehicle headlights (balanced intensity so asphalt never washes out)
    if (!this.isSoftwareGl) {
      this.scene.add(this.headlightTarget);
      const hlL = new THREE.SpotLight(0xffeac0, 9.5, 42, Math.PI / 5.5, 0.6, 1.6);
      const hlR = new THREE.SpotLight(0xffeac0, 9.5, 42, Math.PI / 5.5, 0.6, 1.6);
      hlL.target = this.headlightTarget;
      hlR.target = this.headlightTarget;
      this.scene.add(hlL, hlR);
      this.headlightL = hlL;
      this.headlightR = hlR;
    }

    // 5. Post-processing UnrealBloom (high threshold so ONLY lights, flares & sparks glow — never ground/buildings!)
    if (!this.isSoftwareGl) {
      const composer = new EffectComposer(this.renderer);
      composer.addPass(new RenderPass(this.scene, this.camera));
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.floor(width / 2), Math.floor(height / 2)),
        0.18,
        0.35,
        1.45,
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

    // Spawn spinning gold coins & mega-coins along the road network
    this.scene.add(this.coinGroup);
    this.spawnWorldCoins();

    // Apply saved graphics settings
    this.applyGraphicsSettings(this.graphics, false);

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
    const csMat = this.playerRig.contactShadow?.material as THREE.MeshBasicMaterial | undefined;
    if (csMat && 'opacity' in csMat) {
      csMat.opacity = this.graphics.ambientOcclusion ? 0.78 : 0.44;
    }
    this.scene.add(this.playerRig.root);
    this.armorMax = this.getEffectiveArmorMax(id);
    this.armor = this.armorMax;
    if (this.mode === 'menu') {
      this.positionMenuView();
    }
    this.emitHud(true);
  }

  private getEffectiveArmorMax(id: VehicleId): number {
    return Math.round(VEHICLE_MAP[id].physics.armorMax * (1 + this.upgrades.armor * 0.2));
  }

  public setUpgrades(upgrades: VehicleUpgrades): void {
    this.upgrades = { ...upgrades };
    try {
      localStorage.setItem(UPGRADES_KEY, JSON.stringify(this.upgrades));
    } catch {
      // ignore
    }
    const nextMax = this.getEffectiveArmorMax(this.selectedVehicle);
    if (nextMax > this.armorMax) {
      this.armor += nextMax - this.armorMax;
    }
    this.armorMax = nextMax;
    this.armor = Math.min(this.armor, this.armorMax);
    this.emitHud(true);
  }

  public addCoins(amount: number): void {
    const delta = Math.round(amount);
    if (delta === 0) return;
    this.coins = Math.max(0, this.coins + delta);
    try {
      localStorage.setItem(COINS_KEY, String(this.coins));
    } catch {
      // ignore
    }
    this.emitHud(true);
  }

  public setActiveMission(mission: AiMission | null): void {
    this.activeMission = mission ? { ...mission } : null;
    this.missionBaseDistance = this.distanceMeters / 1000;
    this.emitHud(true);
  }

  private updateMissionProgress(kind: AiMission['goalType'], valueDelta: number): void {
    const m = this.activeMission;
    if (!m || m.completed) return;
    if (m.goalType !== kind) return;
    if (kind === 'distance') {
      m.progress = Number(Math.max(0, this.distanceMeters / 1000 - this.missionBaseDistance).toFixed(2));
    } else {
      m.progress += valueDelta;
    }
    if (m.progress >= m.target) {
      m.progress = m.target;
      m.completed = true;
      this.addCoins(m.rewardCoins);
      this.score += m.rewardCoins * 2;
      this.updateBestScore();
      this.audio.playRewardClaim();
      this.showToast(`MISSION DONE: +${m.rewardCoins} COINS`, m.title, 'purple');
    }
  }

  public applyGraphicsSettings(settings: GraphicsSettings, persist = true): void {
    const mergedColors = {
      ...DEFAULT_ENVIRONMENT_COLORS,
      ...(settings.colors ?? {}),
    };
    const effectiveShadowQuality =
      !settings.shadows || settings.shadowQuality === 'off' ? 'off' : settings.shadowQuality;
    this.graphics = {
      ...settings,
      shadows: effectiveShadowQuality !== 'off',
      shadowQuality: effectiveShadowQuality,
      exposure: THREE.MathUtils.clamp(settings.exposure, 0.55, 1.35),
      fogDensity: THREE.MathUtils.clamp(settings.fogDensity, 0, 1),
      colors: mergedColors,
    };

    if (persist) {
      try {
        localStorage.setItem(GRAPHICS_KEY, JSON.stringify(this.graphics));
      } catch {
        // ignore
      }
    }

    const baseDpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const effDpr = Math.max(0.55, baseDpr * THREE.MathUtils.clamp(this.graphics.resolutionScale, 0.55, 1.0));
    this.renderer.setPixelRatio(effDpr);
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.renderer.toneMappingExposure = this.graphics.exposure;

    // Soft shadows with dynamic map size (reallocate only when changed)
    const allowShadows = !this.isSoftwareGl && this.graphics.shadows && this.graphics.shadowQuality !== 'off';
    this.renderer.shadowMap.enabled = allowShadows;
    this.sunLight.castShadow = allowShadows;
    if (allowShadows) {
      const targetSize =
        this.graphics.shadowQuality === 'high'
          ? 2048
          : this.graphics.shadowQuality === 'low'
            ? 512
            : 1024;
      if (targetSize !== this.currentShadowSize) {
        this.currentShadowSize = targetSize;
        this.sunLight.shadow.mapSize.set(targetSize, targetSize);
        if (this.sunLight.shadow.map) {
          this.sunLight.shadow.map.dispose();
          this.sunLight.shadow.map = null;
        }
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    // Time of day lighting, atmosphere & headlights
    const skyBase = new THREE.Color(mergedColors.sky);
    const fogBase = new THREE.Color(mergedColors.fog);
    const ao = this.graphics.ambientOcclusion;
    let bgColor: THREE.Color;
    let fogColor: THREE.Color;
    let headlightIntensity = 3.5;

    if (this.graphics.timeOfDay === 'night') {
      this.sunOffset.set(-65, 92, 65);
      this.sunLight.color.setHex(0x9eb8ea);
      this.sunLight.intensity = 0.72;
      this.hemiLight.color.setHex(0x2a3b5c);
      this.hemiLight.groundColor.setHex(ao ? 0x0c1118 : 0x1a2230);
      this.hemiLight.intensity = ao ? 0.42 : 0.48;
      this.rimLight.color.setHex(0x4d6b9c);
      this.rimLight.intensity = 0.28;
      bgColor = skyBase.clone().multiplyScalar(0.14).lerp(new THREE.Color('#0c1526'), 0.6);
      fogColor = fogBase.clone().multiplyScalar(0.18).lerp(new THREE.Color('#0f1a2c'), 0.55);
      headlightIntensity = 22;
    } else if (this.graphics.timeOfDay === 'sunset') {
      this.sunOffset.set(125, 38, -95);
      this.sunLight.color.setHex(0xffb46a);
      this.sunLight.intensity = 1.85;
      this.hemiLight.color.setHex(0x8aa2c9);
      this.hemiLight.groundColor.setHex(ao ? 0x2c1f16 : 0x523b2a);
      this.hemiLight.intensity = ao ? 0.56 : 0.64;
      this.rimLight.color.setHex(0xe08d6c);
      this.rimLight.intensity = 0.36;
      bgColor = skyBase.clone().multiply(new THREE.Color('#c88a68')).lerp(new THREE.Color('#d98c58'), 0.35);
      fogColor = fogBase.clone().lerp(new THREE.Color('#d89c72'), 0.42);
      headlightIntensity = 11;
    } else {
      this.sunOffset.set(95, 118, -75);
      this.sunLight.color.setHex(0xfff1d6);
      this.sunLight.intensity = 2.0;
      this.hemiLight.color.setHex(0x9bc4ec);
      this.hemiLight.groundColor.setHex(ao ? 0x342c20 : 0x615540);
      this.hemiLight.intensity = ao ? 0.78 : 0.88;
      this.rimLight.color.setHex(0x8ab4dc);
      this.rimLight.intensity = 0.38;
      bgColor = skyBase.clone().lerp(fogBase, 0.26);
      fogColor = fogBase.clone();
      headlightIntensity = 3.5;
    }

    this.scene.background = bgColor;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(fogColor);
    }
    this.sunLight.position.set(
      this.playerX + this.sunOffset.x,
      this.sunOffset.y,
      this.playerZ + this.sunOffset.z,
    );

    if (this.headlightL && this.headlightR) {
      this.headlightL.intensity = headlightIntensity;
      this.headlightR.intensity = headlightIntensity;
    }

    // Lightweight contact-shadow ambient occlusion
    if (this.playerRig?.contactShadow) {
      const csMat = this.playerRig.contactShadow.material as THREE.MeshBasicMaterial | undefined;
      if (csMat && 'opacity' in csMat) {
        csMat.opacity = ao ? 0.78 : 0.44;
      }
    }

    if (this.bloomPass) {
      this.bloomPass.enabled = !this.isSoftwareGl && this.graphics.bloom;
    }
    if (this.composer) {
      this.composer.setPixelRatio(effDpr);
      this.composer.setSize(w, h);
    }

    const isBigMap = Boolean(this.customWorld);
    let baseFog: number;
    if (this.graphics.drawDistance === 'near') {
      this.camera.far = isBigMap ? 980 : 720;
      baseFog = isBigMap ? 0.00145 : 0.00285;
    } else if (this.graphics.drawDistance === 'far') {
      this.camera.far = isBigMap ? 2800 : 1650;
      baseFog = isBigMap ? 0.00058 : 0.00155;
    } else {
      this.camera.far = isBigMap ? 1950 : 1200;
      baseFog = isBigMap ? 0.00088 : 0.0021;
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      // fogDensity 0.0 => almost clear air; 0.42 => balanced natural horizon; 1.0 => heavy haze
      const mult = this.graphics.fogDensity * 2.2;
      this.scene.fog.density = Math.max(0.00004, baseFog * mult);
    }
    this.camera.updateProjectionMatrix();

    // Update sky, water reflections, terrain, roads & buildings in active world
    this.world.applyEnvironmentStyle?.({
      grassColor: mergedColors.grass,
      terrainColor: mergedColors.terrain,
      roadColor: mergedColors.road,
      skyColor: mergedColors.sky,
      fogColor: mergedColors.fog,
      buildingColor: mergedColors.building,
      timeOfDay: this.graphics.timeOfDay,
      waterReflections: this.graphics.waterReflections,
      ambientOcclusion: this.graphics.ambientOcclusion,
      drawDistance: this.graphics.drawDistance,
    });

    this.emitHud(true);
  }

  public getGraphicsSettings(): GraphicsSettings {
    return { ...this.graphics, colors: { ...this.graphics.colors } };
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
    this.applyGraphicsSettings(this.graphics, false);
    this.respawnRivalsForCurrentWorld();
    this.spawnWorldCoins();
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
    this.applyGraphicsSettings(this.graphics, false);
    this.respawnRivalsForCurrentWorld();
    this.spawnWorldCoins();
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

  private clearWorldCoins(): void {
    if (this.coinMesh) {
      this.coinGroup.remove(this.coinMesh);
      this.coinMesh.geometry.dispose();
      (this.coinMesh.material as THREE.Material).dispose();
      this.coinMesh = null;
    }
    if (this.megaCoinMesh) {
      this.coinGroup.remove(this.megaCoinMesh);
      this.megaCoinMesh.geometry.dispose();
      (this.megaCoinMesh.material as THREE.Material).dispose();
      this.megaCoinMesh = null;
    }
    this.coinItems = [];
  }

  private spawnWorldCoins(): void {
    this.clearWorldCoins();
    const regular: CoinItem[] = [];
    const bonuses: CoinItem[] = [];
    const seenKeys = new Set<string>();

    const tryAdd = (x: number, z: number, bonus: boolean) => {
      if (regular.length + bonuses.length >= 260) return;
      const key = `${Math.round(x / 12)}_${Math.round(z / 12)}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      const y = this.world.groundHeightAt(x, z) + (bonus ? 1.55 : 1.15);
      const item: CoinItem = {
        x,
        y,
        z,
        bonus,
        collected: false,
        respawnTimer: 0,
        phase: (x * 0.05 + z * 0.07) % (Math.PI * 2),
        instIdx: bonus ? bonuses.length : regular.length,
      };
      if (bonus) bonuses.push(item);
      else regular.push(item);
    };

    // Place enticing coin ribbons down the 5 km central highway & road network
    this.world.roads.forEach((road, rIdx) => {
      const stepDist = road.id === 'highway-5km' ? 36 : rIdx < 5 ? 65 : 95;
      const pts = road.points;
      let acc = 0;
      let coinCount = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const segLen = Math.hypot(b.x - a.x, b.z - a.z);
        if (segLen < 1) continue;
        const ux = (b.x - a.x) / segLen;
        const uz = (b.z - a.z) / segLen;
        let d = stepDist - acc;
        while (d < segLen) {
          const laneShift = road.id === 'highway-5km' ? Math.sin(coinCount * 0.35) * 4.2 : 0;
          const cx = a.x + ux * d - uz * laneShift;
          const cz = a.z + uz * d + ux * laneShift;
          // Skip right on top of garage spawn spot
          if (Math.hypot(cx, cz) > 18) {
            coinCount++;
            tryAdd(cx, cz, coinCount % 7 === 0);
          }
          d += stepDist;
        }
        acc = segLen - (d - stepDist);
      }
    });

    this.coinItems = [...regular, ...bonuses];

    if (regular.length > 0) {
      const geo = new THREE.CylinderGeometry(0.92, 0.92, 0.22, 14);
      geo.rotateZ(Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffcf3b,
        emissive: 0xd98a12,
        emissiveIntensity: 0.72,
        metalness: 0.88,
        roughness: 0.22,
      });
      this.coinMesh = new THREE.InstancedMesh(geo, mat, regular.length);
      this.coinMesh.frustumCulled = false;
      this.coinGroup.add(this.coinMesh);
    }

    if (bonuses.length > 0) {
      const geo = new THREE.OctahedronGeometry(1.18, 0);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x52f2c8,
        emissive: 0x0ec29d,
        emissiveIntensity: 0.95,
        metalness: 0.75,
        roughness: 0.16,
      });
      this.megaCoinMesh = new THREE.InstancedMesh(geo, mat, bonuses.length);
      this.megaCoinMesh.frustumCulled = false;
      this.coinGroup.add(this.megaCoinMesh);
    }

    this.syncCoinMatrices(0);
  }

  private syncCoinMatrices(timeSec: number): void {
    const dummy = this.coinDummy;
    for (let i = 0; i < this.coinItems.length; i++) {
      const c = this.coinItems[i];
      const mesh = c.bonus ? this.megaCoinMesh : this.coinMesh;
      if (!mesh) continue;
      if (c.collected) {
        dummy.position.set(0, -999, 0);
        dummy.scale.setScalar(0.001);
      } else {
        const bob = Math.sin(timeSec * 3.0 + c.phase) * 0.28;
        dummy.position.set(c.x, c.y + bob, c.z);
        dummy.rotation.set(0, timeSec * (c.bonus ? 2.4 : 2.8) + c.phase, c.bonus ? Math.sin(timeSec * 2 + c.phase) * 0.25 : 0);
        dummy.scale.setScalar(1);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(c.instIdx, dummy.matrix);
    }
    if (this.coinMesh) this.coinMesh.instanceMatrix.needsUpdate = true;
    if (this.megaCoinMesh) this.megaCoinMesh.instanceMatrix.needsUpdate = true;
  }

  private updateCoins(rawDt: number, nowSec: number): void {
    if (this.coinStreakTimer > 0) {
      this.coinStreakTimer -= rawDt;
      if (this.coinStreakTimer <= 0) this.coinStreak = 0;
    }

    const magnetRadius = 5.4 + this.upgrades.magnet * 4.0;
    const pickupRadius = 3.2;

    for (let i = 0; i < this.coinItems.length; i++) {
      const c = this.coinItems[i];
      if (c.collected) {
        c.respawnTimer -= rawDt;
        if (c.respawnTimer <= 0) {
          c.collected = false;
        }
        continue;
      }

      if (this.mode !== 'playing') continue;
      const dx = this.playerX - c.x;
      const dz = this.playerZ - c.z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= pickupRadius * pickupRadius) {
        c.collected = true;
        c.respawnTimer = c.bonus ? 42 : 28;
        this.coinStreak = Math.min(12, this.coinStreak + 1);
        this.coinStreakTimer = 3.8;
        const streakBonus = Math.min(20, (this.coinStreak - 1) * 2);
        const value = (c.bonus ? 30 : 10) + streakBonus;
        this.runCoins += value;
        this.addCoins(value);
        this.score += value * 3;
        this.updateBestScore();
        this.updateMissionProgress('coins', 1);
        this.audio.playCoinPickup(this.coinStreak, c.bonus);
        if (this.graphics.particles !== 'low') {
          this.particles.spawnSparkBurst(
            c.x,
            c.y + 0.3,
            c.z,
            c.bonus ? 18 : 10,
            c.bonus ? 1.0 : 0.72,
            c.bonus ? 0x52f2c8 : 0xffd24a,
          );
        }
        if (c.bonus) {
          this.timeLeft = Math.min(GAME_DURATION + 30, this.timeLeft + 2);
          this.showToast(`MEGA COIN +${value}`, '+2s Bonus Time', 'blue');
        }
      } else if (dSq < magnetRadius * magnetRadius) {
        // Gentle magnetic visual pull only when collecting nearby
        const dist = Math.sqrt(dSq);
        const pull = (1 - dist / magnetRadius) * 28 * rawDt;
        const nx = dx / Math.max(0.01, dist);
        const nz = dz / Math.max(0.01, dist);
        if (dist - pull <= pickupRadius) {
          c.collected = true;
          c.respawnTimer = c.bonus ? 42 : 28;
          this.coinStreak = Math.min(12, this.coinStreak + 1);
          this.coinStreakTimer = 3.8;
          const streakBonus = Math.min(20, (this.coinStreak - 1) * 2);
          const value = (c.bonus ? 30 : 10) + streakBonus;
          this.runCoins += value;
          this.addCoins(value);
          this.score += value * 3;
          this.updateBestScore();
          this.updateMissionProgress('coins', 1);
          this.audio.playCoinPickup(this.coinStreak, c.bonus);
          if (this.graphics.particles !== 'low') {
            this.particles.spawnSparkBurst(
              this.playerX,
              this.playerY + 1.1,
              this.playerZ,
              c.bonus ? 16 : 8,
              0.7,
              c.bonus ? 0x52f2c8 : 0xffd24a,
            );
          }
          if (c.bonus) {
            this.timeLeft = Math.min(GAME_DURATION + 30, this.timeLeft + 2);
            this.showToast(`MEGA COIN +${value}`, '+2s Bonus Time', 'blue');
          }
        } else {
          // Visual pull offset uses player pos? Keep original world pos on respawn via simple check
          void nx;
          void nz;
        }
      }
    }

    this.syncCoinMatrices(nowSec);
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
    this.runCoins = 0;
    this.coinStreak = 0;
    this.coinStreakTimer = 0;
    this.missionBaseDistance = 0;
    if (this.activeMission && !this.activeMission.completed) {
      this.activeMission.progress = 0;
    }
    this.timeLeft = GAME_DURATION;
    this.armorMax = this.getEffectiveArmorMax(this.selectedVehicle);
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
    for (const c of this.coinItems) {
      c.collected = false;
      c.respawnTimer = 0;
    }

    // Spawn straight on the clean 4-lane highway (5 km center straight on expanded map)
    this.playerX = this.customWorld ? 0 : -3.4;
    this.playerZ = this.customWorld ? -120 : -28;
    this.playerY = this.world.groundHeightAt(this.playerX, this.playerZ) + 0.08;
    this.playerYaw = Math.PI; // facing +Z straight down the 5 km highway!
    this.playerVx = 0;
    this.playerVy = 0;
    this.playerVz = 0;
    this.playerGrounded = true;
    this.smoothSteer = 0;
    this.playerSteerAngle = 0;
    this.chassisPitch = 0;
    this.chassisRoll = 0;
    this.chassisBob = 0;
    this.chassisBobVel = 0;
    this.lastAccel = 0;
    this.rolloverTimer = 0;
    this.rolloverWarned = false;
    this.physicsAccum = 0;
    this.camYaw = this.playerYaw;
    this.camLagDist = 0;
    _smoothNormal.set(0, 1, 0);

    // Snap camera behind player looking straight down the highway
    const initDist = Math.max(5.5, this.cameraSettings.distance);
    this.camera.position.set(this.playerX, this.playerY + this.cameraSettings.height, this.playerZ - initDist);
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
    this.playerVy = 0;
    this.playerVz = 0;
    this.playerGrounded = true;
    this.smoothSteer = 0;
    this.chassisPitch = 0;
    this.chassisRoll = 0;
    this.chassisBob = 0;
    this.chassisBobVel = 0;
    this.lastAccel = 0;
    this.rolloverTimer = 0;
    this.rolloverWarned = false;
    this.physicsAccum = 0;
    this.camYaw = this.playerYaw;
    this.camLagDist = 0;
    this.isDrifting = false;
    this.driftPoints = 0;
    this.driftMultiplier = 1;
    this.showToast('VEHICLE RESET', 'Back on highway', 'blue');
    this.emitHud(true);
  }

  public toggleCamera(): void {
    this.cameraPreset = ((this.cameraPreset + 1) % 4) as CameraMode;
    this.audio.unlock();
    this.audio.playClick();
    this.showToast(`CAMERA: ${CAMERA_MODE_LABELS[this.cameraPreset].toUpperCase()}`, 'Press C to cycle · V to center', 'blue');
    this.emitHud(true);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraPreset = mode;
    this.audio.unlock();
    this.audio.playClick();
    this.emitHud(true);
  }

  public applyCameraSettings(settings: CameraSettings, persist = true): void {
    this.cameraSettings = {
      distance: THREE.MathUtils.clamp(settings.distance, 5, 16),
      height: THREE.MathUtils.clamp(settings.height, 2, 8),
      angleDeg: THREE.MathUtils.clamp(settings.angleDeg, -12, 24),
      shakeEnabled: Boolean(settings.shakeEnabled),
    };
    if (persist) {
      try {
        localStorage.setItem(CAMERA_KEY, JSON.stringify(this.cameraSettings));
      } catch {
        // ignore storage errors
      }
    }
  }

  public getCameraSettings(): CameraSettings {
    return { ...this.cameraSettings };
  }

  public resetCamera(): void {
    this.camYaw = this.playerYaw;
    this.camLagDist = 0;
    this.cameraPreset = 0;
    this.applyCameraSettings(DEFAULT_CAMERA_SETTINGS, true);
    this.showToast('CAMERA RESET', 'Default PUBG chase view', 'blue');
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
    const colors = [0x6b2f2f, 0x2c4b5c, 0x574c35, 0x343840, 0x876a2d, 0x453252, 0x384a36];
    const types: VehicleId[] = ['buggy'];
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
    if (code === 'KeyV' && !e.repeat && this.mode === 'playing') this.resetCamera();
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

    // Lightweight rolling FPS tracker
    this.fpsFrames += 1;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.45) {
      this.fps = Math.min(240, Math.round(this.fpsFrames / this.fpsAccum));
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    // Animate golden-hour ocean ripples, spinning coins & stream nearby 5x5 hero town districts
    this.world.updateWater(now * 0.001);
    this.world.updateNearPlayer?.(this.playerX, this.playerZ);
    this.updateCoins(rawDt, now * 0.001);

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
    this.sunLight.position.set(
      this.playerX + this.sunOffset.x,
      this.sunOffset.y,
      this.playerZ + this.sunOffset.z,
    );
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
    const targetSteer = THREE.MathUtils.clamp(keySteer !== 0 ? keySteer : this.touch.steerAxis, -1, 1);
    const handbrake = this.keys.handbrake || this.touch.handbrake;

    // Fixed physics timestep accumulator (frame-rate independent up to 4 substeps per frame)
    this.physicsAccum = Math.min(this.physicsAccum + dt, FIXED_PHYSICS_DT * 4);
    let subSteps = 0;
    while (this.physicsAccum >= FIXED_PHYSICS_DT && subSteps < 4) {
      this.stepVehiclePhysics(FIXED_PHYSICS_DT, p, throttle, brake, targetSteer, handbrake);
      this.physicsAccum -= FIXED_PHYSICS_DT;
      subSteps++;
    }
    if (subSteps === 0) {
      // Keep tiny frames responsive on high-refresh monitors without double-integrating
      this.stepVehiclePhysics(dt, p, throttle, brake, targetSteer, handbrake);
    }

    // Recompute basis after physics integration for visuals, audio & camera
    const nFwdX = -Math.sin(this.playerYaw);
    const nFwdZ = -Math.cos(this.playerYaw);
    const nRightX = Math.cos(this.playerYaw);
    const nRightZ = -Math.sin(this.playerYaw);
    const forwardSpeed = this.playerVx * nFwdX + this.playerVz * nFwdZ;
    const lateralSpeed = this.playerVx * nRightX + this.playerVz * nRightZ;
    const speedMag = Math.hypot(this.playerVx, this.playerVz);
    const speedNorm = Math.min(1, speedMag / p.maxSpeed);

    // Apply transforms to vehicle model
    this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
    _qGround.setFromUnitVectors(_up, _smoothNormal);
    _qYaw.setFromAxisAngle(_up, this.playerYaw);
    this.playerRig.root.quaternion.copy(_qGround).multiply(_qYaw);

    this.playerRig.body.position.y = this.chassisBob;
    this.playerRig.body.rotation.set(this.chassisPitch, 0, this.chassisRoll);

    // Front wheel steering visuals, interior steering wheel & rolling wheel spin
    this.playerSteerAngle = THREE.MathUtils.damp(this.playerSteerAngle, this.smoothSteer * 0.54, 14, rawDt);
    for (const pivot of this.playerRig.frontWheelPivots) {
      pivot.rotation.y = this.playerSteerAngle;
    }
    if (this.playerRig.steeringWheel) {
      this.playerRig.steeringWheel.rotation.z = -this.playerSteerAngle * 2.2;
    }
    const customMetrics = this.customVehicles[this.selectedVehicle]?.loaded.metrics;
    const effWheelRadius = customMetrics ? customMetrics.wheelRadiusRear : p.wheelRadiusRear;
    this.wheelSpinAngle += (forwardSpeed / Math.max(0.25, effWheelRadius)) * dt;
    for (const w of this.playerRig.wheelSpinners) {
      w.rotation.x = -this.wheelSpinAngle;
    }

    // Dynamic brake light & reverse light intensity
    const brakingVisual = brake > 0.1 || handbrake;
    this.playerRig.brakeLightsMat.emissiveIntensity = brakingVisual ? 4.8 : 1.7;
    this.playerRig.reverseLightsMat.emissiveIntensity = forwardSpeed < -0.6 ? 3.6 : 0.1;

    // Speed & RPM calculation
    const speedKmh = Math.round(speedMag * 3.6);
    if (speedKmh > this.topSpeedKmh) this.topSpeedKmh = speedKmh;
    const gearNorm = (speedNorm * 4.9) % 1;
    this.rpmRatio = speedMag < 1 ? throttle * 0.3 : 0.28 + gearNorm * 0.65 + throttle * 0.1;

    // Drift & Combo System (up to x8 combo)
    const slipAngle = speedMag > 5 ? Math.abs(Math.atan2(lateralSpeed, Math.max(2, Math.abs(forwardSpeed)))) : 0;
    const activeDriftNow =
      this.playerGrounded &&
      ((slipAngle > 0.2 && speedMag > 9) || (handbrake && Math.abs(lateralSpeed) > 3.0 && speedMag > 7.5));
    if (activeDriftNow) {
      this.isDrifting = true;
      this.driftGraceTimer = 0.72;
      this.driftTime += rawDt;
      const mult = Math.min(8, 1 + Math.floor(this.driftTime / 0.85));
      this.driftMultiplier = mult;
      if (mult > this.bestCombo) this.bestCombo = mult;
      const driftUpgradeMult = 1 + this.upgrades.drift * 0.18;
      this.driftPoints += (speedMag * (2.6 + slipAngle * 5.2)) * rawDt * 1.45 * driftUpgradeMult;
    } else if (this.isDrifting) {
      this.driftGraceTimer -= rawDt;
      if (this.driftGraceTimer <= 0) {
        this.bankDrift();
      }
    }

    // Particle FX: Dust clouds, tire skid marks, exhaust smoke
    this.emitVehicleParticles(rawDt, speedMag, forwardSpeed, throttle, activeDriftNow || (handbrake && this.playerGrounded && speedMag > 6));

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

    // PUBG-Style Smooth 3rd-Person Chase Camera
    this.updateChaseCamera(rawDt, nFwdX, nFwdZ, lateralSpeed, speedNorm, this.lastAccel);
  }

  private stepVehiclePhysics(
    dt: number,
    p: (typeof VEHICLE_MAP)[VehicleId]['physics'],
    throttle: number,
    brake: number,
    targetSteer: number,
    handbrake: boolean,
  ): void {
    // Surface classification under vehicle
    this.surface = this.world.getSurfaceAt(this.playerX, this.playerZ);
    const isRoughSurface =
      this.surface === 'dirt' || this.surface === 'grass' || this.surface === 'sand' || this.surface === 'gravel';

    // Basis vectors (forward is -sin(yaw), -cos(yaw); right is cos(yaw), -sin(yaw))
    const fwdX = -Math.sin(this.playerYaw);
    const fwdZ = -Math.cos(this.playerYaw);
    const rightX = Math.cos(this.playerYaw);
    const rightZ = -Math.sin(this.playerYaw);

    let forwardSpeed = this.playerVx * fwdX + this.playerVz * fwdZ;
    let lateralSpeed = this.playerVx * rightX + this.playerVz * rightZ;
    const speedMag = Math.hypot(this.playerVx, this.playerVz);

    // Smooth steering input with faster return-to-center (natural mobile + keyboard feel)
    const steerResp = Math.abs(targetSteer) > Math.abs(this.smoothSteer) ? 9.5 : 13.5;
    this.smoothSteer = THREE.MathUtils.damp(this.smoothSteer, targetSteer, steerResp, dt);

    // Surface top speed & rolling resistance multipliers
    const engineBoost = 1 + this.upgrades.engine * 0.07;
    const surfaceSpeedMult =
      this.surface === 'asphalt'
        ? 1.0
        : this.surface === 'shoulder'
          ? 0.96
          : this.surface === 'gravel'
            ? 0.92
            : this.surface === 'sand'
              ? Math.min(0.84, p.offroadSpeedMult * 0.88)
              : p.offroadSpeedMult;
    const effectiveMaxSpeed = p.maxSpeed * surfaceSpeedMult * engineBoost;

    // Progressive longitudinal acceleration, braking, engine braking & reverse gear
    let accel = 0;
    if (this.playerGrounded) {
      if (throttle > 0.01) {
        const ratio = Math.max(0, forwardSpeed / effectiveMaxSpeed);
        // Stronger low-end torque tapering realistically near top speed
        const torqueCurve = Math.max(0.22, 1 - ratio * ratio * 0.78);
        const surfAccelMult = this.surface === 'sand' ? 0.78 : this.surface === 'grass' ? 0.88 : this.surface === 'gravel' ? 0.92 : 1.0;
        accel += p.accelForce * engineBoost * surfAccelMult * throttle * torqueCurve;
      }
      if (brake > 0.01) {
        if (forwardSpeed > 1.2) {
          accel -= p.brakeForce * brake;
        } else if (forwardSpeed > -p.reverseMaxSpeed) {
          accel -= p.accelForce * 0.68 * brake;
        }
      }
      if (throttle < 0.01 && brake < 0.01 && Math.abs(forwardSpeed) > 0.15) {
        // Realistic engine braking when coasting off throttle
        accel -= Math.sign(forwardSpeed) * p.engineBrake;
      }
      if (handbrake && Math.abs(forwardSpeed) > 1.5) {
        // Handbrake slows slightly while kicking out the tail for drifting
        accel -= Math.sign(forwardSpeed) * 6.4;
      }
    }
    this.lastAccel = accel;

    const surfaceRollDrag =
      this.surface === 'sand'
        ? 0.92
        : this.surface === 'grass'
          ? 0.62
          : this.surface === 'gravel'
            ? 0.44
            : this.surface === 'dirt'
              ? 0.34
              : 0.12;
    forwardSpeed += accel * dt;
    forwardSpeed *= Math.exp(-(surfaceRollDrag + Math.abs(forwardSpeed) * p.drag) * dt);
    if (Math.abs(forwardSpeed) < 0.1 && throttle < 0.01 && brake < 0.01) forwardSpeed = 0;
    forwardSpeed = THREE.MathUtils.clamp(forwardSpeed, -p.reverseMaxSpeed, effectiveMaxSpeed * 1.08);

    // Speed-sensitive steering (responsive at low speed, stable & controlled at top speed)
    const speedFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 6.5, 0, 1);
    const highSpeedTrim = 1 - Math.min(0.46, (Math.abs(forwardSpeed) / 52) * 0.46);
    const dirSign = forwardSpeed >= -0.35 ? 1 : -1;
    const airSteerMult = this.playerGrounded ? 1.0 : 0.25;
    let yawRate = this.smoothSteer * p.turnRate * speedFactor * highSpeedTrim * dirSign * airSteerMult;

    // Controlled high-speed drift & handbrake power-slide
    const autoLooseSlide =
      this.playerGrounded &&
      (this.surface === 'dirt' || this.surface === 'sand' || this.surface === 'gravel') &&
      p.gripDirt < 5.5 &&
      Math.abs(this.smoothSteer) > 0.62 &&
      speedMag > 14;
    const sliding = this.playerGrounded && (handbrake || autoLooseSlide) && speedMag > 6.2;
    if (sliding && Math.abs(this.smoothSteer) > 0.08) {
      yawRate *= p.driftYawBoost;
    }
    this.playerYaw += yawRate * dt;

    // Recompute basis after yaw update
    const nFwdX = -Math.sin(this.playerYaw);
    const nFwdZ = -Math.cos(this.playerYaw);
    const nRightX = Math.cos(this.playerYaw);
    const nRightZ = -Math.sin(this.playerYaw);

    // Surface-aware tire lateral grip
    let baseGrip = p.gripAsphalt;
    if (this.surface === 'shoulder') baseGrip = (p.gripAsphalt + p.gripGravel) * 0.5;
    else if (this.surface === 'gravel') baseGrip = p.gripGravel;
    else if (this.surface === 'sand') baseGrip = p.gripSand;
    else if (this.surface === 'dirt') baseGrip = p.gripDirt;
    else if (this.surface === 'grass') baseGrip = p.gripGrass;

    const lateralGrip = this.playerGrounded
      ? sliding
        ? baseGrip * p.driftGripMult
        : baseGrip
      : 0.4;
    lateralSpeed *= Math.exp(-lateralGrip * dt);

    // Smooth counter-steer recovery boost when exiting a drift
    if (this.playerGrounded && !sliding && Math.abs(lateralSpeed) > 1.5) {
      lateralSpeed *= Math.exp(-p.driftStability * 0.4 * dt);
    }

    // Subtle outward tail whip during handbrake drift initiation
    if (this.playerGrounded && handbrake && Math.abs(this.smoothSteer) > 0.15 && forwardSpeed > 8) {
      lateralSpeed += this.smoothSteer * 5.0 * dt;
    }

    // Reconstruct world horizontal velocity
    this.playerVx = nFwdX * forwardSpeed + nRightX * lateralSpeed;
    this.playerVz = nFwdZ * forwardSpeed + nRightZ * lateralSpeed;

    // Integrate horizontal position
    const moveX = this.playerVx * dt;
    const moveZ = this.playerVz * dt;
    this.playerX += moveX;
    this.playerZ += moveZ;
    this.distanceMeters += Math.hypot(moveX, moveZ);
    this.updateMissionProgress('distance', 0);

    // World boundary clamp
    const maxCoordX = this.customWorld ? 1120 : this.world.playableHalfSize;
    const maxCoordZ = this.world.playableHalfSize;
    if (Math.abs(this.playerX) > maxCoordX) {
      this.playerX = Math.sign(this.playerX) * maxCoordX;
      this.playerVx *= -0.35;
    }
    if (Math.abs(this.playerZ) > maxCoordZ) {
      this.playerZ = Math.sign(this.playerZ) * maxCoordZ;
      this.playerVz *= -0.35;
    }
    if (this.world.isDeepWater(this.playerX, this.playerZ)) {
      this.playerX -= moveX * 1.45;
      this.playerZ -= moveZ * 1.45;
      this.playerVx *= -0.32;
      this.playerVz *= -0.32;
      this.particles.spawnDust(this.playerX, this.world.waterLevel + 0.5, this.playerZ, 0, 3.2, 0, 0xd8eef5, 1.0, 3.6, 0.72, 1.05);
    }

    // World static obstacle collision (uses real measured GLB footprint if loaded)
    const customMetrics = this.customVehicles[this.selectedVehicle]?.loaded.metrics;
    const playerRadius = customMetrics ? customMetrics.collisionRadius : p.collisionRadius;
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
          // Mass-damped solid bounce without unrealistic pinballing
          const restitution = c.kind === 'building' || c.kind === 'tower' ? 0.28 : 0.36;
          this.playerVx += nx * impactSpeed * (1 + restitution);
          this.playerVz += nz * impactSpeed * (1 + restitution);
          this.playerVx *= 0.78;
          this.playerVz *= 0.78;
          if (impactSpeed > 6.0 && this.impactCooldown <= 0) {
            const norm = Math.min(1, impactSpeed / 30);
            const dmg = Math.round(norm * (c.kind === 'building' || c.kind === 'tower' ? 17 : 10));
            this.applyDamage(dmg, impactSpeed, nx, nz);
            this.impactCooldown = 0.28;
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

    // 4-wheel terrain contact sampling (uses measured GLB wheelbase/trackWidth if loaded)
    const effWheelBase = customMetrics ? customMetrics.wheelBase : p.wheelBase;
    const effTrackWidth = customMetrics ? customMetrics.trackWidth : p.trackWidth;
    const hWB = effWheelBase * 0.5;
    const hTW = effTrackWidth * 0.5;
    const hFL = this.world.groundHeightAt(this.playerX + nFwdX * hWB - nRightX * hTW, this.playerZ + nFwdZ * hWB - nRightZ * hTW);
    const hFR = this.world.groundHeightAt(this.playerX + nFwdX * hWB + nRightX * hTW, this.playerZ + nFwdZ * hWB + nRightZ * hTW);
    const hRL = this.world.groundHeightAt(this.playerX - nFwdX * hWB - nRightX * hTW, this.playerZ - nFwdZ * hWB - nRightZ * hTW);
    const hRR = this.world.groundHeightAt(this.playerX - nFwdX * hWB + nRightX * hTW, this.playerZ - nFwdZ * hWB + nRightZ * hTW);

    const targetY = (hFL + hFR + hRL + hRR) * 0.25 + 0.08;
    const prevY = this.playerY;

    // Gravity & airborne ground-contact detection (prevents falling through terrain & unrealistic bouncing)
    const wasGrounded = this.playerGrounded;
    if (this.playerY > targetY + 0.28 || this.playerVy > 1.2) {
      this.playerGrounded = false;
      this.playerVy -= GRAVITY * 1.45 * dt; // slightly brisk arcade-real gravity
      this.playerY += this.playerVy * dt;
      if (this.playerY <= targetY) {
        const landingSpeed = Math.abs(this.playerVy);
        this.playerY = targetY;
        this.playerVy = 0;
        this.playerGrounded = true;
        if (!wasGrounded && landingSpeed > 3.2) {
          this.chassisBobVel -= Math.min(2.2, landingSpeed * 0.24);
          if (this.cameraSettings.shakeEnabled) {
            this.camShake = Math.max(this.camShake, Math.min(0.65, landingSpeed * 0.06));
          }
          if (landingSpeed > 7.5) {
            this.audio.playImpact(Math.min(0.45, landingSpeed / 22));
          }
        }
      }
    } else {
      const groundDelta = (targetY - prevY) / Math.max(0.001, dt);
      // Launch gently only on fast hill crests; otherwise hug terrain smoothly
      if (groundDelta < -6.5 && speedMag > 22) {
        this.playerGrounded = false;
        this.playerVy = Math.max(-2.5, Math.min(4.2, groundDelta * 0.25));
      } else {
        this.playerY = THREE.MathUtils.damp(this.playerY, targetY, 22, dt);
        this.playerVy = Math.max(-4, Math.min(4, (this.playerY - prevY) / Math.max(0.001, dt)));
        this.playerGrounded = true;
      }
    }

    // Exact surface plane normal from 4 wheel contact points
    const pitchSlope = (hFL + hFR - (hRL + hRR)) * 0.5;
    const rollSlope = (hFR + hRR - (hFL + hRL)) * 0.5;
    _v1.set(nFwdX * effWheelBase, pitchSlope, nFwdZ * effWheelBase);
    _v2.set(nRightX * effTrackWidth, rollSlope, nRightZ * effTrackWidth);
    _normal.crossVectors(_v2, _v1).normalize();
    if (_normal.y < 0) _normal.negate();
    _smoothNormal.lerp(_normal, 1 - Math.exp((this.playerGrounded ? -11 : -3.5) * dt)).normalize();

    // Suspension pitch, body roll & spring-damper vertical bounce
    const targetPitch = this.playerGrounded ? -accel * 0.0032 * p.bodyPitchFactor * 14 : THREE.MathUtils.clamp(this.playerVy * 0.025, -0.18, 0.18);
    const bodyRollDemand = (-lateralSpeed * 0.017 * p.bodyRollFactor * 13) / Math.max(0.65, p.rolloverStability);
    const targetRoll = THREE.MathUtils.clamp(bodyRollDemand, -0.24, 0.24);
    this.chassisPitch = THREE.MathUtils.damp(this.chassisPitch, THREE.MathUtils.clamp(targetPitch, -0.16, 0.16), 8.2, dt);
    this.chassisRoll = THREE.MathUtils.damp(this.chassisRoll, targetRoll, 9.2, dt);

    const verticalBump = this.playerGrounded
      ? (Math.abs(this.playerVy) * 0.042 +
          (isRoughSurface
            ? Math.sin(performance.now() * 0.032) * (this.surface === 'gravel' ? 0.022 : 0.014) * speedFactor
            : 0)) *
        p.suspensionBounce
      : 0;
    const springF = -p.suspensionStiffness * this.chassisBob - p.suspensionDamping * this.chassisBobVel;
    this.chassisBobVel += (springF + verticalBump * 13) * dt;
    this.chassisBob = THREE.MathUtils.clamp(this.chassisBob + this.chassisBobVel * dt, -0.24, 0.24);

    // Subtle rough-terrain camera tremor
    if (this.cameraSettings.shakeEnabled && isRoughSurface && this.playerGrounded && speedMag > 16) {
      const roughness = this.surface === 'gravel' ? 0.09 : this.surface === 'sand' ? 0.06 : 0.04;
      this.camShake = Math.max(this.camShake, roughness * (speedMag / p.maxSpeed));
    }

    // Rollover detection & smooth self-righting recovery on extreme tilt
    const slopeTilt = Math.acos(THREE.MathUtils.clamp(_smoothNormal.y, -1, 1));
    if (slopeTilt > 0.78 && speedMag < 8) {
      this.rolloverTimer += dt;
      if (!this.rolloverWarned && this.rolloverTimer > 0.5) {
        this.rolloverWarned = true;
        this.showToast('STEEP TILT', 'Press R to recover or hold tight', 'gold');
      }
      if (this.rolloverTimer > 1.8) {
        this.resetVehicle();
        return;
      }
    } else {
      this.rolloverTimer = 0;
      this.rolloverWarned = false;
    }
  }

  private updateChaseCamera(
    rawDt: number,
    nFwdX: number,
    nFwdZ: number,
    lateralSpeed: number,
    speedNorm: number,
    accel: number,
  ): void {
    // Mode 3: Hood / Bumper Camera
    if (this.cameraPreset === 3) {
      const hx = this.playerX + nFwdX * 1.45;
      const hz = this.playerZ + nFwdZ * 1.45;
      const hy = this.playerY + 1.52 + this.chassisBob * 0.6;
      this.camera.position.set(hx, hy, hz);
      if (this.cameraSettings.shakeEnabled && this.camShake > 0.005) {
        this.camera.position.x += (Math.random() - 0.5) * this.camShake * 0.4;
        this.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.28;
        this.camShake *= Math.exp(-10 * rawDt);
      }
      const hoodFov = 66 + speedNorm * 16;
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, hoodFov, 5.2, rawDt);
      this.camera.updateProjectionMatrix();
      const pitchOff = Math.tan(THREE.MathUtils.degToRad(this.cameraSettings.angleDeg)) * 12;
      _camLookTarget.set(this.playerX + nFwdX * 36, this.playerY + 1.38 - pitchOff * 0.25, this.playerZ + nFwdZ * 36);
      this.camera.lookAt(_camLookTarget);
      return;
    }

    // PUBG-style smooth chase camera parameters adjusted by user Camera Settings
    const userDist = this.cameraSettings.distance;
    const userHeight = this.cameraSettings.height;
    const camCfg =
      this.cameraPreset === 1
        ? { dist: userDist * 0.78, height: userHeight * 0.76, lookAhead: 12.0, baseFov: 61, fovBoost: 15, yawDamp: 7.4, posDamp: 9.2 }
        : this.cameraPreset === 2
          ? { dist: userDist * 1.55, height: userHeight * 1.45, lookAhead: 10.5, baseFov: 58, fovBoost: 13, yawDamp: 5.2, posDamp: 6.5 }
          : { dist: userDist, height: userHeight, lookAhead: 10.0, baseFov: 57, fovBoost: 15, yawDamp: 6.4, posDamp: 8.2 };

    // Smoothly track vehicle heading + steering anticipation + slight drift lag
    const targetCamYaw =
      this.playerYaw +
      this.smoothSteer * 0.08 -
      THREE.MathUtils.clamp(lateralSpeed * 0.015, -0.24, 0.24);
    let yawDiff = targetCamYaw - this.camYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.camYaw += yawDiff * (1 - Math.exp(-camCfg.yawDamp * rawDt));

    // Acceleration/braking lag + dynamic high-speed pullback
    const targetLag = THREE.MathUtils.clamp(accel * 0.055, -0.85, 1.15);
    this.camLagDist = THREE.MathUtils.damp(this.camLagDist, targetLag, 5.2, rawDt);
    const speedPullback = speedNorm * 2.2;
    let effectiveDist = Math.max(4.4, camCfg.dist + speedPullback + this.camLagDist);

    const dirX = Math.sin(this.camYaw);
    const dirZ = Math.cos(this.camYaw);

    // Lightweight building collider occlusion check so camera never passes inside buildings
    for (let i = 0; i < this.world.colliders.length; i++) {
      const c = this.world.colliders[i];
      if (c.kind !== 'building' && c.kind !== 'tower') continue;
      const dx = c.x - this.playerX;
      const dz = c.z - this.playerZ;
      const proj = dx * dirX + dz * dirZ;
      if (proj < 0 || proj > effectiveDist + c.radius) continue;
      const perpSq = dx * dx + dz * dz - proj * proj;
      const hitRad = c.radius + 1.2;
      if (perpSq < hitRad * hitRad) {
        const hitDist = Math.max(4.2, proj - Math.sqrt(Math.max(0, hitRad * hitRad - perpSq)));
        if (hitDist < effectiveDist) effectiveDist = hitDist;
      }
    }

    const chX = this.playerX + dirX * effectiveDist;
    const chZ = this.playerZ + dirZ * effectiveDist;
    const chGround = this.world.groundHeightAt(chX, chZ);
    const pitchBiasY = Math.tan(THREE.MathUtils.degToRad(this.cameraSettings.angleDeg)) * (effectiveDist * 0.25);
    const chY = Math.max(chGround + 1.35, this.playerY + camCfg.height + pitchBiasY);

    _camDesired.set(chX, chY, chZ);
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _camDesired.x, camCfg.posDamp, rawDt);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _camDesired.y, 6.8, rawDt);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _camDesired.z, camCfg.posDamp, rawDt);

    // Impact & rough-terrain shake
    if (this.cameraSettings.shakeEnabled && this.camShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.camShake * 0.85;
      this.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.55;
      this.camShake *= Math.exp(-10 * rawDt);
    } else if (!this.cameraSettings.shakeEnabled) {
      this.camShake = 0;
    }

    // Dynamic FOV boost at high speed
    const targetFov = camCfg.baseFov + speedNorm * camCfg.fovBoost;
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 4.8, rawDt);
    this.camera.updateProjectionMatrix();

    _camLookTarget.set(
      this.playerX + nFwdX * camCfg.lookAhead,
      this.playerY + 1.32 - pitchBiasY * 0.45,
      this.playerZ + nFwdZ * camCfg.lookAhead,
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
    const isOffroad =
      this.surface === 'dirt' ||
      this.surface === 'grass' ||
      this.surface === 'shoulder' ||
      this.surface === 'sand' ||
      this.surface === 'gravel';
    if (this.graphics.particles === 'low' && !drifting) return;
    const pMult = this.graphics.particles === 'low' ? 2.4 : this.graphics.particles === 'normal' ? 1.45 : 1.0;

    // Exhaust smoke puffs
    this.exhaustTimer += dt;
    if (this.exhaustTimer > (throttle > 0.2 ? 0.085 : 0.22) * pMult) {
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

    // Tire dust clouds colored by surface (sand, dirt, gravel, grass, asphalt haze)
    this.dustTimer += dt;
    const dustInterval = drifting ? 0.025 : isOffroad && speedMag > 5 ? 0.042 : 0.095;
    if (this.dustTimer >= dustInterval && (speedMag > 6 || drifting)) {
      this.dustTimer = 0;
      const dustCol =
        this.surface === 'sand'
          ? 0xd9c295
          : this.surface === 'gravel'
            ? 0xa69f92
            : this.surface === 'dirt'
              ? 0xc29c6d
              : this.surface === 'grass'
                ? 0x999d73
                : 0xb5b3ac;
      const scaleBase = isOffroad ? (drifting ? 1.12 : 0.78) : drifting ? 0.78 : 0.35;
      const scaleEnd = isOffroad ? (drifting ? 3.9 : 2.8) : drifting ? 2.8 : 1.3;
      const life = this.surface === 'sand' ? 0.95 : isOffroad ? 0.85 : 0.58;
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
          isOffroad ? 1.0 : 0.9,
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
          isOffroad,
        );
      }
    }
  }

  private bankDrift(): void {
    const banked = Math.round(this.driftPoints * this.driftMultiplier);
    if (banked >= 25) {
      this.score += banked;
      this.updateBestScore();
      this.updateMissionProgress('drift', banked);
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
    const pRadius = this.customVehicles[this.selectedVehicle]?.loaded.metrics.collisionRadius
      ?? VEHICLE_MAP[this.selectedVehicle].physics.collisionRadius;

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
            this.runCoins += 35;
            this.addCoins(35);
            this.takedowns += 1;
            this.updateMissionProgress('takedowns', 1);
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
            this.showToast('VEHICLE TAKEDOWN', '+150 PTS · +35 Coins', 'gold');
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
      this.runCoins += 75;
      this.addCoins(75);
      this.timeLeft += 10;
      this.supplyDropsCollected += 1;
      this.armor = Math.min(this.armorMax, this.armor + this.armorMax * 0.4);
      this.updateBestScore();
      this.audio.playSupplyPickup();
      this.particles.spawnSparkBurst(s.crateX, s.crateY + 1.4, s.crateZ, 28, 1.2, 0xff5a4a);
      this.showToast('SUPPLY DROP +500', '+75 Coins · +10s · +40% Armor', 'red');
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
      cameraLabel: CAMERA_MODE_LABELS[this.cameraPreset],
      cameraMode: this.cameraPreset,
      toast: this.toast,
      hitFlash: this.hitFlash,
      coins: this.coins,
      runCoins: this.runCoins,
      coinStreak: this.coinStreak,
      fps: this.fps,
      activeMission: this.activeMission ? { ...this.activeMission } : null,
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

    this.clearWorldCoins();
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
