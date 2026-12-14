import * as THREE from 'three/webgpu';

export type WeaponCategory = 'firearm' | 'melee';

export type FirearmArchetype =
  | 'assault-rifle'
  | 'smg'
  | 'sniper-rifle'
  | 'shotgun'
  | 'pistol'
  | 'revolver'
  | 'scifi-railgun'
  | 'scifi-blaster'
  | 'lmg'
  | 'rpg';

export type MeleeArchetype =
  | 'sword'
  | 'battle-axe'
  | 'combat-knife'
  | 'war-hammer';

export type WeaponArchetype = FirearmArchetype | MeleeArchetype;

export type BarrelProfile = 'standard' | 'fluted' | 'heavy' | 'shrouded' | 'rail';
export type MuzzleDevice = 'none' | 'flash-hider' | 'compensator' | 'suppressor' | 'brake';
export type ReceiverStyle = 'milspec' | 'bullpup' | 'stamped' | 'futuristic' | 'compact';
export type HandguardStyle = 'quad-rail' | 'mlok' | 'ventilated' | 'wood' | 'polymer';
export type StockStyle = 'fixed' | 'collapsible' | 'skeleton' | 'folding' | 'none';
export type MagazineStyle = 'standard' | 'extended' | 'curved' | 'drum' | 'energy-cell';
export type OpticStyle = 'iron' | 'red-dot' | 'holo' | 'acog' | 'sniper-scope';
export type UnderbarrelStyle = 'none' | 'vertical-grip' | 'angled-grip' | 'laser' | 'grenade-launcher' | 'bipod';

export type BladeProfile = 'straight' | 'katana' | 'broadsword' | 'serrated' | 'energy-split' | 'double-bit';
export type GuardStyle = 'cross' | 'tsuba' | 'swept' | 'knuckle' | 'minimal';
export type GripStyle = 'leather' | 'polymer-ribbed' | 'cord-wrap' | 'wood' | 'tech-spine';
export type PommelStyle = 'wheel' | 'spiked' | 'ring' | 'hex-tech' | 'counterweight';

export type WeaponFinishPreset =
  | 'tactical-matte'
  | 'desert-fde'
  | 'olive-drab'
  | 'chrome-walnut'
  | 'damascus-gold'
  | 'cyber-neon'
  | 'battle-worn';

export type WeaponLODLevel = 0 | 1 | 2;
export type UE5PivotMode = 'grip-origin' | 'center-of-mass' | 'bottom-center';
export type UE5AxisConvention = 'gltf-ue5-interchange' | 'ue5-native-z-up';
export type UE5ScaleMode = 'meters-gltf' | 'centimeters-ue5';

export interface WeaponSpec {
  name: string;
  seed: number;
  category: WeaponCategory;
  archetype: WeaponArchetype;

  // Firearm parameters
  barrelLengthCm: number;
  barrelProfile: BarrelProfile;
  muzzle: MuzzleDevice;
  receiverStyle: ReceiverStyle;
  handguard: HandguardStyle;
  stock: StockStyle;
  magazine: MagazineStyle;
  optic: OpticStyle;
  underbarrel: UnderbarrelStyle;

  // Melee parameters
  bladeLengthCm: number;
  bladeWidthCm: number;
  bladeThicknessCm: number;
  bladeProfile: BladeProfile;
  fuller: boolean;
  guardStyle: GuardStyle;
  gripStyle: GripStyle;
  gripLengthCm: number;
  pommelStyle: PommelStyle;

  // Surface & Material
  finish: WeaponFinishPreset;
  wear: number; // 0..100
  accentColor: string;
  emissiveColor: string;
  emissiveStrength: number; // 0..2

  // UE5 pipeline settings
  lod: WeaponLODLevel;
  pivotMode: UE5PivotMode;
}

export interface WeaponSocket {
  name: string;
  role: 'muzzle' | 'grip' | 'offhand' | 'optic' | 'underbarrel' | 'magazine' | 'ejection' | 'ads' | 'blade-base' | 'blade-tip' | 'trail' | 'impact';
  /** Position in Three.js scene meters (weapon oriented +X forward, +Y up, +Z right) */
  position: [number, number, number];
  /** Euler XYZ rotation in radians (Three.js space) */
  rotation: [number, number, number];
  /** Color hex for 3D viewport gizmo */
  color: string;
}

