export type VehicleId = 'uaz' | 'buggy' | 'dacia' | 'mirado';

export type GameMode = 'menu' | 'playing' | 'paused' | 'gameover';

export type SurfaceType = 'asphalt' | 'shoulder' | 'dirt' | 'grass';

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
  drag: number; // aerodynamic drag factor
  turnRate: number; // rad/s baseline steering authority
  gripAsphalt: number; // lateral friction on asphalt
  gripDirt: number; // lateral friction on dirt
  gripGrass: number; // lateral friction on grass
  driftGripMult: number; // lateral friction multiplier during handbrake
  driftYawBoost: number; // extra yaw turn-in during handbrake
  driftStability: number; // counter-steer recovery rate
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
      accelForce: 22.0,
      brakeForce: 33,
      drag: 0.0082,
      turnRate: 2.65,
      gripAsphalt: 9.8,
      gripDirt: 8.2,
      gripGrass: 7.2,
      driftGripMult: 0.27,
      driftYawBoost: 1.55,
      driftStability: 3.6,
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
      accelForce: 29.0,
      brakeForce: 34,
      drag: 0.0072,
      turnRate: 3.0,
      gripAsphalt: 8.0,
      gripDirt: 7.2,
      gripGrass: 6.5,
      driftGripMult: 0.23,
      driftYawBoost: 1.82,
      driftStability: 3.0,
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
      accelForce: 23.5,
      brakeForce: 35,
      drag: 0.0066,
      turnRate: 2.75,
      gripAsphalt: 10.2,
      gripDirt: 5.9,
      gripGrass: 5.2,
      driftGripMult: 0.25,
      driftYawBoost: 1.62,
      driftStability: 3.3,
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
      accelForce: 27.5,
      brakeForce: 37,
      drag: 0.006,
      turnRate: 2.85,
      gripAsphalt: 9.0,
      gripDirt: 4.8,
      gripGrass: 4.2,
      driftGripMult: 0.2,
      driftYawBoost: 1.88,
      driftStability: 2.8,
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
  toast: HudToast | null;
  hitFlash: number; // 0..1
}
