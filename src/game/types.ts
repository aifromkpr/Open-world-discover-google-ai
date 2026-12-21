export type VehicleId = 'uaz' | 'buggy' | 'dacia' | 'mirado';

export type GameMode = 'menu' | 'playing' | 'paused' | 'gameover';

export type SurfaceType = 'asphalt' | 'shoulder' | 'dirt' | 'sand' | 'gravel' | 'grass';

export type GameOverReason = 'wrecked' | 'timeout' | null;

export interface VehicleStatsDisplay {
  speed: number; // 0..100
  acceleration: number; // 0..100
  grip: number; // 0..100
  drift: number; // 0..100
}

export interface VehiclePhysicsConfig {
  maxSpeed: number; // m/s on asphalt (1 m/s = 3.6 km/h)
  offroadSpeedMult: number; // multiplier on dirt/grass
  reverseMaxSpeed: number; // m/s
  accelForce: number; // m/s^2
  brakeForce: number; // m/s^2
  engineBrake: number; // m/s^2 deceleration when coasting off throttle
  drag: number; // aerodynamic drag factor
  turnRate: number; // rad/s baseline steering authority
  gripAsphalt: number; // lateral friction on asphalt
  gripDirt: number; // lateral friction on dirt
  gripSand: number; // lateral friction on sand
  gripGravel: number; // lateral friction on gravel
  gripGrass: number; // lateral friction on grass
  driftGripMult: number; // lateral friction multiplier during handbrake
  driftYawBoost: number; // extra yaw turn-in during handbrake
  driftStability: number; // counter-steer recovery rate
  rolloverStability: number; // higher = resists overturning harder
  mass: number; // affects collision momentum & takedown resilience
  armorMax: number; // hit points
  suspensionStiffness: number;
  suspensionDamping: number;
  suspensionBounce: number; // visual chassis bob multiplier
  bodyPitchFactor: number;
  bodyRollFactor: number;
  wheelBase: number; // front-to-rear distance
  trackWidth: number; // left-to-right wheel distance
  wheelRadiusFront: number;
  wheelRadiusRear: number;
  collisionRadius: number;
  engineBaseFreq: number; // Hz for Web Audio synth
  engineTopFreq: number;
  engineWave: 'sawtooth' | 'triangle' | 'square';
}

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  tagline: string;
  accentHex: string;
  accentBg: string;
  bodyColor: number;
  secondaryColor: number;
  stats: VehicleStatsDisplay;
  physics: VehiclePhysicsConfig;
}

