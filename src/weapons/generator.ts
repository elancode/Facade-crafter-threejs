import * as THREE from 'three/webgpu';
import { buildFirearm } from './firearmBuilder';
import { WeaponMatKey } from './materials';
import { buildMelee } from './meleeBuilder';
import { seededPrng } from './partBatcher';
import {
  BarrelProfile,
  BladeProfile,
  FirearmArchetype,
  GripStyle,
  GuardStyle,
  HandguardStyle,
  MagazineStyle,
  MeleeArchetype,
  MuzzleDevice,
  OpticStyle,
  PommelStyle,
  ReceiverStyle,
  StockStyle,
  UnderbarrelStyle,
  WeaponArchetype,
  WeaponBuildResult,
  WeaponCategory,
  WeaponFinishPreset,
  WeaponPreset,
  WeaponSpec,
} from './types';

export function categoryForArchetype(archetype: WeaponArchetype): WeaponCategory {
  return ['sword', 'battle-axe', 'combat-knife', 'war-hammer'].includes(archetype)
    ? 'melee'
    : 'firearm';
}

export function sanitizeAssetName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned : 'ProceduralWeapon';
}

export const WEAPON_PRESETS: WeaponPreset[] = [
  {
    id: 'tactical-carbine',
    label: 'MK-18 Tactical Carbine',
    shortLabel: 'Tactical Rifle',
    category: 'firearm',
    spec: {
      name: 'MK18_Carbine',
      seed: 10472,
      category: 'firearm',
      archetype: 'assault-rifle',
      barrelLengthCm: 36,
      barrelProfile: 'standard',
      muzzle: 'suppressor',
      receiverStyle: 'milspec',
      handguard: 'mlok',
      stock: 'collapsible',
      magazine: 'curved',
      optic: 'holo',
      underbarrel: 'angled-grip',
      bladeLengthCm: 78,
      bladeWidthCm: 5.5,
      bladeThicknessCm: 0.9,
      bladeProfile: 'straight',
      fuller: true,
      guardStyle: 'cross',
      gripStyle: 'leather',
      gripLengthCm: 24,
      pommelStyle: 'wheel',
      finish: 'tactical-matte',
      wear: 22,
      accentColor: '#c47a3d',
      emissiveColor: '#38bdf8',
      emissiveStrength: 1.2,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'scifi-railgun',
    label: 'VX-9 Plasma Railgun',
    shortLabel: 'Sci-Fi Railgun',
    category: 'firearm',
    spec: {
      name: 'VX9_Railgun',
      seed: 88214,
      category: 'firearm',
      archetype: 'scifi-railgun',
      barrelLengthCm: 52,
      barrelProfile: 'rail',
      muzzle: 'brake',
      receiverStyle: 'futuristic',
      handguard: 'ventilated',
      stock: 'skeleton',
      magazine: 'energy-cell',
      optic: 'acog',
      underbarrel: 'laser',
      bladeLengthCm: 78,
      bladeWidthCm: 5.5,
      bladeThicknessCm: 0.9,
      bladeProfile: 'energy-split',
      fuller: false,
      guardStyle: 'minimal',
      gripStyle: 'tech-spine',
      gripLengthCm: 24,
      pommelStyle: 'hex-tech',
      finish: 'cyber-neon',
      wear: 12,
      accentColor: '#0ea5e9',
      emissiveColor: '#22d3ee',
      emissiveStrength: 1.85,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'precision-sniper',
    label: 'M98 Precision DMR',
    shortLabel: 'Sniper DMR',
    category: 'firearm',
    spec: {
      name: 'M98_Sniper',
      seed: 44109,
      category: 'firearm',
      archetype: 'sniper-rifle',
      barrelLengthCm: 66,
      barrelProfile: 'fluted',
      muzzle: 'brake',
      receiverStyle: 'milspec',
      handguard: 'mlok',
      stock: 'fixed',
      magazine: 'standard',
      optic: 'sniper-scope',
      underbarrel: 'bipod',
      bladeLengthCm: 78,
      bladeWidthCm: 5.5,
      bladeThicknessCm: 0.9,
      bladeProfile: 'straight',
      fuller: true,
      guardStyle: 'cross',
      gripStyle: 'leather',
      gripLengthCm: 24,
      pommelStyle: 'wheel',
      finish: 'desert-fde',
      wear: 28,
      accentColor: '#6f5c41',
      emissiveColor: '#22c55e',
      emissiveStrength: 1.1,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'combat-shotgun',
    label: 'M870 Breacher Shotgun',
    shortLabel: 'Shotgun',
    category: 'firearm',
    spec: {
      name: 'M870_Breacher',
      seed: 51903,
      category: 'firearm',
      archetype: 'shotgun',
      barrelLengthCm: 48,
      barrelProfile: 'heavy',
      muzzle: 'compensator',
      receiverStyle: 'milspec',
      handguard: 'polymer',
      stock: 'fixed',
      magazine: 'standard',
      optic: 'red-dot',
      underbarrel: 'laser',
      bladeLengthCm: 78,
      bladeWidthCm: 5.5,
      bladeThicknessCm: 0.9,
      bladeProfile: 'straight',
      fuller: true,
      guardStyle: 'cross',
      gripStyle: 'leather',
      gripLengthCm: 24,
      pommelStyle: 'wheel',
      finish: 'battle-worn',
      wear: 58,
      accentColor: '#b45309',
      emissiveColor: '#ef4444',
      emissiveStrength: 1.3,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'service-pistol',
    label: 'USP-45 Tactical Pistol',
    shortLabel: 'Pistol',
    category: 'firearm',
    spec: {
      name: 'USP45_Tactical',
      seed: 20411,
      category: 'firearm',
      archetype: 'pistol',
      barrelLengthCm: 14,
      barrelProfile: 'standard',
      muzzle: 'suppressor',
      receiverStyle: 'compact',
      handguard: 'polymer',
      stock: 'none',
      magazine: 'extended',
      optic: 'red-dot',
      underbarrel: 'laser',
      bladeLengthCm: 22,
      bladeWidthCm: 4.2,
      bladeThicknessCm: 0.6,
      bladeProfile: 'serrated',
      fuller: true,
      guardStyle: 'minimal',
      gripStyle: 'polymer-ribbed',
      gripLengthCm: 13,
      pommelStyle: 'ring',
      finish: 'tactical-matte',
      wear: 18,
      accentColor: '#94a3b8',
      emissiveColor: '#ef4444',
      emissiveStrength: 1.4,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'magnum-revolver',
    label: '.44 Chrome Magnum',
    shortLabel: 'Revolver',
    category: 'firearm',
    spec: {
      name: 'Magnum_44',
      seed: 61029,
      category: 'firearm',
      archetype: 'revolver',
      barrelLengthCm: 18,
      barrelProfile: 'heavy',
      muzzle: 'none',
      receiverStyle: 'compact',
      handguard: 'wood',
      stock: 'none',
      magazine: 'standard',
      optic: 'iron',
      underbarrel: 'none',
      bladeLengthCm: 22,
      bladeWidthCm: 4.2,
      bladeThicknessCm: 0.6,
      bladeProfile: 'straight',
      fuller: true,
      guardStyle: 'cross',
      gripStyle: 'wood',
      gripLengthCm: 13,
      pommelStyle: 'counterweight',
      finish: 'chrome-walnut',
      wear: 10,
      accentColor: '#d4af37',
      emissiveColor: '#f59e0b',
      emissiveStrength: 1.0,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'cyber-katana',
    label: 'Ronin Plasma Katana',
    shortLabel: 'Plasma Katana',
    category: 'melee',
    spec: {
      name: 'Ronin_Katana',
      seed: 73105,
      category: 'melee',
      archetype: 'sword',
      barrelLengthCm: 36,
      barrelProfile: 'standard',
      muzzle: 'none',
      receiverStyle: 'milspec',
      handguard: 'mlok',
      stock: 'none',
      magazine: 'standard',
      optic: 'iron',
      underbarrel: 'none',
      bladeLengthCm: 84,
      bladeWidthCm: 4.6,
      bladeThicknessCm: 0.8,
      bladeProfile: 'katana',
      fuller: true,
      guardStyle: 'tsuba',
      gripStyle: 'cord-wrap',
      gripLengthCm: 28,
      pommelStyle: 'hex-tech',
      finish: 'damascus-gold',
      wear: 14,
      accentColor: '#d97706',
      emissiveColor: '#f97316',
      emissiveStrength: 1.5,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'nordic-battle-axe',
    label: 'Valkyrie War Axe',
    shortLabel: 'Battle Axe',
    category: 'melee',
    spec: {
      name: 'Valkyrie_BattleAxe',
      seed: 91204,
      category: 'melee',
      archetype: 'battle-axe',
      barrelLengthCm: 36,
      barrelProfile: 'standard',
      muzzle: 'none',
      receiverStyle: 'milspec',
      handguard: 'wood',
      stock: 'none',
      magazine: 'standard',
      optic: 'iron',
      underbarrel: 'none',
      bladeLengthCm: 48,
      bladeWidthCm: 8.8,
      bladeThicknessCm: 1.2,
      bladeProfile: 'double-bit',
      fuller: false,
      guardStyle: 'minimal',
      gripStyle: 'wood',
      gripLengthCm: 76,
      pommelStyle: 'spiked',
      finish: 'damascus-gold',
      wear: 34,
      accentColor: '#b45309',
      emissiveColor: '#38bdf8',
      emissiveStrength: 1.1,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'rpg-7-launcher',
    label: 'RPG-7V Rocket Launcher',
    shortLabel: 'RPG-7',
    category: 'firearm',
    spec: {
      name: 'RPG7_Launcher',
      seed: 70719,
      category: 'firearm',
      archetype: 'rpg',
      barrelLengthCm: 56,
      barrelProfile: 'heavy',
      muzzle: 'none',
      receiverStyle: 'stamped',
      handguard: 'wood',
      stock: 'none',
      magazine: 'standard',
      optic: 'acog',
      underbarrel: 'none',
      bladeLengthCm: 78,
      bladeWidthCm: 5.5,
      bladeThicknessCm: 0.9,
      bladeProfile: 'straight',
      fuller: true,
      guardStyle: 'cross',
      gripStyle: 'wood',
      gripLengthCm: 24,
      pommelStyle: 'wheel',
      finish: 'olive-drab',
      wear: 38,
      accentColor: '#d97706',
      emissiveColor: '#ef4444',
      emissiveStrength: 1.2,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
  {
    id: 'nova-blaster',
    label: 'Nova-X Plasma Blaster',
    shortLabel: 'Blaster',
    category: 'firearm',
    spec: {
      name: 'NovaX_Blaster',
      seed: 42088,
      category: 'firearm',
      archetype: 'scifi-blaster',
      barrelLengthCm: 24,
      barrelProfile: 'rail',
      muzzle: 'compensator',
      receiverStyle: 'futuristic',
      handguard: 'ventilated',
      stock: 'none',
      magazine: 'energy-cell',
      optic: 'holo',
      underbarrel: 'laser',
      bladeLengthCm: 78,
      bladeWidthCm: 5.5,
      bladeThicknessCm: 0.9,
      bladeProfile: 'energy-split',
      fuller: false,
      guardStyle: 'minimal',
      gripStyle: 'tech-spine',
      gripLengthCm: 24,
      pommelStyle: 'hex-tech',
      finish: 'cyber-neon',
      wear: 8,
      accentColor: '#f97316',
      emissiveColor: '#38bdf8',
      emissiveStrength: 1.9,
      lod: 0,
      pivotMode: 'grip-origin',
    },
  },
];

export function defaultSpecForArchetype(archetype: WeaponArchetype, base?: WeaponSpec): WeaponSpec {
  const seed = base?.seed ?? 10472;
  const finish = base?.finish ?? 'tactical-matte';
  const lod = base?.lod ?? 0;
  const pivotMode = base?.pivotMode ?? 'grip-origin';
  const wear = base?.wear ?? 22;
  const accentColor = base?.accentColor ?? '#c47a3d';
  const emissiveColor = base?.emissiveColor ?? '#38bdf8';
  const emissiveStrength = base?.emissiveStrength ?? 1.2;

  const baseSpec: WeaponSpec = {
    ...(base ?? WEAPON_PRESETS[0].spec),
    seed,
    finish,
    lod,
    pivotMode,
    wear,
    accentColor,
    emissiveColor,
    emissiveStrength,
    category: categoryForArchetype(archetype),
    archetype,
  };

  switch (archetype) {
    case 'assault-rifle':
      return { ...baseSpec, name: 'Assault_Rifle', barrelLengthCm: 38, barrelProfile: 'standard', muzzle: 'flash-hider', receiverStyle: 'milspec', handguard: 'mlok', stock: 'collapsible', magazine: 'curved', optic: 'holo', underbarrel: 'angled-grip' };
    case 'smg':
      return { ...baseSpec, name: 'Tactical_SMG', barrelLengthCm: 20, barrelProfile: 'standard', muzzle: 'suppressor', receiverStyle: 'compact', handguard: 'quad-rail', stock: 'folding', magazine: 'extended', optic: 'red-dot', underbarrel: 'vertical-grip' };
    case 'sniper-rifle':
      return { ...baseSpec, name: 'Precision_Sniper', barrelLengthCm: 66, barrelProfile: 'fluted', muzzle: 'brake', receiverStyle: 'milspec', handguard: 'mlok', stock: 'fixed', magazine: 'standard', optic: 'sniper-scope', underbarrel: 'bipod' };
    case 'shotgun':
      return { ...baseSpec, name: 'Combat_Shotgun', barrelLengthCm: 48, barrelProfile: 'heavy', muzzle: 'compensator', receiverStyle: 'milspec', handguard: 'polymer', stock: 'fixed', magazine: 'standard', optic: 'red-dot', underbarrel: 'laser' };
    case 'pistol':
      return { ...baseSpec, name: 'Tactical_Pistol', barrelLengthCm: 13, barrelProfile: 'standard', muzzle: 'compensator', receiverStyle: 'compact', handguard: 'polymer', stock: 'none', magazine: 'standard', optic: 'red-dot', underbarrel: 'laser' };
    case 'revolver':
      return { ...baseSpec, name: 'Magnum_Revolver', barrelLengthCm: 17, barrelProfile: 'heavy', muzzle: 'none', receiverStyle: 'compact', handguard: 'wood', stock: 'none', magazine: 'standard', optic: 'iron', underbarrel: 'none' };
    case 'scifi-railgun':
      return { ...baseSpec, name: 'Pulse_Railgun', barrelLengthCm: 52, barrelProfile: 'rail', muzzle: 'brake', receiverStyle: 'futuristic', handguard: 'ventilated', stock: 'skeleton', magazine: 'energy-cell', optic: 'acog', underbarrel: 'laser', finish: 'cyber-neon', emissiveColor: '#22d3ee', emissiveStrength: 1.8 };
    case 'scifi-blaster':
      return { ...baseSpec, name: 'NovaX_Blaster', barrelLengthCm: 24, barrelProfile: 'rail', muzzle: 'compensator', receiverStyle: 'futuristic', handguard: 'ventilated', stock: 'none', magazine: 'energy-cell', optic: 'holo', underbarrel: 'laser', finish: 'cyber-neon', accentColor: '#f97316', emissiveColor: '#38bdf8', emissiveStrength: 1.9 };
    case 'lmg':
      return { ...baseSpec, name: 'Heavy_LMG', barrelLengthCm: 54, barrelProfile: 'shrouded', muzzle: 'brake', receiverStyle: 'stamped', handguard: 'quad-rail', stock: 'fixed', magazine: 'drum', optic: 'acog', underbarrel: 'bipod' };
    case 'rpg':
      return { ...baseSpec, name: 'RPG7_Launcher', barrelLengthCm: 56, barrelProfile: 'heavy', muzzle: 'none', receiverStyle: 'stamped', handguard: 'wood', stock: 'none', magazine: 'standard', optic: 'acog', underbarrel: 'none', finish: 'olive-drab' };
    case 'sword':
      return { ...baseSpec, name: 'Forged_Longsword', bladeLengthCm: 84, bladeWidthCm: 5.4, bladeThicknessCm: 0.9, bladeProfile: 'straight', fuller: true, guardStyle: 'cross', gripStyle: 'leather', gripLengthCm: 25, pommelStyle: 'wheel' };
    case 'battle-axe':
      return { ...baseSpec, name: 'War_BattleAxe', bladeLengthCm: 46, bladeWidthCm: 8.6, bladeThicknessCm: 1.2, bladeProfile: 'double-bit', fuller: false, guardStyle: 'minimal', gripStyle: 'wood', gripLengthCm: 76, pommelStyle: 'spiked' };
    case 'combat-knife':
      return { ...baseSpec, name: 'Tactical_Knife', bladeLengthCm: 21, bladeWidthCm: 4.1, bladeThicknessCm: 0.65, bladeProfile: 'serrated', fuller: true, guardStyle: 'knuckle', gripStyle: 'polymer-ribbed', gripLengthCm: 13, pommelStyle: 'ring' };
    case 'war-hammer':
      return { ...baseSpec, name: 'Siege_WarHammer', bladeLengthCm: 42, bladeWidthCm: 8.2, bladeThicknessCm: 1.4, bladeProfile: 'straight', fuller: false, guardStyle: 'minimal', gripStyle: 'leather', gripLengthCm: 82, pommelStyle: 'spiked' };
  }
}

export function randomizeWeaponSpec(current: WeaponSpec, newSeed: number, lockArchetype = true): WeaponSpec {
  const rand = seededPrng(newSeed);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];

  const allFirearms: FirearmArchetype[] = ['assault-rifle', 'smg', 'sniper-rifle', 'shotgun', 'pistol', 'revolver', 'scifi-railgun', 'scifi-blaster', 'lmg', 'rpg'];
  const allMelees: MeleeArchetype[] = ['sword', 'battle-axe', 'combat-knife', 'war-hammer'];
  const archetype: WeaponArchetype = lockArchetype
    ? current.archetype
    : rand() < 0.68
      ? pick(allFirearms)
      : pick(allMelees);

  const base = defaultSpecForArchetype(archetype, { ...current, seed: newSeed });
  const finishes: WeaponFinishPreset[] = ['tactical-matte', 'desert-fde', 'olive-drab', 'chrome-walnut', 'damascus-gold', 'cyber-neon', 'battle-worn'];
  const accents = ['#c47a3d', '#0ea5e9', '#d4af37', '#ef4444', '#10b981', '#8b5cf6', '#94a3b8'];
  const emissives = ['#38bdf8', '#22d3ee', '#f97316', '#ef4444', '#22c55e', '#a855f7'];

  if (base.category === 'firearm') {
    const isHandgun = archetype === 'pistol' || archetype === 'revolver';
    const bMin = archetype === 'pistol' ? 11 : archetype === 'revolver' ? 12 : archetype === 'smg' ? 16 : archetype === 'sniper-rifle' ? 54 : 30;
    const bMax = archetype === 'pistol' ? 18 : archetype === 'revolver' ? 24 : archetype === 'smg' ? 28 : archetype === 'sniper-rifle' ? 76 : 56;
    const barrels: BarrelProfile[] = archetype === 'scifi-railgun' ? ['rail', 'shrouded'] : ['standard', 'fluted', 'heavy', 'shrouded'];
    const muzzles: MuzzleDevice[] = archetype === 'revolver' ? ['none', 'compensator'] : ['none', 'flash-hider', 'compensator', 'suppressor', 'brake'];
    const receivers: ReceiverStyle[] = isHandgun ? ['compact'] : ['milspec', 'bullpup', 'stamped', 'futuristic'];
    const handguards: HandguardStyle[] = ['quad-rail', 'mlok', 'ventilated', 'wood', 'polymer'];
    const stocks: StockStyle[] = isHandgun ? ['none'] : ['fixed', 'collapsible', 'skeleton', 'folding'];
    const mags: MagazineStyle[] = archetype === 'scifi-railgun' ? ['energy-cell', 'standard'] : ['standard', 'extended', 'curved', 'drum'];
    const optics: OpticStyle[] = isHandgun ? ['iron', 'red-dot'] : ['iron', 'red-dot', 'holo', 'acog', 'sniper-scope'];
    const unders: UnderbarrelStyle[] = isHandgun ? ['none', 'laser'] : ['none', 'vertical-grip', 'angled-grip', 'laser', 'grenade-launcher', 'bipod'];

    return {
      ...base,
      seed: newSeed,
      barrelLengthCm: Math.round(bMin + rand() * (bMax - bMin)),
      barrelProfile: pick(barrels),
      muzzle: pick(muzzles),
      receiverStyle: pick(receivers),
      handguard: pick(handguards),
      stock: pick(stocks),
      magazine: pick(mags),
      optic: pick(optics),
      underbarrel: pick(unders),
      finish: pick(finishes),
      wear: Math.round(rand() * 75),
      accentColor: pick(accents),
      emissiveColor: pick(emissives),
      emissiveStrength: Number((0.8 + rand() * 1.1).toFixed(2)),
    };
  } else {
    const isKnife = archetype === 'combat-knife';
    const isLongHaft = archetype === 'battle-axe' || archetype === 'war-hammer';
    const profiles: BladeProfile[] = isLongHaft
      ? ['straight', 'double-bit', 'energy-split']
      : ['straight', 'katana', 'broadsword', 'serrated', 'energy-split'];
    const guards: GuardStyle[] = ['cross', 'tsuba', 'swept', 'knuckle', 'minimal'];
    const grips: GripStyle[] = ['leather', 'polymer-ribbed', 'cord-wrap', 'wood', 'tech-spine'];
    const pommels: PommelStyle[] = ['wheel', 'spiked', 'ring', 'hex-tech', 'counterweight'];

    return {
      ...base,
      seed: newSeed,
      bladeLengthCm: Math.round(isKnife ? 16 + rand() * 12 : isLongHaft ? 36 + rand() * 20 : 68 + rand() * 34),
      bladeWidthCm: Number((isKnife ? 3.2 + rand() * 2.0 : isLongHaft ? 6.5 + rand() * 4.0 : 4.2 + rand() * 3.0).toFixed(1)),
      bladeThicknessCm: Number((0.6 + rand() * 0.9).toFixed(2)),
      bladeProfile: pick(profiles),
      fuller: rand() > 0.35,
      guardStyle: pick(guards),
      gripStyle: pick(grips),
      gripLengthCm: Math.round(isKnife ? 11 + rand() * 4 : isLongHaft ? 62 + rand() * 26 : 18 + rand() * 14),
      pommelStyle: pick(pommels),
      finish: pick(finishes),
      wear: Math.round(rand() * 75),
      accentColor: pick(accents),
      emissiveColor: pick(emissives),
      emissiveStrength: Number((0.8 + rand() * 1.1).toFixed(2)),
    };
  }
}

export function generateWeapon(
  spec: WeaponSpec,
  materials: Record<WeaponMatKey, THREE.Material>
): WeaponBuildResult {
  const category = categoryForArchetype(spec.archetype);
  const raw = category === 'melee'
    ? buildMelee(spec, materials)
    : buildFirearm(spec, materials);

  // Compute raw bounds before pivot alignment
  raw.root.updateMatrixWorld(true);
  const rawBounds = new THREE.Box3().setFromObject(raw.root);
  const pivotOffset = new THREE.Vector3(0, 0, 0);

  if (!rawBounds.isEmpty()) {
    const center = new THREE.Vector3();
    rawBounds.getCenter(center);
    if (spec.pivotMode === 'center-of-mass') {
      pivotOffset.set(-center.x, -center.y, -center.z);
    } else if (spec.pivotMode === 'bottom-center') {
      pivotOffset.set(-center.x, -rawBounds.min.y, -center.z);
    }
  }

  // Apply pivot offset cleanly to every modular part geometry, socket, and collision box
  if (pivotOffset.lengthSq() > 1e-10) {
    raw.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry.translate(pivotOffset.x, pivotOffset.y, pivotOffset.z);
      }
    });
    for (const sock of raw.sockets) {
      sock.position = [
        sock.position[0] + pivotOffset.x,
        sock.position[1] + pivotOffset.y,
        sock.position[2] + pivotOffset.z,
      ];
    }
    for (const col of raw.collisions) {
      col.center = [
        col.center[0] + pivotOffset.x,
        col.center[1] + pivotOffset.y,
        col.center[2] + pivotOffset.z,
      ];
    }
  }

  raw.root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(raw.root);
  const size = new THREE.Vector3();
  bounds.getSize(size);

  let triangles = 0;
  let vertices = 0;
  let subMeshes = 0;
  raw.root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      subMeshes++;
      const geo = (obj as THREE.Mesh).geometry;
      const pos = geo.attributes.position;
      if (pos) vertices += pos.count;
      if (geo.index) triangles += geo.index.count / 3;
      else if (pos) triangles += pos.count / 3;
    }
  });

  return {
    root: raw.root,
    parts: raw.parts,
    partInfos: raw.partInfos,
    sockets: raw.sockets,
    collisions: raw.collisions,
    bounds,
    materialSlots: Array.from(raw.usedSlots).sort(),
    metrics: {
      triangles: Math.round(triangles),
      vertices,
      subMeshes,
      materialSlots: raw.usedSlots.size,
      socketCount: raw.sockets.length,
      collisionCount: raw.collisions.length,
      lengthCm: Math.round(size.x * 1000) / 10,
      heightCm: Math.round(size.y * 1000) / 10,
      widthCm: Math.round(size.z * 1000) / 10,
    },
  };
}