export interface WeaponCollisionBox {
  name: string;
  /** Center in Three.js meters */
  center: [number, number, number];
  /** Full extents [x, y, z] in Three.js meters */
  size: [number, number, number];
}

export interface WeaponPartInfo {
  name: string;
  role: string;
  animatable: boolean;
  explodeOffset: [number, number, number];
  triangles: number;
}

export interface WeaponMetrics {
  triangles: number;
  vertices: number;
  subMeshes: number;
  materialSlots: number;
  socketCount: number;
  collisionCount: number;
  lengthCm: number;
  heightCm: number;
  widthCm: number;
}

export interface WeaponBuildResult {
  /** Root group containing named modular part sub-groups */
  root: THREE.Group;
  /** Mapping of part name -> Three.js Group (for exploded view & modular export) */
  parts: Map<string, THREE.Group>;
  /** Metadata for every modular part */
  partInfos: WeaponPartInfo[];
  /** UE5 attachment & gameplay sockets */
  sockets: WeaponSocket[];
  /** UE5 UBX_* simple collision hulls */
  collisions: WeaponCollisionBox[];
  /** Axis-aligned bounding box in Three.js meters (after pivot transform) */
  bounds: THREE.Box3;
  /** Precomputed metrics */
  metrics: WeaponMetrics;
  /** Material slot names used */
  materialSlots: string[];
}

export interface UE5ExportOptions {
  scaleMode: UE5ScaleMode;
  axisConvention: UE5AxisConvention;
  modularHierarchy: boolean;
  includeSockets: boolean;
  includeCollisions: boolean;
  assetPrefix: string; // e.g. "SM_WPN" or "SK_WPN"
}

export interface WeaponPreset {
  id: string;
  label: string;
  shortLabel: string;
  category: WeaponCategory;
  spec: WeaponSpec;
}

export type WeaponLightingMood = 'studio' | 'tactical' | 'forge';

export type WeaponCameraPreset = 'hero' | 'side' | 'top' | 'fps' | 'ads' | 'closeup';

export const FIREARM_ARCHETYPES: { id: FirearmArchetype; label: string }[] = [
  { id: 'assault-rifle', label: 'Assault Rifle' },
  { id: 'smg', label: 'SMG / PDW' },
  { id: 'sniper-rifle', label: 'Sniper / DMR' },
  { id: 'shotgun', label: 'Combat Shotgun' },
  { id: 'pistol', label: 'Tactical Pistol' },
  { id: 'revolver', label: 'Magnum Revolver' },
  { id: 'scifi-railgun', label: 'Sci-Fi Railgun' },
  { id: 'scifi-blaster', label: 'Sci-Fi Blaster' },
  { id: 'lmg', label: 'Heavy LMG' },
  { id: 'rpg', label: 'RPG Launcher' },
];

export const MELEE_ARCHETYPES: { id: MeleeArchetype; label: string }[] = [
  { id: 'sword', label: 'Sword / Katana' },
  { id: 'battle-axe', label: 'Battle Axe' },
  { id: 'combat-knife', label: 'Combat Knife' },
  { id: 'war-hammer', label: 'War Hammer' },
];

export const WEAPON_FINISHES: { id: WeaponFinishPreset; label: string; swatch: string }[] = [
  { id: 'tactical-matte', label: 'Tactical Matte', swatch: '#2c3036' },
  { id: 'desert-fde', label: 'Desert FDE', swatch: '#9c8462' },
  { id: 'olive-drab', label: 'Olive Drab', swatch: '#4a5741' },
  { id: 'chrome-walnut', label: 'Chrome & Walnut', swatch: '#b8bec6' },
  { id: 'damascus-gold', label: 'Damascus & Gold', swatch: '#c5a059' },
  { id: 'cyber-neon', label: 'Cyber Carbon', swatch: '#1e2736' },
  { id: 'battle-worn', label: 'Battle-Worn', swatch: '#59534c' },
];

export const DEFAULT_UE5_EXPORT_OPTIONS: UE5ExportOptions = {
  scaleMode: 'meters-gltf',
  axisConvention: 'gltf-ue5-interchange',
  modularHierarchy: true,
  includeSockets: true,
  includeCollisions: true,
  assetPrefix: 'SM_WPN',
};
