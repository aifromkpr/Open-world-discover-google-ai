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
    bodyColor: 0x565d3f, // olive-drab armored
    secondaryColor: 0x363b29,
    stats: {
      speed: 70,
      acceleration: 72,
      grip: 86,
      drift: 64,
    },
    physics: {
      maxSpeed: 39, // ~140 km/h
      offroadSpeedMult: 0.94,
      reverseMaxSpeed: 13,
      accelForce: 19.5,
      brakeForce: 30,
      drag: 0.0085,
      turnRate: 2.35,
      gripAsphalt: 9.2,
      gripDirt: 7.4,
      gripGrass: 6.5,
      driftGripMult: 0.28,
      driftYawBoost: 1.5,
      driftStability: 3.4,
      mass: 1.45,
      armorMax: 135,
      suspensionStiffness: 42,
      suspensionDamping: 6.8,
      suspensionBounce: 1.15,
      bodyPitchFactor: 0.085,
      bodyRollFactor: 0.11,
      wheelBase: 2.7,
      trackWidth: 1.92,
      wheelRadiusFront: 0.48,
      wheelRadiusRear: 0.48,
      collisionRadius: 2.1,
      engineBaseFreq: 48,
      engineTopFreq: 165,
      engineWave: 'sawtooth',
    },
  },
  {
    id: 'buggy',
    name: 'BUGGY',
    tagline: 'Fastest Off-Road, Loose Tail',
    accentHex: '#38bdf8',
    accentBg: 'rgba(56, 189, 248, 0.16)',
    bodyColor: 0xd9a841, // yellow/tan tubular frame
    secondaryColor: 0x2a2e33,
    stats: {
      speed: 82,
      acceleration: 96,
      grip: 64,
      drift: 90,
    },
    physics: {
      maxSpeed: 44, // ~158 km/h
      offroadSpeedMult: 1.0,
      reverseMaxSpeed: 15,
      accelForce: 26.5,
      brakeForce: 31,
      drag: 0.0075,
      turnRate: 2.7,
      gripAsphalt: 7.4,
      gripDirt: 6.6,
      gripGrass: 6.0,
      driftGripMult: 0.22,
      driftYawBoost: 1.85,
      driftStability: 2.7,
      mass: 0.88,
      armorMax: 95,
      suspensionStiffness: 28,
      suspensionDamping: 4.1,
      suspensionBounce: 2.1,
      bodyPitchFactor: 0.125,
      bodyRollFactor: 0.145,
      wheelBase: 2.55,
      trackWidth: 1.98,
      wheelRadiusFront: 0.36,
      wheelRadiusRear: 0.56,
      collisionRadius: 1.85,
      engineBaseFreq: 68,
      engineTopFreq: 245,
      engineWave: 'sawtooth',
    },
  },
  {
    id: 'dacia',
    name: 'DACIA 1300',
    tagline: 'High Road Speed, Classic Sedan',
    accentHex: '#e05252',
    accentBg: 'rgba(224, 82, 82, 0.16)',
    bodyColor: 0x4b7496, // weathered classic blue
    secondaryColor: 0xc2c8ce,
    stats: {
      speed: 86,
      acceleration: 76,
      grip: 78,
      drift: 72,
    },
    physics: {
      maxSpeed: 47, // ~169 km/h
      offroadSpeedMult: 0.82,
      reverseMaxSpeed: 14,
      accelForce: 21.5,
      brakeForce: 32,
      drag: 0.0068,
      turnRate: 2.45,
      gripAsphalt: 9.8,
      gripDirt: 5.5,
      gripGrass: 4.8,
      driftGripMult: 0.25,
      driftYawBoost: 1.6,
      driftStability: 3.1,
      mass: 1.15,
      armorMax: 110,
      suspensionStiffness: 38,
      suspensionDamping: 6.2,
      suspensionBounce: 1.0,
      bodyPitchFactor: 0.075,
      bodyRollFactor: 0.095,
      wheelBase: 2.65,
      trackWidth: 1.72,
      wheelRadiusFront: 0.36,
      wheelRadiusRear: 0.36,
      collisionRadius: 1.95,
      engineBaseFreq: 58,
      engineTopFreq: 210,
      engineWave: 'triangle',
    },
  },
  {
    id: 'mirado',
    name: 'MIRADO',
    tagline: 'Muscle Speed - Slides On Dirt',
    accentHex: '#b47cff',
    accentBg: 'rgba(180, 124, 255, 0.16)',
    bodyColor: 0x1d1e24, // matte black
    secondaryColor: 0x7c3aed, // purple accent
    stats: {
      speed: 98,
      acceleration: 90,
      grip: 68,
      drift: 96,
    },
    physics: {
      maxSpeed: 54, // ~194 km/h
      offroadSpeedMult: 0.78,
      reverseMaxSpeed: 16,
      accelForce: 25.0,
      brakeForce: 34,
      drag: 0.0062,
      turnRate: 2.55,
      gripAsphalt: 8.6,
      gripDirt: 4.3,
      gripGrass: 3.8,
      driftGripMult: 0.18,
      driftYawBoost: 1.95,
      driftStability: 2.45,
      mass: 1.28,
      armorMax: 105,
      suspensionStiffness: 48,
      suspensionDamping: 7.2,
      suspensionBounce: 0.85,
      bodyPitchFactor: 0.09,
      bodyRollFactor: 0.08,
      wheelBase: 2.8,
      trackWidth: 1.88,
      wheelRadiusFront: 0.38,
      wheelRadiusRear: 0.42,
      collisionRadius: 2.05,
      engineBaseFreq: 42,
      engineTopFreq: 185,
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