export const VEHICLES: VehicleSpec[] = [
  {
    id: 'uaz',
    name: 'UAZ 4X4',
    tagline: 'Balanced All-Terrain',
    accentHex: '#e59a38',
    accentBg: 'rgba(229, 154, 56, 0.16)',
    bodyColor: 0x596240, // olive-drab armored
    secondaryColor: 0x303624,
    stats: {
      speed: 72,
      acceleration: 74,
      grip: 88,
      drift: 68,
    },
    physics: {
      maxSpeed: 41, // ~148 km/h
      offroadSpeedMult: 0.95,
      reverseMaxSpeed: 15,
      accelForce: 15.5,
      brakeForce: 32,
      engineBrake: 3.4,
      drag: 0.0085,
      turnRate: 2.55,
      gripAsphalt: 9.8,
      gripDirt: 8.2,
      gripSand: 6.4,
      gripGravel: 7.4,
      gripGrass: 7.2,
      driftGripMult: 0.27,
      driftYawBoost: 1.52,
      driftStability: 3.8,
      rolloverStability: 0.85,
      mass: 1.48,
      armorMax: 140,
      suspensionStiffness: 40,
      suspensionDamping: 6.2,
      suspensionBounce: 1.25,
      bodyPitchFactor: 0.095,
      bodyRollFactor: 0.125,
      wheelBase: 3.08,
      trackWidth: 2.22,
      wheelRadiusFront: 0.54,
      wheelRadiusRear: 0.54,
      collisionRadius: 2.45,
      engineBaseFreq: 48,
      engineTopFreq: 168,
      engineWave: 'sawtooth',
    },
  },
  {
    id: 'buggy',
    name: 'BUGGY',
    tagline: 'Fastest Off-Road, Loose Tail',
    accentHex: '#38bdf8',
    accentBg: 'rgba(56, 189, 248, 0.16)',
    bodyColor: 0xe3ac3d, // yellow/tan tubular frame
    secondaryColor: 0x262a30,
    stats: {
      speed: 84,
      acceleration: 96,
      grip: 68,
      drift: 92,
    },
    physics: {
      maxSpeed: 46, // ~166 km/h
      offroadSpeedMult: 1.0,
      reverseMaxSpeed: 16,
      accelForce: 20.5,
      brakeForce: 34,
      engineBrake: 3.8,
      drag: 0.0074,
      turnRate: 2.95,
      gripAsphalt: 8.2,
      gripDirt: 7.5,
      gripSand: 6.6,
      gripGravel: 7.0,
      gripGrass: 6.6,
      driftGripMult: 0.23,
      driftYawBoost: 1.8,
      driftStability: 3.2,
      rolloverStability: 0.96,
      mass: 0.92,
      armorMax: 100,
      suspensionStiffness: 26,
      suspensionDamping: 3.8,
      suspensionBounce: 2.25,
      bodyPitchFactor: 0.135,
      bodyRollFactor: 0.155,
      wheelBase: 2.95,
      trackWidth: 2.3,
      wheelRadiusFront: 0.42,
      wheelRadiusRear: 0.64,
      collisionRadius: 2.15,
      engineBaseFreq: 68,
      engineTopFreq: 250,
      engineWave: 'sawtooth',
    },
  },
  {
    id: 'dacia',
    name: 'DACIA 1300',
    tagline: 'High Road Speed, Classic Sedan',
    accentHex: '#e05252',
    accentBg: 'rgba(224, 82, 82, 0.16)',
    bodyColor: 0x45749c, // weathered classic blue
    secondaryColor: 0xc8cfd6,
    stats: {
      speed: 88,
      acceleration: 78,
      grip: 80,
      drift: 74,
    },
    physics: {
      maxSpeed: 49, // ~176 km/h
      offroadSpeedMult: 0.85,
      reverseMaxSpeed: 15,
      accelForce: 16.5,
      brakeForce: 35,
      engineBrake: 3.2,
      drag: 0.0068,
      turnRate: 2.68,
      gripAsphalt: 10.4,
      gripDirt: 6.0,
      gripSand: 4.5,
      gripGravel: 5.8,
      gripGrass: 5.3,
      driftGripMult: 0.25,
      driftYawBoost: 1.62,
      driftStability: 3.4,
      rolloverStability: 0.92,
      mass: 1.18,
      armorMax: 115,
      suspensionStiffness: 36,
      suspensionDamping: 5.8,
      suspensionBounce: 1.1,
      bodyPitchFactor: 0.085,
      bodyRollFactor: 0.11,
      wheelBase: 3.04,
      trackWidth: 1.98,
      wheelRadiusFront: 0.42,
      wheelRadiusRear: 0.42,
      collisionRadius: 2.25,
      engineBaseFreq: 58,
      engineTopFreq: 215,
      engineWave: 'triangle',
    },
  },
  {
    id: 'mirado',
    name: 'MIRADO',
    tagline: 'Muscle Speed - Slides On Dirt',
    accentHex: '#b47cff',
    accentBg: 'rgba(180, 124, 255, 0.16)',
    bodyColor: 0x1a1b22, // matte black
    secondaryColor: 0x7c3aed, // purple accent
    stats: {
      speed: 98,
      acceleration: 92,
      grip: 72,
      drift: 96,
    },
    physics: {
      maxSpeed: 56, // ~202 km/h
      offroadSpeedMult: 0.82,
      reverseMaxSpeed: 17,
      accelForce: 19.2,
      brakeForce: 38,
      engineBrake: 3.0,
      drag: 0.0062,
      turnRate: 2.8,
      gripAsphalt: 9.2,
      gripDirt: 4.9,
      gripSand: 3.8,
      gripGravel: 4.6,
      gripGrass: 4.3,
      driftGripMult: 0.2,
      driftYawBoost: 1.88,
      driftStability: 2.9,
      rolloverStability: 1.0,
      mass: 1.32,
      armorMax: 110,
      suspensionStiffness: 46,
      suspensionDamping: 6.8,
      suspensionBounce: 0.95,
      bodyPitchFactor: 0.1,
      bodyRollFactor: 0.095,
      wheelBase: 3.22,
      trackWidth: 2.16,
      wheelRadiusFront: 0.44,
      wheelRadiusRear: 0.48,
      collisionRadius: 2.38,
      engineBaseFreq: 42,
      engineTopFreq: 192,
      engineWave: 'sawtooth',
    },
  },
];

