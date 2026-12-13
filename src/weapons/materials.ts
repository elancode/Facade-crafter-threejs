import * as THREE from 'three/webgpu';
import { WeaponFinishPreset, WeaponSpec } from './types';

export type WeaponMatKey =
  | 'receiver'
  | 'barrelSteel'
  | 'polymer'
  | 'grip'
  | 'wood'
  | 'accent'
  | 'bladeSteel'
  | 'brass'
  | 'chrome'
  | 'opticLens'
  | 'emissive'
  | 'railDark';

export const WEAPON_MAT_SLOT_NAMES: Record<WeaponMatKey, string> = {
  receiver: 'M_WPN_Receiver',
  barrelSteel: 'M_WPN_BarrelSteel',
  polymer: 'M_WPN_Polymer',
  grip: 'M_WPN_GripWrap',
  wood: 'M_WPN_WoodFurniture',
  accent: 'M_WPN_AccentTrim',
  bladeSteel: 'M_WPN_BladeSteel',
  brass: 'M_WPN_BrassGold',
  chrome: 'M_WPN_ChromeBolt',
  opticLens: 'M_WPN_OpticGlass',
  emissive: 'M_WPN_EmissiveCore',
  railDark: 'M_WPN_AnodizedRail',
};

interface FinishPalette {
  receiverColor: string;
  receiverMetalness: number;
  receiverRoughness: number;
  barrelColor: string;
  barrelMetalness: number;
  barrelRoughness: number;
  polymerColor: string;
  polymerRoughness: number;
  gripColor: string;
  woodColor: string;
  bladeColor: string;
  bladeMetalness: number;
  bladeRoughness: number;
  brassColor: string;
  railColor: string;
  useCarbon: boolean;
  useDamascus: boolean;
}