export const VEHICLE_MAP: Record<VehicleId, VehicleSpec> = {
  uaz: VEHICLES[0],
  buggy: VEHICLES[1],
  dacia: VEHICLES[2],
  mirado: VEHICLES[3],
};

export type TouchControlId = 'left' | 'right' | 'drift' | 'brake' | 'gas';

export interface TouchControlSlot {
  xPct: number; // % from left edge (0..100)
  yPct: number; // % from top edge (0..100)
  scale: number; // 0.65..1.45
}

export interface TouchLayoutConfig {
  opacity: number; // 0.45..1.0
  slots: Record<TouchControlId, TouchControlSlot>;
}

export const DEFAULT_TOUCH_LAYOUT: TouchLayoutConfig = {
  opacity: 0.92,
  slots: {
    left: { xPct: 8, yPct: 79, scale: 1.0 },
    right: { xPct: 19.5, yPct: 79, scale: 1.0 },
    drift: { xPct: 70, yPct: 79, scale: 1.0 },
    brake: { xPct: 80.5, yPct: 79, scale: 1.0 },
    gas: { xPct: 91.5, yPct: 74, scale: 1.0 },
  },
};

export interface MapLandmark {
  name: string;
  x: number;
  z: number;
  kind: 'town' | 'base' | 'bridge' | 'factory' | 'forest' | 'port';
}

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  steerAxis: number; // -1..1 for analog touch steering
  throttleAxis: number; // 0..1
  brakeAxis: number; // 0..1
}

export interface MinimapEntity {
  x: number;
  z: number;
  yaw: number;
  alive?: boolean;
}

export interface HudToast {
  id: number;
  title: string;
  subtitle?: string;
  tone: 'gold' | 'red' | 'blue' | 'purple';
}

export type CameraMode = 0 | 1 | 2 | 3;

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  0: '3rd Person',
  1: 'Close Rear',
  2: 'Wide Far',
  3: 'Hood Cam',
};

export interface CameraSettings {
  distance: number; // 5 .. 16 m offset multiplier around default chase view
  height: number; // 2.0 .. 8.0 m above vehicle
  angleDeg: number; // -12 .. +24 degrees look pitch bias
  shakeEnabled: boolean;
}

export const DEFAULT_CAMERA_SETTINGS: CameraSettings = {
  distance: 8.4,
  height: 3.8,
  angleDeg: 0,
  shakeEnabled: true,
};

export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra';
export type DrawDistanceLevel = 'near' | 'normal' | 'far';
export type ParticleLevel = 'low' | 'normal' | 'high';
export type TimeOfDay = 'day' | 'sunset' | 'night';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';

export interface EnvironmentColors {
  grass: string;
  terrain: string;
  road: string;
  sky: string;
  fog: string;
  building: string;
}

export const DEFAULT_ENVIRONMENT_COLORS: EnvironmentColors = {
  grass: '#4d7335', // natural PUBG Erangel green
  terrain: '#8f7958', // natural dry soil & coastal sand
  road: '#454a52', // weathered neutral asphalt
  sky: '#4a88c7', // natural daylight blue sky
  fog: '#a8c3d8', // soft atmospheric horizon mist
  building: '#9c9689', // realistic weathered concrete & plaster
};

export interface GraphicsSettings {
  preset: GraphicsPreset;
  resolutionScale: number; // 0.6 .. 1.0
  shadows: boolean;
  shadowQuality: ShadowQuality;
  bloom: boolean;
  ambientOcclusion: boolean;
  waterReflections: boolean;
  antialiasing: boolean;
  drawDistance: DrawDistanceLevel;
  particles: ParticleLevel;
  timeOfDay: TimeOfDay;
  exposure: number; // 0.55 .. 1.35
  fogDensity: number; // 0.0 .. 1.0
  showFps: boolean;
  colors: EnvironmentColors;
}

export const GRAPHICS_PRESETS: Record<
  GraphicsPreset,
  Omit<GraphicsSettings, 'preset' | 'showFps' | 'timeOfDay' | 'exposure' | 'fogDensity' | 'colors'>
> = {
  low: {
    resolutionScale: 0.65,
    shadows: false,
    shadowQuality: 'off',
    bloom: false,
    ambientOcclusion: false,
    waterReflections: false,
    antialiasing: false,
    drawDistance: 'near',
    particles: 'low',
  },
  medium: {
    resolutionScale: 0.85,
    shadows: true,
    shadowQuality: 'low',
    bloom: false,
    ambientOcclusion: false,
    waterReflections: false,
    antialiasing: true,
    drawDistance: 'normal',
    particles: 'normal',
  },
  high: {
    resolutionScale: 1.0,
    shadows: true,
    shadowQuality: 'medium',
    bloom: true,
    ambientOcclusion: true,
    waterReflections: true,
    antialiasing: true,
    drawDistance: 'normal',
    particles: 'high',
  },
  ultra: {
    resolutionScale: 1.0,
    shadows: true,
    shadowQuality: 'high',
    bloom: true,
    ambientOcclusion: true,
    waterReflections: true,
    antialiasing: true,
    drawDistance: 'far',
    particles: 'high',
  },
};

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = {
  preset: 'high',
  resolutionScale: 1.0,
  shadows: true,
  shadowQuality: 'medium',
  bloom: true,
  ambientOcclusion: true,
  waterReflections: true,
  antialiasing: true,
  drawDistance: 'normal',
  particles: 'high',
  timeOfDay: 'day',
  exposure: 0.96,
  fogDensity: 0.42,
  showFps: false,
  colors: { ...DEFAULT_ENVIRONMENT_COLORS },
};

export type UpgradeKey = 'engine' | 'armor' | 'drift' | 'magnet';

export interface VehicleUpgrades {
  engine: number; // 0..3
  armor: number; // 0..3
  drift: number; // 0..3
  magnet: number; // 0..3
}

export const DEFAULT_UPGRADES: VehicleUpgrades = {
  engine: 0,
  armor: 0,
  drift: 0,
  magnet: 0,
};

export const UPGRADE_META: Array<{ key: UpgradeKey; label: string; desc: string; costs: [number, number, number] }> = [
  { key: 'engine', label: 'Engine', desc: '+7% Speed & Accel', costs: [120, 260, 480] },
  { key: 'armor', label: 'Armor', desc: '+20% Hull Strength', costs: [100, 220, 420] },
  { key: 'drift', label: 'Drift', desc: '+18% Drift Points', costs: [110, 240, 440] },
  { key: 'magnet', label: 'Magnet', desc: '+4m Coin Pull', costs: [90, 200, 380] },
];

export type MissionGoalType = 'coins' | 'drift' | 'distance' | 'takedowns';

export interface AiMission {
  id: number;
  title: string;
  description: string;
  goalType: MissionGoalType;
  target: number;
  progress: number;
  rewardCoins: number;
  completed: boolean;
}

export interface AiDebrief {
  badge: string;
  headline: string;
  tip: string;
}

export interface HudSnapshot {
  mode: GameMode;
  vehicleId: VehicleId;
  speedKmh: number;
  rpmRatio: number; // 0..1
  gear: number | 'R' | 'N';
  score: number;
  bestScore: number;
  timeLeft: number; // seconds
  armorPct: number; // 0..100
  isDrifting: boolean;
  driftPoints: number;
  driftMultiplier: number; // 1..8
  surface: SurfaceType;
  takedowns: number;
  supplyDrops: number;
  bestCombo: number;
  topSpeedKmh: number;
  distanceKm: number;
  gameOverReason: GameOverReason;
  supplyDropActive: boolean;
  supplyDropDistance: number;
  supplyDropX: number;
  supplyDropZ: number;
  supplyDropLanded: boolean;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  rivals: MinimapEntity[];
  muted: boolean;
  cameraLabel: string;
  cameraMode: CameraMode;
  toast: HudToast | null;
  hitFlash: number; // 0..1
  coins: number; // total banked coins
  runCoins: number; // coins collected this run
  coinStreak: number; // consecutive coins grabbed quickly
  fps: number;
  activeMission: AiMission | null;
}