const FINISH_PALETTES: Record<WeaponFinishPreset, FinishPalette> = {
  'tactical-matte': {
    receiverColor: '#2d3238',
    receiverMetalness: 0.84,
    receiverRoughness: 0.42,
    barrelColor: '#21252a',
    barrelMetalness: 0.92,
    barrelRoughness: 0.34,
    polymerColor: '#1e2125',
    polymerRoughness: 0.72,
    gripColor: '#17191c',
    woodColor: '#5c3b23',
    bladeColor: '#9ea8b3',
    bladeMetalness: 0.95,
    bladeRoughness: 0.24,
    brassColor: '#b5944d',
    railColor: '#1f2328',
    useCarbon: false,
    useDamascus: false,
  },
  'desert-fde': {
    receiverColor: '#a68b64',
    receiverMetalness: 0.38,
    receiverRoughness: 0.56,
    barrelColor: '#25282c',
    barrelMetalness: 0.9,
    barrelRoughness: 0.36,
    polymerColor: '#8d7453',
    polymerRoughness: 0.74,
    gripColor: '#3b332a',
    woodColor: '#7a5233',
    bladeColor: '#989fa6',
    bladeMetalness: 0.92,
    bladeRoughness: 0.28,
    brassColor: '#c5a25b',
    railColor: '#7e6849',
    useCarbon: false,
    useDamascus: false,
  },
  'olive-drab': {
    receiverColor: '#4c5944',
    receiverMetalness: 0.44,
    receiverRoughness: 0.54,
    barrelColor: '#23272b',
    barrelMetalness: 0.91,
    barrelRoughness: 0.36,
    polymerColor: '#3a4435',
    polymerRoughness: 0.75,
    gripColor: '#1e221d',
    woodColor: '#66452a',
    bladeColor: '#8e98a1',
    bladeMetalness: 0.93,
    bladeRoughness: 0.29,
    brassColor: '#b3954f',
    railColor: '#2a3028',
    useCarbon: false,
    useDamascus: false,
  },
  'chrome-walnut': {
    receiverColor: '#cfd5dc',
    receiverMetalness: 0.96,
    receiverRoughness: 0.16,
    barrelColor: '#bfc6ce',
    barrelMetalness: 0.97,
    barrelRoughness: 0.14,
    polymerColor: '#2a2d32',
    polymerRoughness: 0.58,
    gripColor: '#5d371e',
    woodColor: '#6e3f21',
    bladeColor: '#dce3eb',
    bladeMetalness: 0.98,
    bladeRoughness: 0.12,
    brassColor: '#d9b562',
    railColor: '#434952',
    useCarbon: false,
    useDamascus: false,
  },
  'damascus-gold': {
    receiverColor: '#3a3f46',
    receiverMetalness: 0.91,
    receiverRoughness: 0.27,
    barrelColor: '#2a2e34',
    barrelMetalness: 0.93,
    barrelRoughness: 0.25,
    polymerColor: '#222124',
    polymerRoughness: 0.65,
    gripColor: '#462b1b',
    woodColor: '#562f19',
    bladeColor: '#b7c0ca',
    bladeMetalness: 0.96,
    bladeRoughness: 0.2,
    brassColor: '#e0b958',
    railColor: '#2c2b2f',
    useCarbon: false,
    useDamascus: true,
  },
  'cyber-neon': {
    receiverColor: '#222a36',
    receiverMetalness: 0.78,
    receiverRoughness: 0.3,
    barrelColor: '#323c4a',
    barrelMetalness: 0.94,
    barrelRoughness: 0.22,
    polymerColor: '#161b24',
    polymerRoughness: 0.45,
    gripColor: '#12161e',
    woodColor: '#262e3a',
    bladeColor: '#b8cde0',
    bladeMetalness: 0.96,
    bladeRoughness: 0.16,
    brassColor: '#768ca6',
    railColor: '#171d27',
    useCarbon: true,
    useDamascus: false,
  },
  'battle-worn': {
    receiverColor: '#4b4946',
    receiverMetalness: 0.74,
    receiverRoughness: 0.58,
    barrelColor: '#393735',
    barrelMetalness: 0.85,
    barrelRoughness: 0.48,
    polymerColor: '#302e2b',
    polymerRoughness: 0.84,
    gripColor: '#292420',
    woodColor: '#593e29',
    bladeColor: '#8d9297',
    bladeMetalness: 0.88,
    bladeRoughness: 0.38,
    brassColor: '#9c7e44',
    railColor: '#343230',
    useCarbon: false,
    useDamascus: false,
  },
};

function makePrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ProceduralTexSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function finalizeTexture(canvas: HTMLCanvasElement, isColor: boolean, repeat = 2): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function buildBrushedMetalSet(wear: number, seed: number): ProceduralTexSet {
  const size = 256;
  const rand = makePrng(seed + 101);
  const col = document.createElement('canvas');
  const norm = document.createElement('canvas');
  const rough = document.createElement('canvas');
  col.width = norm.width = rough.width = size;
  col.height = norm.height = rough.height = size;
  const cCtx = col.getContext('2d')!;
  const nCtx = norm.getContext('2d')!;
  const rCtx = rough.getContext('2d')!;

  const cImg = cCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const wearF = Math.max(0, Math.min(1, wear / 100));
  const rowBias = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowBias[y] = (rand() - 0.5) * 0.14;
  }

  for (let y = 0; y < size; y++) {
    const dy = (rowBias[(y + 1) % size] - rowBias[(y - 1 + size) % size]) * 1.4;
    for (let x = 0; x < size; x++) {
      const fine = (rand() - 0.5) * 0.05;
      const streak = rowBias[y] + Math.sin(x * 0.08 + y * 0.7) * 0.02 + fine;
      const v = Math.max(165, Math.min(255, Math.round((0.88 + streak) * 255)));
      const idx = (y * size + x) * 4;
      cImg.data[idx] = v;
      cImg.data[idx + 1] = v;
      cImg.data[idx + 2] = v;
      cImg.data[idx + 3] = 255;

      const gx = fine * 0.35;
      const gy = dy;
      const gz = Math.sqrt(Math.max(0.1, 1 - gx * gx - gy * gy));
      nImg.data[idx] = Math.round((gx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((gy * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((gz * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rv = Math.max(40, Math.min(245, Math.round((0.46 + wearF * 0.25 - streak * 0.65) * 255)));
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Add metallic edge scratches & micro-scuffs driven by wear
  const scratchCount = Math.round(14 + wearF * 90);
  for (let i = 0; i < scratchCount; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 8 + rand() * (22 + wearF * 34);
    const ang = (rand() - 0.5) * 0.9;
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;

    cCtx.strokeStyle = `rgba(248, 250, 255, ${0.12 + wearF * 0.28})`;
    cCtx.lineWidth = 0.7 + rand() * 1.1;
    cCtx.beginPath();
    cCtx.moveTo(x0, y0);
    cCtx.lineTo(x1, y1);
    cCtx.stroke();

    rCtx.strokeStyle = `rgba(75, 75, 75, ${0.22 + wearF * 0.35})`;
    rCtx.lineWidth = 1.0 + rand() * 1.2;
    rCtx.beginPath();
    rCtx.moveTo(x0, y0);
    rCtx.lineTo(x1, y1);
    rCtx.stroke();
  }

  return {
    map: finalizeTexture(col, true, 2),
    normalMap: finalizeTexture(norm, false, 2),
    roughnessMap: finalizeTexture(rough, false, 2),
  };
}

function buildDamascusSet(seed: number): ProceduralTexSet {
  const size = 256;
  const col = document.createElement('canvas');
  const norm = document.createElement('canvas');
  const rough = document.createElement('canvas');
  col.width = norm.width = rough.width = size;
  col.height = norm.height = rough.height = size;
  const cCtx = col.getContext('2d')!;
  const nCtx = norm.getContext('2d')!;
  const rCtx = rough.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const phase = (seed % 1000) * 0.013;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const warp = Math.sin(u * 2 + phase) * 1.3 + Math.cos(v * 3 - phase) * 1.1 + Math.sin(u * 4 + v * 2) * 0.55;
      const bands = Math.sin(v * 11 + warp * 2.4);
      const layer = 0.5 + 0.5 * bands;
      const tone = 158 + layer * 88;
      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.round(tone * 0.98);
      cImg.data[idx + 1] = Math.round(tone);
      cImg.data[idx + 2] = Math.round(Math.min(255, tone * 1.04));
      cImg.data[idx + 3] = 255;

      const d = Math.cos(v * 11 + warp * 2.4) * 0.25;
      nImg.data[idx] = Math.round((0.5 + d * 0.3) * 255);
      nImg.data[idx + 1] = Math.round((0.5 + d * 0.5) * 255);
      nImg.data[idx + 2] = 248;
      nImg.data[idx + 3] = 255;

      const rv = Math.round((0.18 + (1 - layer) * 0.22) * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeTexture(col, true, 3),
    normalMap: finalizeTexture(norm, false, 3),
    roughnessMap: finalizeTexture(rough, false, 3),
  };
}

function buildCarbonFiberSet(): ProceduralTexSet {
  const size = 128;
  const col = document.createElement('canvas');
  const norm = document.createElement('canvas');
  const rough = document.createElement('canvas');
  col.width = norm.width = rough.width = size;
  col.height = norm.height = rough.height = size;
  const cCtx = col.getContext('2d')!;
  const nCtx = norm.getContext('2d')!;
  const rCtx = rough.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const cell = 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      const fx = (x % cell) / cell;
      const fy = (y % cell) / cell;
      const diag = (cx + cy) % 2 === 0;
      const arch = diag ? Math.sin(fx * Math.PI) : Math.sin(fy * Math.PI);
      const v = Math.round((0.55 + arch * 0.42) * 255);
      const idx = (y * size + x) * 4;
      cImg.data[idx] = v;
      cImg.data[idx + 1] = v;
      cImg.data[idx + 2] = Math.min(255, Math.round(v * 1.04));
      cImg.data[idx + 3] = 255;

      const gx = diag ? Math.cos(fx * Math.PI) * 0.45 : 0;
      const gy = diag ? 0 : Math.cos(fy * Math.PI) * 0.45;
      const gz = Math.sqrt(Math.max(0.1, 1 - gx * gx - gy * gy));
      nImg.data[idx] = Math.round((gx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((gy * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((gz * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rv = Math.round((0.22 + (1 - arch) * 0.25) * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeTexture(col, true, 6),
    normalMap: finalizeTexture(norm, false, 6),
    roughnessMap: finalizeTexture(rough, false, 6),
  };
}

function buildGripStippleSet(): ProceduralTexSet {
  const size = 128;
  const col = document.createElement('canvas');
  const norm = document.createElement('canvas');
  const rough = document.createElement('canvas');
  col.width = norm.width = rough.width = size;
  col.height = norm.height = rough.height = size;
  const cCtx = col.getContext('2d')!;
  const nCtx = norm.getContext('2d')!;
  const rCtx = rough.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const pitch = 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Diamond knurling pattern
      const u = ((x + y) % pitch) / pitch;
      const v = ((x - y + size) % pitch) / pitch;
      const dx = Math.abs(u - 0.5) * 2;
      const dy = Math.abs(v - 0.5) * 2;
      const h = Math.max(0, 1 - Math.max(dx, dy));
      const shade = Math.round((0.68 + h * 0.32) * 255);
      const idx = (y * size + x) * 4;
      cImg.data[idx] = shade;
      cImg.data[idx + 1] = shade;
      cImg.data[idx + 2] = shade;
      cImg.data[idx + 3] = 255;

      const gx = (u < 0.5 ? 1 : -1) * 0.42;
      const gy = (v < 0.5 ? 1 : -1) * 0.42;
      const gz = Math.sqrt(Math.max(0.1, 1 - gx * gx - gy * gy));
      nImg.data[idx] = Math.round((gx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((gy * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((gz * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rv = Math.round((0.7 + (1 - h) * 0.22) * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeTexture(col, true, 5),
    normalMap: finalizeTexture(norm, false, 5),
    roughnessMap: finalizeTexture(rough, false, 5),
  };
}

function buildWalnutWoodSet(seed: number): ProceduralTexSet {
  const size = 256;
  const rand = makePrng(seed + 777);
  const col = document.createElement('canvas');
  const norm = document.createElement('canvas');
  const rough = document.createElement('canvas');
  col.width = norm.width = rough.width = size;
  col.height = norm.height = rough.height = size;
  const cCtx = col.getContext('2d')!;
  const nCtx = norm.getContext('2d')!;
  const rCtx = rough.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const wobble = Math.sin(u * Math.PI * 2) * 0.35 + Math.sin(u * Math.PI * 4 + v * 3) * 0.15;
      const ring = Math.sin((v * 18 + wobble * 3.5) * Math.PI);
      const grain = 0.5 + 0.5 * ring;
      const pore = (rand() - 0.5) * 0.08;
      const shade = Math.max(0.55, Math.min(1.0, 0.72 + grain * 0.25 + pore));
      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.round(shade * 255);
      cImg.data[idx + 1] = Math.round(shade * 242);
      cImg.data[idx + 2] = Math.round(shade * 228);
      cImg.data[idx + 3] = 255;

      const gy = Math.cos((v * 18 + wobble * 3.5) * Math.PI) * 0.25;
      nImg.data[idx] = 128;
      nImg.data[idx + 1] = Math.round((gy * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = 250;
      nImg.data[idx + 3] = 255;

      const rv = Math.round((0.46 + (1 - grain) * 0.22) * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeTexture(col, true, 2),
    normalMap: finalizeTexture(norm, false, 2),
    roughnessMap: finalizeTexture(rough, false, 2),
  };
}

export class WeaponMaterialLibrary {
  private materials: Record<WeaponMatKey, THREE.MeshStandardMaterial>;
  private textures: THREE.Texture[] = [];
  private envMap: THREE.Texture | null = null;
  private lastWearBucket = -1;
  private lastSeedBucket = -1;
  private metalTex: ProceduralTexSet | null = null;
  private damascusTex: ProceduralTexSet | null = null;
  private carbonTex: ProceduralTexSet | null = null;
  private gripTex: ProceduralTexSet | null = null;
  private woodTex: ProceduralTexSet | null = null;

  constructor() {
    const mk = (key: WeaponMatKey, opts: THREE.MeshStandardMaterialParameters) => {
      const m = new THREE.MeshStandardMaterial(opts);
      m.name = WEAPON_MAT_SLOT_NAMES[key];
      return m;
    };

    this.materials = {
      receiver: mk('receiver', { color: '#2d3238', metalness: 0.84, roughness: 0.42 }),
      barrelSteel: mk('barrelSteel', { color: '#21252a', metalness: 0.92, roughness: 0.34 }),
      polymer: mk('polymer', { color: '#1e2125', metalness: 0.08, roughness: 0.72 }),
      grip: mk('grip', { color: '#17191c', metalness: 0.05, roughness: 0.84 }),
      wood: mk('wood', { color: '#5c3b23', metalness: 0.04, roughness: 0.56 }),
      accent: mk('accent', { color: '#c4623d', metalness: 0.78, roughness: 0.32 }),
      bladeSteel: mk('bladeSteel', { color: '#b4bec8', metalness: 0.96, roughness: 0.2 }),
      brass: mk('brass', { color: '#c8a355', metalness: 0.92, roughness: 0.26 }),
      chrome: mk('chrome', { color: '#d8dee6', metalness: 0.98, roughness: 0.14 }),
      opticLens: mk('opticLens', {
        color: '#20455a',
        metalness: 0.2,
        roughness: 0.05,
        transparent: true,
        opacity: 0.48,
      }),
      emissive: mk('emissive', {
        color: '#38bdf8',
        emissive: new THREE.Color('#38bdf8'),
        emissiveIntensity: 1.8,
        metalness: 0.2,
        roughness: 0.25,
      }),
      railDark: mk('railDark', { color: '#1c2026', metalness: 0.82, roughness: 0.46 }),
    };

    if (typeof document !== 'undefined') {
      this.carbonTex = buildCarbonFiberSet();
      this.gripTex = buildGripStippleSet();
      this.woodTex = buildWalnutWoodSet(42);
      this.damascusTex = buildDamascusSet(42);
      this.trackSet(this.carbonTex);
      this.trackSet(this.gripTex);
      this.trackSet(this.woodTex);
      this.trackSet(this.damascusTex);
    }
  }

  private trackSet(set: ProceduralTexSet): void {
    this.textures.push(set.map, set.normalMap, set.roughnessMap);
  }

  private ensureDynamicTextures(wear: number, seed: number): void {
    if (typeof document === 'undefined') return;
    const wearBucket = Math.round(wear / 10) * 10;
    const seedBucket = seed % 17;
    if (wearBucket === this.lastWearBucket && seedBucket === this.lastSeedBucket && this.metalTex) return;

    if (this.metalTex) {
      this.metalTex.map.dispose();
      this.metalTex.normalMap.dispose();
      this.metalTex.roughnessMap.dispose();
    }
    this.metalTex = buildBrushedMetalSet(wearBucket, seedBucket * 97 + 13);
    this.lastWearBucket = wearBucket;
    this.lastSeedBucket = seedBucket;
  }

  public applySpec(spec: WeaponSpec): Record<WeaponMatKey, THREE.MeshStandardMaterial> {
    const pal = FINISH_PALETTES[spec.finish] ?? FINISH_PALETTES['tactical-matte'];
    this.ensureDynamicTextures(spec.wear, spec.seed);
    const wearFactor = Math.max(0, Math.min(1, spec.wear / 100));

    const recTex = pal.useCarbon && this.carbonTex ? this.carbonTex : this.metalTex;
    const bladeTex = pal.useDamascus && this.damascusTex ? this.damascusTex : this.metalTex;

    const applySet = (
      mat: THREE.MeshStandardMaterial,
      color: string,
      metalness: number,
      roughness: number,
      set: ProceduralTexSet | null,
      normalScale = 0.35
    ) => {
      mat.color.set(color);
      mat.metalness = metalness;
      mat.roughness = Math.max(0.08, Math.min(0.95, roughness + wearFactor * 0.14));
      if (set) {
        mat.map = set.map;
        mat.normalMap = set.normalMap;
        mat.normalScale.set(normalScale, normalScale);
        mat.roughnessMap = set.roughnessMap;
      } else {
        mat.map = null;
        mat.normalMap = null;
        mat.roughnessMap = null;
      }
      mat.envMap = this.envMap;
      mat.envMapIntensity = 1.05;
      mat.needsUpdate = true;
    };

    applySet(this.materials.receiver, pal.receiverColor, pal.receiverMetalness, pal.receiverRoughness, recTex, pal.useCarbon ? 0.55 : 0.28);
    applySet(this.materials.barrelSteel, pal.barrelColor, pal.barrelMetalness, pal.barrelRoughness, this.metalTex, 0.24);
    applySet(this.materials.polymer, pal.polymerColor, pal.useCarbon ? 0.22 : 0.08, pal.polymerRoughness, pal.useCarbon ? this.carbonTex : null, 0.45);
    applySet(this.materials.grip, pal.gripColor, 0.05, 0.84, this.gripTex, 0.72);
    applySet(this.materials.wood, pal.woodColor, 0.04, 0.52, this.woodTex, 0.32);
    applySet(this.materials.accent, spec.accentColor, 0.76, 0.3, this.metalTex, 0.2);
    applySet(this.materials.bladeSteel, pal.bladeColor, pal.bladeMetalness, pal.bladeRoughness, bladeTex, pal.useDamascus ? 0.42 : 0.18);
    applySet(this.materials.brass, pal.brassColor, 0.92, 0.26, this.metalTex, 0.18);
    applySet(this.materials.chrome, '#dce2e8', 0.98, 0.14, this.metalTex, 0.12);
    applySet(this.materials.railDark, pal.railColor, 0.82, 0.44, this.metalTex, 0.25);

    this.materials.opticLens.color.set('#1e4f68');
    this.materials.opticLens.emissive.set(spec.emissiveColor);
    this.materials.opticLens.emissiveIntensity = Math.min(0.45, spec.emissiveStrength * 0.22);
    this.materials.opticLens.envMap = this.envMap;
    this.materials.opticLens.envMapIntensity = 1.3;
    this.materials.opticLens.needsUpdate = true;

    this.materials.emissive.color.set(spec.emissiveColor);
    this.materials.emissive.emissive.set(spec.emissiveColor);
    this.materials.emissive.emissiveIntensity = Math.max(0.1, spec.emissiveStrength * 1.45);
    this.materials.emissive.envMap = this.envMap;
    this.materials.emissive.needsUpdate = true;

    return this.materials;
  }

  public getMaterials(): Record<WeaponMatKey, THREE.MeshStandardMaterial> {
    return this.materials;
  }

  public setEnvironmentMap(envMap: THREE.Texture | null): void {
    this.envMap = envMap;
    for (const mat of Object.values(this.materials)) {
      mat.envMap = envMap;
      mat.needsUpdate = true;
    }
  }

  public dispose(): void {
    for (const mat of Object.values(this.materials)) {
      mat.dispose();
    }
    for (const tex of this.textures) {
      tex.dispose();
    }
    if (this.metalTex) {
      this.metalTex.map.dispose();
      this.metalTex.normalMap.dispose();
      this.metalTex.roughnessMap.dispose();
      this.metalTex = null;
    }
    this.textures = [];
  }
}
