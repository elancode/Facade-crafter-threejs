import * as THREE from 'three/webgpu';
import {
  DEFAULT_STUDIO_OPTIONS,
  FaceDir,
  LightingKey,
  MassingBox,
  MassingState,
  StudioOptions,
  StyleKey,
} from '../core/types';
import {
  computeMergedExteriorPatches,
  computeStateBounds,
  MergedExteriorPatch,
} from '../core/massingEngine';
import {
  BotanicalFoliageBatcher,
  FoliagePaletteKind,
  MaterialGeometryBatcher,
} from '../building/geometryBatcher';
import { ShopfrontMaterials, ShopMatKey } from './materials';
import { furnishRetail } from './retail';
import { neonPair, resolveNeon, frontagePlan, seeded, isRetail, type BuildingSpec } from './procedural';

export const GROUND_STORY_H = 3.8;
export const UPPER_STORY_H = 3.4;

export interface DynamicShopLight {
  light: THREE.PointLight;
  kind: 'interior' | 'lamp' | 'neon';
}

export interface ShopfrontBuildResult {
  group: THREE.Group;
  bounds: THREE.Box3;
  dynamicLights: DynamicShopLight[];
  stats: {
    stories: number;
    vitrines: number;
    tables: number;
  };
}

export interface VerticalPatch {
  dir: '+z' | '-z' | '+x' | '-x';
  plane: number;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

interface PlacedCircle {
  x: number;
  z: number;
  r: number;
}

export interface EntranceSpot {
  x: number;
  z: number;
  ox: number;
  oz: number;
  rx: number;
  rz: number;
}

function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Local 2D->3D facade mapper where:
 *  - s in [0..width] runs left-to-right when viewing the facade from outside
 *  - y is world vertical elevation
 *  - d is outward offset along the exterior normal (d=0 is massing plane, d>0 projects out, d<0 recesses in)
 * Guarantees right × up === outward normal for ALL 4 vertical directions!
 */
export class FacadeFrame {
  public readonly dir: '+z' | '-z' | '+x' | '-x';
  public readonly plane: number;
  public readonly u0: number;
  public readonly u1: number;
  public readonly width: number;
  public readonly ox: number;
  public readonly oz: number;
  public readonly rx: number;
  public readonly rz: number;
  public readonly yaw: number;
  public readonly isXAxisWall: boolean;

  constructor(dir: '+z' | '-z' | '+x' | '-x', plane: number, u0: number, u1: number) {
    this.dir = dir;
    this.plane = plane;
    this.u0 = u0;
    this.u1 = u1;
    this.width = u1 - u0;
    this.isXAxisWall = dir === '+x' || dir === '-x';

    if (dir === '+z') {
      this.ox = 0; this.oz = 1;
      this.rx = 1; this.rz = 0;
      this.yaw = 0;
    } else if (dir === '-z') {
      this.ox = 0; this.oz = -1;
      this.rx = -1; this.rz = 0;
      this.yaw = Math.PI;
    } else if (dir === '+x') {
      this.ox = 1; this.oz = 0;
      this.rx = 0; this.rz = -1;
      this.yaw = Math.PI * 0.5;
    } else {
      this.ox = -1; this.oz = 0;
      this.rx = 0; this.rz = 1;
      this.yaw = -Math.PI * 0.5;
    }
  }

  public pt(s: number, y: number, d: number): [number, number, number] {
    switch (this.dir) {
      case '+z': return [this.u0 + s, y, this.plane + d];
      case '-z': return [this.u1 - s, y, this.plane - d];
      case '+x': return [this.plane + d, y, this.u1 - s];
      case '-x': return [this.plane - d, y, this.u0 + s];
    }
  }

  public addBox(
    b: MaterialGeometryBatcher<ShopMatKey>,
    mat: ShopMatKey,
    s0: number,
    y0: number,
    d0: number,
    s1: number,
    y1: number,
    d1: number,
    uvScale = 1.0
  ): void {
    if (Math.abs(s1 - s0) < 1e-4 || Math.abs(y1 - y0) < 1e-4 || Math.abs(d1 - d0) < 1e-4) return;
    const p0 = this.pt(s0, y0, d0);
    const p1 = this.pt(s1, y1, d1);
    b.addBox(mat, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], uvScale);
  }

  public addBeveledBox(
    b: MaterialGeometryBatcher<ShopMatKey>,
    mat: ShopMatKey,
    s0: number,
    y0: number,
    d0: number,
    s1: number,
    y1: number,
    d1: number,
    bevel = 0.014,
    uvScale = 1.0
  ): void {
    const p0 = this.pt(s0, y0, d0);
    const p1 = this.pt(s1, y1, d1);
    b.addBeveledBox(mat, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], bevel, uvScale);
  }

  public addQuad(
    b: MaterialGeometryBatcher<ShopMatKey>,
    mat: ShopMatKey,
    s0: number,
    y0: number,
    s1: number,
    y1: number,
    d: number,
    exactUV = false,
    uvScale = 1.0
  ): void {
    const w = Math.abs(s1 - s0);
    const h = Math.abs(y1 - y0);
    if (w < 1e-4 || h < 1e-4) return;
    const p0 = this.pt(s0, y0, d);
    const p1 = this.pt(s1, y0, d);
    const p2 = this.pt(s1, y1, d);
    const p3 = this.pt(s0, y1, d);
    b.addQuad(mat, p0, p1, p2, p3, exactUV ? w : uvScale, exactUV ? h : uvScale);
  }
}

function pointInsideAnyBox(boxes: MassingBox[], x: number, y: number, z: number, pad = 0.02): boolean {
  for (const bx of boxes) {
    if (
      x > bx.min[0] - pad &&
      x < bx.max[0] + pad &&
      y > bx.min[1] - pad &&
      y < bx.max[1] + pad &&
      z > bx.min[2] - pad &&
      z < bx.max[2] + pad
    ) {
      return true;
    }
  }
  return false;
}

export function pointNearAnyGroundBox(boxes: MassingBox[], x: number, z: number, margin: number): boolean {
  for (const bx of boxes) {
    if (bx.min[1] >= 2.2) continue;
    if (
      x > bx.min[0] - margin &&
      x < bx.max[0] + margin &&
      z > bx.min[2] - margin &&
      z < bx.max[2] + margin
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Counts stories, vitrines, and estimated sidewalk + interior tables synchronously for TopBar metrics.
 */
export function computeShopfrontMetrics(state: MassingState): {
  stories: number;
  vitrines: number;
  tables: number;
} {
  const bounds = computeStateBounds(state);
  const stories = Math.max(1, 1 + Math.round(Math.max(0, bounds.maxY - GROUND_STORY_H) / UPPER_STORY_H));
  const patches = computeMergedExteriorPatches(state);

  let vitrines = 0;
  let tables = 0;
  for (const p of patches) {
    if (p.dir === '+y' || p.dir === '-y') continue;
    if (p.rect.v0 < 0.15 && p.rect.v1 >= 2.2) {
      const w = p.rect.u1 - p.rect.u0;
      if (w >= 1.6) {
        const innerW = Math.max(0.8, w - 0.72);
        const bays = Math.max(1, Math.round(innerW / 2.65));
        const hasDoor = w >= 2.8 && (p.dir === '+z' || p.dir === '+x' || bays >= 2);
        vitrines += Math.max(1, bays - (hasDoor ? 1 : 0));
        if (p.dir === '+z' || p.dir === '+x') {
          tables += Math.max(1, Math.floor(w / 2.9));
        }
      }
    }
  }
  // Plus interior tables inside ground boxes
  for (const bx of state.boxes) {
    if (bx.min[1] < 0.15 && bx.max[1] >= 2.2) {
      const bw = bx.max[0] - bx.min[0];
      const bd = bx.max[2] - bx.min[2];
      if (bw >= 3.2 && bd >= 3.2) {
        tables += Math.max(1, Math.min(4, Math.floor((bw - 1.5) / 2.2)));
      }
    }
  }

  return { stories, vitrines: Math.max(1, vitrines), tables: Math.max(2, tables) };
}

function addBistroChair(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  facingAngle: number,
  style: StyleKey
): void {
  const cos = Math.cos(facingAngle);
  const sin = Math.sin(facingAngle);
  const wx = (lx: number, lz: number) => cx + lx * cos - lz * sin;
  const wz = (lx: number, lz: number) => cz + lx * sin + lz * cos;

  const legMat: ShopMatKey = style === 'style-c' ? 'accentWood' : 'iron';
  const seatH = y0 + 0.45;

  // 4 tapered splayed chair legs
  const legOffsets: [number, number, number, number][] = [
    [-0.17, -0.17, -0.20, -0.20],
    [0.17, -0.17, 0.20, -0.20],
    [-0.17, 0.17, -0.19, 0.20],
    [0.17, 0.17, 0.19, 0.20],
  ];
  for (const [tx, tz, bx, bz] of legOffsets) {
    b.addOrientedCylinder(
      legMat,
      [wx(bx, bz), y0, wz(bx, bz)],
      [wx(tx, tz), seatH - 0.02, wz(tx, tz)],
      0.013,
      0.011,
      6
    );
  }
  // Cross stretcher ring under seat
  b.addOrientedCylinder(
    legMat,
    [wx(-0.18, -0.18), y0 + 0.19, wz(-0.18, -0.18)],
    [wx(0.18, 0.18), y0 + 0.19, wz(0.18, 0.18)],
    0.008,
    0.008,
    5
  );
  b.addOrientedCylinder(
    legMat,
    [wx(0.18, -0.18), y0 + 0.19, wz(0.18, -0.18)],
    [wx(-0.18, 0.18), y0 + 0.19, wz(-0.18, 0.18)],
    0.008,
    0.008,
    5
  );

  // Round rattan / upholstered bistro seat
  b.addCylinder(legMat, cx, seatH - 0.024, seatH, cz, 0.205, 0.205, 14);
  b.addCylinder(
    style === 'style-a' ? 'rattan' : 'chairAccent',
    cx,
    seatH,
    seatH + 0.026,
    cz,
    0.19,
    0.185,
    14
  );

  // Curved Parisian bentwood / iron backrest hoop (at local -z back of seat)
  const hoopPts: [number, number, number][] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = Math.PI * t; // 0 -> PI across arch
    const lx = Math.cos(ang) * 0.18;
    const ly = seatH + Math.sin(ang) * 0.39;
    const lz = -0.17 - Math.sin(ang) * 0.045;
    hoopPts.push([wx(lx, lz), ly, wz(lx, lz)]);
  }
  b.addTube(legMat, hoopPts, 0.013, 14, 6);

  // Inner backrest woven / colored medallion slat (cleanly aligned in local chair coordinates!)
  const slatPts = (lx: number, ly: number, lz: number): [number, number, number] => [
    wx(lx, lz),
    ly,
    wz(lx, lz),
  ];
  const sw = 0.125;
  const sy0 = seatH + 0.19;
  const sy1 = seatH + 0.31;
  const szF = -0.192;
  const szB = -0.214;
  const slatMat: ShopMatKey = style === 'style-a' ? 'chairAccent' : 'rattan';
  b.addQuad(slatMat, slatPts(-sw, sy0, szF), slatPts(sw, sy0, szF), slatPts(sw, sy1, szF), slatPts(-sw, sy1, szF), 0.3, 0.3);
  b.addQuad(slatMat, slatPts(sw, sy0, szB), slatPts(-sw, sy0, szB), slatPts(-sw, sy1, szB), slatPts(sw, sy1, szB), 0.3, 0.3);
  b.addQuad(slatMat, slatPts(-sw, sy1, szF), slatPts(sw, sy1, szF), slatPts(sw, sy1, szB), slatPts(-sw, sy1, szB), 0.3, 0.1);
  b.addQuad(slatMat, slatPts(-sw, sy0, szB), slatPts(sw, sy0, szB), slatPts(sw, sy0, szF), slatPts(-sw, sy0, szF), 0.3, 0.1);
}

export function addBistroTableSet(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  facingAngle: number,
  style: StyleKey,
  withTwoChairs = true
): void {
  const tableH = y0 + 0.74;
  // Sculpted cast-iron 3-footed pedestal base
  for (let i = 0; i < 3; i++) {
    const a = facingAngle + (i * Math.PI * 2) / 3 + 0.35;
    const fx = cx + Math.cos(a) * 0.26;
    const fz = cz + Math.sin(a) * 0.26;
    b.addOrientedCylinder('iron', [fx, y0 + 0.015, fz], [cx, y0 + 0.14, cz], 0.024, 0.032, 7);
    b.addCylinder('iron', fx, y0, y0 + 0.028, fz, 0.032, 0.022, 8);
  }
  b.addCylinder('iron', cx, y0 + 0.08, tableH - 0.04, cz, 0.038, 0.028, 10);
  b.addCylinder('iron', cx, y0 + 0.14, y0 + 0.22, cz, 0.058, 0.044, 10);
  b.addCylinder('iron', cx, tableH - 0.05, tableH - 0.022, cz, 0.12, 0.16, 12);

  // Brass rimmed round marble bistro tabletop
  b.addCylinder('brass', cx, tableH - 0.024, tableH + 0.002, cz, 0.39, 0.39, 22);
  b.addCylinder('counterTop', cx, tableH - 0.018, tableH + 0.01, cz, 0.376, 0.372, 22);

  // Tiny tabletop café props: espresso cup & saucer, glowing glass votive candle, croissant plate
  const cOff = facingAngle + 0.4;
  const cupX = cx + Math.cos(cOff) * 0.17;
  const cupZ = cz + Math.sin(cOff) * 0.17;
  b.addCylinder('porcelain', cupX, tableH + 0.01, tableH + 0.022, cupZ, 0.055, 0.064, 12);
  b.addCylinder('porcelain', cupX, tableH + 0.022, tableH + 0.074, cupZ, 0.03, 0.038, 12);

  // Warm tabletop votive candle (shimmers in Evening!)
  const vOff = facingAngle - 1.1;
  const vx = cx + Math.cos(vOff) * 0.11;
  const vz = cz + Math.sin(vOff) * 0.11;
  b.addCylinder('brass', vx, tableH + 0.01, tableH + 0.03, vz, 0.032, 0.034, 10);
  b.addCylinder('warmGlow', vx, tableH + 0.03, tableH + 0.085, vz, 0.026, 0.028, 10);

  // Small porcelain pastry plate + croissant
  const pOff = facingAngle + 2.3;
  const px = cx + Math.cos(pOff) * 0.16;
  const pz = cz + Math.sin(pOff) * 0.16;
  b.addCylinder('porcelain', px, tableH + 0.01, tableH + 0.022, pz, 0.075, 0.088, 12);
  b.addSphere('pastryGold', px, tableH + 0.038, pz, 0.036, 10, 7);

  // Pair of Parisian bistro chairs flanking the table (facing snugly inward toward tabletop!)
  const cos = Math.cos(facingAngle);
  const sin = Math.sin(facingAngle);
  addBistroChair(b, cx - cos * 0.56, y0, cz - sin * 0.56, facingAngle - Math.PI * 0.5 + 0.18, style);
  if (withTwoChairs) {
    addBistroChair(b, cx + cos * 0.56, y0, cz + sin * 0.56, facingAngle + Math.PI * 0.5 - 0.14, style);
  }
}

export function addChalkboardEasel(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  yaw: number
): void {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const toW = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * cos + lz * sin,
    y0 + ly,
    cz - lx * sin + lz * cos,
  ];

  // A-frame wooden legs & chalkboard frame (angled ±14° symmetrically)
  const tilt = 0.24;
  const boardH = 0.96;
  const boardW = 0.56;
  const cy = y0 + 0.56;

  // Front angled easel panel & chalkboard face
  const fCenter = toW(0, 0.56, 0.13);
  b.addRotatedBox('accentWood', fCenter[0], cy, fCenter[2], boardW + 0.08, boardH + 0.08, 0.036, -tilt, yaw, 0, 0.7);
  // Crisp chalkboard quad offset +0.024m outward along tilted front normal
  const nZ = Math.cos(tilt);
  const nY = Math.sin(tilt);
  const halfW = boardW * 0.45;
  const halfH = boardH * 0.44;
  const quadPt = (u: number, v: number, side: 1 | -1): [number, number, number] => {
    const lz = side * (0.13 - v * Math.sin(tilt) + 0.025 * nZ);
    const ly = 0.56 + v * Math.cos(tilt) + 0.025 * nY;
    return toW(u, ly, lz);
  };
  b.addQuad(
    'chalkboard',
    quadPt(-halfW, -halfH, 1),
    quadPt(halfW, -halfH, 1),
    quadPt(halfW, halfH, 1),
    quadPt(-halfW, halfH, 1),
    halfW * 2,
    halfH * 2
  );

  // Back angled easel panel
  const bCenter = toW(0, 0.56, -0.13);
  b.addRotatedBox('accentWood', bCenter[0], cy, bCenter[2], boardW + 0.08, boardH + 0.08, 0.036, tilt, yaw, 0, 0.7);
  b.addQuad(
    'chalkboard',
    quadPt(halfW, -halfH, -1),
    quadPt(-halfW, -halfH, -1),
    quadPt(-halfW, halfH, -1),
    quadPt(halfW, halfH, -1),
    halfW * 2,
    halfH * 2
  );

  // Feet extending neatly to y0
  for (const sx of [-boardW * 0.48, boardW * 0.48]) {
    b.addOrientedCylinder('accentWood', toW(sx, 0, 0.25), toW(sx, 1.05, 0.015), 0.018, 0.018, 6);
    b.addOrientedCylinder('accentWood', toW(sx, 0, -0.25), toW(sx, 1.05, -0.015), 0.018, 0.018, 6);
  }
  // Brass hinge cap & spreader bar
  b.addOrientedCylinder('brass', toW(-boardW * 0.46, 0.34, 0.17), toW(-boardW * 0.46, 0.34, -0.17), 0.006, 0.006, 5);
  b.addOrientedCylinder('brass', toW(boardW * 0.46, 0.34, 0.17), toW(boardW * 0.46, 0.34, -0.17), 0.006, 0.006, 5);
}

export function addPottedLaurel(
  b: MaterialGeometryBatcher<ShopMatKey>,
  foliage: BotanicalFoliageBatcher,
  cx: number,
  y0: number,
  cz: number,
  seed: number,
  palette: FoliagePaletteKind
): void {
  // Architectural tapered planter box with stepped rim & brass band
  b.addBeveledBox('planterPot', cx - 0.23, y0, cz - 0.23, cx + 0.23, y0 + 0.44, cz + 0.23, 0.018, 0.8);
  b.addBeveledBox('planterPot', cx - 0.26, y0 + 0.42, cz - 0.26, cx + 0.26, y0 + 0.50, cz + 0.26, 0.014, 0.8);
  b.addBox('brass', cx - 0.242, y0 + 0.34, cz - 0.242, cx + 0.242, y0 + 0.365, cz + 0.242, 0.5);
  b.addBox('soil', cx - 0.21, y0 + 0.45, cz - 0.21, cx + 0.21, y0 + 0.495, cz + 0.21, 0.5);

  // Lush multi-tiered botanical bay laurel shrub/topiary
  foliage.addPottedPlant(cx, y0 + 0.48, cz, 0.72, seed, palette);
  foliage.addPottedPlant(cx, y0 + 0.72, cz, 0.56, seed + 37, palette);
}

type EndKind = 'convex' | 'concave' | 'flush';

/**
 * Classifies the left (s=0) or right (s=W) vertical edge of a facade patch at elevation yMid:
 * - 'concave': a perpendicular solid wall protrudes outward (d > 0) forming a 90° inner L-corner
 * - 'convex' : open air on both sides -> true 90° outer architectural corner
 * - 'flush'  : coplanar wall continues behind d = 0 (e.g. a height setback step)
 */
function classifyFacadeEnd(
  frame: FacadeFrame,
  end: 'left' | 'right',
  yMid: number,
  allBoxes: MassingBox[]
): EndKind {
  const sOut = end === 'left' ? -0.16 : frame.width + 0.16;
  const pFront = frame.pt(sOut, yMid, 0.16);
  if (pointInsideAnyBox(allBoxes, pFront[0], pFront[1], pFront[2], 0.01)) {
    return 'concave';
  }
  const pBack = frame.pt(sOut, yMid, -0.16);
  if (pointInsideAnyBox(allBoxes, pBack[0], pBack[1], pBack[2], 0.01)) {
    return 'flush';
  }
  return 'convex';
}

/**
 * Checks whether an upper cantilevered massing overhangs right above a ground storefront strip
 * (e.g. Corner Bistro's covered ground arcade), so we never hang outdoor awnings under an indoor ceiling!
 */
function hasOverheadCantilever(
  frame: FacadeFrame,
  s0: number,
  s1: number,
  shopTop: number,
  allBoxes: MassingBox[]
): boolean {
  const sMid = (s0 + s1) * 0.5;
  for (const sSample of [s0 + (s1 - s0) * 0.25, sMid, s0 + (s1 - s0) * 0.75]) {
    for (const dSample of [0.35, 0.85]) {
      const p = frame.pt(sSample, shopTop + 0.35, dSample);
      if (pointInsideAnyBox(allBoxes, p[0], p[1], p[2], 0.01)) return true;
    }
  }
  return false;
}

/**
 * Corner-aware horizontal molding / cornice box:
 * - Convex outer corners: Z-walls extend by exact `proj`, X-walls stop at 0 -> razor-sharp 90° miter!
 * - Concave inner corners: Z-walls reach 0, X-walls pull back by exact `proj` -> ZERO 90° inner overlap!
 */
function addCornerAwareCornice(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  mat: ShopMatKey,
  y0: number,
  y1: number,
  dBack: number,
  proj: number,
  leftEnd: EndKind,
  rightEnd: EndKind,
  uvScale = 1.2
): void {
  const W = frame.width;
  let sA = 0;
  let sB = W;
  if (!frame.isXAxisWall) {
    if (leftEnd === 'convex') sA = -proj;
    if (rightEnd === 'convex') sB = W + proj;
  } else {
    if (leftEnd === 'concave') sA = proj + 0.002;
    else sA = 0.002;
    if (rightEnd === 'concave') sB = W - proj - 0.002;
    else sB = W - 0.002;
  }
  if (sB - sA < 0.04) return;
  frame.addBox(b, mat, sA, y0, dBack, sB, y1, proj, uvScale);
}

/** Sculpted tropical Palm Tree in an optional dark-steel octagonal cyberpunk street planter */
export function addPalmTree(
  b: MaterialGeometryBatcher<ShopMatKey>,
  foliage: BotanicalFoliageBatcher,
  cx: number,
  y0: number,
  cz: number,
  scale = 1.0,
  seed = 101,
  withPlanter = true
): void {
  const r = seeded(seed ^ 0x2c91a3);
  let baseY = y0;
  if (withPlanter) {
    // Sculpted dark-steel ribbed octagonal planter (Cyberpunk sunlit promenade style)
    const pr = 0.78 * scale;
    b.addCylinder('iron', cx, y0, y0 + 0.56 * scale, cz, pr * 0.94, pr, 8);
    b.addCylinder('trim', cx, y0 + 0.52 * scale, y0 + 0.62 * scale, cz, pr * 1.04, pr * 1.04, 8);
    b.addCylinder('soil', cx, y0 + 0.50 * scale, y0 + 0.58 * scale, cz, pr * 0.88, pr * 0.88, 8);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.4;
      foliage.addPottedPlant(cx + Math.cos(a) * pr * 0.52, y0 + 0.58 * scale, cz + Math.sin(a) * pr * 0.52, 0.38 * scale, seed + k * 17, 'emerald');
    }
    baseY = y0 + 0.52 * scale;
  }

  // Gently curving ringed palm trunk (7 tapered segments in warm pale palm-bark tan)
  const trunkH = (5.6 + r() * 2.0) * scale;
  const leanAng = r() * Math.PI * 2;
  const leanAmt = (0.30 + r() * 0.38) * scale;
  const segs = 7;
  let px = cx;
  let py = baseY;
  let pz = cz;
  for (let i = 0; i < segs; i++) {
    const t1 = (i + 1) / segs;
    const curve = t1 * t1 * leanAmt;
    const nx = cx + Math.cos(leanAng) * curve;
    const ny = baseY + t1 * trunkH;
    const nz = cz + Math.sin(leanAng) * curve;
    const r0 = (0.24 - (i / segs) * 0.085) * scale;
    const r1 = (0.24 - t1 * 0.085) * scale;
    b.addOrientedCylinder('rattan', [px, py, pz], [nx, ny, nz], r0, r1, 7);
    // Subtle dark bark growth ring collar at each segment
    b.addCylinder('counterWood', nx, ny - 0.03 * scale, ny + 0.03 * scale, nz, r1 * 1.07, r1 * 1.07, 7);
    px = nx;
    py = ny;
    pz = nz;
  }
  // Crownshaft bulb at top of trunk
  b.addCylinder('bottleGreen', px, py - 0.22 * scale, py + 0.28 * scale, pz, 0.19 * scale, 0.22 * scale, 8);

  // Helper to emit a real arched, V-folded, tapered palm frond (double-sided so visible from street below & above)
  const emitFrond = (
    mat: ShopMatKey,
    ang: number,
    len: number,
    archH: number,
    tipDrop: number,
    maxHalfW: number,
    yOff = 0
  ) => {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const sx = -sa, sz = ca; // sideways perpendicular
    const steps = 5;
    const spine: [number, number, number][] = [];
    const widths: number[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const dist = t * len;
      const h = yOff + archH * Math.sin(t * Math.PI * 0.72) - tipDrop * (t * t);
      spine.push([px + ca * dist, py + h, pz + sa * dist]);
      // Tapered palm frond silhouette: narrow petiole at base, broad feathery mid-blade, pointed tip
      widths.push(maxHalfW * Math.sin(Math.pow(t, 0.65) * Math.PI) * (1 - 0.15 * t));
    }
    const pushDoubleQuad = (
      p0: [number, number, number],
      p1: [number, number, number],
      p2: [number, number, number],
      p3: [number, number, number]
    ) => {
      b.addQuad(mat, p0, p1, p2, p3, 1.0, 1.0);
      b.addQuad(mat, p3, p2, p1, p0, 1.0, 1.0);
    };
    for (let s = 0; s < steps; s++) {
      const a0 = spine[s], a1 = spine[s + 1];
      const w0 = widths[s], w1 = widths[s + 1];
      // Drooping V-fold angle on left and right leaflet curtains
      const drop0 = w0 * 0.42;
      const drop1 = w1 * 0.42;
      const l0: [number, number, number] = [a0[0] - sx * w0, a0[1] - drop0, a0[2] - sz * w0];
      const l1: [number, number, number] = [a1[0] - sx * w1, a1[1] - drop1, a1[2] - sz * w1];
      const r0: [number, number, number] = [a0[0] + sx * w0, a0[1] - drop0, a0[2] + sz * w0];
      const r1: [number, number, number] = [a1[0] + sx * w1, a1[1] - drop1, a1[2] + sz * w1];
      pushDoubleQuad(a0, a1, l1, l0);
      pushDoubleQuad(a0, r0, r1, a1);
    }
  };

  // Warm dried golden-tan lower frond skirt (6 short drooping fronds underneath, matches reference palms)
  for (let di = 0; di < 6; di++) {
    const a = (di / 6) * Math.PI * 2 + 0.3 + (r() - 0.5) * 0.25;
    emitFrond('rattan', a, (1.15 + r() * 0.25) * scale, 0.12 * scale, 0.95 * scale, 0.34 * scale, -0.08 * scale);
  }
  // Main outer canopy: 10 lush arched tropical fronds
  for (let fi = 0; fi < 10; fi++) {
    const a = (fi / 10) * Math.PI * 2 + (r() - 0.5) * 0.22;
    const len = (2.25 + r() * 0.55) * scale;
    const archH = (0.68 + r() * 0.28) * scale;
    const tipDrop = (1.15 + r() * 0.45) * scale;
    emitFrond('bottleGreen', a, len, archH, tipDrop, (0.44 + r() * 0.08) * scale, 0.05 * scale);
  }
  // Upper upright crown fronds: 6 younger, steeper fronds rising from the center
  for (let ui = 0; ui < 6; ui++) {
    const a = (ui / 6) * Math.PI * 2 + 0.52 + (r() - 0.5) * 0.22;
    const len = (1.55 + r() * 0.35) * scale;
    emitFrond('bottleGreen', a, len, (1.05 + r() * 0.25) * scale, (0.65 + r() * 0.25) * scale, 0.34 * scale, 0.14 * scale);
  }
}

export function addVintageStreetlamp(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  style: StyleKey,
  dynamicLights: DynamicShopLight[],
  addLight = true
): void {
  if (style === 'style-i') {
    // Sleek Cyberpunk curved gooseneck dark-steel streetlamp with slatted warm-amber LED luminaire head!
    b.addCylinder('iron', cx, y0, y0 + 0.55, cz, 0.18, 0.13, 8);
    b.addCylinder('trim', cx, y0 + 0.55, y0 + 0.65, cz, 0.15, 0.14, 8);
    b.addCylinder('iron', cx, y0 + 0.65, y0 + 4.35, cz, 0.085, 0.055, 8);
    const armPts: [number, number, number][] = [
      [cx, y0 + 4.30, cz],
      [cx, y0 + 4.82, cz + 0.28],
      [cx, y0 + 4.92, cz + 0.85],
      [cx, y0 + 4.82, cz + 1.38],
    ];
    b.addTube('iron', armPts, 0.042, 10, 6);
    // Flat slatted aerodynamic LED head glowing warm amber underneath
    b.addBeveledBox('iron', cx - 0.22, y0 + 4.76, cz + 1.15, cx + 0.22, y0 + 4.90, cz + 1.88, 0.015, 0.8);
    b.addBox('warmGlow', cx - 0.17, y0 + 4.72, cz + 1.22, cx + 0.17, y0 + 4.77, cz + 1.82, 0.5);
    if (addLight) {
      addPoleStreetSignBlades(b, cx, y0 + 3.45, cz);
      const ptLight = new THREE.PointLight('#ffca78', 0, 14.0, 1.65);
      ptLight.position.set(cx, y0 + 4.65, cz + 1.52);
      dynamicLights.push({ light: ptLight, kind: 'lamp' });
    }
    return;
  }

  if (style === 'style-c') {
    // Sleek contemporary Tokyo Aoyama dark-bronze architectural streetlamp with warm vertical lantern head
    b.addBeveledBox('iron', cx - 0.14, y0, cz - 0.14, cx + 0.14, y0 + 0.14, cz + 0.14, 0.014, 0.6);
    b.addBox('iron', cx - 0.055, y0 + 0.14, cz - 0.055, cx + 0.055, y0 + 3.15, cz + 0.055, 0.8);
    // Warm cedar & dark-bronze lantern housing
    b.addBeveledBox('iron', cx - 0.13, y0 + 3.15, cz - 0.13, cx + 0.13, y0 + 3.21, cz + 0.13, 0.012, 0.6);
    b.addBox('lampGlobe', cx - 0.09, y0 + 3.21, cz - 0.09, cx + 0.09, y0 + 3.62, cz + 0.09, 0.5);
    // Corner bronze mullions around lantern
    for (const sx of [-0.105, 0.105]) {
      for (const sz of [-0.105, 0.105]) {
        b.addBox('iron', cx + sx - 0.014, y0 + 3.21, cz + sz - 0.014, cx + sx + 0.014, y0 + 3.62, cz + sz + 0.014, 0.4);
      }
    }
    b.addBeveledBox('iron', cx - 0.17, y0 + 3.62, cz - 0.17, cx + 0.17, y0 + 3.70, cz + 0.17, 0.016, 0.6);
    if (addLight) {
      addPoleStreetSignBlades(b, cx, y0 + 2.75, cz);
      const ptLight = new THREE.PointLight('#ffbe6b', 0, 11.0, 1.75);
      ptLight.position.set(cx, y0 + 3.40, cz);
      dynamicLights.push({ light: ptLight, kind: 'lamp' });
    }
    return;
  }

  if (style === 'style-d') {
    // Classic NYC Midtown tall bishop's-crook dark cast-iron avenue lamp
    b.addCylinder('iron', cx, y0, y0 + 0.24, cz, 0.22, 0.16, 10);
    b.addCylinder('iron', cx, y0 + 0.24, y0 + 0.95, cz, 0.14, 0.088, 10);
    b.addCylinder('iron', cx, y0 + 0.95, y0 + 3.85, cz, 0.068, 0.048, 10);
    b.addCylinder('brass', cx, y0 + 3.80, y0 + 3.88, cz, 0.065, 0.065, 10);
    const crookPts: [number, number, number][] = [
      [cx, y0 + 3.85, cz],
      [cx, y0 + 4.22, cz + 0.10],
      [cx, y0 + 4.34, cz + 0.36],
      [cx, y0 + 4.18, cz + 0.56],
    ];
    b.addTube('iron', crookPts, 0.032, 10, 6);
    b.addCylinder('iron', cx, y0 + 4.08, y0 + 4.18, cz + 0.56, 0.13, 0.04, 12);
    b.addSphere('lampGlobe', cx, y0 + 3.92, cz + 0.56, 0.18, 14, 10);
    if (addLight) {
      addPoleStreetSignBlades(b, cx, y0 + 3.22, cz);
      const ptLight = new THREE.PointLight('#ffca7a', 0, 12.5, 1.7);
      ptLight.position.set(cx, y0 + 3.85, cz + 0.56);
      dynamicLights.push({ light: ptLight, kind: 'lamp' });
    }
    return;
  }

  if (style === 'style-e') {
    // California Mission wrought-iron scrolled lantern post on stucco plinth
    b.addBeveledBox('cornice', cx - 0.18, y0, cz - 0.18, cx + 0.18, y0 + 0.36, cz + 0.18, 0.018, 0.7);
    b.addCylinder('iron', cx, y0 + 0.36, y0 + 3.18, cz, 0.062, 0.044, 8);
    b.addBox('iron', cx - 0.24, y0 + 2.98, cz - 0.018, cx + 0.24, y0 + 3.03, cz + 0.018, 0.5);
    b.addBeveledBox('iron', cx - 0.14, y0 + 3.18, cz - 0.14, cx + 0.14, y0 + 3.24, cz + 0.14, 0.012, 0.5);
    b.addBox('lampGlobe', cx - 0.10, y0 + 3.24, cz - 0.10, cx + 0.10, y0 + 3.58, cz + 0.10, 0.5);
    b.addCylinder('iron', cx, y0 + 3.58, y0 + 3.74, cz, 0.18, 0.03, 4);
    if (addLight) {
      addPoleStreetSignBlades(b, cx, y0 + 2.66, cz);
      const ptLight = new THREE.PointLight('#ffc878', 0, 11.0, 1.75);
      ptLight.position.set(cx, y0 + 3.40, cz);
      dynamicLights.push({ light: ptLight, kind: 'lamp' });
    }
    return;
  }

  if (style === 'style-f') {
    // South Mumbai heritage cast-iron boulevard lamp with double scroll bracket & warm brass dome
    b.addCylinder('iron', cx, y0, y0 + 0.22, cz, 0.22, 0.17, 8);
    b.addCylinder('iron', cx, y0 + 0.22, y0 + 0.85, cz, 0.14, 0.09, 8);
    b.addCylinder('brass', cx, y0 + 0.82, y0 + 0.90, cz, 0.11, 0.11, 10);
    b.addCylinder('iron', cx, y0 + 0.90, y0 + 3.35, cz, 0.066, 0.046, 10);
    b.addBox('brass', cx - 0.34, y0 + 3.22, cz - 0.02, cx + 0.34, y0 + 3.28, cz + 0.02, 0.5);
    b.addSphere('lampGlobe', cx, y0 + 3.56, cz, 0.20, 14, 10);
    b.addCylinder('brass', cx, y0 + 3.72, y0 + 3.86, cz, 0.24, 0.04, 12);
    if (addLight) {
      const ptLight = new THREE.PointLight('#ffbe66', 0, 11.5, 1.75);
      ptLight.position.set(cx, y0 + 3.45, cz);
      dynamicLights.push({ light: ptLight, kind: 'lamp' });
    }
    return;
  }

  if (style === 'style-g') {
    // Sleek modern Chinese urban cantilevered avenue streetlamp with LED luminaire head
    b.addCylinder('iron', cx, y0, y0 + 0.20, cz, 0.16, 0.13, 8);
    b.addCylinder('iron', cx, y0 + 0.20, y0 + 4.45, cz, 0.072, 0.052, 10);
    const armPts: [number, number, number][] = [
      [cx, y0 + 4.32, cz],
      [cx, y0 + 4.58, cz + 0.25],
      [cx, y0 + 4.68, cz + 1.05],
    ];
    b.addTube('iron', armPts, 0.036, 8, 6);
    b.addBeveledBox('iron', cx - 0.14, y0 + 4.62, cz + 0.96, cx + 0.14, y0 + 4.72, cz + 1.38, 0.015, 0.6);
    b.addBox('lampGlobe', cx - 0.10, y0 + 4.59, cz + 1.02, cx + 0.10, y0 + 4.63, cz + 1.32, 0.5);
    if (addLight) {
      const ptLight = new THREE.PointLight('#ffe2b4', 0, 13.5, 1.65);
      ptLight.position.set(cx, y0 + 4.45, cz + 1.15);
      dynamicLights.push({ light: ptLight, kind: 'lamp' });
    }
    return;
  }

  // Classic Parisian / SoHo / Roman fluted cast-iron boulevard streetlamp with milk-glass globe
  b.addCylinder('iron', cx, y0, y0 + 0.18, cz, 0.20, 0.17, 8);
  b.addCylinder('iron', cx, y0 + 0.18, y0 + 0.72, cz, 0.15, 0.095, 8);
  b.addCylinder('brass', cx, y0 + 0.70, y0 + 0.76, cz, 0.11, 0.11, 10);
  b.addCylinder('iron', cx, y0 + 0.76, y0 + 3.28, cz, 0.068, 0.044, 10);
  b.addCylinder('brass', cx, y0 + 3.22, y0 + 3.30, cz, 0.072, 0.056, 12);

  // Ornate decorative collar + luminous frosted milk-glass globe + bronze crown finial
  b.addCylinder('iron', cx, y0 + 3.30, y0 + 3.40, cz, 0.06, 0.135, 12);
  b.addSphere('lampGlobe', cx, y0 + 3.58, cz, 0.21, 16, 12);
  b.addCylinder('iron', cx, y0 + 3.77, y0 + 3.84, cz, 0.11, 0.03, 10);
  b.addCylinder('brass', cx, y0 + 3.84, y0 + 3.98, cz, 0.022, 0.005, 8);

  // Subtle decorative iron scroll crossbars below lamp head
  b.addBox('iron', cx - 0.26, y0 + 3.16, cz - 0.016, cx + 0.26, y0 + 3.20, cz + 0.016, 0.5);
  b.addSphere('brass', cx - 0.26, y0 + 3.18, cz, 0.026, 8, 6);
  b.addSphere('brass', cx + 0.26, y0 + 3.18, cz, 0.026, 8, 6);

  if (addLight) {
    if (style === 'style-b') {
      addPoleStreetSignBlades(b, cx, y0 + 2.74, cz);
    }
    const ptLight = new THREE.PointLight('#ffbe6b', 0, 11.5, 1.75);
    ptLight.position.set(cx, y0 + 3.42, cz);
    dynamicLights.push({ light: ptLight, kind: 'lamp' });
  }
}

/** Authentic crossed double-sided municipal DOT street-name blades mounted on corner streetlamp poles (NYC, CA, Tokyo). */
function addPoleStreetSignBlades(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  yBot: number,
  cz: number
): void {
  const bladeLen = 0.88;
  const bladeH = 0.24;
  const halfL = bladeLen * 0.5;
  const halfT = 0.012;
  // Collar clamp around pole
  b.addCylinder('steel', cx, yBot - 0.03, yBot + bladeH + 0.24, cz, 0.068, 0.068, 8);

  // Lower blade (along X axis, readable from +/-Z)
  const y0 = yBot;
  const y1 = yBot + bladeH;
  b.addBox('iron', cx - halfL, y0, cz - halfT, cx + halfL, y1, cz + halfT, 0.5);
  b.addQuadUV(
    'streetSign',
    [cx - halfL + 0.01, y0 + 0.01, cz + halfT + 0.004],
    [cx + halfL - 0.01, y0 + 0.01, cz + halfT + 0.004],
    [cx + halfL - 0.01, y1 - 0.01, cz + halfT + 0.004],
    [cx - halfL + 0.01, y1 - 0.01, cz + halfT + 0.004],
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  );
  b.addQuadUV(
    'streetSign',
    [cx + halfL - 0.01, y0 + 0.01, cz - halfT - 0.004],
    [cx - halfL + 0.01, y0 + 0.01, cz - halfT - 0.004],
    [cx - halfL + 0.01, y1 - 0.01, cz - halfT - 0.004],
    [cx + halfL - 0.01, y1 - 0.01, cz - halfT - 0.004],
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  );

  // Upper perpendicular cross-street blade (along Z axis, readable from +/-X)
  const uy0 = y1 + 0.02;
  const uy1 = uy0 + bladeH;
  b.addBox('iron', cx - halfT, uy0, cz - halfL, cx + halfT, uy1, cz + halfL, 0.5);
  b.addQuadUV(
    'streetSign',
    [cx + halfT + 0.004, uy0 + 0.01, cz + halfL - 0.01],
    [cx + halfT + 0.004, uy0 + 0.01, cz - halfL + 0.01],
    [cx + halfT + 0.004, uy1 - 0.01, cz - halfL + 0.01],
    [cx + halfT + 0.004, uy1 - 0.01, cz + halfL - 0.01],
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  );
  b.addQuadUV(
    'streetSign',
    [cx - halfT - 0.004, uy0 + 0.01, cz - halfL + 0.01],
    [cx - halfT - 0.004, uy0 + 0.01, cz + halfL - 0.01],
    [cx - halfT - 0.004, uy1 - 0.01, cz + halfL - 0.01],
    [cx - halfT - 0.004, uy1 - 0.01, cz - halfL + 0.01],
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  );
}

/** Mid-facade projecting double-sided cantilever lightbox / enamel sign mounted on steel wall brackets & tie rod! */
function addProjectingMidSign(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  sPos: number,
  yBot: number,
  signLen: number,
  signH: number,
  matKey: 'projSignA' | 'projSignB',
  tileIdx = 0
): void {
  const d0 = 0.24;
  const d1 = d0 + signLen;
  const halfT = 0.075;
  const yTop = yBot + signH;

  // Wall-mounted steel bracket plates & horizontal cantilever arms
  frame.addBox(b, 'iron', sPos - 0.08, yBot - 0.04, 0.0, sPos + 0.08, yTop + 0.04, 0.035, 0.5);
  frame.addBox(b, 'iron', sPos - 0.035, yBot + 0.06, 0.02, sPos + 0.035, yBot + 0.12, d0 + 0.06, 0.5);
  frame.addBox(b, 'iron', sPos - 0.035, yTop - 0.12, 0.02, sPos + 0.035, yTop - 0.06, d0 + 0.06, 0.5);

  // Diagonal tension tie-rod from upper wall anchor to outer top edge of sign cabinet
  const anchorPt = frame.pt(sPos, yTop + Math.min(0.55, signLen * 0.28), 0.02);
  const outerPt = frame.pt(sPos, yTop - 0.02, d0 + signLen * 0.72);
  b.addOrientedCylinder('iron', anchorPt, outerPt, 0.016, 0.016, 6);

  // Solid 3D dark-iron lightbox cabinet housing
  frame.addBeveledBox(b, 'iron', sPos - halfT, yBot, d0, sPos + halfT, yTop, d1, 0.015, 0.6);

  // 2x2 atlas quadrant UVs (inset 0.004 to prevent mipmap edge bleed)
  const t = ((tileIdx % 4) + 4) % 4;
  const col = t % 2;
  const row = Math.floor(t / 2);
  const u0 = col * 0.5 + 0.004;
  const u1 = (col + 1) * 0.5 - 0.004;
  const v1 = 1.0 - row * 0.5 - 0.004;
  const v0 = 1.0 - (row + 1) * 0.5 + 0.004;

  // Double-sided illuminated graphic faces with exact quadrant UVs
  const pad = 0.03;
  const sR = sPos + halfT + 0.006;
  const sL = sPos - halfT - 0.006;
  b.addQuadUV(
    matKey,
    frame.pt(sR, yBot + pad, d1 - pad),
    frame.pt(sR, yBot + pad, d0 + pad),
    frame.pt(sR, yTop - pad, d0 + pad),
    frame.pt(sR, yTop - pad, d1 - pad),
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1]
  );
  b.addQuadUV(
    matKey,
    frame.pt(sL, yBot + pad, d0 + pad),
    frame.pt(sL, yBot + pad, d1 - pad),
    frame.pt(sL, yTop - pad, d1 - pad),
    frame.pt(sL, yTop - pad, d0 + pad),
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1]
  );
}

/** Wall-mounted municipal street-name plaque on convex building corner (Paris blue enamel, Rome marble, HK bilingual, Mumbai BMC). */
function addCornerStreetSign(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  yBot: number,
  side: 'left' | 'right',
  style: StyleKey
): void {
  const plaqueW = 0.78;
  const plaqueH = 0.39;
  const margin = 0.18;
  const s0 = side === 'left' ? margin : frame.width - margin - plaqueW;
  const s1 = s0 + plaqueW;
  const y0 = yBot;
  const y1 = yBot + plaqueH;
  const frameMat: ShopMatKey = style === 'style-h' ? 'cornice' : 'iron';

  frame.addBeveledBox(b, frameMat, s0 - 0.025, y0 - 0.025, 0.0, s1 + 0.025, y1 + 0.025, 0.038, 0.008, 0.5);
  b.addQuadUV(
    'streetSign',
    frame.pt(s0, y0, 0.043),
    frame.pt(s1, y0, 0.043),
    frame.pt(s1, y1, 0.043),
    frame.pt(s0, y1, 0.043),
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  );
}

/** Stylized urban parked e-scooter / moped placed neatly along sidewalk curb! */
export function addParkedScooter(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  yaw: number,
  bodyMat: ShopMatKey = 'mint'
): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * c + lz * s,
    y0 + ly,
    cz - lx * s + lz * c,
  ];
  const rBox = (mat: ShopMatKey, x0: number, yb: number, z0: number, x1: number, yt: number, z1: number) => {
    const geo = new THREE.BoxGeometry(x1 - x0, yt - yb, z1 - z0);
    const m = new THREE.Matrix4().makeRotationY(yaw);
    const p = pt((x0 + x1) * 0.5, (yb + yt) * 0.5, (z0 + z1) * 0.5);
    m.setPosition(p[0], p[1], p[2]);
    b.addGeometry(mat, geo, m);
    geo.dispose();
  };
  // Two tires + axles
  for (const wz of [-0.46, 0.46]) {
    b.addOrientedCylinder('iron', pt(-0.06, 0.19, wz), pt(0.06, 0.19, wz), 0.19, 0.19, 10);
    b.addOrientedCylinder('steel', pt(-0.07, 0.19, wz), pt(0.07, 0.19, wz), 0.08, 0.08, 8);
  }
  // Step-through chassis deck, rear body fairing, front leg shield
  rBox('iron', -0.14, 0.18, -0.32, 0.14, 0.25, 0.34);
  rBox(bodyMat, -0.17, 0.25, -0.58, 0.17, 0.62, -0.05);
  rBox(bodyMat, -0.16, 0.24, 0.30, 0.16, 0.84, 0.46);
  // Saddle seat + rear luggage box + front fender
  rBox('iron', -0.14, 0.62, -0.50, 0.14, 0.72, -0.02);
  rBox(bodyMat, -0.11, 0.36, 0.34, 0.11, 0.44, 0.62);
  // Steering column, handlebars & warm headlight
  b.addOrientedCylinder('steel', pt(0, 0.26, 0.40), pt(0, 0.96, 0.34), 0.024, 0.024, 6);
  b.addOrientedCylinder('iron', pt(-0.28, 0.96, 0.32), pt(0.28, 0.96, 0.32), 0.018, 0.018, 6);
  const hl = pt(0, 0.88, 0.47);
  b.addSphere('warmGlow', hl[0], hl[1], hl[2], 0.065, 8, 6);
}

/** Classic cast-iron red street fire hydrant. */
export function addFireHydrant(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number
): void {
  b.addCylinder('flowerRed', cx, y0, y0 + 0.08, cz, 0.14, 0.12, 10);
  b.addCylinder('flowerRed', cx, y0 + 0.08, y0 + 0.62, cz, 0.105, 0.095, 10);
  b.addCylinder('flowerRed', cx, y0 + 0.62, y0 + 0.74, cz, 0.125, 0.04, 10);
  b.addCylinder('steel', cx, y0 + 0.74, y0 + 0.80, cz, 0.04, 0.04, 8);
  b.addOrientedCylinder('steel', [cx - 0.15, y0 + 0.46, cz], [cx + 0.15, y0 + 0.46, cz], 0.048, 0.048, 8);
  b.addOrientedCylinder('steel', [cx, y0 + 0.46, cz - 0.13], [cx, y0 + 0.46, cz + 0.13], 0.042, 0.042, 8);
}

/** Municipal sidewalk electrical / utility transformer cabinet on low concrete plinth. */
export function addUtilityCabinet(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  yaw = 0
): void {
  const geoP = new THREE.BoxGeometry(0.76, 0.12, 0.50);
  const geoB = new THREE.BoxGeometry(0.68, 0.98, 0.42);
  const geoC = new THREE.BoxGeometry(0.74, 0.06, 0.48);
  const mP = new THREE.Matrix4().makeRotationY(yaw).setPosition(cx, y0 + 0.06, cz);
  const mB = new THREE.Matrix4().makeRotationY(yaw).setPosition(cx, y0 + 0.61, cz);
  const mC = new THREE.Matrix4().makeRotationY(yaw).setPosition(cx, y0 + 1.13, cz);
  b.addGeometry('curb', geoP, mP);
  b.addGeometry('iron', geoB, mB);
  b.addGeometry('steel', geoC, mC);
  geoP.dispose();
  geoB.dispose();
  geoC.dispose();
}

/** Regional municipal sidewalk trash / recycling bin. */
export function addTrashBin(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  style: StyleKey
): void {
  if (style === 'style-g') {
    // Dual-compartment blue/green Chinese urban recycling bin
    b.addBeveledBox('denim', cx - 0.32, y0, cz - 0.16, cx - 0.02, y0 + 0.78, cz + 0.16, 0.012, 0.6);
    b.addBeveledBox('shopfront', cx + 0.02, y0, cz - 0.16, cx + 0.32, y0 + 0.78, cz + 0.16, 0.012, 0.6);
    b.addBox('steel', cx - 0.34, y0 + 0.78, cz - 0.18, cx + 0.34, y0 + 0.86, cz + 0.18, 0.5);
    return;
  }
  const bodyMat: ShopMatKey = style === 'style-a' || style === 'style-h' ? 'shopfront' : style === 'style-b' || style === 'style-d' ? 'steel' : 'iron';
  b.addCylinder(bodyMat, cx, y0 + 0.04, y0 + 0.78, cz, 0.21, 0.23, 12);
  b.addCylinder('iron', cx, y0, y0 + 0.05, cz, 0.23, 0.23, 12);
  b.addCylinder('iron', cx, y0 + 0.78, y0 + 0.92, cz, 0.24, 0.18, 12);
  b.addCylinder('brass', cx, y0 + 0.76, y0 + 0.79, cz, 0.242, 0.242, 12);
}

/** Classic cast-iron pedestrian sidewalk bollard with brass collar ring. */
export function addSidewalkBollard(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number
): void {
  b.addCylinder('iron', cx, y0, y0 + 0.12, cz, 0.095, 0.082, 10);
  b.addCylinder('iron', cx, y0 + 0.12, y0 + 0.82, cz, 0.068, 0.058, 10);
  b.addCylinder('brass', cx, y0 + 0.70, y0 + 0.75, cz, 0.064, 0.064, 10);
  b.addSphere('iron', cx, y0 + 0.84, cz, 0.062, 10, 8);
}

/** Crisp urban parked bicycle leaning near curb / shopfront (works across all regions!). */
export function addParkedBicycle(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number,
  yaw: number,
  frameMat: ShopMatKey = 'denim'
): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * c + lz * s,
    y0 + ly,
    cz - lx * s + lz * c,
  ];
  // Front & rear tires + silver hubs
  for (const wz of [-0.52, 0.52]) {
    b.addOrientedCylinder('iron', pt(-0.025, 0.32, wz), pt(0.025, 0.32, wz), 0.31, 0.31, 14);
    b.addOrientedCylinder('steel', pt(-0.032, 0.32, wz), pt(0.032, 0.32, wz), 0.07, 0.07, 8);
  }
  // Diamond tubular frame
  b.addOrientedCylinder(frameMat, pt(0, 0.32, -0.52), pt(0, 0.76, -0.14), 0.016, 0.016, 6);
  b.addOrientedCylinder(frameMat, pt(0, 0.32, -0.52), pt(0, 0.34, -0.05), 0.015, 0.015, 6);
  b.addOrientedCylinder(frameMat, pt(0, 0.34, -0.05), pt(0, 0.76, -0.14), 0.018, 0.018, 6);
  b.addOrientedCylinder(frameMat, pt(0, 0.34, -0.05), pt(0, 0.74, 0.36), 0.018, 0.018, 6);
  b.addOrientedCylinder(frameMat, pt(0, 0.76, -0.14), pt(0, 0.74, 0.36), 0.016, 0.016, 6);
  // Fork + stem + handlebars + saddle
  b.addOrientedCylinder('steel', pt(0, 0.32, 0.52), pt(0, 0.94, 0.33), 0.016, 0.016, 6);
  b.addOrientedCylinder('iron', pt(-0.24, 0.94, 0.31), pt(0.24, 0.94, 0.31), 0.014, 0.014, 6);
  b.addOrientedCylinder('iron', pt(0, 0.84, -0.22), pt(0, 0.84, -0.06), 0.038, 0.032, 6);
}

/** Flush wrought-iron tree-pit grate framing sidewalk street trees cleanly. */
export function addTreePitGrate(
  b: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  y0: number,
  cz: number
): void {
  const r = 0.56;
  b.addBox('curb', cx - r - 0.06, y0, cz - r - 0.06, cx + r + 0.06, y0 + 0.045, cz + r + 0.06, 0.8);
  b.addBox('soil', cx - r + 0.02, y0 + 0.02, cz - r + 0.02, cx + r - 0.02, y0 + 0.048, cz + r - 0.02, 0.6);
  for (let i = -3; i <= 3; i++) {
    const off = (i / 3.5) * (r - 0.08);
    if (Math.abs(off) < 0.16) continue;
    b.addBox('iron', cx - r + 0.02, y0 + 0.048, cz + off - 0.018, cx + r - 0.02, y0 + 0.064, cz + off + 0.018, 0.4);
    b.addBox('iron', cx + off - 0.018, y0 + 0.048, cz - r + 0.02, cx + off + 0.018, y0 + 0.064, cz + r - 0.02, 0.4);
  }
}

function addProjectingBladeSign(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  sCorner: number,
  yCenter: number,
  style: StyleKey
): void {
  if (style === 'style-c') {
    // Sleek vertical Japanese wooden-and-washi backlit Andon lantern box sign!
    const signCenterD = 0.48;
    const halfH = 0.42;
    const halfD = 0.20;
    const halfT = 0.055;
    frame.addBox(b, 'iron', sCorner - 0.045, yCenter - halfH, 0.02, sCorner + 0.045, yCenter + halfH, 0.05, 0.5);
    frame.addBox(b, 'iron', sCorner - 0.02, yCenter + halfH - 0.08, 0.04, sCorner + 0.02, yCenter + halfH - 0.04, signCenterD, 0.5);
    frame.addBox(b, 'iron', sCorner - 0.02, yCenter - halfH + 0.04, 0.04, sCorner + 0.02, yCenter - halfH + 0.08, signCenterD, 0.5);
    frame.addBeveledBox(
      b,
      'accentWood',
      sCorner - halfT,
      yCenter - halfH,
      signCenterD - halfD,
      sCorner + halfT,
      yCenter + halfH,
      signCenterD + halfD,
      0.012,
      0.6
    );
    const fOff = halfT + 0.006;
    const fH = halfH - 0.032;
    const fD = halfD - 0.032;
    b.addQuad(
      'bladeSign',
      frame.pt(sCorner + fOff, yCenter - fH, signCenterD + fD),
      frame.pt(sCorner + fOff, yCenter - fH, signCenterD - fD),
      frame.pt(sCorner + fOff, yCenter + fH, signCenterD - fD),
      frame.pt(sCorner + fOff, yCenter + fH, signCenterD + fD),
      fD * 2,
      fH * 2
    );
    b.addQuad(
      'bladeSign',
      frame.pt(sCorner - fOff, yCenter - fH, signCenterD - fD),
      frame.pt(sCorner - fOff, yCenter - fH, signCenterD + fD),
      frame.pt(sCorner - fOff, yCenter + fH, signCenterD + fD),
      frame.pt(sCorner - fOff, yCenter + fH, signCenterD - fD),
      fD * 2,
      fH * 2
    );
    return;
  }

  // Iron wall mounting backplate (sits cleanly between ground cornice above & awning below!)
  frame.addBox(b, 'iron', sCorner - 0.05, yCenter - 0.28, 0.02, sCorner + 0.05, yCenter + 0.28, 0.05, 0.5);

  const signCenterD = 0.54;
  const signR = 0.27;
  frame.addBox(b, 'iron', sCorner - 0.018, yCenter + signR + 0.03, 0.04, sCorner + 0.018, yCenter + signR + 0.065, signCenterD + signR + 0.08, 0.5);
  frame.addBox(b, 'iron', sCorner - 0.016, yCenter - signR - 0.065, 0.04, sCorner + 0.016, yCenter - signR - 0.035, signCenterD + 0.12, 0.5);

  // Lower diagonal wrought-iron scroll strut (anchored cleanly below arm so it NEVER pierces the cornice above!)
  const pWall = frame.pt(sCorner, yCenter - signR - 0.22, 0.05);
  const pArm = frame.pt(sCorner, yCenter - signR - 0.05, signCenterD - 0.04);
  b.addOrientedCylinder('iron', pWall, pArm, 0.013, 0.013, 7);

  // Vertical brass suspension hangers
  frame.addBox(b, 'brass', sCorner - 0.015, yCenter + signR - 0.02, signCenterD - 0.12, sCorner + 0.015, yCenter + signR + 0.05, signCenterD - 0.085, 0.5);
  frame.addBox(b, 'brass', sCorner - 0.015, yCenter + signR - 0.02, signCenterD + 0.085, sCorner + 0.015, yCenter + signR + 0.05, signCenterD + 0.12, 0.5);

  // Brass double-sided illuminated sign housing
  const halfThick = 0.042;
  frame.addBeveledBox(
    b,
    'brass',
    sCorner - halfThick,
    yCenter - signR,
    signCenterD - signR,
    sCorner + halfThick,
    yCenter + signR,
    signCenterD + signR,
    0.012,
    0.6
  );

  // Two backlit sign faces strictly 6mm clear of bezel -> ZERO z-fighting
  const faceR = signR - 0.026;
  const fOff = halfThick + 0.006;

  b.addQuad(
    'bladeSign',
    frame.pt(sCorner + fOff, yCenter - faceR, signCenterD + faceR),
    frame.pt(sCorner + fOff, yCenter - faceR, signCenterD - faceR),
    frame.pt(sCorner + fOff, yCenter + faceR, signCenterD - faceR),
    frame.pt(sCorner + fOff, yCenter + faceR, signCenterD + faceR),
    faceR * 2,
    faceR * 2
  );
  b.addQuad(
    'bladeSign',
    frame.pt(sCorner - fOff, yCenter - faceR, signCenterD - faceR),
    frame.pt(sCorner - fOff, yCenter - faceR, signCenterD + faceR),
    frame.pt(sCorner - fOff, yCenter + faceR, signCenterD + faceR),
    frame.pt(sCorner - fOff, yCenter + faceR, signCenterD - faceR),
    faceR * 2,
    faceR * 2
  );
}

/**
 * Tailored Parisian / SoHo / Tokyo striped canvas awning with:
 * - Subtle realistic catenary fabric drape along the sloped canopy
 * - Clean triangulated side gussets (ZERO degenerate quads!)
 * - Exact 45° valley mitering at 90° concave inner corners (miterLeft / miterRight) -> ZERO awning collisions!
 * - Contrast-trimmed hanging valance apron & iron/brass scissor support arms anchored to wall piers!
 */
function addStripedAwning(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  s0: number,
  s1: number,
  yMount: number,
  proj = 1.18,
  miterLeft = false,
  miterRight = false
): void {
  const awW = s1 - s0;
  if (awW < 1.05) return;
  const backD = 0.075;
  const frontD = backD + proj;
  const dropY = proj * Math.tan(0.41); // ~23.5° authentic Parisian shopfront slope
  const frontY = yMount - dropY;
  const thick = 0.032;
  const stripeUnit = 1.12;

  // Front edge s-bounds (clipped cleanly along 45° valley miter if meeting a perpendicular awning!)
  const fS0 = miterLeft ? s0 + proj : s0;
  const fS1 = miterRight ? s1 - proj : s1;
  if (fS1 <= fS0 + 0.15) return;

  // Retractable wall roller cassette bar
  frame.addBox(b, 'iron', s0 - (miterLeft ? 0 : 0.02), yMount - 0.038, 0.038, s1 + (miterRight ? 0 : 0.02), yMount + 0.042, backD + 0.022, 0.5);

  // Subtle multi-segment catenary drape across the canvas slope (looks like real tensioned fabric, not a rigid plank!)
  const slopeSegs = 4;
  const sagAmt = 0.035;
  const sampleRow = (t: number) => {
    const d = backD + proj * t;
    const y = yMount - dropY * t - Math.sin(t * Math.PI) * sagAmt;
    const rs0 = s0 + (fS0 - s0) * t;
    const rs1 = s1 + (fS1 - s1) * t;
    return { d, y, rs0, rs1 };
  };

  for (let i = 0; i < slopeSegs; i++) {
    const t0 = i / slopeSegs;
    const t1 = (i + 1) / slopeSegs;
    const r0 = sampleRow(t0);
    const r1 = sampleRow(t1);

    const tBL = frame.pt(r0.rs0, r0.y, r0.d);
    const tBR = frame.pt(r0.rs1, r0.y, r0.d);
    const tFR = frame.pt(r1.rs1, r1.y, r1.d);
    const tFL = frame.pt(r1.rs0, r1.y, r1.d);

    const bBL = frame.pt(r0.rs0, r0.y - thick, r0.d);
    const bBR = frame.pt(r0.rs1, r0.y - thick, r0.d);
    const bFR = frame.pt(r1.rs1, r1.y - thick, r1.d);
    const bFL = frame.pt(r1.rs0, r1.y - thick, r1.d);

    const uL0 = r0.rs0 / stripeUnit, uR0 = r0.rs1 / stripeUnit;
    const uL1 = r1.rs0 / stripeUnit, uR1 = r1.rs1 / stripeUnit;

    // Top striped canvas surface (continuous aligned stripes!)
    b.addQuadUV('awning', tFL, tFR, tBR, tBL, [uL1, t1], [uR1, t1], [uR0, t0], [uL0, t0]);
    // Underside canvas
    b.addQuadUV('awning', bBL, bBR, bFR, bFL, [uL0, t0], [uR0, t0], [uR1, t1], [uL1, t1]);
  }

  // Valley iron seam bar on mitered 90° inner corner
  if (miterLeft) {
    b.addOrientedCylinder('iron', frame.pt(s0, yMount + 0.01, backD), frame.pt(fS0, frontY + 0.01, frontD), 0.018, 0.018, 6);
  }
  if (miterRight) {
    b.addOrientedCylinder('iron', frame.pt(s1, yMount + 0.01, backD), frame.pt(fS1, frontY + 0.01, frontD), 0.018, 0.018, 6);
  }

  // Front sloped fold edge
  const tFL = frame.pt(fS0, frontY, frontD);
  const tFR = frame.pt(fS1, frontY, frontD);
  const bFL = frame.pt(fS0, frontY - thick, frontD);
  const bFR = frame.pt(fS1, frontY - thick, frontD);
  b.addQuadUV('awning', bFL, bFR, tFR, tFL, [fS0 / stripeUnit, 0], [fS1 / stripeUnit, 0], [fS1 / stripeUnit, 0.08], [fS0 / stripeUnit, 0.08]);

  // Tailored hanging valance apron along front leading edge + contrasting brass/iron hem piping
  const valH = 0.21;
  const vThick = 0.020;
  const vBotY = frontY - valH;
  const vfBL = frame.pt(fS0, vBotY, frontD);
  const vfBR = frame.pt(fS1, vBotY, frontD);
  const vfTR = frame.pt(fS1, frontY, frontD);
  const vfTL = frame.pt(fS0, frontY, frontD);
  const vbBL = frame.pt(fS0, vBotY, frontD - vThick);
  const vbBR = frame.pt(fS1, vBotY, frontD - vThick);
  const vbTR = frame.pt(fS1, frontY, frontD - vThick);
  const vbTL = frame.pt(fS0, frontY, frontD - vThick);

  const uFL = fS0 / stripeUnit, uFR = fS1 / stripeUnit;
  b.addQuadUV('awning', vfBL, vfBR, vfTR, vfTL, [uFL, 0], [uFR, 0], [uFR, 0.28], [uFL, 0.28]);
  b.addQuadUV('awning', vbBR, vbBL, vbTL, vbTR, [uFR, 0], [uFL, 0], [uFL, 0.28], [uFR, 0.28]);
  b.addQuad('awning', vbBL, vfBL, vfTL, vbTL, 0.2, 0.5);
  b.addQuad('awning', vfBR, vbBR, vbTR, vfTR, 0.2, 0.5);
  b.addQuad('awning', vbBL, vbBR, vfBR, vfBL, stripeUnit, 0.2);

  // Subtle dark tailored hem piping along bottom of valance + brass front tension rod
  frame.addBox(b, 'iron', fS0, vBotY - 0.014, frontD - vThick - 0.002, fS1, vBotY + 0.004, frontD + 0.002, 0.5);
  frame.addBox(b, 'brass', fS0 - (miterLeft ? 0 : 0.012), frontY - 0.028, frontD - 0.042, fS1 + (miterRight ? 0 : 0.012), frontY + 0.006, frontD - 0.020, 0.5);

  // Clean properly triangulated sloped fabric end-cap gussets (ONLY on non-mitered ends!)
  const gDrop = Math.min(dropY, 0.36);
  if (!miterLeft) {
    const gL0 = frame.pt(s0, yMount - gDrop, backD);
    const gL1 = frame.pt(s0, frontY - 0.02, frontD - 0.01);
    const gL2 = frame.pt(s0, yMount - 0.02, backD);
    b.addTriangleUV('awning', gL0, gL1, gL2, [0, 0], [1, 0], [0, 0.5]);
    b.addTriangleUV('awning', gL1, gL0, gL2, [1, 0], [0, 0], [0, 0.5]);
  }
  if (!miterRight) {
    const gR0 = frame.pt(s1, yMount - gDrop, backD);
    const gR1 = frame.pt(s1, frontY - 0.02, frontD - 0.01);
    const gR2 = frame.pt(s1, yMount - 0.02, backD);
    b.addTriangleUV('awning', gR1, gR0, gR2, [1, 0], [0, 0], [0, 0.5]);
    b.addTriangleUV('awning', gR0, gR1, gR2, [0, 0], [1, 0], [0, 0.5]);
  }

  // Slender matte wrought-iron diagonal support arms anchored cleanly to piers (never inside mitered valley!)
  const armPositions: number[] = [];
  if (!miterLeft) armPositions.push(s0 + 0.07);
  else if (fS0 + 0.14 < fS1 - 0.14) armPositions.push(fS0 + 0.14);
  if (fS1 - fS0 > 3.8) armPositions.push((fS0 + fS1) * 0.5);
  if (!miterRight) armPositions.push(s1 - 0.07);
  else if (fS1 - 0.14 > fS0 + 0.14) armPositions.push(fS1 - 0.14);

  for (const sa of armPositions) {
    const wallAnchor = frame.pt(sa, frontY - 0.38, 0.04);
    const outerJoint = frame.pt(sa, frontY - 0.028, frontD - 0.045);
    b.addOrientedCylinder('iron', wallAnchor, outerJoint, 0.015, 0.013, 7);
    frame.addBox(b, 'iron', sa - 0.032, frontY - 0.43, 0.02, sa + 0.032, frontY - 0.34, 0.056, 0.5);
  }
}

/**
 * Builds the ground-floor boutique shopfront along an exposed vertical patch (v0 < 0.15).
 * Fully 90°-corner aware: zero inner-corner awning, cornice, pier, or soffit clashes!
 */
function buildGroundStorefront(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  v0: number,
  shopTop: number,
  style: StyleKey,
  showAwnings: boolean,
  allBoxes: MassingBox[],
  entrances: EntranceSpot[],
  hasSignAllowed: boolean,
  spec?: BuildingSpec
): number {
  const W = frame.width;
  const yMid = (v0 + shopTop) * 0.5;
  const leftEnd = classifyFacadeEnd(frame, 'left', yMid, allBoxes);
  const rightEnd = classifyFacadeEnd(frame, 'right', yMid, allBoxes);
  const coveredAbove = hasOverheadCantilever(frame, 0.2, W - 0.2, shopTop, allBoxes);

  const trimPad = frame.isXAxisWall ? 0.004 : 0.0;
  const sMin = trimPad;
  const sMax = W - trimPad;
  const usableW = sMax - sMin;

  // Very narrow wall sliver: clean solid shopfront pilaster
  if (usableW < 1.35) {
    frame.addBox(b, 'shopfront', sMin, v0, -0.24, sMax, shopTop, 0.015, 1.4);
    addCornerAwareCornice(b, frame, 'cornice', shopTop - 0.12, shopTop + 0.02, -0.02, coveredAbove ? 0.05 : 0.14, leftEnd, rightEnd, 1.2);
    return 0;
  }

  const pierW = Math.min(0.42, usableW * 0.14);
  const business=spec?.business;
  const market=business==='Market'||business==='Convenience store';
  const noodle=business==='Ramen shop'||business==='Izakaya';
  const retail=!!business&&isRetail(business);
  const kickH = Math.min(retail?0.23:0.66, (shopTop - v0) * 0.20);
  const friezeH = Math.min(0.80, (shopTop - v0) * 0.22);
  const friezeBot = shopTop - friezeH;
  const cornBot = shopTop - 0.16;

  // 1. Left & right corner architectural piers (pull X-wall piers flush inside concave corners -> ZERO overlap!)
  const pLeftS0 = frame.isXAxisWall && leftEnd === 'concave' ? 0.032 : sMin;
  const pRightS1 = frame.isXAxisWall && rightEnd === 'concave' ? W - 0.032 : sMax;
  frame.addBox(b, 'shopfront', pLeftS0, v0, -0.24, sMin + pierW, shopTop, 0.024, 1.4);
  frame.addBox(b, 'shopfront', sMax - pierW, v0, -0.24, pRightS1, shopTop, 0.024, 1.4);

  // Decorative molded capital & plinth blocks on corner piers (clear of concave inner walls!)
  const capL0 = leftEnd === 'concave' ? sMin + 0.06 : sMin;
  const capR1 = rightEnd === 'concave' ? sMax - 0.06 : sMax;
  if (sMin + pierW > capL0 + 0.05) {
    frame.addBox(b, 'cornice', capL0, v0, 0.024, sMin + pierW, v0 + 0.24, 0.054, 1.0);
    frame.addBox(b, 'cornice', capL0, friezeBot - 0.08, 0.024, sMin + pierW, friezeBot + 0.04, 0.064, 1.0);
  }
  if (capR1 > sMax - pierW + 0.05) {
    frame.addBox(b, 'cornice', sMax - pierW, v0, 0.024, capR1, v0 + 0.24, 0.054, 1.0);
    frame.addBox(b, 'cornice', sMax - pierW, friezeBot - 0.08, 0.024, capR1, friezeBot + 0.04, 0.064, 1.0);
  }

  // SoHo historic fluted cast-iron ground-floor columns & capitals on outer piers!
  if (style === 'style-b') {
    for (const [cS, endK] of [[sMin + pierW * 0.5, leftEnd], [sMax - pierW * 0.5, rightEnd]] as [number, EndKind][]) {
      if (endK === 'concave') continue;
      const pCol = frame.pt(cS, 0, 0.042);
      b.addCylinder('iron', pCol[0], v0 + 0.24, friezeBot - 0.10, pCol[2], 0.095, 0.085, 10);
      b.addCylinder('brass', pCol[0], friezeBot - 0.14, friezeBot - 0.08, pCol[2], 0.105, 0.115, 10);
    }
  } else if (style === 'style-d') {
    // Midtown Art Deco brushed-brass vertical ribs on bronze piers
    for (const [cS, endK] of [[sMin + pierW * 0.5, leftEnd], [sMax - pierW * 0.5, rightEnd]] as [number, EndKind][]) {
      if (endK === 'concave') continue;
      for (const off of [-0.07, 0, 0.07]) {
        frame.addBox(b, 'brass', cS + off - 0.012, v0 + 0.24, 0.025, cS + off + 0.012, friezeBot - 0.08, 0.058, 0.5);
      }
    }
  } else if (style === 'style-f') {
    // Mumbai Colaba whitewashed Art Deco vertical pilaster ribs
    for (const [cS, endK] of [[sMin + pierW * 0.5, leftEnd], [sMax - pierW * 0.5, rightEnd]] as [number, EndKind][]) {
      if (endK === 'concave') continue;
      frame.addBox(b, 'cornice', cS - 0.09, v0 + 0.22, 0.024, cS + 0.09, friezeBot - 0.04, 0.056, 0.8);
    }
  }

  // 2. Continuous upper sign frieze band (between piers)
  frame.addBox(b, 'shopfront', sMin + pierW, friezeBot, -0.22, sMax - pierW, cornBot, 0.025, 1.4);
  // Lower architrave brass/steel molding below frieze
  frame.addBox(b, style === 'style-b' ? 'iron' : 'brass', sMin + pierW, friezeBot - 0.022, 0.025, sMax - pierW, friezeBot + 0.022, 0.054, 0.8);

  // 3. Corner-aware projecting ground-floor entablature cornice (100% flush outer miters, ZERO inner clashes!)
  const cornProj1 = coveredAbove ? 0.045 : style === 'style-f' ? 0.16 : 0.095;
  const cornProj2 = coveredAbove ? 0.065 : style === 'style-f' ? 0.34 : 0.155;
  addCornerAwareCornice(b, frame, 'cornice', cornBot, cornBot + 0.08, -0.02, cornProj1, leftEnd, rightEnd, 1.2);
  addCornerAwareCornice(b, frame, 'cornice', cornBot + 0.08, shopTop + 0.03, -0.02, cornProj2, leftEnd, rightEnd, 1.2);

  // Classic dentil molding teeth under Parisian ground entablature cornice
  if (style === 'style-a' && !coveredAbove && usableW >= 2.2) {
    const dentCount = Math.max(4, Math.floor((usableW - 0.3) / 0.24));
    for (let di = 0; di < dentCount; di++) {
      const ds = sMin + 0.15 + ((usableW - 0.3) * (di + 0.5)) / dentCount;
      frame.addBox(b, 'cornice', ds - 0.042, cornBot - 0.05, 0.025, ds + 0.042, cornBot + 0.005, 0.068, 0.6);
    }
  } else if (style === 'style-e' && !coveredAbove && usableW >= 2.0) {
    // California Mission exposed redwood rafter corbels & terracotta pent-roof skirt above storefront!
    const beamCount = Math.max(3, Math.floor((usableW - 0.3) / 0.62));
    for (let bi = 0; bi <= beamCount; bi++) {
      const bs = sMin + 0.18 + ((usableW - 0.36) * bi) / beamCount;
      frame.addBox(b, 'accentWood', bs - 0.04, cornBot - 0.08, 0.02, bs + 0.04, cornBot + 0.04, 0.34, 0.6);
    }
    const skirtA = leftEnd === 'concave' ? 0.22 : sMin + 0.04;
    const skirtB = rightEnd === 'concave' ? W - 0.22 : sMax - 0.04;
    if (skirtB > skirtA + 0.6) {
      b.addQuad('roof', frame.pt(skirtA, cornBot + 0.03, 0.36), frame.pt(skirtB, cornBot + 0.03, 0.36), frame.pt(skirtB, shopTop + 0.18, 0.02), frame.pt(skirtA, shopTop + 0.18, 0.02), 1.4, 1.0);
    }
  } else if (style === 'style-f' && !coveredAbove && usableW >= 2.0) {
    // Mumbai Art Deco triple horizontal speed-bands across the chajja brow
    for (const dy of [0.02, 0.09, 0.16]) {
      addCornerAwareCornice(b, frame, 'cornice', cornBot + dy, cornBot + dy + 0.03, 0.02, cornProj2 + 0.025, leftEnd, rightEnd, 1.0);
    }
  }

  // 4. Divide inner storefront span into architectural vitrine + entrance bays
  const inner0 = sMin + pierW;
  const inner1 = sMax - pierW;
  const innerW = inner1 - inner0;
  const bayCount = retail && frame.dir === "+z" && innerW >= 4.65
    ? 3 + 2 * Math.floor((innerW - 4.65) / 6)
    : Math.max(1, Math.round(innerW / (market?3.5:business==='Sushi bar'?1.9:2.6)));
  const bayW = innerW / bayCount;
  const mullionW = 0.15;

  // Choose one recessed entrance bay on prominent street-facing or wide ground facades
  const isStreetSide = frame.dir === '+z' || frame.dir === '+x';
  const hasDoor = usableW >= 2.75 && (retail?frame.dir==='+z':isStreetSide || bayCount >= 3);
  const doorBayIdx = hasDoor ? (bayCount % 2 === 1 ? Math.floor(bayCount / 2) : bayCount - 1) : -1;

  let vitrineCount = 0;

  for (let i = 0; i < bayCount; i++) {
    const b0 = inner0 + i * bayW;
    const b1 = inner0 + (i + 1) * bayW;

    // Intermediate mullion post between bays
    if (i > 0) {
      frame.addBox(b, 'shopfront', b0 - mullionW * 0.5, v0, -0.20, b0 + mullionW * 0.5, friezeBot, 0.022, 1.2);
      frame.addBox(b, 'brass', b0 - 0.018, v0 + kickH, 0.022, b0 + 0.018, friezeBot - 0.04, 0.036, 0.6);
      if (style === 'style-b') {
        const pCol = frame.pt(b0, 0, 0.038);
        b.addCylinder('iron', pCol[0], v0 + 0.18, friezeBot - 0.08, pCol[2], 0.072, 0.066, 10);
      }
    }

    const op0 = i === 0 ? b0 : b0 + mullionW * 0.5;
    const op1 = i === bayCount - 1 ? b1 : b1 - mullionW * 0.5;
    const opW = op1 - op0;

    if (i === doorBayIdx) {
      // === RECESSED BOUTIQUE ENTRANCE ALCOVE ===
      const recessD = -0.40;
      const doorTop = Math.min(friezeBot - 0.48, v0 + 2.38);

      // Recessed marble/tile threshold & alcove soffit
      frame.addBox(b, 'sidewalk', op0, v0, recessD, op1, v0 + 0.038, 0.01, 1.0);
      frame.addBox(b, 'shopfront', op0, friezeBot - 0.05, recessD, op1, friezeBot, 0.01, 1.0);
      const dMid = (op0 + op1) * 0.5;
      frame.addBox(b, 'warmGlow', dMid - 0.14, friezeBot - 0.068, recessD * 0.55 - 0.08, dMid + 0.14, friezeBot - 0.05, recessD * 0.55 + 0.08, 0.5);

      // Recessed side jamb paneling
      frame.addBox(b, 'shopfront', op0, v0 + 0.038, recessD, op0 + 0.06, friezeBot - 0.05, 0.0, 1.0);
      frame.addBox(b, 'shopfront', op1 - 0.06, v0 + 0.038, recessD, op1, friezeBot - 0.05, 0.0, 1.0);

      // Tokyo Kissa signature: authentic 3-panel indigo split Noren fabric entrance curtain clearly visible under canopy!
      if ((noodle || business==='Sushi bar' || (style === 'style-c' && (!spec || business==='Coffee shop'))) && opW >= 1.0) {
        const rodY = Math.min(doorTop - 0.14, v0 + 2.22);
        const norenBot = rodY - 0.62;
        const norenD = 0.02;
        frame.addBox(b, 'iron', op0 + 0.03, rodY - 0.016, norenD - 0.016, op1 - 0.03, rodY + 0.016, norenD + 0.016, 0.4);
        const panels = opW >= 1.45 ? 3 : 2;
        const gap = 0.045;
        const pw = (opW - 0.14 - gap * (panels - 1)) / panels;
        for (let np = 0; np < panels; np++) {
          const ns0 = op0 + 0.07 + np * (pw + gap);
          const ns1 = ns0 + pw;
          b.addQuadUV(
            'noren',
            frame.pt(ns0, norenBot, norenD),
            frame.pt(ns1, norenBot, norenD),
            frame.pt(ns1, rodY - 0.01, norenD),
            frame.pt(ns0, rodY - 0.01, norenD),
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1]
          );
        }
      }

      // Framed boutique glass door (double-leaf if wide, single-leaf if compact)
      const d0 = op0 + 0.06;
      const d1 = op1 - 0.06;
      const isDouble = d1 - d0 >= 1.55;
      const frameD0 = recessD - 0.07;
      const frameD1 = recessD + 0.01;

      frame.addBox(b, 'shopfront', d0, v0 + 0.038, frameD0, d1, v0 + 0.44, frameD1, 1.0);
      frame.addBox(b, 'brass', d0 + 0.03, v0 + 0.05, frameD1, d1 - 0.03, v0 + 0.22, frameD1 + 0.012, 0.6);
      frame.addBox(b, 'shopfront', d0, doorTop - 0.07, frameD0, d1, doorTop + 0.04, frameD1, 1.0);
      frame.addBox(b, 'shopfront', d0, v0 + 0.038, frameD0, d0 + 0.09, friezeBot - 0.05, frameD1, 1.0);
      frame.addBox(b, 'shopfront', d1 - 0.09, v0 + 0.038, frameD0, d1, friezeBot - 0.05, frameD1, 1.0);

      if (isDouble) {
        const dm = (d0 + d1) * 0.5;
        frame.addBox(b, 'shopfront', dm - 0.045, v0 + 0.038, frameD0, dm + 0.045, doorTop, frameD1, 1.0);
        const hBot = v0 + 0.92;
        const hTop = v0 + 1.48;
        frame.addBox(b, 'brass', dm - 0.13, hBot, frameD1 + 0.045, dm - 0.10, hTop, frameD1 + 0.072, 0.4);
        frame.addBox(b, 'brass', dm + 0.10, hBot, frameD1 + 0.045, dm + 0.13, hTop, frameD1 + 0.072, 0.4);
        frame.addBox(b, 'brass', dm - 0.125, hBot + 0.04, frameD1, dm - 0.105, hBot + 0.07, frameD1 + 0.045, 0.4);
        frame.addBox(b, 'brass', dm - 0.125, hTop - 0.07, frameD1, dm - 0.105, hTop - 0.04, frameD1 + 0.045, 0.4);
        frame.addBox(b, 'brass', dm + 0.105, hBot + 0.04, frameD1, dm + 0.125, hBot + 0.07, frameD1 + 0.045, 0.4);
        frame.addBox(b, 'brass', dm + 0.105, hTop - 0.07, frameD1, dm + 0.125, hTop - 0.04, frameD1 + 0.045, 0.4);
      } else {
        frame.addBox(b, 'brass', d1 - 0.18, v0 + 0.95, frameD1 + 0.045, d1 - 0.15, v0 + 1.48, frameD1 + 0.072, 0.4);
        frame.addBox(b, 'brass', d1 - 0.175, v0 + 0.99, frameD1, d1 - 0.155, v0 + 1.02, frameD1 + 0.045, 0.4);
        frame.addBox(b, 'brass', d1 - 0.175, v0 + 1.41, frameD1, d1 - 0.155, v0 + 1.44, frameD1 + 0.045, 0.4);
      }

      const glassD = (frameD0 + frameD1) * 0.5;
      frame.addQuad(b, 'vitrineGlass', d0 + 0.09, v0 + 0.44, d1 - 0.09, doorTop - 0.07, glassD);
      frame.addQuad(b, 'vitrineGlass', d0 + 0.09, doorTop + 0.04, d1 - 0.09, friezeBot - 0.05, glassD);

      const entPt = frame.pt(dMid, v0, 0);
      entrances.push({
        x: entPt[0],
        z: entPt[2],
        ox: frame.ox,
        oz: frame.oz,
        rx: frame.rx,
        rz: frame.rz,
      });
    } else {
      // === CRYSTAL-CLEAR DISPLAY VITRINE BAY ===
      vitrineCount++;
      const sillTop = v0 + kickH;

      frame.addBox(b, 'shopfront', op0, v0, -0.20, op1, sillTop, 0.015, 1.3);
      if (!retail && opW > 0.7) {
        const panelCount = opW > 2.2 ? 2 : 1;
        const pw = (opW - 0.16 * (panelCount + 1)) / panelCount;
        for (let p = 0; p < panelCount; p++) {
          const p0 = op0 + 0.16 + p * (pw + 0.16);
          frame.addBox(b, 'shopfront', p0, v0 + 0.13, 0.015, p0 + pw, sillTop - 0.11, 0.038, 1.0);
          frame.addBox(b, 'brass', p0 + 0.04, v0 + 0.17, 0.038, p0 + pw - 0.04, sillTop - 0.15, 0.045, 0.6);
        }
      }
      frame.addBox(b, 'cornice', op0 - 0.02, sillTop - 0.03, -0.18, op1 + 0.02, sillTop + 0.04, 0.072, 1.0);

      frame.addBox(b, 'shopfront', op0, sillTop + 0.04, -0.15, op0 + 0.06, friezeBot, -0.02, 1.0);
      frame.addBox(b, 'shopfront', op1 - 0.06, sillTop + 0.04, -0.15, op1, friezeBot, -0.02, 1.0);
      frame.addBox(b, 'shopfront', op0, friezeBot - 0.06, -0.15, op1, friezeBot, -0.02, 1.0);

      const transomY = friezeBot - 0.48;
      frame.addBox(b, 'shopfront', op0 + 0.06, transomY - 0.035, -0.145, op1 - 0.06, transomY + 0.035, -0.025, 1.0);

      if (style === 'style-c') {
        const slats = Math.max(3, Math.floor(opW / 0.34));
        for (let sIdx = 1; sIdx < slats; sIdx++) {
          const sx = op0 + (opW * sIdx) / slats;
          frame.addBox(b, 'shopfront', sx - 0.018, transomY + 0.035, -0.13, sx + 0.018, friezeBot - 0.06, -0.04, 0.8);
        }
      } else {
        const subDivs = opW > 2.0 ? 3 : 2;
        for (let sIdx = 1; sIdx < subDivs; sIdx++) {
          const sx = op0 + (opW * sIdx) / subDivs;
          frame.addBox(b, 'shopfront', sx - 0.022, transomY + 0.035, -0.135, sx + 0.022, friezeBot - 0.06, -0.035, 0.8);
        }
      }

      frame.addQuad(b, 'vitrineGlass', op0 + 0.06, sillTop + 0.04, op1 - 0.06, transomY - 0.035, -0.085);
      frame.addQuad(b, 'vitrineGlass', op0 + 0.06, transomY + 0.035, op1 - 0.06, friezeBot - 0.06, -0.085);

      const shelfTop = sillTop + 0.06;
      if(!retail)frame.addBox(b, 'counterWood', op0 + 0.08, sillTop - 0.04, -0.54, op1 - 0.08, shelfTop, -0.20, 0.9);
      if (opW >= 1.25 && (!spec || business==='Coffee shop')) {
        const wMid = (op0 + op1) * 0.5;
        const pStand = frame.pt(wMid - opW * 0.22, shelfTop, -0.36);
        b.addCylinder('brass', pStand[0], shelfTop, shelfTop + 0.11, pStand[2], 0.045, 0.022, 10);
        b.addCylinder('porcelain', pStand[0], shelfTop + 0.11, shelfTop + 0.135, pStand[2], 0.15, 0.15, 14);
        b.addSphere('pastryGold', pStand[0] - 0.05, shelfTop + 0.165, pStand[2], 0.048, 10, 8);
        b.addSphere('pastryGold', pStand[0] + 0.055, shelfTop + 0.165, pStand[2] + 0.02, 0.044, 10, 8);

        const pStand2 = frame.pt(wMid + opW * 0.20, shelfTop, -0.36);
        b.addCylinder('porcelain', pStand2[0], shelfTop, shelfTop + 0.025, pStand2[2], 0.13, 0.14, 12);
        b.addCylinder('bottleAmber', pStand2[0] - 0.04, shelfTop + 0.025, shelfTop + 0.24, pStand2[2], 0.038, 0.032, 10);
        b.addCylinder('bottleGreen', pStand2[0] + 0.05, shelfTop + 0.025, shelfTop + 0.21, pStand2[2], 0.034, 0.028, 10);

        const lampPos = frame.pt(wMid, transomY - 0.32, -0.38);
        b.addCylinder('brass', lampPos[0], lampPos[1] + 0.14, friezeBot - 0.04, lampPos[2], 0.008, 0.008, 6);
        b.addCylinder('brass', lampPos[0], lampPos[1], lampPos[1] + 0.15, lampPos[2], 0.14, 0.036, 14);
        b.addSphere('warmGlow', lampPos[0], lampPos[1] - 0.01, lampPos[2], 0.055, 10, 8);
      }
    }
  }

  if(spec && hasSignAllowed) {
    if(noodle || business==='Sushi bar') {
      for(const s of [inner0+.18,inner1-.18]){
        const p=frame.pt(s,Math.min(shopTop-.9,v0+2.45),.43);
        b.addCylinder('iron',p[0],p[1]+.22,p[1]+.42,p[2],.025,.025,8);
        b.addSphere(noodle?'flowerRed':'warmGlow',p[0],p[1],p[2],.20,14,10);
        for(const yy of [-.12,.12])b.addCylinder('iron',p[0],p[1]+yy,p[1]+yy+.035,p[2],.15,.15,12);
      }
    }
    if(market) {
      frame.addBox(b,'iron',inner0,friezeBot-.05,.03,inner1,friezeBot+.12,.10);
      frame.addBox(b,'warmGlow',inner0,friezeBot+.12,.04,inner1,friezeBot+.19,.105);
      if(business==='Market' && innerW>=3){
        const p=frame.pt(inner0+.5,.35,.45);
        b.addBox('counterWood',p[0]-.32,.02,p[2]-.28,p[0]+.32,.55,p[2]+.28);
        for(let j=0;j<5;j++)b.addSphere(j%2?'flowerRed':'bottleGreen',p[0]+(j-2)*.1,.60,p[2],.075,8,6);
      }
    }
  }

  // 5. Crisp gilded / backlit shopfront fascia sign board (mounted proudly on frieze!)
  if (hasSignAllowed && innerW >= 2.2) {
    const signW = Math.min(innerW - 0.36, market?10:4.8);
    const signH = Math.min(friezeH - 0.22, 0.56);
    const sMid = (inner0 + inner1) * 0.5;
    const signY0 = friezeBot + (cornBot - friezeBot - signH) * 0.5;
    const signY1 = signY0 + signH;

    frame.addBox(b, 'brass', sMid - signW * 0.5 - 0.04, signY0 - 0.035, 0.025, sMid + signW * 0.5 + 0.04, signY1 + 0.035, 0.055, 0.8);
    frame.addQuad(b, 'fasciaSign', sMid - signW * 0.5, signY0, sMid + signW * 0.5, signY1, 0.062, true);

    if (!coveredAbove) {
      const lampCount = signW >= 3.4 ? 3 : 2;
      for (let l = 0; l < lampCount; l++) {
        const sl = sMid - signW * 0.35 + (signW * 0.7 * l) / Math.max(1, lampCount - 1);
        const p0 = frame.pt(sl, signY1 + 0.06, 0.03);
        const p1 = frame.pt(sl, signY1 + 0.14, 0.20);
        const p2 = frame.pt(sl, signY1 + 0.05, 0.28);
        b.addTube('brass', [p0, p1, p2], 0.011, 8, 6);
        b.addCylinder('brass', p2[0], p2[1] - 0.04, p2[1] + 0.02, p2[2], 0.055, 0.018, 10);
        b.addSphere('warmGlow', p2[0], p2[1] - 0.045, p2[2], 0.026, 8, 6);
      }
    }
  }

  // 6. Corner-aware Sloped Striped Canvas Awnings (Toggle B):
  // - NEVER hang outdoor awnings under a cantilevered arcade ceiling (e.g. Corner Bistro ground arcade!)
  // - NEVER hang deep awnings on narrow recessed side returns (< 2.2m with a concave inner corner!)
  // - At concave 90° inner corners: pull back cleanly clear of perpendicular wall OR 45° miter cleanly!
  const isNarrowRecessedCheek = W < 2.25 && (leftEnd === 'concave' || rightEnd === 'concave');
  if (showAwnings && !coveredAbove && !isNarrowRecessedCheek && innerW >= 1.55) {
    const yMount = friezeBot - 0.03;
    if (style === 'style-g') {
      // Chinese urban shopfront: sleek dark-metal roll-down shutter box & slim rain canopy ledge instead of striped café awnings!
      frame.addBox(b, 'iron', inner0, yMount - 0.14, 0.0, inner1, yMount + 0.04, 0.22, 0.7);
      frame.addBox(b, 'steel', inner0 + 0.04, yMount - 0.18, 0.02, inner1 - 0.04, yMount - 0.14, 0.14, 0.5);
      frame.addBeveledBox(b, 'iron', inner0 - 0.04, yMount + 0.02, 0.0, inner1 + 0.04, yMount + 0.09, 0.52, 0.012, 0.8);
    } else {
      const awProj = style === 'style-c' ? 0.86 : 1.16;

      // Check if a perpendicular wall at a concave inner corner ALSO carries an exposed wide storefront awning!
      const perpWallHasAwning = (end: 'left' | 'right'): boolean => {
        if ((end === 'left' ? leftEnd : rightEnd) !== 'concave') return false;
        const sOut = end === 'left' ? -0.15 : W + 0.15;
        // Check if perpendicular protruding wall extends >= 2.25m outward AND is NOT covered by a cantilever!
        const pFar = frame.pt(sOut, yMid, 2.1);
        const pOver = frame.pt(end === 'left' ? 0.55 : W - 0.55, shopTop + 0.35, 0.85);
        return (
          pointInsideAnyBox(allBoxes, pFar[0], pFar[1], pFar[2], 0.02) &&
          !pointInsideAnyBox(allBoxes, pOver[0], pOver[1], pOver[2], 0.02)
        );
      };

      const miterL = leftEnd === 'concave' && perpWallHasAwning('left');
      const miterR = rightEnd === 'concave' && perpWallHasAwning('right');

      // Compute clean clash-free awning start/end along s
      const awStart = leftEnd === 'concave' ? (miterL ? 0.02 : Math.max(inner0, 0.16)) : inner0 + 0.04;
      const awEnd = rightEnd === 'concave' ? (miterR ? W - 0.02 : Math.min(inner1, W - 0.16)) : inner1 - 0.04;

      if (bayCount <= 2 || awEnd - awStart <= 5.4) {
        addStripedAwning(b, frame, awStart, awEnd, yMount, awProj, miterL, miterR);
      } else {
        for (let i = 0; i < bayCount; i++) {
          const b0 = i === 0 ? awStart : inner0 + i * bayW + 0.07;
          const b1 = i === bayCount - 1 ? awEnd : inner0 + (i + 1) * bayW - 0.07;
          addStripedAwning(b, frame, b0, b1, yMount, awProj, i === 0 && miterL, i === bayCount - 1 && miterR);
        }
      }
    }
  } else if (coveredAbove) {
    // Warm architectural brass wall lanterns on covered arcade piers!
    for (const sPier of [sMin + pierW * 0.5, sMax - pierW * 0.5]) {
      const lp = frame.pt(sPier, v0 + 2.32, 0.08);
      b.addBox('iron', lp[0] - 0.045, lp[1] - 0.10, lp[2] - 0.045, lp[0] + 0.045, lp[1] + 0.10, lp[2] + 0.045, 0.4);
      b.addSphere('warmGlow', lp[0], lp[1], lp[2], 0.052, 8, 6);
    }
  }

  return vitrineCount;
}

/**
 * Builds upper-story architectural facade bays with tall French / SoHo / Tokyo windows,
 * realistic 3D recessed interiors with curtains/blinds, wrought-iron Juliet railings + flower boxes,
 * convex-only corner quoins, and razor-clean 90°-corner-aware cornices.
 */
function addACCondenserUnit(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  cx: number,
  yBot: number
): void {
  const halfW = 0.29;
  const h = 0.42;
  const d = 0.24;
  // Wall L-brackets + main painted steel casing + recessed dark fan grille + refrigerant conduit
  frame.addBox(b, 'iron', cx - halfW + 0.04, yBot - 0.06, 0.0, cx - halfW + 0.08, yBot + 0.01, d - 0.02, 0.4);
  frame.addBox(b, 'iron', cx + halfW - 0.08, yBot - 0.06, 0.0, cx + halfW - 0.04, yBot + 0.01, d - 0.02, 0.4);
  frame.addBeveledBox(b, 'trim', cx - halfW, yBot, 0.02, cx + halfW, yBot + h, d, 0.012, 0.7);
  // Circular dark fan grille on left side of unit + louver vents on right
  const fanP = frame.pt(cx - 0.08, yBot + h * 0.52, d + 0.006);
  const fanP0 = frame.pt(cx - 0.08, yBot + h * 0.52, d - 0.02);
  b.addOrientedCylinder('iron', fanP0, fanP, 0.14, 0.14, 12);
  frame.addBox(b, 'steel', cx + 0.10, yBot + 0.09, d - 0.005, cx + halfW - 0.05, yBot + h - 0.08, d + 0.012, 0.4);
  // Insulated copper line entering wall
  b.addOrientedCylinder('iron', frame.pt(cx + halfW - 0.03, yBot + 0.10, 0.10), frame.pt(cx + halfW + 0.08, yBot + 0.28, 0.01), 0.016, 0.016, 6);
}

function addHangingLaundryLine(
  b: MaterialGeometryBatcher<ShopMatKey>,
  frame: FacadeFrame,
  s0: number,
  s1: number,
  yLine: number,
  dLine: number,
  seedVal: number
): void {
  const span = s1 - s0;
  if (span < 0.75) return;
  const sag = Math.min(0.08, span * 0.045);
  const wirePts: [number, number, number][] = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const s = s0 + span * t;
    const drop = 4 * t * (1 - t) * sag;
    wirePts.push(frame.pt(s, yLine - drop, dLine));
  }
  b.addTube('steel', wirePts, 0.006, 6, 4);

  // Muted natural linen, cream, faded denim & warm neutral fabrics (no bright primary blocks!)
  const palette: ShopMatKey[] = ['curtain', 'porcelain', 'denim', 'rattan', 'trim'];
  const count = Math.min(3, Math.max(2, Math.floor(span / 0.56)));
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count;
    const jitter = (hash2(seedVal + k * 5, 31) - 0.5) * 0.08;
    const tf = Math.max(0.14, Math.min(0.86, t + jitter));
    const cx = s0 + span * tf;
    const localY = yLine - 4 * tf * (1 - tf) * sag;
    const kind = hash2(seedVal + k * 13, 17);
    const mat = palette[Math.floor(hash2(seedVal + k * 19, 43) * palette.length)];
    if (kind < 0.45) {
      // Draped T-shirt / blouse with short sleeves
      const bw = 0.24 + hash2(seedVal + k * 7, 13) * 0.07;
      const bh = 0.36 + hash2(seedVal + k * 11, 29) * 0.10;
      frame.addBox(b, mat, cx - bw * 0.5, localY - bh, dLine - 0.014, cx + bw * 0.5, localY - 0.01, dLine + 0.014, 0.6);
      frame.addBox(b, mat, cx - bw * 0.82, localY - 0.14, dLine - 0.012, cx - bw * 0.48, localY - 0.02, dLine + 0.012, 0.5);
      frame.addBox(b, mat, cx + bw * 0.48, localY - 0.14, dLine - 0.012, cx + bw * 0.82, localY - 0.02, dLine + 0.012, 0.5);
    } else if (kind < 0.78) {
      // Narrow folded bath towel
      const tw = 0.18 + hash2(seedVal + k * 7, 13) * 0.06;
      const th = 0.44 + hash2(seedVal + k * 11, 29) * 0.14;
      frame.addBox(b, mat, cx - tw * 0.5, localY - th, dLine - 0.016, cx + tw * 0.5, localY - 0.01, dLine + 0.016, 0.6);
    } else {
      // Wide light linen sheet
      const sw = 0.34 + hash2(seedVal + k * 7, 13) * 0.08;
      const sh = 0.48 + hash2(seedVal + k * 11, 29) * 0.16;
      frame.addBox(b, mat, cx - sw * 0.5, localY - sh, dLine - 0.012, cx + sw * 0.5, localY - 0.01, dLine + 0.012, 0.6);
    }
    // Tiny wooden clothespins at top corners
    frame.addBox(b, 'accentWood', cx - 0.06, localY - 0.015, dLine - 0.016, cx - 0.04, localY + 0.022, dLine + 0.016, 0.3);
    frame.addBox(b, 'accentWood', cx + 0.04, localY - 0.015, dLine - 0.016, cx + 0.06, localY + 0.022, dLine + 0.016, 0.3);
  }
}

function buildUpperFacade(
  b: MaterialGeometryBatcher<ShopMatKey>,
  foliage: BotanicalFoliageBatcher,
  frame: FacadeFrame,
  v0: number,
  v1: number,
  style: StyleKey,
  allBoxes: MassingBox[],
  spec?: BuildingSpec,
  studioOpts: StudioOptions = DEFAULT_STUDIO_OPTIONS
): void {
  const W = frame.width;
  const trimPad = frame.isXAxisWall ? 0.004 : 0.0;
  const sMin = trimPad;
  const sMax = W - trimPad;
  const usableW = sMax - sMin;
  const gH = Math.max(3.2, Math.min(5.6, studioOpts.groundFloorHeight));
  const fH = Math.max(2.7, Math.min(4.2, studioOpts.floorHeight));
  const wallD = Math.max(0.20, Math.min(0.55, studioOpts.wallThickness));
  const targetBay = Math.max(1.75, Math.min(4.2, studioOpts.bayWidth));
  const resDensity = Math.max(0, Math.min(1, studioOpts.residentsDensity));
  const balcMode = studioOpts.balconyMode;

  // Divide vertically into upper stories aligned to gH + k * fH
  const levels: [number, number][] = [];
  let curY = v0;
  while (curY < v1 - 0.15) {
    const k = Math.floor((curY - gH + 0.05) / fH);
    const nextGrid = gH + (k + 1) * fH;
    const nextY = Math.min(v1, nextGrid > curY + 0.5 ? nextGrid : curY + fH);
    levels.push([curY, nextY]);
    curY = nextY;
  }

  // Deterministic fire escape column index for multi-story NYC brick/Midtown facades
  const feRng = seeded((spec?.seed ?? 71) + Math.round(frame.plane * 31));
  const hasFireEscapeFacade =
    studioOpts.fireEscapes &&
    (style === 'style-b' || style === 'style-d') &&
    (frame.dir === '+z' || (style === 'style-b' && frame.dir === '+x' && usableW >= 5.5)) &&
    levels.length >= 2 &&
    usableW >= 3.8;
  const fePreferRight = feRng() > 0.35;

  for (let lvlIdx = 0; lvlIdx < levels.length; lvlIdx++) {
    const [sy0, sy1] = levels[lvlIdx];
    const sh = sy1 - sy0;
    const syMid = (sy0 + sy1) * 0.5;
    const leftEnd = classifyFacadeEnd(frame, 'left', syMid, allBoxes);
    const rightEnd = classifyFacadeEnd(frame, 'right', syMid, allBoxes);
    const isTopStory = Math.abs(sy1 - v1) < 0.15;

    // Narrow wall, recessed narrow cheek (< 1.8m with a concave inner corner), or short attic sliver: clean solid masonry!
    const isNarrowInnerCheek = usableW < 1.85 && (leftEnd === 'concave' || rightEnd === 'concave');
    if (usableW < 1.35 || isNarrowInnerCheek || sh < 1.8) {
      frame.addBox(b, 'upperWall', sMin, sy0, -wallD, sMax, sy1, 0.0, style === 'style-a' ? 2.6 : 1.85);
      const cornProj = isTopStory ? (style === 'style-b' ? 0.24 : 0.20) : 0.10;
      const cornH = isTopStory ? (style === 'style-b' ? 0.24 : 0.20) : 0.10;
      const cornMat: ShopMatKey = style === 'style-b' && isTopStory ? 'iron' : 'cornice';
      addCornerAwareCornice(b, frame, cornMat, sy1 - cornH, sy1 - cornH * 0.45, -0.02, cornProj * 0.62, leftEnd, rightEnd, 1.2);
      addCornerAwareCornice(b, frame, cornMat, sy1 - cornH * 0.45, sy1 + 0.02, -0.02, cornProj, leftEnd, rightEnd, 1.2);
      continue;
    }

    const baseMargin = Math.min(0.54, usableW * 0.14);
    // Extra clearance from concave 90° inner corners so sills, lintels & railings NEVER clip perpendicular walls!
    const marginL = leftEnd === 'concave' ? Math.max(baseMargin, 0.44) : baseMargin;
    const marginR = rightEnd === 'concave' ? Math.max(baseMargin, 0.44) : baseMargin;
    const span = usableW - marginL - marginR;
    if (span < 0.75) {
      frame.addBox(b, 'upperWall', sMin, sy0, -wallD, sMax, sy1, 0.0, style === 'style-a' ? 2.4 : 1.8);
      continue;
    }

    const rng = seeded((spec?.seed ?? 0) + Math.round(frame.width * 100) + Math.round(sy0 * 100));
    const effBay = style === 'style-g' ? Math.max(2.35, targetBay * 1.15) : spec ? targetBay * (0.9 + rng() * 0.2) : targetBay;
    const bayCount = Math.max(1, Math.round(span / effBay));
    const bayW = span / bayCount;
    const winW = Math.min(
      bayW * (style === 'style-g' ? 0.66 : 0.58),
      style === 'style-g' ? 1.85 : style === 'style-b' ? 1.34 : 1.26
    );
    const winBot = sy0 + (style === 'style-a' ? 0.42 : style === 'style-g' ? 0.82 : 0.70);
    const winTop = Math.min(sy1 - 0.42, winBot + (style === 'style-a' ? 2.24 : style === 'style-g' ? 1.72 : 1.92));
    const wallUv = style === 'style-a' ? 2.6 : 1.85;

    // Solid bottom spandrel & top header bands with parametric wall thickness (deep realistic reveals!)
    frame.addBox(b, 'upperWall', sMin, sy0, -wallD, sMax, winBot, 0.0, wallUv);
    frame.addBox(b, 'upperWall', sMin, winTop, -wallD, sMax, sy1, 0.0, wallUv);

    // Solid left & right outer edge piers
    const firstWinL = sMin + marginL + (bayW - winW) * 0.5;
    const lastWinR = sMin + marginL + (bayCount - 1) * bayW + (bayW + winW) * 0.5;
    frame.addBox(b, 'upperWall', sMin, winBot, -wallD, firstWinL, winTop, 0.0, wallUv);
    frame.addBox(b, 'upperWall', lastWinR, winBot, -wallD, sMax, winTop, 0.0, wallUv);

    // Parisian Haussmann horizontal refends (subtle banded ashlar stone rustication courses!)
    if (style === 'style-a' && usableW >= 2.2) {
      const bandStep = 0.44;
      for (let by = sy0 + 0.36; by < sy1 - 0.36; by += bandStep) {
        if (by > winBot + 0.05 && by < winTop - 0.05) {
          // Pier rustication bands between windows
          frame.addBox(b, 'upperWall', sMin + 0.02, by, 0.002, firstWinL - 0.05, by + 0.032, 0.016, 2.2);
          frame.addBox(b, 'upperWall', lastWinR + 0.05, by, 0.002, sMax - 0.02, by + 0.032, 0.016, 2.2);
        } else {
          frame.addBox(b, 'upperWall', sMin + 0.02, by, 0.002, sMax - 0.02, by + 0.032, 0.016, 2.2);
        }
      }
    }

    // Dressed stone corner quoins STRICTLY on TRUE CONVEX 90° OUTER CORNERS (Paris & SoHo)
    if ((style === 'style-a' || style === 'style-b') && usableW >= 2.1) {
      const qCount = Math.max(5, Math.floor(sh / 0.40));
      const qh = (sh - 0.24) / qCount; // Stop neatly below crowning cornice!
      const qD = 0.034;
      for (let q = 0; q < qCount; q++) {
        const qw = q % 2 === 0 ? 0.36 : 0.23;
        const qy0 = sy0 + 0.04 + q * qh + 0.018;
        const qy1 = sy0 + 0.04 + (q + 1) * qh - 0.018;
        if (leftEnd === 'convex') {
          if (!frame.isXAxisWall) {
            frame.addBox(b, 'cornice', -qD, qy0, 0.002, sMin + qw, qy1, qD, 1.0);
          } else {
            frame.addBox(b, 'cornice', sMin + 0.002, qy0, 0.002, sMin + qw, qy1, qD, 1.0);
          }
        }
        if (rightEnd === 'convex') {
          if (!frame.isXAxisWall) {
            frame.addBox(b, 'cornice', sMax - qw, qy0, 0.002, W + qD, qy1, qD, 1.0);
          } else {
            frame.addBox(b, 'cornice', sMax - qw, qy0, 0.002, sMax - 0.002, qy1, qD, 1.0);
          }
        }
      }
    }

    // Determine if this story gets a continuous full-width Haussmann wrought-iron balcony on corbels!
    const useContinuousHaussmann =
      balcMode === 'continuous' ||
      (balcMode === 'regional' &&
        style === 'style-a' &&
        (levels.length === 1 ? true : lvlIdx === 0 || isTopStory) &&
        usableW >= 3.2 &&
        leftEnd !== 'concave' &&
        rightEnd !== 'concave');

    for (let i = 0; i < bayCount; i++) {
      const w0 = sMin + marginL + i * bayW + (bayW - winW) * 0.5;
      const w1 = w0 + winW;
      const wm = (w0 + w1) * 0.5;
      const pRef = frame.pt(wm, (winBot + winTop) * 0.5, 0);
      const baySeed = Math.round(pRef[0] * 17 + pRef[2] * 29 + lvlIdx * 53 + (spec?.seed ?? 11));

      // Solid intermediate wall pier between adjacent windows
      if (i > 0) {
        const prevW1 = sMin + marginL + (i - 1) * bayW + (bayW + winW) * 0.5;
        frame.addBox(b, 'upperWall', prevW1, winBot, -wallD, w0, winTop, 0.0, wallUv);
      }

      // Window opening molded stone/timber architrave jambs, sill, brackets & pediment lintel
      if (style !== 'style-g') {
        frame.addBox(b, 'trim', w0 - 0.075, winBot, -wallD * 0.65, w0, winTop, 0.026, 1.0);
        frame.addBox(b, 'trim', w1, winBot, -wallD * 0.65, w1 + 0.075, winTop, 0.026, 1.0);

        // Projecting beveled window sill + carved console corbel brackets
        frame.addBeveledBox(b, 'cornice', w0 - 0.11, winBot - 0.075, -wallD * 0.65, w1 + 0.11, winBot + 0.005, 0.092, 0.01, 1.0);
        frame.addBox(b, 'cornice', w0 - 0.055, winBot - 0.19, 0.004, w0 + 0.035, winBot - 0.075, 0.068, 0.8);
        frame.addBox(b, 'cornice', w1 - 0.035, winBot - 0.19, 0.004, w1 + 0.055, winBot - 0.075, 0.068, 0.8);

        // Crown lintel hood + central sculpted stone keystone (Paris & SoHo realism!)
        frame.addBeveledBox(b, 'cornice', w0 - 0.10, winTop, -wallD * 0.65, w1 + 0.10, winTop + 0.125, 0.088, 0.012, 1.0);
        if (style === 'style-a' || style === 'style-b') {
          frame.addBeveledBox(b, 'cornice', wm - 0.075, winTop - 0.025, 0.01, wm + 0.075, winTop + 0.16, 0.108, 0.01, 0.8);
        }
      } else {
        // Chinese Urban Block: crisp concrete sill & dark aluminum window frame surround
        frame.addBox(b, 'cornice', w0 - 0.06, winBot - 0.06, -wallD * 0.6, w1 + 0.06, winBot + 0.005, 0.055, 0.9);
        frame.addBox(b, 'iron', w0 - 0.03, winBot, -wallD * 0.55, w0 + 0.01, winTop, 0.012, 0.6);
        frame.addBox(b, 'iron', w1 - 0.01, winBot, -wallD * 0.55, w1 + 0.03, winTop, 0.012, 0.6);
        frame.addBox(b, 'iron', w0 - 0.03, winTop - 0.01, -wallD * 0.55, w1 + 0.03, winTop + 0.035, 0.012, 0.6);
      }

      // Slender realistic recessed window sash & muntins positioned cleanly inside deep wall reveal
      const sashBack = -wallD * 0.56;
      const sashFront = -wallD * 0.36;
      const glassD = (sashBack + sashFront) * 0.5;
      const sashMat: ShopMatKey =
        style === 'style-a'
          ? 'accentWood'
          : style === 'style-b' || style === 'style-d' || style === 'style-g'
            ? 'iron'
            : 'accentWood';
      const sashW = style === 'style-b' || style === 'style-d' || style === 'style-g' ? 0.036 : 0.044;
      frame.addBox(b, sashMat, w0, winBot, sashBack, w0 + sashW, winTop, sashFront, 0.8);
      frame.addBox(b, sashMat, w1 - sashW, winBot, sashBack, w1, winTop, sashFront, 0.8);
      frame.addBox(b, sashMat, w0, winBot, sashBack, w1, winBot + sashW, sashFront, 0.8);
      frame.addBox(b, sashMat, w0, winTop - sashW, sashBack, w1, winTop, sashFront, 0.8);

      // Central casement stile / vertical muntin
      frame.addBox(b, sashMat, wm - 0.018, winBot + sashW, sashBack + 0.006, wm + 0.018, winTop - sashW, sashFront - 0.004, 0.8);

      // Horizontal muntins
      const hBars = style === 'style-b' || style === 'style-d' ? 3 : style === 'style-g' ? 1 : 2;
      for (let hb = 1; hb <= hBars; hb++) {
        const hy = winBot + ((winTop - winBot) * hb) / (hBars + 1);
        frame.addBox(b, sashMat, w0 + sashW, hy - 0.012, sashBack + 0.008, w1 - sashW, hy + 0.012, sashFront - 0.008, 0.8);
      }

      // Recessed reflective upper Fresnel glass pane
      frame.addQuad(b, 'upperGlass', w0 + sashW, winBot + sashW, w1 - sashW, winTop - sashW, glassD);

      // Realistic 3D interior window treatments softly visible behind glass (curtains / wood blinds!)
      const curtFront = sashBack - 0.015;
      const curtBack = sashBack - 0.055;
      if (style === 'style-c' || style === 'style-d' || (style === 'style-b' && hash2(baySeed, 67) < 0.55)) {
        const dropFrac = 0.14 + hash2(baySeed, 61) * 0.64;
        const blindDrop = (winTop - winBot) * dropFrac;
        const slatN = Math.max(3, Math.round(dropFrac * 12));
        const blindMat: ShopMatKey = style === 'style-d' ? 'curtain' : 'accentWood';
        for (let sl = 0; sl < slatN; sl++) {
          const sy = winTop - 0.08 - (blindDrop * sl) / slatN;
          frame.addBox(b, blindMat, w0 + 0.05, sy - 0.018, curtBack, w1 - 0.05, sy + 0.008, curtFront, 0.6);
        }
      } else {
        const curtColor: ShopMatKey =
          style === 'style-g' && hash2(baySeed, 71) > 0.88
            ? 'flowerRed'
            : style === 'style-g' && hash2(baySeed, 73) > 0.82
              ? 'denim'
              : 'curtain';
        const curtW = winW * 0.22;
        frame.addBox(b, curtColor, w0 + 0.03, winBot + 0.04, curtBack, w0 + 0.03 + curtW, winTop - 0.04, curtFront, 0.6);
        frame.addBox(b, curtColor, w1 - 0.03 - curtW, winBot + 0.04, curtBack, w1 - 0.03, winTop - 0.04, curtFront, 0.6);
        frame.addBox(b, 'curtain', w0 + 0.04, winTop - (winTop - winBot) * 0.16, curtBack, w1 - 0.04, winTop - 0.04, curtFront, 0.6);
      }

      // === TRUE 3D RECESSED PARALLAX UPPER-FLOOR ROOM INTERIOR ===
      // Real recessed room cavity (floor, ceiling, side walls, back wall & warm ceiling lamp bar) for oblique depth!
      const litRoll = hash2(Math.round(pRef[0] * 2 + pRef[2] * 3), Math.round(pRef[1] * 2));
      const isLit = litRoll > 0.36;
      const roomMat: ShopMatKey = isLit ? 'upperRoomWarm' : 'upperRoomDim';
      const roomFront = -wallD + 0.01;
      const roomDepth = 0.88;
      const roomBack = roomFront - roomDepth;
      const rL = w0 + 0.01;
      const rR = w1 - 0.01;
      const rB = winBot + 0.01;
      const rT = winTop - 0.01;
      // Back wall
      frame.addQuad(b, roomMat, rL, rB, rR, rT, roomBack);
      // Recessed room floor & ceiling slabs + side walls (visible at oblique viewing angles!)
      frame.addBox(b, 'accentWood', rL, rB - 0.02, roomBack, rR, rB + 0.02, roomFront, 0.8);
      frame.addBox(b, 'interiorCeiling', rL, rT - 0.02, roomBack, rR, rT + 0.02, roomFront, 0.8);
      frame.addBox(b, 'interiorWall', rL - 0.02, rB, roomBack, rL + 0.02, rT, roomFront, 0.8);
      frame.addBox(b, 'interiorWall', rR - 0.02, rB, roomBack, rR + 0.02, rT, roomFront, 0.8);
      if (isLit) {
        // Warm recessed interior ceiling pendant light strip + subtle room furniture silhouette
        const lampW = Math.min(0.42, winW * 0.36);
        frame.addBox(b, 'warmGlow', wm - lampW * 0.5, rT - 0.07, roomBack + 0.24, wm + lampW * 0.5, rT - 0.02, roomBack + 0.42, 0.5);
        frame.addBox(b, 'counterWood', rL + 0.08, rB + 0.02, roomBack + 0.04, rR - 0.08, rB + 0.46, roomBack + 0.28, 0.7);
      }

      // === STYLE-SPECIFIC & RESIDENTS' ADDITION PER-BAY DETAILS ===
      const useMixedBay =
        balcMode === 'mixed' || (balcMode === 'regional' && style === 'style-g');

      if (useMixedBay && leftEnd !== 'concave' && rightEnd !== 'concave') {
        // Chinese Urban Block / Mixed Residents' Additions: enclosed sunroom, open concrete + laundry, iron balcony, or window cage!
        const roll = hash2(baySeed, 17);
        const padSide = Math.min(0.28, (bayW - winW) * 0.38);
        const bW0 = w0 - padSide;
        const bW1 = w1 + padSide;
        const bSlabY = sy0 + 0.08;
        const bD = 0.90;
        if (roll < 0.32) {
          // 1. Glass-enclosed sunroom balcony (3-pane aluminum mullions + glazing + subtle laundry inside)
          frame.addBox(b, 'cornice', bW0, bSlabY, 0.0, bW1, bSlabY + 0.13, bD, 1.0);
          frame.addBox(b, 'upperWall', bW0, bSlabY + 0.13, bD - 0.10, bW1, bSlabY + 0.90, bD, 1.2);
          frame.addBox(b, 'upperWall', bW0, bSlabY + 0.13, 0.0, bW0 + 0.10, bSlabY + 0.90, bD - 0.10, 1.0);
          frame.addBox(b, 'upperWall', bW1 - 0.10, bSlabY + 0.13, 0.0, bW1, bSlabY + 0.90, bD - 0.10, 1.0);
          const encTop = Math.min(sy1 - 0.10, winTop + 0.16);
          frame.addBox(b, 'cornice', bW0 - 0.03, encTop, 0.0, bW1 + 0.03, encTop + 0.10, bD + 0.04, 1.0);
          const bwSpan = bW1 - bW0;
          for (const frac of [0, 0.33, 0.67, 1]) {
            const px = bW0 + bwSpan * frac;
            frame.addBox(b, 'steel', px - 0.022, bSlabY + 0.90, bD - 0.06, px + 0.022, encTop, bD - 0.01, 0.5);
          }
          frame.addBox(b, 'steel', bW0, bSlabY + 0.90, bD - 0.06, bW1, bSlabY + 0.95, bD - 0.01, 0.5);
          frame.addBox(b, 'steel', bW0, encTop - 0.05, bD - 0.06, bW1, encTop, bD - 0.01, 0.5);
          frame.addQuad(b, 'upperGlass', bW0 + 0.04, bSlabY + 0.95, bW1 - 0.04, encTop - 0.05, bD - 0.035);
          if (resDensity > 0.35 && hash2(baySeed, 23) < resDensity * 0.45) {
            addHangingLaundryLine(b, frame, bW0 + 0.18, bW1 - 0.18, encTop - 0.16, bD - 0.28, baySeed + 5);
          }
        } else if (roll < 0.64) {
          // 2. Open cantilevered concrete balcony with occasional hanging laundry & potted greenery
          frame.addBox(b, 'cornice', bW0, bSlabY, 0.0, bW1, bSlabY + 0.13, bD, 1.0);
          frame.addBox(b, 'upperWall', bW0, bSlabY + 0.13, bD - 0.11, bW1, bSlabY + 0.96, bD, 1.2);
          frame.addBox(b, 'upperWall', bW0, bSlabY + 0.13, 0.0, bW0 + 0.11, bSlabY + 0.96, bD - 0.11, 1.0);
          frame.addBox(b, 'upperWall', bW1 - 0.11, bSlabY + 0.13, 0.0, bW1, bSlabY + 0.96, bD - 0.11, 1.0);
          frame.addBox(b, 'cornice', bW0 - 0.02, bSlabY + 0.96, bD - 0.13, bW1 + 0.02, bSlabY + 1.02, bD + 0.02, 0.9);
          if (resDensity > 0.25 && hash2(baySeed, 31) < resDensity * 0.55) {
            frame.addBox(b, 'steel', bW0 + 0.12, bSlabY + 1.00, bD - 0.18, bW0 + 0.15, winTop + 0.05, bD - 0.15, 0.4);
            frame.addBox(b, 'steel', bW1 - 0.15, bSlabY + 1.00, bD - 0.18, bW1 - 0.12, winTop + 0.05, bD - 0.15, 0.4);
            addHangingLaundryLine(b, frame, bW0 + 0.14, bW1 - 0.14, winTop - 0.06, bD - 0.16, baySeed + 19);
          }
          if (resDensity > 0.20 && hash2(baySeed, 37) < resDensity * 0.85) {
            const pPt = frame.pt(wm, bSlabY + 1.02, bD - 0.07);
            b.addCylinder('planterPot', pPt[0], pPt[1], pPt[1] + 0.16, pPt[2], 0.09, 0.11, 8);
            foliage.addPottedPlant(pPt[0], pPt[1] + 0.16, pPt[2], 0.28, baySeed + 41, 'emerald');
          }
        } else if (roll < 0.80) {
          // 3. Open wrought-iron picket balcony with terracotta pots
          frame.addBox(b, 'cornice', bW0, bSlabY, 0.0, bW1, bSlabY + 0.11, bD * 0.88, 1.0);
          const railY = bSlabY + 0.94;
          const rD = bD * 0.88;
          frame.addBox(b, 'trim', bW0, railY, rD - 0.025, bW1, railY + 0.032, rD + 0.025, 0.5);
          frame.addBox(b, 'trim', bW0, railY, 0.0, bW0 + 0.03, railY + 0.032, rD, 0.5);
          frame.addBox(b, 'trim', bW1 - 0.03, railY, 0.0, bW1, railY + 0.032, rD, 0.5);
          const spCount = Math.max(6, Math.round((bW1 - bW0) / 0.16));
          for (let sp = 0; sp <= spCount; sp++) {
            const sx = bW0 + ((bW1 - bW0) * sp) / spCount;
            frame.addBox(b, 'trim', sx - 0.01, bSlabY + 0.11, rD - 0.012, sx + 0.01, railY, rD + 0.012, 0.4);
          }
          if (resDensity > 0.2) {
            const pPt = frame.pt(bW0 + 0.35, bSlabY + 0.11, rD - 0.22);
            b.addCylinder('planterPot', pPt[0], pPt[1], pPt[1] + 0.22, pPt[2], 0.11, 0.13, 8);
            foliage.addPottedPlant(pPt[0], pPt[1] + 0.22, pPt[2], 0.34, baySeed + 61, 'emerald');
          }
        } else if (resDensity > 0.15) {
          // 4. Flush window with wrought-iron security box cage + optional yellow sunblind or sill pots
          const cageD = 0.28;
          frame.addBox(b, 'iron', w0 - 0.04, winBot - 0.02, 0.0, w1 + 0.04, winBot + 0.01, cageD, 0.4);
          frame.addBox(b, 'iron', w0 - 0.04, winTop - 0.01, 0.0, w1 + 0.04, winTop + 0.02, cageD, 0.4);
          const bars = Math.max(5, Math.round(winW / 0.18));
          for (let bi = 0; bi <= bars; bi++) {
            const bx = w0 - 0.02 + ((winW + 0.04) * bi) / bars;
            frame.addBox(b, 'iron', bx - 0.008, winBot, cageD - 0.01, bx + 0.008, winTop, cageD + 0.01, 0.4);
          }
          frame.addBox(b, 'iron', w0 - 0.03, (winBot + winTop) * 0.5 - 0.01, 0.0, w1 + 0.03, (winBot + winTop) * 0.5 + 0.01, cageD, 0.4);
          if (hash2(baySeed, 83) < 0.45) {
            // Bright yellow/ochre roll-down outdoor window sunblind (signature Chinese apartment detail!)
            frame.addBox(b, 'pastryGold', w0 - 0.02, winBot + (winTop - winBot) * 0.32, cageD + 0.01, w1 + 0.02, winTop + 0.02, cageD + 0.04, 0.6);
          }
        }
      } else if (
        (style === 'style-a' && !useContinuousHaussmann && balcMode !== 'none') ||
        (balcMode === 'juliette' && style !== 'style-g')
      ) {
        // Parisian wrought-iron Juliet balcony railing + zinc flower box with greenery & red geraniums!
        const railH = winBot + 0.86;
        const railD = 0.16;
        frame.addBox(b, 'iron', w0 - 0.05, winBot + 0.04, railD - 0.016, w1 + 0.05, winBot + 0.07, railD + 0.016, 0.5);
        frame.addBox(b, 'iron', w0 - 0.07, railH - 0.022, railD - 0.022, w1 + 0.07, railH + 0.018, railD + 0.022, 0.5);
        frame.addBox(b, 'iron', w0 - 0.05, railH - 0.13, railD - 0.012, w1 + 0.05, railH - 0.108, railD + 0.012, 0.5);
        frame.addBox(b, 'iron', w0 - 0.06, railH - 0.018, 0.01, w0 - 0.035, railH + 0.014, railD, 0.5);
        frame.addBox(b, 'iron', w1 + 0.035, railH - 0.018, 0.01, w1 + 0.06, railH + 0.014, railD, 0.5);
        frame.addBox(b, 'iron', w0 - 0.06, winBot + 0.04, 0.01, w0 - 0.035, winBot + 0.068, railD, 0.5);
        frame.addBox(b, 'iron', w1 + 0.035, winBot + 0.04, 0.01, w1 + 0.06, winBot + 0.068, railD, 0.5);

        const spindles = Math.max(7, Math.round(winW / 0.14));
        for (let sp = 0; sp <= spindles; sp++) {
          const sx = w0 - 0.035 + ((winW + 0.07) * sp) / spindles;
          frame.addBox(b, 'iron', sx - 0.009, winBot + 0.07, railD - 0.009, sx + 0.009, railH - 0.02, railD + 0.009, 0.4);
        }
        const rMidY = (winBot + 0.07 + railH - 0.13) * 0.5;
        b.addOrientedCylinder('iron', frame.pt(wm - 0.15, rMidY - 0.15, railD), frame.pt(wm + 0.15, rMidY + 0.15, railD), 0.009, 0.009, 6);
        b.addOrientedCylinder('iron', frame.pt(wm + 0.15, rMidY - 0.15, railD), frame.pt(wm - 0.15, rMidY + 0.15, railD), 0.009, 0.009, 6);
        const medPt = frame.pt(wm, rMidY, railD + 0.006);
        b.addSphere('brass', medPt[0], medPt[1], medPt[2], 0.032, 10, 8);

        if (frame.dir === '+z' || frame.dir === '+x') {
          const fbW = Math.min(winW * 0.68, 0.72);
          frame.addBox(b, 'mansardZinc', wm - fbW * 0.5, winBot + 0.02, 0.02, wm + fbW * 0.5, winBot + 0.16, 0.13, 0.6);
          const fPt = frame.pt(wm, winBot + 0.15, 0.085);
          foliage.addPottedPlant(fPt[0], fPt[1], fPt[2], 0.28, 410 + i * 31 + lvlIdx * 17, 'emerald');
          for (const gOff of [-fbW * 0.28, 0, fbW * 0.28]) {
            const gp = frame.pt(wm + gOff, winBot + 0.24, 0.095);
            b.addSphere('flowerRed', gp[0], gp[1], gp[2], 0.036, 7, 6);
          }
        }
        // Classic Parisian pale stone-grey folding persiennes shutters (mix of open & half-closed!)
        if (style === 'style-a') {
          const pShutW = Math.min(0.24, (bayW - winW) * 0.34);
          if (pShutW >= 0.12) {
            const halfClosed = hash2(baySeed, 53) < 0.22;
            frame.addBox(b, 'trim', w0 - pShutW - 0.04, winBot + 0.02, 0.01, w0 - 0.04, winTop - 0.02, 0.048, 0.7);
            if (halfClosed) {
              frame.addBox(b, 'trim', wm + 0.02, winBot + 0.02, -0.05, w1 - 0.02, winTop - 0.02, 0.015, 0.7);
            } else {
              frame.addBox(b, 'trim', w1 + 0.04, winBot + 0.02, 0.01, w1 + pShutW + 0.04, winTop - 0.02, 0.048, 0.7);
            }
          }
        }
      } else if (style === 'style-c') {
        const louverW = Math.min(0.32, winW * 0.28);
        for (let lv = 0; lv < 4; lv++) {
          const lx = w1 - louverW + (lv * louverW) / 3.5;
          frame.addBox(b, 'shopfront', lx, winBot + 0.06, 0.02, lx + 0.032, winTop - 0.06, 0.072, 0.8);
        }
        frame.addBox(b, 'iron', w0 - 0.04, winBot + 0.34, 0.068, w1 + 0.04, winBot + 0.37, 0.092, 0.5);
      } else if (style === 'style-d') {
        frame.addBox(b, 'shopfront', w0 + 0.02, sy0 + 0.04, -0.06, w1 - 0.02, winBot - 0.08, 0.025, 0.8);
        for (const frac of [0.28, 0.52, 0.76]) {
          const ry = sy0 + 0.04 + (winBot - 0.12 - sy0) * frac;
          frame.addBox(b, 'brass', w0 + 0.06, ry - 0.014, 0.022, w1 - 0.06, ry + 0.014, 0.044, 0.5);
        }
        frame.addBox(b, 'cornice', w0 - 0.15, sy0, 0.005, w0 - 0.08, sy1, 0.095, 1.0);
        frame.addBox(b, 'cornice', w1 + 0.08, sy0, 0.005, w1 + 0.15, sy1, 0.095, 1.0);
      } else if (style === 'style-e') {
        frame.addBeveledBox(b, 'accentWood', w0 - 0.22, winTop + 0.01, -0.02, w1 + 0.22, winTop + 0.17, 0.12, 0.012, 0.8);
        const closedMission = hash2(baySeed, 43) < 0.28;
        const slatCnt = Math.max(5, Math.round((winTop - winBot) / 0.22));
        if (closedMission) {
          frame.addBox(b, 'shopfront', w0 + 0.02, winBot + 0.02, -0.05, wm - 0.015, winTop - 0.02, 0.025, 0.7);
          frame.addBox(b, 'shopfront', wm + 0.015, winBot + 0.02, -0.05, w1 - 0.02, winTop - 0.02, 0.025, 0.7);
          for (let sl = 1; sl < slatCnt; sl++) {
            const ly = winBot + 0.05 + ((winTop - winBot - 0.10) * sl) / slatCnt;
            frame.addBox(b, 'iron', w0 + 0.05, ly - 0.007, 0.022, w1 - 0.05, ly + 0.007, 0.035, 0.3);
          }
        } else {
          const shutW = Math.min(0.28, (bayW - winW) * 0.36);
          if (shutW >= 0.14) {
            frame.addBox(b, 'shopfront', w0 - shutW - 0.05, winBot + 0.02, 0.01, w0 - 0.05, winTop - 0.02, 0.055, 0.7);
            frame.addBox(b, 'shopfront', w1 + 0.05, winBot + 0.02, 0.01, w1 + shutW + 0.05, winTop - 0.02, 0.055, 0.7);
          }
        }
        frame.addBox(b, 'iron', w0 - 0.04, winBot + 0.04, 0.08, w1 + 0.04, winBot + 0.07, 0.11, 0.4);
        frame.addBox(b, 'iron', w0 - 0.04, winBot + 0.28, 0.08, w1 + 0.04, winBot + 0.31, 0.11, 0.4);
        for (const sx of [w0 + 0.06, wm, w1 - 0.06]) {
          frame.addBox(b, 'iron', sx - 0.01, winBot + 0.06, 0.085, sx + 0.01, winBot + 0.30, 0.105, 0.4);
        }
        if (frame.dir === '+z' && !closedMission) {
          frame.addBox(b, 'planterPot', wm - 0.24, winBot + 0.02, 0.015, wm + 0.24, winBot + 0.16, 0.12, 0.6);
          for (const dx of [-0.14, 0, 0.14]) {
            const gp = frame.pt(wm + dx, winBot + 0.21, 0.075);
            b.addSphere('flowerRed', gp[0], gp[1], gp[2], 0.042, 7, 6);
          }
        }
      } else if (style === 'style-f') {
        frame.addBeveledBox(b, 'cornice', w0 - 0.18, winTop + 0.02, 0.0, w1 + 0.18, winTop + 0.13, 0.38, 0.015, 1.0);
        frame.addBox(b, 'cornice', w0 - 0.18, winTop - 0.14, 0.0, w0 - 0.10, winTop + 0.04, 0.26, 0.7);
        frame.addBox(b, 'cornice', w1 + 0.10, winTop - 0.14, 0.0, w1 + 0.18, winTop + 0.04, 0.26, 0.7);
        const closedMonsoon = hash2(baySeed, 47) < 0.32;
        if (closedMonsoon) {
          frame.addBox(b, 'shopfront', w0 + 0.02, winBot + 0.04, -0.04, wm - 0.015, winTop - 0.04, 0.03, 0.7);
          frame.addBox(b, 'shopfront', wm + 0.015, winBot + 0.04, -0.04, w1 - 0.02, winTop - 0.04, 0.03, 0.7);
        } else {
          const louvW = Math.min(0.24, winW * 0.22);
          frame.addBox(b, 'shopfront', w0 + 0.02, winBot + 0.04, 0.01, w0 + 0.02 + louvW, winTop - 0.04, 0.055, 0.7);
          frame.addBox(b, 'shopfront', w1 - 0.02 - louvW, winBot + 0.04, 0.01, w1 - 0.02, winTop - 0.04, 0.055, 0.7);
        }
      } else if (style === 'style-h') {
        // Italian / Rome Trastevere: carved travertine window surround & hood, mix of open & closed louvered shutters, flowerboxes!
        // Moulded travertine side jambs + projecting classical cornice hood with console brackets
        frame.addBox(b, 'cornice', w0 - 0.10, winBot - 0.04, 0.0, w0 - 0.02, winTop + 0.04, 0.055, 0.8);
        frame.addBox(b, 'cornice', w1 + 0.02, winBot - 0.04, 0.0, w1 + 0.10, winTop + 0.04, 0.055, 0.8);
        frame.addBeveledBox(b, 'cornice', w0 - 0.14, winBot - 0.13, -0.02, w1 + 0.14, winBot, 0.14, 0.014, 0.8);
        frame.addBeveledBox(b, 'cornice', w0 - 0.18, winTop + 0.02, -0.02, w1 + 0.18, winTop + 0.14, 0.11, 0.012, 0.8);
        frame.addBeveledBox(b, 'cornice', w0 - 0.24, winTop + 0.14, -0.02, w1 + 0.24, winTop + 0.24, 0.22, 0.015, 0.9);
        frame.addBox(b, 'cornice', w0 - 0.15, winTop - 0.08, 0.01, w0 - 0.06, winTop + 0.14, 0.14, 0.6);
        frame.addBox(b, 'cornice', w1 + 0.06, winTop - 0.08, 0.01, w1 + 0.15, winTop + 0.14, 0.14, 0.6);

        const isClosedShutter = hash2(baySeed, 47) < 0.36;
        const slatCount = Math.max(6, Math.round((winTop - winBot) / 0.18));
        if (isClosedShutter) {
          // Closed double louvered Roman shutters covering the window opening (iconic Trastevere afternoon look!)
          frame.addBox(b, 'shopfront', w0 + 0.02, winBot + 0.02, -0.06, wm - 0.015, winTop - 0.02, 0.025, 0.7);
          frame.addBox(b, 'shopfront', wm + 0.015, winBot + 0.02, -0.06, w1 - 0.02, winTop - 0.02, 0.025, 0.7);
          for (let sl = 1; sl < slatCount; sl++) {
            const ly = winBot + 0.04 + ((winTop - winBot - 0.08) * sl) / slatCount;
            frame.addBox(b, 'iron', w0 + 0.05, ly - 0.008, 0.022, wm - 0.04, ly + 0.008, 0.036, 0.3);
            frame.addBox(b, 'iron', wm + 0.04, ly - 0.008, 0.022, w1 - 0.05, ly + 0.008, 0.036, 0.3);
          }
        } else {
          // Folded-open louvered shutters flanking the window
          const shutW = Math.min(0.34, (bayW - winW) * 0.40);
          if (shutW >= 0.14) {
            frame.addBox(b, 'shopfront', w0 - shutW - 0.08, winBot + 0.02, 0.015, w0 - 0.08, winTop - 0.02, 0.068, 0.7);
            frame.addBox(b, 'shopfront', w1 + 0.08, winBot + 0.02, 0.015, w1 + shutW + 0.08, winTop - 0.02, 0.068, 0.7);
            for (let sl = 1; sl < slatCount; sl += 2) {
              const ly = winBot + 0.05 + ((winTop - winBot - 0.10) * sl) / slatCount;
              frame.addBox(b, 'iron', w0 - shutW - 0.05, ly - 0.007, 0.065, w0 - 0.11, ly + 0.007, 0.078, 0.3);
              frame.addBox(b, 'iron', w1 + 0.11, ly - 0.007, 0.065, w1 + shutW + 0.05, ly + 0.007, 0.078, 0.3);
            }
          }
        }

        if (lvlIdx === 0 && balcMode !== 'none' && !isClosedShutter) {
          const railH = winBot + 0.68;
          const railD = 0.18;
          frame.addBox(b, 'iron', w0 - 0.05, railH - 0.02, railD - 0.018, w1 + 0.05, railH + 0.018, railD + 0.018, 0.5);
          frame.addBox(b, 'iron', w0 - 0.05, winBot + 0.04, railD - 0.014, w1 + 0.05, winBot + 0.07, railD + 0.014, 0.5);
          const spCnt = Math.max(6, Math.round(winW / 0.15));
          for (let sp = 0; sp <= spCnt; sp++) {
            const sx = w0 - 0.03 + ((winW + 0.06) * sp) / spCnt;
            frame.addBox(b, 'iron', sx - 0.008, winBot + 0.06, railD - 0.008, sx + 0.008, railH - 0.02, railD + 0.008, 0.4);
          }
        }
        if (frame.dir === '+z' && !isClosedShutter && hash2(baySeed, 59) < 0.78) {
          frame.addBox(b, 'planterPot', wm - 0.30, winBot + 0.02, 0.015, wm + 0.30, winBot + 0.17, 0.14, 0.6);
          const fPt = frame.pt(wm, winBot + 0.16, 0.09);
          foliage.addPottedPlant(fPt[0], fPt[1], fPt[2], 0.28, baySeed + 71, 'olive');
          for (const dx of [-0.18, 0, 0.18]) {
            const gp = frame.pt(wm + dx, winBot + 0.24, 0.105);
            b.addSphere(hash2(baySeed, 91) > 0.45 ? 'rose' : 'flowerRed', gp[0], gp[1], gp[2], 0.042, 7, 6);
          }
        }
      } else if (style === 'style-b') {
        // SoHo Brick: exposed black steel lintel beam + subtle iron window sill grille
        frame.addBox(b, 'iron', w0 - 0.12, winTop + 0.015, 0.005, w1 + 0.12, winTop + 0.135, 0.065, 0.8);
        frame.addBox(b, 'iron', w0 - 0.04, winBot + 0.24, 0.075, w1 + 0.04, winBot + 0.275, 0.105, 0.5);
        frame.addBox(b, 'iron', w0 - 0.04, winBot + 0.02, 0.075, w0 - 0.01, winBot + 0.27, 0.10, 0.5);
        frame.addBox(b, 'iron', w1 + 0.01, winBot + 0.02, 0.075, w1 + 0.04, winBot + 0.27, 0.10, 0.5);
      }

      // === REGIONAL PER-BAY 3D RELIEF & LIVED-IN VARIETY (breaks up uniform facades across ALL styles!) ===
      const reliefRoll = hash2(baySeed, 131);
      if (style === 'style-a' && frame.dir === '+z') {
        // Paris: retractable upper-floor window canopies (stores bannes) + occasional painted louvered shutters
        if (reliefRoll < 0.26) {
          const awD = 0.56;
          frame.addBox(b, 'awning', w0 - 0.04, winTop - 0.16, 0.02, w1 + 0.04, winTop + 0.06, awD, 0.9);
          frame.addBox(b, 'iron', w0 - 0.04, winTop - 0.26, 0.01, w0 - 0.01, winTop - 0.14, awD * 0.85, 0.4);
          frame.addBox(b, 'iron', w1 + 0.01, winTop - 0.26, 0.01, w1 + 0.04, winTop - 0.14, awD * 0.85, 0.4);
        } else if (reliefRoll < 0.62) {
          const shutW = Math.min(0.32, (bayW - winW) * 0.38);
          if (shutW >= 0.14) {
            const shutMat: ShopMatKey = hash2(baySeed, 137) < 0.5 ? 'trim' : 'mint';
            frame.addBox(b, shutMat, w0 - shutW - 0.04, winBot + 0.02, 0.015, w0 - 0.04, winTop - 0.02, 0.062, 0.7);
            frame.addBox(b, shutMat, w1 + 0.04, winBot + 0.02, 0.015, w1 + shutW + 0.04, winTop - 0.02, 0.062, 0.7);
          }
        }
      } else if (style === 'style-h' && frame.dir === '+z') {
        // Rome Trastevere: sunny upper canvas window awnings + iconic hanging courtyard/street laundry
        if (reliefRoll < 0.24) {
          const awD = 0.58;
          frame.addBox(b, 'pastryGold', w0 - 0.04, winTop - 0.18, 0.02, w1 + 0.04, winTop + 0.04, awD, 0.9);
          frame.addBox(b, 'iron', w0 - 0.04, winTop - 0.28, 0.01, w0 - 0.01, winTop - 0.16, awD * 0.85, 0.4);
          frame.addBox(b, 'iron', w1 + 0.01, winTop - 0.28, 0.01, w1 + 0.04, winTop - 0.16, awD * 0.85, 0.4);
        } else if (reliefRoll < 0.44 && resDensity > 0.2) {
          addHangingLaundryLine(b, frame, w0 + 0.06, w1 - 0.06, winBot + 0.58, 0.22, baySeed + 149);
        }
      } else if ((style === 'style-b' || style === 'style-d') && frame.dir === '+z') {
        // NYC SoHo & Midtown: window-mounted AC boxes, upper fabric canopies, or projecting bay-window oriels
        if (reliefRoll < 0.28 && resDensity > 0.15) {
          // Window-sill mounted AC box sitting right in the lower sash
          const acW = Math.min(0.56, winW * 0.44);
          const acX = w1 - acW * 0.5 - 0.08;
          frame.addBox(b, 'trim', acX - acW * 0.5, winBot + 0.02, -0.04, acX + acW * 0.5, winBot + 0.38, 0.34, 0.7);
          frame.addBox(b, 'iron', acX - acW * 0.38, winBot + 0.07, 0.33, acX + acW * 0.38, winBot + 0.33, 0.36, 0.5);
        } else if (reliefRoll < 0.52) {
          // Classic NYC upper-floor fabric window canopy
          const awD = 0.50;
          frame.addBox(b, 'awning', w0 - 0.04, winTop - 0.16, 0.02, w1 + 0.04, winTop + 0.04, awD, 0.9);
          frame.addBox(b, 'iron', w0 - 0.04, winTop - 0.24, 0.01, w0 - 0.01, winTop - 0.14, awD * 0.85, 0.4);
          frame.addBox(b, 'iron', w1 + 0.01, winTop - 0.24, 0.01, w1 + 0.04, winTop - 0.14, awD * 0.85, 0.4);
        } else if (reliefRoll < 0.68 && !hasFireEscapeFacade && leftEnd !== 'concave' && rightEnd !== 'concave') {
          // Projecting 3D stone/cast-iron bay-window oriel (0.50m deep relief!)
          const orD = 0.50;
          frame.addBeveledBox(b, 'cornice', w0 - 0.10, winBot - 0.12, 0.0, w1 + 0.10, winBot + 0.02, orD + 0.04, 0.014, 0.9);
          frame.addBeveledBox(b, 'cornice', w0 - 0.12, winTop, 0.0, w1 + 0.12, winTop + 0.16, orD + 0.06, 0.014, 0.9);
          frame.addBox(b, 'upperWall', w0 - 0.08, winBot + 0.02, 0.0, w0 + 0.06, winTop, orD, 1.0);
          frame.addBox(b, 'upperWall', w1 - 0.06, winBot + 0.02, 0.0, w1 + 0.08, winTop, orD, 1.0);
          frame.addBox(b, 'iron', wm - 0.025, winBot + 0.02, orD - 0.04, wm + 0.025, winTop, orD + 0.01, 0.5);
          frame.addQuad(b, 'upperGlass', w0 + 0.06, winBot + 0.04, w1 - 0.06, winTop - 0.02, orD - 0.02);
        } else if (reliefRoll < 0.84 && resDensity > 0.2) {
          // Window sill terracotta plant pot
          const pPt = frame.pt(wm, winBot + 0.03, 0.09);
          b.addCylinder('planterPot', pPt[0], pPt[1], pPt[1] + 0.18, pPt[2], 0.08, 0.10, 7);
          foliage.addPottedPlant(pPt[0], pPt[1] + 0.18, pPt[2], 0.26, baySeed + 163, 'emerald');
        }
      } else if (style === 'style-i' && frame.dir === '+z') {
        // Cyberpunk Neo-Metro: dark steel structural exoskeleton fins, cantilevered tech hoods, industrial ducts & glowing billboards!
        // Heavy vertical steel exoskeleton flange on bay piers
        frame.addBox(b, 'iron', w0 - 0.16, winBot - 0.25, 0.0, w0 - 0.04, winTop + 0.35, 0.24, 0.8);
        frame.addBox(b, 'iron', w1 + 0.04, winBot - 0.25, 0.0, w1 + 0.16, winTop + 0.35, 0.24, 0.8);
        if (reliefRoll < 0.34) {
          // Cantilevered dark-steel tech sun-hood with recessed glowing LED accent bar
          const hd = 0.56;
          frame.addBox(b, 'iron', w0 - 0.10, winTop + 0.02, 0.0, w1 + 0.10, winTop + 0.14, hd, 0.9);
          frame.addBox(b, 'warmGlow', w0 - 0.04, winTop + 0.04, hd - 0.03, w1 + 0.04, winTop + 0.11, hd + 0.02, 0.6);
          frame.addBox(b, 'steel', w0 - 0.08, winTop - 0.18, 0.0, w0 - 0.02, winTop + 0.02, hd * 0.72, 0.5);
          frame.addBox(b, 'steel', w1 + 0.02, winTop - 0.18, 0.0, w1 + 0.08, winTop + 0.02, hd * 0.72, 0.5);
        } else if (reliefRoll < 0.62) {
          // Glowing cyberpunk vertical wall billboard (VULP / ZAZ! YUZU / NISHI / ECHO)
          const bMat: ShopMatKey = baySeed % 2 === 0 ? 'projSignA' : 'projSignB';
          const bw = Math.min(1.35, winW * 0.88);
          frame.addBox(b, 'iron', wm - bw * 0.5 - 0.06, winBot - 0.10, 0.04, wm + bw * 0.5 + 0.06, winTop + 0.18, 0.22, 0.8);
          frame.addQuad(b, bMat, wm - bw * 0.5, winBot - 0.04, wm + bw * 0.5, winTop + 0.12, 0.235, true);
        } else {
          // Industrial external condenser unit + steel cable conduit pipe
          const acW = Math.min(0.62, winW * 0.48);
          frame.addBox(b, 'steel', w0 + 0.06, winBot - 0.06, 0.0, w0 + 0.06 + acW, winBot + 0.36, 0.36, 0.7);
          frame.addBox(b, 'iron', w0 + 0.12, winBot, 0.35, w0 + acW, winBot + 0.30, 0.38, 0.5);
          const p0 = frame.pt(w1 + 0.10, winBot - 0.3, 0.22);
          const p1 = frame.pt(w1 + 0.10, winTop + 0.4, 0.22);
          b.addOrientedCylinder('steel', p0, p1, 0.055, 0.055, 6);
        }
      } else if (style === 'style-f' && frame.dir === '+z') {
        // Mumbai: cantilevered monsoon chajja rain hoods + roll-down ochre/mint bamboo chick sunblinds + laundry!
        if (reliefRoll < 0.62) {
          const chD = 0.56;
          frame.addBeveledBox(b, 'cornice', w0 - 0.14, winTop + 0.02, 0.0, w1 + 0.14, winTop + 0.14, chD, 0.016, 0.9);
          frame.addBox(b, 'cornice', w0 - 0.12, winTop - 0.16, 0.0, w0 - 0.04, winTop + 0.02, chD * 0.65, 0.7);
          frame.addBox(b, 'cornice', w1 + 0.04, winTop - 0.16, 0.0, w1 + 0.12, winTop + 0.02, chD * 0.65, 0.7);
          if (hash2(baySeed, 173) < 0.55) {
            // Half-lowered woven bamboo/ochre/mint chick sunblind under chajja
            const blindMat: ShopMatKey = hash2(baySeed, 179) < 0.55 ? 'pastryGold' : 'mint';
            const dropH = (winTop - winBot) * (0.38 + hash2(baySeed, 181) * 0.24);
            frame.addBox(b, blindMat, w0 - 0.04, winTop - dropH, chD - 0.08, w1 + 0.04, winTop + 0.02, chD - 0.03, 0.7);
          }
        }
        if (hash2(baySeed, 191) < 0.28 && resDensity > 0.2) {
          addHangingLaundryLine(b, frame, w0 + 0.08, w1 - 0.08, winBot + 0.65, 0.56, baySeed + 193);
        }
      } else if (style === 'style-e' && frame.dir === '+z') {
        // California: Spanish Mission timber/fabric window awnings, louvered shutters & wrought-iron pot-shelves!
        if (reliefRoll < 0.36) {
          const awD = 0.58;
          frame.addBox(b, 'awning', w0 - 0.06, winTop - 0.16, 0.02, w1 + 0.06, winTop + 0.06, awD, 0.9);
          frame.addBox(b, 'iron', w0 - 0.05, winTop - 0.28, 0.01, w0 - 0.02, winTop - 0.14, awD * 0.85, 0.4);
          frame.addBox(b, 'iron', w1 + 0.02, winTop - 0.28, 0.01, w1 + 0.05, winTop - 0.14, awD * 0.85, 0.4);
        } else if (reliefRoll < 0.72) {
          const shutW = Math.min(0.32, (bayW - winW) * 0.38);
          if (shutW >= 0.14) {
            const shutMat: ShopMatKey = hash2(baySeed, 197) < 0.6 ? 'accentWood' : 'denim';
            frame.addBox(b, shutMat, w0 - shutW - 0.04, winBot + 0.02, 0.015, w0 - 0.04, winTop - 0.02, 0.065, 0.7);
            frame.addBox(b, shutMat, w1 + 0.04, winBot + 0.02, 0.015, w1 + shutW + 0.04, winTop - 0.02, 0.065, 0.7);
          }
        }
        if (hash2(baySeed, 211) < 0.48) {
          // Wrought-iron terracotta pot shelf with bright bougainvillea blooms
          frame.addBox(b, 'iron', w0 - 0.04, winBot - 0.04, 0.02, w1 + 0.04, winBot + 0.01, 0.24, 0.5);
          for (const ox of [-0.24, 0.24]) {
            const pPt = frame.pt(wm + ox, winBot + 0.01, 0.13);
            b.addCylinder('planterPot', pPt[0], pPt[1], pPt[1] + 0.18, pPt[2], 0.08, 0.10, 7);
            foliage.addPottedPlant(pPt[0], pPt[1] + 0.18, pPt[2], 0.25, baySeed + 223 + Math.round(ox * 10), 'olive');
            b.addSphere(ox < 0 ? 'rose' : 'flowerRed', pPt[0], pPt[1] + 0.26, pPt[2] + 0.04, 0.05, 6, 6);
          }
        }
      }

      // === SEED-SCATTERED WALL-MOUNTED SPLIT AC CONDENSER UNITS (Residents' Additions!) ===
      const allowAC =
        resDensity > 0.05 &&
        (style === 'style-g' || style === 'style-b' || style === 'style-c' || style === 'style-f' || style === 'style-d');
      if (allowAC) {
        const acChance =
          style === 'style-g' ? 0.52 * resDensity : style === 'style-b' || style === 'style-f' || style === 'style-c' ? 0.34 * resDensity : 0.22 * resDensity;
        if (hash2(baySeed, 97) < acChance) {
          // Place neatly on pier beside window if wide enough, else below sill
          const pierGap = bayW - winW;
          if (pierGap >= 0.68 && i < bayCount - 1) {
            addACCondenserUnit(b, frame, w1 + pierGap * 0.5, winBot + 0.12);
          } else if (winBot - sy0 >= 0.56) {
            addACCondenserUnit(b, frame, w1 - 0.28, sy0 + 0.14);
          }
        }
      }
    }

    // === CONTINUOUS FULL-WIDTH HAUSSMANN CORBELED WROUGHT-IRON BALCONY (Screenshot 3!) ===
    if (useContinuousHaussmann) {
      const bD = 0.62;
      const bY = sy0 + 0.04;
      const railH = bY + 0.96;
      const bA = !frame.isXAxisWall && leftEnd === 'convex' ? -bD : sMin + 0.02;
      const bB = !frame.isXAxisWall && rightEnd === 'convex' ? W + bD : sMax - 0.02;
      // Molded cantilevered limestone balcony deck slab
      frame.addBeveledBox(b, 'cornice', bA, bY, -0.02, bB, bY + 0.14, bD, 0.016, 1.1);
      // Carved stone console corbel brackets underneath deck aligned to wall piers
      const corbCount = Math.max(3, bayCount + 1);
      for (let ci = 0; ci < corbCount; ci++) {
        const cx = sMin + marginL * 0.5 + ((usableW - marginL) * ci) / Math.max(1, corbCount - 1);
        frame.addBox(b, 'cornice', cx - 0.08, bY - 0.28, 0.0, cx + 0.08, bY, bD * 0.72, 0.8);
        frame.addBox(b, 'cornice', cx - 0.06, bY - 0.38, 0.0, cx + 0.06, bY - 0.26, bD * 0.42, 0.8);
      }
      // Continuous ornate wrought-iron balustrade (top & bottom rails + frieze rail + dense spindles + X-filigree)
      frame.addBox(b, 'iron', bA, bY + 0.14, bD - 0.025, bB, bY + 0.18, bD + 0.025, 0.5);
      frame.addBox(b, 'iron', bA, railH - 0.03, bD - 0.028, bB, railH + 0.02, bD + 0.028, 0.5);
      frame.addBox(b, 'iron', bA, railH - 0.15, bD - 0.015, bB, railH - 0.125, bD + 0.015, 0.5);
      if (leftEnd !== 'convex') frame.addBox(b, 'iron', bA, railH - 0.025, 0.0, bA + 0.03, railH + 0.02, bD, 0.5);
      if (rightEnd !== 'convex') frame.addBox(b, 'iron', bB - 0.03, railH - 0.025, 0.0, bB, railH + 0.02, bD, 0.5);
      const spN = Math.max(12, Math.round((bB - bA) / 0.14));
      for (let sp = 0; sp <= spN; sp++) {
        const sx = bA + ((bB - bA) * sp) / spN;
        frame.addBox(b, 'iron', sx - 0.009, bY + 0.17, bD - 0.01, sx + 0.009, railH - 0.02, bD + 0.01, 0.4);
      }
      // Alternating gilded medallions + lived-in balcony planters & privacy dividers along continuous balustrade
      for (let i = 0; i < bayCount; i++) {
        const wm = sMin + marginL + (i + 0.5) * bayW;
        const mPt = frame.pt(wm, (bY + 0.18 + railH - 0.15) * 0.5, bD + 0.008);
        b.addSphere('brass', mPt[0], mPt[1], mPt[2], 0.036, 10, 8);
        // Subtle wrought-iron / frosted privacy divider screen between apartment units on multi-bay towers
        if (bayCount >= 4 && i > 0 && i % 2 === 0 && style !== 'style-a') {
          const divS = sMin + marginL + i * bayW;
          frame.addBox(b, 'steel', divS - 0.022, bY + 0.14, 0.02, divS + 0.022, bY + 1.85, bD - 0.04, 0.6);
        }
        const bSeed = (spec?.seed ?? 41) + lvlIdx * 79 + i * 31;
        const bRoll = hash2(bSeed, 47);
        if (resDensity > 0.2 && bRoll < 0.28) {
          const pPt = frame.pt(wm - bayW * 0.22, bY + 0.14, bD - 0.24);
          b.addCylinder('planterPot', pPt[0], pPt[1], pPt[1] + 0.22, pPt[2], 0.10, 0.13, 8);
          foliage.addPottedPlant(pPt[0], pPt[1] + 0.21, pPt[2], 0.30, bSeed + 13, style === 'style-a' || style === 'style-h' ? 'olive' : 'emerald');
        }
      }
    }

    // === MULTI-STORY ZIGZAG NYC IRON FIRE ESCAPE WITH TREADS & DROP LADDER (Screenshot 2!) ===
    if (hasFireEscapeFacade && leftEnd !== 'concave' && rightEnd !== 'concave') {
      // Span 2 adjacent bays on wide facades (like Screenshot 2!), or full span on compact 2-bay facades
      let fe0 = sMin + marginL + 0.10;
      let fe1 = sMax - marginR - 0.10;
      if (bayCount >= 4) {
        const startBay = fePreferRight ? bayCount - 2 : 0;
        fe0 = sMin + marginL + startBay * bayW + 0.08;
        fe1 = sMin + marginL + (startBay + 2) * bayW - 0.08;
      }
      const feD = 0.72;
      const feY = sy0 + 0.14;
      const feH = 0.90;
      // Perforated iron balcony deck frame + angled wall support struts
      frame.addBox(b, 'iron', fe0, feY, 0.02, fe1, feY + 0.05, feD, 0.6);
      for (const bx of [fe0 + 0.14, (fe0 + fe1) * 0.5, fe1 - 0.14]) {
        b.addOrientedCylinder('iron', frame.pt(bx, feY - 0.42, 0.02), frame.pt(bx, feY, feD - 0.04), 0.02, 0.02, 6);
      }
      // Top & mid perimeter railing + vertical corner posts + dense iron pickets
      frame.addBox(b, 'iron', fe0, feY + feH, feD - 0.022, fe1, feY + feH + 0.032, feD + 0.022, 0.5);
      frame.addBox(b, 'iron', fe0, feY + feH, 0.02, fe0 + 0.03, feY + feH + 0.032, feD, 0.5);
      frame.addBox(b, 'iron', fe1 - 0.03, feY + feH, 0.02, fe1, feY + feH + 0.032, feD, 0.5);
      const pickets = Math.max(8, Math.round((fe1 - fe0) / 0.20));
      for (let pk = 0; pk <= pickets; pk++) {
        const px = fe0 + ((fe1 - fe0) * pk) / pickets;
        frame.addBox(b, 'iron', px - 0.01, feY + 0.04, feD - 0.01, px + 0.01, feY + feH, feD + 0.01, 0.4);
      }
      // Alternating ZIGZAG diagonal iron stair flights with real individual steps connecting floors!
      if (!isTopStory) {
        const flip = lvlIdx % 2 === 1;
        const sStart = flip ? fe1 - 0.34 : fe0 + 0.34;
        const sEnd = flip ? fe0 + 0.34 : fe1 - 0.34;
        const yBotS = feY + 0.06;
        const yTopS = sy1 + 0.14;
        const zOut = feD - 0.14;
        const zIn = feD - 0.46;
        b.addOrientedCylinder('iron', frame.pt(sStart, yBotS, zOut), frame.pt(sEnd, yTopS, zOut), 0.024, 0.024, 6);
        b.addOrientedCylinder('iron', frame.pt(sStart, yBotS, zIn), frame.pt(sEnd, yTopS, zIn), 0.024, 0.024, 6);
        // Handrail parallel to outer stringer
        b.addOrientedCylinder('iron', frame.pt(sStart, yBotS + 0.72, zOut), frame.pt(sEnd, yTopS + 0.72, zOut), 0.015, 0.015, 6);
        // Real horizontal iron stair treads
        const steps = 9;
        for (let st = 1; st < steps; st++) {
          const t = st / steps;
          const sx = sStart + (sEnd - sStart) * t;
          const sy = yBotS + (yTopS - yBotS) * t;
          frame.addBox(b, 'iron', sx - 0.09, sy - 0.014, zIn, sx + 0.09, sy + 0.014, zOut, 0.4);
        }
      }
      // Lowest landing vertical counterweighted drop-ladder descending toward ground floor!
      if (lvlIdx === 0) {
        const lx = fePreferRight ? fe0 + 0.42 : fe1 - 0.42;
        const lTop = feY + 0.92;
        const lBot = Math.max(1.4, feY - 2.1);
        frame.addBox(b, 'iron', lx - 0.18, lBot, feD + 0.02, lx - 0.15, lTop, feD + 0.05, 0.4);
        frame.addBox(b, 'iron', lx + 0.15, lBot, feD + 0.02, lx + 0.18, lTop, feD + 0.05, 0.4);
        for (let ry = lBot + 0.18; ry < lTop - 0.1; ry += 0.30) {
          frame.addBox(b, 'iron', lx - 0.16, ry, feD + 0.025, lx + 0.16, ry + 0.022, feD + 0.048, 0.4);
        }
      }
    }

    // Iconic South Mumbai Art Deco cantilevered Colaba verandah balcony with triple white speed-bands!
    if (style === 'style-f' && balcMode !== 'none' && frame.dir === '+z' && usableW >= 3.2 && leftEnd !== 'concave' && rightEnd !== 'concave') {
      const vb0 = sMin + Math.max(0.28, marginL * 0.65);
      const vb1 = sMax - Math.max(0.28, marginR * 0.65);
      const vbD = 0.72;
      const vbY = sy0 + 0.04;
      const paraTop = vbY + 0.82;
      frame.addBeveledBox(b, 'cornice', vb0, vbY, 0.0, vb1, vbY + 0.13, vbD, 0.014, 1.0);
      frame.addBox(b, 'upperWall', vb0, vbY + 0.13, vbD - 0.11, vb1, paraTop, vbD, 1.4);
      frame.addBox(b, 'upperWall', vb0, vbY + 0.13, 0.0, vb0 + 0.11, paraTop, vbD - 0.11, 1.2);
      frame.addBox(b, 'upperWall', vb1 - 0.11, vbY + 0.13, 0.0, vb1, paraTop, vbD - 0.11, 1.2);
      for (const bandY of [vbY + 0.30, vbY + 0.48, vbY + 0.66]) {
        frame.addBox(b, 'cornice', vb0 - 0.01, bandY, vbD, vb1 + 0.01, bandY + 0.048, vbD + 0.036, 0.8);
      }
      frame.addBeveledBox(b, 'cornice', vb0 - 0.02, paraTop, vbD - 0.13, vb1 + 0.02, paraTop + 0.06, vbD + 0.03, 0.012, 1.0);
      frame.addBox(b, 'iron', vb0 + 0.04, paraTop + 0.24, vbD - 0.06, vb1 - 0.04, paraTop + 0.275, vbD - 0.02, 0.5);
      const posts = Math.max(4, Math.round((vb1 - vb0) / 0.85));
      for (let pi = 0; pi <= posts; pi++) {
        const px = vb0 + 0.06 + ((vb1 - vb0 - 0.12) * pi) / posts;
        frame.addBox(b, 'iron', px - 0.014, paraTop + 0.05, vbD - 0.055, px + 0.014, paraTop + 0.26, vbD - 0.025, 0.4);
      }
    }

    // === MID-FACADE PROJECTING CANTILEVER SIGNS & WALL-MOUNTED MUNICIPAL STREET PLAQUES ===
    if (frame.dir === '+z' && usableW >= 3.0 && spec?.signage !== false) {
      const pierL = sMin + Math.max(0.24, marginL * 0.48);
      const pierR = sMax - Math.max(0.24, marginR * 0.48);
      const signSeed = (spec?.seed ?? 31) + lvlIdx * 29 + Math.round(frame.plane * 17 + W * 11);
      const signRoll = hash2(signSeed, 19);
      const tileA = Math.floor(hash2(signSeed, 41) * 4);
      const tileB = Math.floor(hash2(signSeed + 7, 53) * 4);

      if (style === 'style-g') {
        // Hong Kong / Chinese urban streetscape: layered projecting lightboxes jutting out from 2nd–4th floors!
        if (lvlIdx === 0) {
          addProjectingMidSign(b, frame, pierL, sy0 + 0.45, 2.05, 0.86, 'projSignA', tileA);
          if (usableW >= 5.0) {
            addProjectingMidSign(b, frame, pierR, sy0 + 0.92, 1.38, 0.72, 'projSignB', tileB);
          }
        } else if (lvlIdx === 1 && signRoll < 0.78) {
          const sPick = signRoll < 0.42 ? pierR : pierL;
          addProjectingMidSign(b, frame, sPick, sy0 + 0.55, 1.72, 0.78, signRoll < 0.42 ? 'projSignA' : 'projSignB', (tileA + 1) % 4);
        } else if (lvlIdx === 2 && signRoll < 0.45 && usableW >= 4.8) {
          addProjectingMidSign(b, frame, pierL, sy0 + 0.62, 1.45, 0.70, 'projSignB', (tileB + 2) % 4);
        }
      } else if (style === 'style-c') {
        // Tokyo: crisp double-sided projecting izakaya & coffee lightboxes on 2nd–3rd floors
        if (lvlIdx === 0) {
          addProjectingMidSign(b, frame, pierR, sy0 + 0.58, 1.32, 0.66, signRoll < 0.5 ? 'projSignA' : 'projSignB', tileA);
        } else if (lvlIdx === 1 && signRoll < 0.55) {
          addProjectingMidSign(b, frame, pierL, sy0 + 0.62, 1.18, 0.60, signRoll < 0.5 ? 'projSignB' : 'projSignA', tileB);
        }
      } else if (style === 'style-b' || style === 'style-d') {
        // NYC SoHo / Midtown: projecting vintage neon/deli sign on the side opposite any fire escape
        if (lvlIdx === 0) {
          const sPick = hasFireEscapeFacade ? (fePreferRight ? pierL : pierR) : signRoll < 0.5 ? pierL : pierR;
          addProjectingMidSign(b, frame, sPick, sy0 + 0.52, 1.34, 0.66, signRoll < 0.55 ? 'projSignA' : 'projSignB', tileA);
        }
      } else if (lvlIdx === 0) {
        // Paris (PHARMACIE/TABAC), Italy (TRATTORIA/TABACCHI), California, Mumbai: classic projecting enamel sign
        const sPick = signRoll < 0.5 ? pierR : pierL;
        addProjectingMidSign(b, frame, sPick, sy0 + 0.48, 1.12, 0.56, signRoll < 0.55 ? 'projSignA' : 'projSignB', tileA);
      }

      // Authentic wall-mounted municipal street-name plaques on convex building corners (Paris, Rome, HK, Mumbai)
      if (lvlIdx === 0 && (style === 'style-a' || style === 'style-h' || style === 'style-g' || style === 'style-f')) {
        if (leftEnd === 'convex') {
          addCornerStreetSign(b, frame, sy0 + 0.14, 'left', style);
        } else if (rightEnd === 'convex') {
          addCornerStreetSign(b, frame, sy0 + 0.14, 'right', style);
        }
      }

      // Regional signature wall-mounted corner street lanterns & climbing flora (Paris, Rome, CA, Mumbai, Tokyo, SoHo)
      if (lvlIdx === 0 && (leftEnd === 'convex' || rightEnd === 'convex')) {
        const lS = leftEnd === 'convex' ? pierL : pierR;
        const lY = sy0 + sh * 0.72;
        if (style === 'style-h' || style === 'style-a' || style === 'style-e') {
          // Scrolled wrought-iron corner wall lantern (Roman Trastevere, Parisian lanterne murale, California Mission)
          frame.addBox(b, 'iron', lS - 0.04, lY - 0.24, 0.0, lS + 0.04, lY + 0.14, 0.04, 0.4);
          frame.addBox(b, 'iron', lS - 0.022, lY + 0.04, 0.02, lS + 0.022, lY + 0.085, 0.82, 0.4);
          b.addOrientedCylinder('iron', frame.pt(lS, lY - 0.20, 0.04), frame.pt(lS, lY + 0.06, 0.58), 0.018, 0.018, 6);
          const lp = frame.pt(lS, lY + 0.12, 0.78);
          b.addCylinder('iron', lp[0], lp[1] - 0.04, lp[1] + 0.02, lp[2], 0.09, 0.12, 6);
          b.addCylinder('lampGlobe', lp[0], lp[1] + 0.02, lp[1] + 0.34, lp[2], 0.11, 0.17, 6);
          b.addCylinder('iron', lp[0], lp[1] + 0.34, lp[1] + 0.48, lp[2], 0.21, 0.04, 6);
        } else if (style === 'style-c') {
          // Tokyo vertical cedar-and-washi architectural wall sconce
          frame.addBeveledBox(b, 'accentWood', lS - 0.09, lY - 0.24, 0.0, lS + 0.09, lY + 0.24, 0.14, 0.012, 0.6);
          frame.addBox(b, 'lampGlobe', lS - 0.06, lY - 0.18, 0.08, lS + 0.06, lY + 0.18, 0.155, 0.4);
        } else if (style === 'style-b' || style === 'style-f') {
          // Vintage NYC SoHo / Mumbai brass & iron gooseneck corner wall lamp
          frame.addBox(b, 'iron', lS - 0.05, lY - 0.05, 0.0, lS + 0.05, lY + 0.05, 0.04, 0.4);
          const gPts: [number, number, number][] = [
            frame.pt(lS, lY, 0.03),
            frame.pt(lS, lY + 0.16, 0.26),
            frame.pt(lS, lY + 0.10, 0.52),
          ];
          b.addTube('iron', gPts, 0.018, 8, 5);
          const gp = frame.pt(lS, lY + 0.04, 0.52);
          b.addCylinder('brass', gp[0], gp[1] + 0.02, gp[1] + 0.10, gp[2], 0.16, 0.05, 10);
          b.addSphere('lampGlobe', gp[0], gp[1] - 0.02, gp[2], 0.075, 8, 6);
        }
      }

      // Climbing regional ivy & bougainvillea vines on lower piers (Rome, California, Mumbai, Paris)
      if (
        lvlIdx <= 1 &&
        (style === 'style-h' || style === 'style-e' || style === 'style-f' || (style === 'style-a' && signRoll < 0.42)) &&
        signRoll < 0.72
      ) {
        const vS = signRoll < 0.36 ? pierL : pierR;
        const leafPal = style === 'style-f' ? 'emerald' : 'olive';
        const bloomMat: ShopMatKey = style === 'style-e' ? 'flowerRed' : 'rose';
        for (let step = 0; step < 3; step++) {
          const vy = sy0 + 0.35 + step * 0.95;
          const vp = frame.pt(vS + (step % 2 === 0 ? 0.08 : -0.06), vy, 0.09);
          foliage.addPottedPlant(vp[0], vp[1], vp[2], 0.32, signSeed + step * 19, leafPal);
          if (step >= 1 && style !== 'style-a') {
            for (const bo of [-0.14, 0.12]) {
              const bp = frame.pt(vS + bo, vy + 0.14, 0.16);
              b.addSphere(bloomMat, bp[0], bp[1], bp[2], 0.052, 7, 6);
            }
          }
        }
      }
    }

    // === EXTERNAL RAIN DOWNSPOUTS & SIDE-WALL UTILITY PLUMBING (ALL REGIONS) ===
    if (usableW >= 2.2) {
      const pipeMat: ShopMatKey = style === 'style-a' || style === 'style-g' || style === 'style-c' ? 'steel' : 'iron';
      // Run a vertical galvanized/iron rainwater downspout along one convex outer corner per facade
      const dsSide = frame.dir === '+z' ? (rightEnd === 'convex' ? 'right' : null) : leftEnd === 'convex' ? 'left' : null;
      if (dsSide) {
        const dsS = dsSide === 'left' ? sMin + 0.12 : sMax - 0.12;
        const pBot = frame.pt(dsS, sy0, 0.055);
        const pTop = frame.pt(dsS, sy1, 0.055);
        b.addOrientedCylinder(pipeMat, pBot, pTop, 0.042, 0.042, 7);
        // Horizontal wall mounting strap collars every half-story
        for (const frac of [0.25, 0.75]) {
          const cy = sy0 + sh * frac;
          frame.addBox(b, 'iron', dsS - 0.06, cy - 0.018, 0.0, dsS + 0.06, cy + 0.018, 0.095, 0.4);
        }
        // Cast-iron rain collector hopper box right below crowning cornice
        if (isTopStory) {
          frame.addBeveledBox(b, pipeMat, dsS - 0.11, sy1 - 0.34, 0.01, dsS + 0.11, sy1 - 0.14, 0.14, 0.012, 0.5);
        }
      }

      // Side / alley wall architectural detailing (electrical conduit, meter boxes, exhaust louver vents)
      if (frame.dir !== '+z' && usableW >= 3.0) {
        const utilRoll = hash2((spec?.seed ?? 17) + lvlIdx * 13, Math.round(frame.plane * 23));
        const uS = sMin + usableW * (0.28 + utilRoll * 0.44);
        if (lvlIdx === 0) {
          // Vertical electrical conduit & wall-mounted utility junction box
          b.addOrientedCylinder('iron', frame.pt(uS, sy0, 0.032), frame.pt(uS, sy1, 0.032), 0.022, 0.022, 6);
          frame.addBeveledBox(b, 'steel', uS - 0.16, sy0 + 0.65, 0.0, uS + 0.16, sy0 + 1.15, 0.14, 0.012, 0.5);
        }
        if (utilRoll < 0.65) {
          // Square galvanized wall exhaust louver grille
          const vS = sMin + usableW * (utilRoll < 0.32 ? 0.76 : 0.24);
          const vY = sy0 + sh * 0.62;
          frame.addBox(b, 'steel', vS - 0.18, vY - 0.18, 0.0, vS + 0.18, vY + 0.18, 0.045, 0.5);
          for (let lv = -2; lv <= 2; lv++) {
            frame.addBox(b, 'iron', vS - 0.15, vY + lv * 0.06 - 0.012, 0.035, vS + 0.15, vY + lv * 0.06 + 0.012, 0.065, 0.4);
          }
        }
      }
    }

    // Horizontal story belt course / concrete slab band / crowning cornice (100% 90°-corner aware!)
    const cornProj = isTopStory
      ? style === 'style-b'
        ? 0.26
        : style === 'style-f'
          ? 0.28
          : style === 'style-g'
            ? 0.16
            : 0.22
      : style === 'style-f'
        ? 0.16
        : style === 'style-g'
          ? 0.09
          : 0.10;
    const cornH = isTopStory ? (style === 'style-b' ? 0.26 : style === 'style-g' ? 0.22 : 0.22) : style === 'style-g' ? 0.14 : 0.10;
    const cornMat: ShopMatKey = style === 'style-b' && isTopStory ? 'cornice' : 'cornice';
    addCornerAwareCornice(b, frame, cornMat, sy1 - cornH, sy1 - cornH * 0.45, -0.02, cornProj * 0.65, leftEnd, rightEnd, 1.2);
    addCornerAwareCornice(b, frame, cornMat, sy1 - cornH * 0.45, sy1 + 0.02, -0.02, cornProj, leftEnd, rightEnd, 1.2);

    // Classic architectural cornice dentils (Paris), stone/iron modillions (SoHo), or Art Deco brass crown fins (Midtown)!
    if (isTopStory && (style === 'style-a' || style === 'style-b' || style === 'style-d') && usableW >= 2.0) {
      const step = style === 'style-b' ? 0.34 : style === 'style-d' ? 0.42 : 0.24;
      const bStart = leftEnd === 'concave' ? cornProj + 0.16 : 0.16;
      const bEnd = rightEnd === 'concave' ? W - cornProj - 0.16 : W - 0.16;
      if (bEnd > bStart + 0.3) {
        const cnt = Math.max(3, Math.floor((bEnd - bStart) / step));
        for (let bi = 0; bi <= cnt; bi++) {
          const bs = bStart + ((bEnd - bStart) * bi) / cnt;
          if (style === 'style-b') {
            frame.addBox(b, 'cornice', bs - 0.04, sy1 - cornH - 0.15, 0.005, bs + 0.04, sy1 - cornH * 0.45, cornProj * 0.8, 0.5);
          } else if (style === 'style-d') {
            frame.addBox(b, 'brass', bs - 0.028, sy1 - cornH - 0.18, 0.005, bs + 0.028, sy1 + 0.02, cornProj * 0.85, 0.5);
          } else {
            frame.addBox(b, 'cornice', bs - 0.04, sy1 - cornH - 0.06, 0.005, bs + 0.04, sy1 - cornH, 0.075, 0.6);
          }
        }
      }
    }
  }
}

/**
 * Builds the REAL 3D illuminated café interior inside every ground-floor MassingBox
 * (checkerboard marble / timber floor, walnut espresso bar + chrome espresso machine,
 * backlit bottle shelves, glowing brass pendant lamps, and interior bistro seating).
 * Strictly inset >= 0.28m from outer exterior faces -> ZERO z-fighting!
 */
function buildGroundInterior(
  b: MaterialGeometryBatcher<ShopMatKey>,
  box: MassingBox,
  allBoxes: MassingBox[],
  style: StyleKey,
  dynamicLights: DynamicShopLight[]
): number {
  const shopTop = Math.min(box.max[1], GROUND_STORY_H);
  if (box.min[1] >= 0.15 || shopTop < 2.3) return 0;

  // Inset 0.28m from exterior edges, only 0.01m where directly touching an adjacent ground box
  const touches = (dir: FaceDir): boolean => {
    const cx = (box.min[0] + box.max[0]) * 0.5;
    const cz = (box.min[2] + box.max[2]) * 0.5;
    const cy = 1.5;
    if (dir === '+x') return pointInsideAnyBox(allBoxes, box.max[0] + 0.08, cy, cz, 0.0);
    if (dir === '-x') return pointInsideAnyBox(allBoxes, box.min[0] - 0.08, cy, cz, 0.0);
    if (dir === '+z') return pointInsideAnyBox(allBoxes, cx, cy, box.max[2] + 0.08, 0.0);
    if (dir === '-z') return pointInsideAnyBox(allBoxes, cx, cy, box.min[2] - 0.08, 0.0);
    return false;
  };

  const x0 = box.min[0] + (touches('-x') ? 0.01 : 0.28);
  const x1 = box.max[0] - (touches('+x') ? 0.01 : 0.28);
  const z0 = box.min[2] + (touches('-z') ? 0.01 : 0.28);
  const z1 = box.max[2] - (touches('+z') ? 0.01 : 0.28);
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < 1.2 || d < 1.2) return 0;

  const floorY = 0.045;
  const ceilY = shopTop - 0.16;

  // 1. Interior checkerboard marble / golden timber floor & warm illuminated ceiling slab
  b.addBox('interiorFloor', x0, 0.008, z0, x1, floorY, z1, style === 'style-a' ? 1.45 : 1.6);
  b.addBox('interiorCeiling', x0, ceilY, z0, x1, ceilY + 0.12, z1, 2.0);

  if (w >= 2.2 && d >= 2.2) {
    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;
    const coveW = Math.min(w - 1.0, 5.2);
    b.addBox('warmGlow', cx - coveW * 0.5, ceilY - 0.025, cz - 0.14, cx + coveW * 0.5, ceilY - 0.004, cz + 0.14, 1.0);
  }

  // 2. Central / rear Walnut & Marble Espresso Bar Counter + Back-Bar Shelving
  const cx = (x0 + x1) * 0.5;
  const barZ = z0 + Math.max(1.15, d * 0.34);
  const barW = Math.min(w - 1.35, 4.4);
  let interiorTables = 0;

  if (barW >= 1.5 && d >= 2.6) {
    const bx0 = cx - barW * 0.5;
    const bx1 = cx + barW * 0.5;
    const barFrontZ = barZ + 0.36;
    const barBackZ = barZ - 0.36;

    b.addBox('counterWood', bx0, floorY, barBackZ, bx1, floorY + 0.98, barFrontZ, 1.2);
    const slats = Math.floor(barW / 0.18);
    for (let s = 1; s < slats; s++) {
      const sx = bx0 + (barW * s) / slats;
      b.addBox('accentWood', sx - 0.02, floorY + 0.10, barFrontZ, sx + 0.02, floorY + 0.94, barFrontZ + 0.026, 0.6);
    }
    b.addBox('warmGlow', bx0 + 0.08, floorY + 0.94, barFrontZ + 0.008, bx1 - 0.08, floorY + 0.975, barFrontZ + 0.042, 0.6);
    b.addOrientedCylinder('brass', [bx0 + 0.1, floorY + 0.20, barFrontZ + 0.16], [bx1 - 0.1, floorY + 0.20, barFrontZ + 0.16], 0.018, 0.018, 8);

    b.addBeveledBox('counterTop', bx0 - 0.06, floorY + 0.98, barBackZ - 0.04, bx1 + 0.06, floorY + 1.045, barFrontZ + 0.09, 0.014, 1.2);

    const ctY = floorY + 1.045;
    const emX = bx0 + barW * 0.30;
    const emZ = barZ;
    b.addBeveledBox('steel', emX - 0.34, ctY, emZ - 0.22, emX + 0.34, ctY + 0.44, emZ + 0.20, 0.018, 0.8);
    b.addBox('brass', emX - 0.35, ctY + 0.36, emZ - 0.23, emX + 0.35, ctY + 0.41, emZ + 0.21, 0.6);
    b.addBox('iron', emX - 0.30, ctY, emZ + 0.20, emX + 0.30, ctY + 0.06, emZ + 0.32, 0.5);
    b.addCylinder('steel', emX - 0.14, ctY + 0.22, ctY + 0.34, emZ + 0.24, 0.045, 0.045, 10);
    b.addCylinder('steel', emX + 0.14, ctY + 0.22, ctY + 0.34, emZ + 0.24, 0.045, 0.045, 10);
    for (let c = 0; c < 4; c++) {
      b.addCylinder('porcelain', emX - 0.20 + c * 0.13, ctY + 0.44, ctY + 0.51, emZ, 0.032, 0.038, 10);
    }

    if (barW >= 2.2) {
      const pcX = bx0 + barW * 0.72;
      b.addBox('brass', pcX - 0.42, ctY, emZ - 0.22, pcX + 0.42, ctY + 0.04, emZ + 0.24, 0.6);
      b.addBox('porcelain', pcX - 0.36, ctY + 0.04, emZ - 0.16, pcX + 0.36, ctY + 0.07, emZ + 0.18, 0.6);
      for (let p = 0; p < 4; p++) {
        b.addSphere('pastryGold', pcX - 0.24 + p * 0.16, ctY + 0.11, emZ + 0.04, 0.052, 9, 7);
        b.addSphere('pastryGold', pcX - 0.22 + p * 0.15, ctY + 0.105, emZ - 0.08, 0.046, 9, 7);
      }
      b.addBox('brass', pcX - 0.42, ctY + 0.04, emZ + 0.21, pcX - 0.39, ctY + 0.40, emZ + 0.24, 0.4);
      b.addBox('brass', pcX + 0.39, ctY + 0.04, emZ + 0.21, pcX + 0.42, ctY + 0.40, emZ + 0.24, 0.4);
      b.addBox('warmGlow', pcX - 0.38, ctY + 0.36, emZ - 0.12, pcX + 0.38, ctY + 0.39, emZ + 0.16, 0.5);
    }

    const shelfZ = barBackZ - 0.62;
    if (shelfZ > z0 + 0.26) {
      const shW = barW * 0.92;
      const sx0 = cx - shW * 0.5;
      const sx1 = cx + shW * 0.5;
      b.addBox('interiorWall', sx0, floorY, shelfZ - 0.16, sx1, floorY + 2.52, shelfZ - 0.08, 1.5);
      const uprights = Math.max(3, Math.round(shW / 1.1) + 1);
      for (let u = 0; u < uprights; u++) {
        const ux = sx0 + (shW * u) / (uprights - 1);
        b.addBox('counterWood', ux - 0.03, floorY, shelfZ - 0.08, ux + 0.03, floorY + 2.48, shelfZ + 0.20, 0.8);
      }
      for (const shY of [floorY + 1.12, floorY + 1.62, floorY + 2.12]) {
        b.addBox('counterWood', sx0, shY, shelfZ - 0.08, sx1, shY + 0.045, shelfZ + 0.22, 0.9);
        b.addBox('warmGlow', sx0 + 0.08, shY + 0.045, shelfZ - 0.075, sx1 - 0.08, shY + 0.095, shelfZ - 0.04, 0.6);

        const items = Math.max(4, Math.floor(shW / 0.32));
        for (let k = 0; k < items; k++) {
          const ix = sx0 + 0.18 + ((shW - 0.36) * k) / Math.max(1, items - 1);
          const pick = (k + Math.round(shY * 3)) % 3;
          if (pick === 0) {
            b.addCylinder('bottleAmber', ix, shY + 0.045, shY + 0.32, shelfZ + 0.06, 0.042, 0.028, 8);
          } else if (pick === 1) {
            b.addCylinder('bottleGreen', ix, shY + 0.045, shY + 0.30, shelfZ + 0.06, 0.04, 0.025, 8);
          } else {
            b.addCylinder('porcelain', ix, shY + 0.045, shY + 0.19, shelfZ + 0.06, 0.055, 0.055, 8);
          }
        }
      }
    }

    const pendCount = Math.max(2, Math.min(4, Math.round(barW / 1.1)));
    const pendY = Math.min(ceilY - 0.72, 2.38);
    for (let p = 0; p < pendCount; p++) {
      const px = bx0 + 0.45 + ((barW - 0.9) * p) / Math.max(1, pendCount - 1);
      b.addCylinder('brass', px, pendY + 0.16, ceilY, barZ + 0.08, 0.01, 0.01, 6);
      b.addCylinder('brass', px, pendY, pendY + 0.17, barZ + 0.08, 0.16, 0.04, 14);
      b.addSphere('warmGlow', px, pendY - 0.015, barZ + 0.08, 0.065, 10, 8);
    }

    if (dynamicLights.filter((l) => l.kind === 'interior').length < 3) {
      const iLight = new THREE.PointLight('#ffc476', 0.4, 10.5, 1.7);
      iLight.position.set(cx, Math.min(ceilY - 0.45, 2.55), Math.min(z1 - 0.65, barFrontZ + 0.75));
      dynamicLights.push({ light: iLight, kind: 'interior' });
    }
  }

  const frontZoneZ = (barZ + 0.5 + z1 - 0.55) * 0.5;
  if (z1 - barZ >= 1.95 && w >= 2.8) {
    const tCount = Math.max(1, Math.min(3, Math.floor((w - 1.2) / 2.2)));
    for (let t = 0; t < tCount; t++) {
      const tx = x0 + 1.05 + ((w - 2.1) * t) / Math.max(1, tCount - 1);
      addBistroTableSet(b, tx, floorY, frontZoneZ, 0.15 * (t % 2 === 0 ? 1 : -1), style, w > 3.6);
      interiorTables++;
    }
  }

  return interiorTables;
}

/**
 * Computes the exposed 1D intervals along one edge of a roof patch at elevation `y` by subtracting
 * any neighboring boxes that occupy the adjacent strip at `y - 0.15` (same-height roof) or `y + 0.25` (taller wall).
 */
function computeExposedRoofEdgeSpans(
  side: 'n' | 's' | 'w' | 'e',
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  allBoxes: MassingBox[]
): [number, number][] {
  let segs: [number, number][] = side === 'n' || side === 's' ? [[x0, x1]] : [[z0, z1]];
  const eps = 0.08;
  for (const bx of allBoxes) {
    // Only consider boxes that exist at roof level (same height or taller)
    if (bx.max[1] < y - 0.25 || bx.min[1] > y + 0.25) continue;
    let touches = false;
    let c0 = 0;
    let c1 = 0;
    if (side === 's' && bx.min[2] <= z1 + eps && bx.max[2] >= z1 + 0.12) {
      touches = true; c0 = bx.min[0]; c1 = bx.max[0];
    } else if (side === 'n' && bx.max[2] >= z0 - eps && bx.min[2] <= z0 - 0.12) {
      touches = true; c0 = bx.min[0]; c1 = bx.max[0];
    } else if (side === 'e' && bx.min[0] <= x1 + eps && bx.max[0] >= x1 + 0.12) {
      touches = true; c0 = bx.min[2]; c1 = bx.max[2];
    } else if (side === 'w' && bx.max[0] >= x0 - eps && bx.min[0] <= x0 - 0.12) {
      touches = true; c0 = bx.min[2]; c1 = bx.max[2];
    }
    if (!touches) continue;
    const next: [number, number][] = [];
    for (const [s0, s1] of segs) {
      if (c1 <= s0 + 0.02 || c0 >= s1 - 0.02) {
        next.push([s0, s1]);
      } else {
        if (c0 > s0 + 0.08) next.push([s0, c0]);
        if (c1 < s1 - 0.08) next.push([c1, s1]);
      }
    }
    segs = next;
  }
  return segs;
}

/**
 * Builds realistic, style-authentic rooftops WITHOUT cloning identical chimneys/skylights onto every patch:
 * - Exact exposed-edge interval subtraction so coplanar L-shaped roofs (Corner Bistro!) wrap cleanly
 *   with ZERO interior divider walls and razor-sharp 45° mitered Mansard valleys!
 * - Paris (style-a): authentic sloped standing-seam Parisian Zinc Mansard roof + sculpted zinc dormer lucarnes!
 * - SoHo (style-b): NYC brick parapet + cast-iron coping + industrial skylight on primary roof!
 * - Tokyo (style-c): crisp architectural metal fascia + slatted cedar screen + stainless coffee roaster exhaust flue!
 */
function buildRoofPatch(
  b: MaterialGeometryBatcher<ShopMatKey>,
  patch: MergedExteriorPatch,
  allBoxes: MassingBox[],
  style: StyleKey,
  isPrimaryRoof: boolean,
  isTopmostRoof: boolean,
  studioOpts: StudioOptions = DEFAULT_STUDIO_OPTIONS,
  foliage?: BotanicalFoliageBatcher
): void {
  const { u0: x0, u1: x1, v0: z0, v1: z1 } = patch.rect;
  const y = patch.plane;
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < 0.4 || d < 0.4) return;

  const midX = (x0 + x1) * 0.5;
  const midZ = (z0 + z1) * 0.5;

  const northSpans = computeExposedRoofEdgeSpans('n', x0, x1, z0, z1, y, allBoxes);
  const southSpans = computeExposedRoofEdgeSpans('s', x0, x1, z0, z1, y, allBoxes);
  const westSpans = computeExposedRoofEdgeSpans('w', x0, x1, z0, z1, y, allBoxes);
  const eastSpans = computeExposedRoofEdgeSpans('e', x0, x1, z0, z1, y, allBoxes);

  // Check if any exterior point (px, pz) has roof mass at y - 0.15
  const hasRoofAt = (px: number, pz: number) => pointInsideAnyBox(allBoxes, px, y - 0.15, pz, 0.01);
  const hasTallerAt = (px: number, pz: number) => pointInsideAnyBox(allBoxes, px, y + 0.35, pz, 0.01);

  const isParisMansard = style === 'style-a' && isTopmostRoof && w >= 2.0 && d >= 2.0;

  if (isParisMansard) {
    // === AUTHENTIC PARISIAN SLOPED STANDING-SEAM ZINC MANSARD ROOF (100% L-CORNER MITERED!) ===
    const manH = 1.28;
    const manSet = 0.52;
    const yBase = y + 0.02;
    const yTop = y + manH;
    const capH = 0.09;
    const seamScale = 2.0;

    // Flat upper zinc terrace deck covering the patch cleanly (inset on fully exposed sides)
    const deckX0 = westSpans.length === 1 && westSpans[0][0] <= z0 + 0.1 && westSpans[0][1] >= z1 - 0.1 ? x0 + manSet : x0;
    const deckX1 = eastSpans.length === 1 && eastSpans[0][0] <= z0 + 0.1 && eastSpans[0][1] >= z1 - 0.1 ? x1 - manSet : x1;
    const deckZ0 = northSpans.length === 1 && northSpans[0][0] <= x0 + 0.1 && northSpans[0][1] >= x1 - 0.1 ? z0 + manSet : z0;
    const deckZ1 = southSpans.length === 1 && southSpans[0][0] <= x0 + 0.1 && southSpans[0][1] >= x1 - 0.1 ? z1 - manSet : z1;
    b.addBox('roof', Math.min(deckX0, x0 + manSet), yTop - 0.08, Math.min(deckZ0, z0 + manSet), Math.max(deckX1, x1 - manSet), yTop, Math.max(deckZ1, z1 - manSet), 2.2);
    b.addBox('roof', x0 + 0.04, y - 0.04, z0 + 0.04, x1 - 0.04, y + 0.03, z1 - 0.04, 2.2);

    const endShift = (side: 'n' | 's' | 'w' | 'e', pos: number, isStart: boolean): number => {
      const dirT = isStart ? -1 : 1;
      if (side === 's') {
        if (hasRoofAt(pos + dirT * 0.16, z1 + 0.16)) return -manSet;
        if (!hasRoofAt(pos + dirT * 0.16, z1 - 0.16)) return manSet;
        return 0;
      }
      if (side === 'n') {
        if (hasRoofAt(pos + dirT * 0.16, z0 - 0.16)) return -manSet;
        if (!hasRoofAt(pos + dirT * 0.16, z0 + 0.16)) return manSet;
        return 0;
      }
      if (side === 'e') {
        if (hasRoofAt(x1 + 0.16, pos + dirT * 0.16)) return -manSet;
        if (!hasRoofAt(x1 - 0.16, pos + dirT * 0.16)) return manSet;
        return 0;
      }
      if (hasRoofAt(x0 - 0.16, pos + dirT * 0.16)) return -manSet;
      if (!hasRoofAt(x0 + 0.16, pos + dirT * 0.16)) return manSet;
      return 0;
    };

    // Sculpted Parisian limestone-framed Mansard dormer with triangular pediment & recessed timber casement!
    const addMansardDormer = (cx: number, cz: number, dir: '+z' | '+x') => {
      const dw = 0.94;
      const dh = 0.96;
      const dy0 = yBase + 0.10;
      const dy1 = dy0 + dh;
      const pedH = 0.28;
      if (dir === '+z') {
        const dz = cz - 0.16;
        // Stone cheek housing + triangular stone pediment + zinc dormer roof
        b.addBox('cornice', cx - dw * 0.5, dy0, dz - 0.44, cx + dw * 0.5, dy1, dz, 0.9);
        b.addBeveledBox('cornice', cx - dw * 0.56, dy1, dz - 0.46, cx + dw * 0.56, dy1 + 0.08, dz + 0.06, 0.016, 0.9);
        // Stepped triangular stone pediment crown
        b.addBox('cornice', cx - dw * 0.42, dy1 + 0.08, dz - 0.40, cx + dw * 0.42, dy1 + 0.17, dz + 0.03, 0.8);
        b.addBox('cornice', cx - dw * 0.24, dy1 + 0.17, dz - 0.34, cx + dw * 0.24, dy1 + pedH, dz + 0.02, 0.8);
        // Timber casement sash + muntins + warm dim interior + Fresnel glass
        b.addBox('accentWood', cx - dw * 0.34, dy0 + 0.06, dz - 0.02, cx - dw * 0.28, dy1 - 0.05, dz + 0.028, 0.5);
        b.addBox('accentWood', cx + dw * 0.28, dy0 + 0.06, dz - 0.02, cx + dw * 0.34, dy1 - 0.05, dz + 0.028, 0.5);
        b.addBox('accentWood', cx - dw * 0.34, dy0 + 0.06, dz - 0.02, cx + dw * 0.34, dy0 + 0.11, dz + 0.028, 0.5);
        b.addBox('accentWood', cx - dw * 0.34, dy1 - 0.10, dz - 0.02, cx + dw * 0.34, dy1 - 0.05, dz + 0.028, 0.5);
        b.addBox('accentWood', cx - 0.015, dy0 + 0.11, dz + 0.006, cx + 0.015, dy1 - 0.10, dz + 0.026, 0.5);
        b.addBox('accentWood', cx - dw * 0.28, (dy0 + dy1) * 0.5 - 0.012, dz + 0.006, cx + dw * 0.28, (dy0 + dy1) * 0.5 + 0.012, dz + 0.026, 0.5);
        b.addQuad('upperRoomWarm', [cx - dw * 0.28, dy0 + 0.11, dz + 0.004], [cx + dw * 0.28, dy0 + 0.11, dz + 0.004], [cx + dw * 0.28, dy1 - 0.10, dz + 0.004], [cx - dw * 0.28, dy1 - 0.10, dz + 0.004], 1, 1);
        b.addQuad('upperGlass', [cx - dw * 0.28, dy0 + 0.11, dz + 0.020], [cx + dw * 0.28, dy0 + 0.11, dz + 0.020], [cx + dw * 0.28, dy1 - 0.10, dz + 0.020], [cx - dw * 0.28, dy1 - 0.10, dz + 0.020], 1, 1);
      } else {
        const dx = cx - 0.16;
        b.addBox('cornice', dx - 0.44, dy0, cz - dw * 0.5, dx, dy1, cz + dw * 0.5, 0.9);
        b.addBeveledBox('cornice', dx - 0.46, dy1, cz - dw * 0.56, dx + 0.06, dy1 + 0.08, cz + dw * 0.56, 0.016, 0.9);
        b.addBox('cornice', dx - 0.40, dy1 + 0.08, cz - dw * 0.42, dx + 0.03, dy1 + 0.17, cz + dw * 0.42, 0.8);
        b.addBox('cornice', dx - 0.34, dy1 + 0.17, cz - dw * 0.24, dx + 0.02, dy1 + pedH, cz + dw * 0.24, 0.8);
        b.addBox('accentWood', dx - 0.02, dy0 + 0.06, cz - dw * 0.34, dx + 0.028, dy1 - 0.05, cz - dw * 0.28, 0.5);
        b.addBox('accentWood', dx - 0.02, dy0 + 0.06, cz + dw * 0.28, dx + 0.028, dy1 - 0.05, cz + dw * 0.34, 0.5);
        b.addBox('accentWood', dx - 0.02, dy0 + 0.06, cz - dw * 0.34, dx + 0.028, dy0 + 0.11, cz + dw * 0.34, 0.5);
        b.addBox('accentWood', dx - 0.02, dy1 - 0.10, cz - dw * 0.34, dx + 0.028, dy1 - 0.05, cz + dw * 0.34, 0.5);
        b.addBox('accentWood', dx + 0.006, dy0 + 0.11, cz - 0.015, dx + 0.026, dy1 - 0.10, cz + 0.015, 0.5);
        b.addBox('accentWood', dx + 0.006, (dy0 + dy1) * 0.5 - 0.012, cz - dw * 0.28, dx + 0.026, (dy0 + dy1) * 0.5 + 0.012, cz + dw * 0.28, 0.5);
        b.addQuad('upperRoomWarm', [dx + 0.004, dy0 + 0.11, cz + dw * 0.28], [dx + 0.004, dy0 + 0.11, cz - dw * 0.28], [dx + 0.004, dy1 - 0.10, cz - dw * 0.28], [dx + 0.004, dy1 - 0.10, cz + dw * 0.28], 1, 1);
        b.addQuad('upperGlass', [dx + 0.020, dy0 + 0.11, cz + dw * 0.28], [dx + 0.020, dy0 + 0.11, cz - dw * 0.28], [dx + 0.020, dy1 - 0.10, cz - dw * 0.28], [dx + 0.020, dy1 - 0.10, cz + dw * 0.28], 1, 1);
      }
    };

    for (const [s0, s1] of southSpans) {
      const t0 = s0 + endShift('s', s0, true);
      const t1 = s1 - endShift('s', s1, false);
      b.addQuadUV('mansardZinc', [s0, yBase, z1], [s1, yBase, z1], [t1, yTop, z1 - manSet], [t0, yTop, z1 - manSet], [s0 / seamScale, 0], [s1 / seamScale, 0], [t1 / seamScale, 0.6], [t0 / seamScale, 0.6]);
      b.addBox('mansardZinc', s0, yBase, z1 - 0.06, s1, yBase + 0.09, z1 + 0.03, 1.2);
      b.addBeveledBox('mansardZinc', Math.min(t0, t1), yTop, z1 - manSet - 0.08, Math.max(t0, t1), yTop + capH, z1 - manSet + 0.04, 0.015, 1.0);
      if (studioOpts.dormers && s1 - s0 >= 3.0) {
        const dCount = Math.max(1, Math.min(6, Math.floor((s1 - s0 - 0.8) / Math.max(2.0, studioOpts.bayWidth))));
        for (let di = 0; di < dCount; di++) {
          const dx = s0 + 0.95 + ((s1 - s0 - 1.9) * (di + 0.5)) / dCount;
          addMansardDormer(dx, z1, '+z');
        }
      }
    }
    for (const [s0, s1] of northSpans) {
      const t0 = s0 + endShift('n', s0, true);
      const t1 = s1 - endShift('n', s1, false);
      b.addQuadUV('mansardZinc', [s1, yBase, z0], [s0, yBase, z0], [t0, yTop, z0 + manSet], [t1, yTop, z0 + manSet], [s1 / seamScale, 0], [s0 / seamScale, 0], [t0 / seamScale, 0.6], [t1 / seamScale, 0.6]);
      b.addBox('mansardZinc', s0, yBase, z0 - 0.03, s1, yBase + 0.09, z0 + 0.06, 1.2);
      b.addBeveledBox('mansardZinc', Math.min(t0, t1), yTop, z0 + manSet - 0.04, Math.max(t0, t1), yTop + capH, z0 + manSet + 0.08, 0.015, 1.0);
    }
    for (const [s0, s1] of eastSpans) {
      const t0 = s0 + endShift('e', s0, true);
      const t1 = s1 - endShift('e', s1, false);
      b.addQuadUV('mansardZinc', [x1, yBase, s1], [x1, yBase, s0], [x1 - manSet, yTop, t0], [x1 - manSet, yTop, t1], [s1 / seamScale, 0], [s0 / seamScale, 0], [t0 / seamScale, 0.6], [t1 / seamScale, 0.6]);
      b.addBox('mansardZinc', x1 - 0.06, yBase, s0, x1 + 0.03, yBase + 0.09, s1, 1.2);
      b.addBeveledBox('mansardZinc', x1 - manSet - 0.08, yTop, Math.min(t0, t1), x1 - manSet + 0.04, yTop + capH, Math.max(t0, t1), 0.015, 1.0);
      if (studioOpts.dormers && s1 - s0 >= 3.0) {
        const dCount = Math.max(1, Math.min(4, Math.floor((s1 - s0 - 0.8) / Math.max(2.2, studioOpts.bayWidth))));
        for (let di = 0; di < dCount; di++) {
          const dz = s0 + 0.95 + ((s1 - s0 - 1.9) * (di + 0.5)) / dCount;
          addMansardDormer(x1, dz, '+x');
        }
      }
    }
    for (const [s0, s1] of westSpans) {
      const t0 = s0 + endShift('w', s0, true);
      const t1 = s1 - endShift('w', s1, false);
      b.addQuadUV('mansardZinc', [x0, yBase, s0], [x0, yBase, s1], [x0 + manSet, yTop, t1], [x0 + manSet, yTop, t0], [s0 / seamScale, 0], [s1 / seamScale, 0], [t1 / seamScale, 0.6], [t0 / seamScale, 0.6]);
      b.addBox('mansardZinc', x0 - 0.03, yBase, s0, x0 + 0.06, yBase + 0.09, s1, 1.2);
      b.addBeveledBox('mansardZinc', x0 + manSet - 0.04, yTop, Math.min(t0, t1), x0 + manSet + 0.08, yTop + capH, Math.max(t0, t1), 0.015, 1.0);
    }

    // Hero Parisian masonry chimney stack + terracotta mitrons ONLY on primary roof!
    if (isPrimaryRoof && w >= 2.6 && d >= 2.4) {
      const chX = x0 + manSet + Math.min(1.15, (w - manSet * 2) * 0.28);
      const chZ = z0 + manSet + Math.min(0.95, (d - manSet * 2) * 0.28);
      b.addBox('upperWall', chX - 0.52, yTop - 0.05, chZ - 0.28, chX + 0.52, yTop + 0.96, chZ + 0.28, 1.4);
      b.addBeveledBox('cornice', chX - 0.58, yTop + 0.96, chZ - 0.34, chX + 0.58, yTop + 1.07, chZ + 0.34, 0.016, 1.0);
      for (const dx of [-0.28, 0, 0.28]) {
        b.addCylinder('planterPot', chX + dx, yTop + 1.07, yTop + 1.38, chZ, 0.088, 0.070, 10);
        b.addCylinder('iron', chX + dx, yTop + 1.38, yTop + 1.43, chZ, 0.10, 0.085, 10);
      }
    }
    return;
  }

  // === ITALY / ROME TRASTEVERE LUSH ROOFTOP GARDEN TERRACE (alternating with terracotta hipped roofs!) ===
  const romanGardenRoll = hash2(Math.round(x0 * 11 + z0 * 7), Math.round(w * 13 + y * 5));
  if (style === 'style-h' && isTopmostRoof && w >= 2.8 && d >= 2.6 && romanGardenRoll < 0.56) {
    // Terracotta-tiled terrace floor deck
    b.addBox('roof', x0 + 0.04, y - 0.04, z0 + 0.04, x1 - 0.04, y + 0.04, z1 - 0.04, 1.8);
    const pierH = 1.18;
    const wallH = 0.52;
    const railH = 1.06;
    const pSz = 0.24;

    // Corner stucco piers with travertine caps & terracotta urn pots on top (just like Trastevere palazzi!)
    for (const px of [x0 + pSz, x1 - pSz]) {
      for (const pz of [z0 + pSz, z1 - pSz]) {
        b.addBox('upperWall', px - pSz, y, pz - pSz, px + pSz, y + pierH, pz + pSz, 1.0);
        b.addBeveledBox('cornice', px - pSz - 0.03, y + pierH, pz - pSz - 0.03, px + pSz + 0.03, y + pierH + 0.08, pz + pSz + 0.03, 0.015, 0.8);
        b.addCylinder('planterPot', px, y + pierH + 0.08, y + pierH + 0.36, pz, 0.14, 0.19, 10);
        if (foliage) {
          foliage.addPottedPlant(px, y + pierH + 0.34, pz, 0.36, Math.round(px * 31 + pz * 17), 'olive');
        }
        b.addSphere('rose', px + 0.08, y + pierH + 0.48, pz + 0.06, 0.065, 7, 6);
      }
    }

    // Low stucco parapet base + wrought-iron terrace balustrades + dense terracotta planters along front & sides!
    const addTerraceEdge = (ax0: number, az0: number, ax1: number, az1: number, alongX: boolean) => {
      const len = alongX ? ax1 - ax0 : az1 - az0;
      if (len < 0.8) return;
      if (alongX) {
        b.addBox('upperWall', ax0, y, az0 - 0.12, ax1, y + wallH, az0 + 0.12, 1.2);
        b.addBox('cornice', ax0, y + wallH, az0 - 0.14, ax1, y + wallH + 0.06, az0 + 0.14, 1.0);
        b.addBox('iron', ax0, y + railH, az0 - 0.025, ax1, y + railH + 0.035, az0 + 0.025, 0.5);
        const cnt = Math.max(4, Math.round(len / 0.18));
        for (let i = 0; i <= cnt; i++) {
          const sx = ax0 + (len * i) / cnt;
          b.addBox('iron', sx - 0.01, y + wallH + 0.05, az0 - 0.01, sx + 0.01, y + railH, az0 + 0.01, 0.4);
        }
        // Lush overflowing greenery, terracotta pots & pink bougainvillea along the terrace parapet!
        const pots = Math.max(2, Math.floor(len / 1.15));
        for (let p = 0; p < pots; p++) {
          const px = ax0 + 0.45 + ((len - 0.9) * (p + 0.5)) / pots;
          const pz = az0 + (az0 > midZ ? -0.34 : 0.34);
          b.addCylinder('planterPot', px, y + 0.04, y + 0.48, pz, 0.18, 0.24, 10);
          if (foliage) {
            foliage.addPottedPlant(px, y + 0.46, pz, 0.58 + (p % 2) * 0.14, Math.round(px * 19 + p * 41), p % 2 === 0 ? 'olive' : 'emerald');
          }
          if (p % 2 === 0) {
            for (const bo of [-0.22, 0, 0.24]) {
              b.addSphere('rose', px + bo, y + 1.05 + (p % 3) * 0.12, pz + (az0 > midZ ? 0.18 : -0.18), 0.085, 7, 6);
            }
          }
        }
      } else {
        b.addBox('upperWall', ax0 - 0.12, y, az0, ax0 + 0.12, y + wallH, az1, 1.2);
        b.addBox('cornice', ax0 - 0.14, y + wallH, az0, ax0 + 0.14, y + wallH + 0.06, az1, 1.0);
        b.addBox('iron', ax0 - 0.025, y + railH, az0, ax0 + 0.025, y + railH + 0.035, az1, 0.5);
        const cnt = Math.max(4, Math.round(len / 0.18));
        for (let i = 0; i <= cnt; i++) {
          const sz = az0 + (len * i) / cnt;
          b.addBox('iron', ax0 - 0.01, y + wallH + 0.05, sz - 0.01, ax0 + 0.01, y + railH, sz + 0.01, 0.4);
        }
      }
    };

    addTerraceEdge(x0 + pSz * 2, z1 - 0.18, x1 - pSz * 2, z1 - 0.18, true);
    addTerraceEdge(x0 + pSz * 2, z0 + 0.18, x1 - pSz * 2, z0 + 0.18, true);
    addTerraceEdge(x0 + 0.18, z0 + pSz * 2, x0 + 0.18, z1 - pSz * 2, false);
    addTerraceEdge(x1 - 0.18, z0 + pSz * 2, x1 - 0.18, z1 - pSz * 2, false);

    // Subtle timber pergola / trellis & Roman masonry chimney at rear of terrace
    const chX = x0 + Math.min(1.5, w * 0.25);
    const chZ = z0 + Math.min(1.2, d * 0.26);
    b.addBox('upperWall', chX - 0.36, y + 0.04, chZ - 0.28, chX + 0.36, y + 1.85, chZ + 0.28, 1.2);
    b.addBeveledBox('cornice', chX - 0.42, y + 1.85, chZ - 0.34, chX + 0.42, y + 1.96, chZ + 0.34, 0.015, 0.9);
    b.addCylinder('planterPot', chX, y + 1.96, y + 2.24, chZ, 0.10, 0.08, 8);
    return;
  }

  // === CALIFORNIA SUBURB & ITALY ROME TERRACOTTA HIP ROOF ===
  if ((style === 'style-e' || style === 'style-h') && isTopmostRoof && w >= 2.2 && d >= 2.2) {
    const eaveS = southSpans.length > 0 && !hasRoofAt(midX, z1 + 0.18) ? 0.36 : 0;
    const eaveN = northSpans.length > 0 && !hasRoofAt(midX, z0 - 0.18) ? 0.36 : 0;
    const eaveW = westSpans.length > 0 && !hasRoofAt(x0 - 0.18, midZ) ? 0.34 : 0;
    const eaveE = eastSpans.length > 0 && !hasRoofAt(x1 + 0.18, midZ) ? 0.34 : 0;
    const rx0 = x0 - eaveW;
    const rx1 = x1 + eaveE;
    const rz0 = z0 - eaveN;
    const rz1 = z1 + eaveS;
    const rw = rx1 - rx0;
    const rd = rz1 - rz0;
    const ridgeH = Math.min(2.35, Math.min(rw, rd) * 0.28 + 0.35);
    const yBase = y + 0.04;
    const yPeak = yBase + ridgeH;

    b.addBox('accentWood', rx0 + 0.04, y - 0.06, rz0 + 0.04, rx1 - 0.04, yBase, rz1 - 0.04, 1.4);
    if (eaveS > 0.1) {
      const nRaf = Math.max(4, Math.floor(w / 0.65));
      for (let ri = 0; ri <= nRaf; ri++) {
        const rx = x0 + 0.18 + ((w - 0.36) * ri) / nRaf;
        b.addBox('accentWood', rx - 0.035, y - 0.12, z1 - 0.04, rx + 0.035, yBase, rz1 - 0.04, 0.6);
      }
    }

    const inset = Math.min(rw, rd) * 0.36;
    const pSW: [number, number, number] = [rx0, yBase, rz1];
    const pSE: [number, number, number] = [rx1, yBase, rz1];
    const pNE: [number, number, number] = [rx1, yBase, rz0];
    const pNW: [number, number, number] = [rx0, yBase, rz0];
    if (rw >= rd) {
      const rL: [number, number, number] = [rx0 + inset, yPeak, (rz0 + rz1) * 0.5];
      const rR: [number, number, number] = [rx1 - inset, yPeak, (rz0 + rz1) * 0.5];
      b.addQuad('roof', pSW, pSE, rR, rL, 1.8, 1.8);
      b.addQuad('roof', pNE, pNW, rL, rR, 1.8, 1.8);
      b.addQuad('roof', pNW, pSW, rL, rL, 1.8, 1.8);
      b.addQuad('roof', pSE, pNE, rR, rR, 1.8, 1.8);
      b.addBox('planterPot', rL[0], yPeak - 0.04, rL[2] - 0.09, rR[0], yPeak + 0.10, rR[2] + 0.09, 0.8);
    } else {
      const rN: [number, number, number] = [(rx0 + rx1) * 0.5, yPeak, rz0 + inset];
      const rS: [number, number, number] = [(rx0 + rx1) * 0.5, yPeak, rz1 - inset];
      b.addQuad('roof', pNW, pSW, rS, rN, 1.8, 1.8);
      b.addQuad('roof', pSE, pNE, rN, rS, 1.8, 1.8);
      b.addQuad('roof', pSW, pSE, rS, rS, 1.8, 1.8);
      b.addQuad('roof', pNE, pNW, rN, rN, 1.8, 1.8);
      b.addBox('planterPot', rN[0] - 0.09, yPeak - 0.04, rN[2], rS[0] + 0.09, yPeak + 0.10, rS[2], 0.8);
    }

    if (isPrimaryRoof && w >= 3.2 && d >= 3.0) {
      const chX = x0 + Math.min(1.6, w * 0.28);
      const chZ = z0 + Math.min(1.5, d * 0.30);
      b.addBox('upperWall', chX - 0.42, yBase, chZ - 0.32, chX + 0.42, yPeak + 0.55, chZ + 0.32, 1.2);
      b.addBeveledBox('roof', chX - 0.50, yPeak + 0.55, chZ - 0.40, chX + 0.50, yPeak + 0.72, chZ + 0.40, 0.02, 1.0);
    }
    return;
  }

  // === STANDARD PARAPET ROOF (SoHo, Tokyo, Midtown, Mumbai, Chinese, and lower setback terraces!) ===
  b.addBox('roof', x0 + 0.04, y - 0.04, z0 + 0.04, x1 - 0.04, y + 0.025, z1 - 0.04, 2.2);

  const paraH = style === 'style-c' ? 0.38 : style === 'style-d' ? 0.74 : style === 'style-f' ? 0.66 : style === 'style-g' ? 0.86 : 0.54;
  const paraT = 0.24;
  const wallMat: ShopMatKey = 'upperWall';
  const copMat: ShopMatKey = style === 'style-c' ? 'iron' : 'cornice';

  for (const [s0, s1] of southSpans) {
    const a0 = hasTallerAt(s0 - 0.14, z1 - 0.14) ? s0 + 0.01 : s0;
    const a1 = hasTallerAt(s1 + 0.14, z1 - 0.14) ? s1 - 0.01 : s1;
    if (a1 <= a0 + 0.08) continue;
    b.addBox(wallMat, a0, y, z1 - paraT, a1, y + paraH, z1, 1.8);
    b.addBeveledBox(copMat, a0 - 0.02, y + paraH, z1 - paraT - 0.03, a1 + 0.02, y + paraH + 0.08, z1 + 0.04, 0.015, 1.2);

    if (style === 'style-d' && isTopmostRoof && a1 - a0 >= 3.2) {
      const sm = (a0 + a1) * 0.5;
      const cw = Math.min(3.4, (a1 - a0) * 0.44);
      b.addBox(wallMat, sm - cw * 0.5, y + paraH, z1 - paraT - 0.02, sm + cw * 0.5, y + paraH + 0.56, z1 + 0.02, 1.4);
      b.addBox(wallMat, sm - cw * 0.28, y + paraH + 0.56, z1 - paraT - 0.02, sm + cw * 0.28, y + paraH + 0.96, z1 + 0.02, 1.2);
      b.addBeveledBox('brass', sm - cw * 0.30, y + paraH + 0.94, z1 - paraT - 0.04, sm + cw * 0.30, y + paraH + 1.03, z1 + 0.05, 0.012, 0.8);
      for (const px of [a0 + 0.24, a1 - 0.24]) {
        b.addBox('cornice', px - 0.22, y + paraH, z1 - paraT - 0.02, px + 0.22, y + paraH + 0.42, z1 + 0.04, 1.0);
        b.addBox('brass', px - 0.04, y + paraH + 0.08, z1 + 0.03, px + 0.04, y + paraH + 0.46, z1 + 0.07, 0.5);
      }
    }

    if (style === 'style-f' && isTopmostRoof && a1 - a0 >= 3.0) {
      const sm = (a0 + a1) * 0.5;
      const pw = Math.min(3.8, (a1 - a0) * 0.52);
      b.addBox(wallMat, sm - pw * 0.5, y + paraH, z1 - paraT, sm + pw * 0.5, y + paraH + 0.44, z1, 1.4);
      b.addBox(wallMat, sm - pw * 0.28, y + paraH + 0.44, z1 - paraT, sm + pw * 0.28, y + paraH + 0.82, z1, 1.2);
      b.addBeveledBox('cornice', sm - pw * 0.52, y + paraH + 0.42, z1 - paraT - 0.02, sm + pw * 0.52, y + paraH + 0.49, z1 + 0.04, 0.012, 1.0);
      b.addBeveledBox('cornice', sm - pw * 0.30, y + paraH + 0.80, z1 - paraT - 0.02, sm + pw * 0.30, y + paraH + 0.88, z1 + 0.04, 0.012, 1.0);
      for (const dy of [0.16, 0.30, 0.44]) {
        b.addBox('cornice', a0 + 0.1, y + dy, z1, a1 - 0.1, y + dy + 0.045, z1 + 0.035, 0.8);
      }
      b.addCylinder('brass', sm, y + paraH + 0.38, y + paraH + 0.68, z1 + 0.02, 0.18, 0.18, 12);
    }

    // Chinese Urban Block: Occasional framed dark-cabinet rooftop neon lightbox on steel roof truss!
    const roofSignRoll = hash2(Math.round(x0 * 7 + a0 * 3), Math.round(z1 * 11));
    if (style === 'style-g' && isTopmostRoof && a1 - a0 >= 5.0 && roofSignRoll < 0.42) {
      const signW = Math.min(7.2, (a1 - a0) * 0.66);
      const signH = signW * 0.25; // Exact 4:1 aspect ratio matching 1024x256 canvas!
      const scx = a0 + (a1 - a0) * 0.5;
      const sz = z1 - 0.55;
      const sy0 = y + paraH + 0.20;
      const sy1 = sy0 + signH;
      // Steel truss legs & diagonal back braces
      const posts = Math.max(3, Math.round(signW / 1.8) + 1);
      for (let pi = 0; pi < posts; pi++) {
        const px = scx - signW * 0.5 + (signW * pi) / (posts - 1);
        b.addBox('iron', px - 0.035, y + 0.02, sz - 0.06, px + 0.035, sy0 + 0.08, sz + 0.02, 0.5);
        b.addOrientedCylinder('iron', [px, y + 0.04, sz - 0.92], [px, sy1 - 0.18, sz - 0.12], 0.024, 0.024, 6);
      }
      // Solid 3D dark-metal lightbox cabinet housing behind the neon face
      b.addBeveledBox('iron', scx - signW * 0.5 - 0.06, sy0 - 0.05, sz - 0.16, scx + signW * 0.5 + 0.06, sy1 + 0.05, sz + 0.06, 0.02, 0.7);
      // Full-frame [0..1] UV mapped glowing sign face
      b.addQuadUV(
        'rooftopSign',
        [scx - signW * 0.5, sy0, sz + 0.068],
        [scx + signW * 0.5, sy0, sz + 0.068],
        [scx + signW * 0.5, sy1, sz + 0.068],
        [scx - signW * 0.5, sy1, sz + 0.068],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1]
      );
    }
  }
  for (const [s0, s1] of northSpans) {
    const a0 = hasTallerAt(s0 - 0.14, z0 + 0.14) ? s0 + 0.01 : s0;
    const a1 = hasTallerAt(s1 + 0.14, z0 + 0.14) ? s1 - 0.01 : s1;
    if (a1 <= a0 + 0.08) continue;
    b.addBox(wallMat, a0, y, z0, a1, y + paraH, z0 + paraT, 1.8);
    b.addBeveledBox(copMat, a0 - 0.02, y + paraH, z0 - 0.04, a1 + 0.02, y + paraH + 0.08, z0 + paraT + 0.03, 0.015, 1.2);
  }
  for (const [s0, s1] of westSpans) {
    const zIn0 = northSpans.some(([a, b2]) => x0 >= a - 0.05 && x0 <= b2 + 0.05) && Math.abs(s0 - z0) < 0.05 ? s0 + paraT + 0.004 : s0 + (hasTallerAt(x0 + 0.14, s0 - 0.14) ? 0.01 : 0);
    const zIn1 = southSpans.some(([a, b2]) => x0 >= a - 0.05 && x0 <= b2 + 0.05) && Math.abs(s1 - z1) < 0.05 ? s1 - paraT - 0.004 : s1 - (hasTallerAt(x0 + 0.14, s1 + 0.14) ? 0.01 : 0);
    if (zIn1 <= zIn0 + 0.08) continue;
    b.addBox(wallMat, x0, y, zIn0, x0 + paraT, y + paraH, zIn1, 1.8);
    b.addBeveledBox(copMat, x0 - 0.04, y + paraH, zIn0 - 0.006, x0 + paraT + 0.03, y + paraH + 0.08, zIn1 + 0.006, 0.015, 1.2);
  }
  for (const [s0, s1] of eastSpans) {
    const zIn0 = northSpans.some(([a, b2]) => x1 >= a - 0.05 && x1 <= b2 + 0.05) && Math.abs(s0 - z0) < 0.05 ? s0 + paraT + 0.004 : s0 + (hasTallerAt(x1 - 0.14, s0 - 0.14) ? 0.01 : 0);
    const zIn1 = southSpans.some(([a, b2]) => x1 >= a - 0.05 && x1 <= b2 + 0.05) && Math.abs(s1 - z1) < 0.05 ? s1 - paraT - 0.004 : s1 - (hasTallerAt(x1 - 0.14, s1 + 0.14) ? 0.01 : 0);
    if (zIn1 <= zIn0 + 0.08) continue;
    b.addBox(wallMat, x1 - paraT, y, zIn0, x1, y + paraH, zIn1, 1.8);
    b.addBeveledBox(copMat, x1 - paraT - 0.03, y + paraH, zIn0 - 0.006, x1 + 0.04, y + paraH + 0.08, zIn1 + 0.006, 0.015, 1.2);
  }

  // Non-cloned rooftop architecture: ONLY primary roof gets hero rooftop landmark!
  if ((style === 'style-d' || style === 'style-b') && isPrimaryRoof && w >= 3.2 && d >= 3.0) {
    // Iconic NYC cedar rooftop water tower on steel stilts + brick/steel stairwell bulkhead!
    const wtX = style === 'style-b' ? x1 - Math.min(2.2, w * 0.22) : x0 + Math.min(1.65, w * 0.30);
    const wtZ = z0 + Math.min(1.65, d * 0.32);
    const legH = 1.55;
    for (const dx of [-0.54, 0.54]) {
      for (const dz of [-0.54, 0.54]) {
        b.addOrientedCylinder('iron', [wtX + dx * 1.18, y + 0.02, wtZ + dz * 1.18], [wtX + dx * 0.85, y + legH, wtZ + dz * 0.85], 0.05, 0.044, 6);
      }
    }
    b.addBox('iron', wtX - 0.68, y + legH - 0.06, wtZ - 0.68, wtX + 0.68, y + legH + 0.05, wtZ + 0.68, 0.6);
    b.addCylinder('accentWood', wtX, y + legH + 0.05, y + legH + 1.92, wtZ, 0.76, 0.73, 16);
    for (const hy of [0.35, 0.94, 1.52]) {
      b.addCylinder('iron', wtX, y + legH + hy, y + legH + hy + 0.045, wtZ, 0.775, 0.775, 16);
    }
    b.addCylinder('roof', wtX, y + legH + 1.92, y + legH + 2.65, wtZ, 0.88, 0.05, 16);
    if (w >= 5.0 && d >= 4.2) {
      const mX = style === 'style-b' ? x0 + Math.min(2.2, w * 0.25) : x1 - 1.5;
      const mZ = z0 + 1.5;
      const bhMat: ShopMatKey = style === 'style-b' ? 'upperWall' : 'steel';
      b.addBox(bhMat, mX - 1.0, y + 0.03, mZ - 0.8, mX + 1.0, y + 1.75, mZ + 0.8, 1.2);
      b.addBeveledBox('cornice', mX - 1.06, y + 1.75, mZ - 0.86, mX + 1.06, y + 1.90, mZ + 0.86, 0.02, 1.0);
      b.addBox('iron', mX - 0.36, y + 0.04, mZ + 0.79, mX + 0.36, y + 1.55, mZ + 0.84, 0.6);
    }
  } else if (style === 'style-i' && isPrimaryRoof && w >= 3.2 && d >= 3.0) {
    // Cyberpunk Neo-Metro rooftop: twin industrial exhaust stacks, steel comms mast, HVAC pod & glowing rooftop billboard!
    const stX = x1 - Math.min(1.6, w * 0.24);
    const stZ = z0 + Math.min(1.5, d * 0.28);
    // Twin industrial exhaust stacks (signature brutalist cyberpunk skyline silhouette)
    b.addCylinder('iron', stX - 0.45, y + 0.02, y + 3.2, stZ, 0.28, 0.24, 10);
    b.addCylinder('trim', stX - 0.45, y + 2.85, y + 3.25, stZ, 0.31, 0.27, 10);
    b.addCylinder('iron', stX + 0.42, y + 0.02, y + 2.65, stZ + 0.22, 0.24, 0.20, 10);
    b.addCylinder('trim', stX + 0.42, y + 2.35, y + 2.70, stZ + 0.22, 0.27, 0.23, 10);
    // Tall comms antenna mast with glowing beacon tip
    const antX = x0 + Math.min(1.4, w * 0.22);
    const antZ = z0 + Math.min(1.4, d * 0.26);
    b.addCylinder('steel', antX, y + 0.02, y + 5.2, antZ, 0.08, 0.025, 6);
    b.addBox('warmGlow', antX - 0.08, y + 5.1, antZ - 0.08, antX + 0.08, y + 5.32, antZ + 0.08, 0.4);
    // Industrial rooftop machinery bulkhead
    const mX = (x0 + x1) * 0.5;
    const mZ = z0 + Math.min(2.0, d * 0.36);
    b.addBox('shopfront', mX - 1.15, y + 0.02, mZ - 0.9, mX + 1.15, y + 1.65, mZ + 0.9, 1.4);
    b.addBox('steel', mX - 1.22, y + 1.65, mZ - 0.96, mX + 1.22, y + 1.82, mZ + 0.96, 1.0);
    // Glowing rooftop neon marquee sign facing the street (+Z)
    if (w >= 4.2) {
      const signW = Math.min(4.6, w * 0.58);
      const signZ = z1 - 0.55;
      b.addBox('iron', mX - signW * 0.5, y + 0.72, signZ - 0.14, mX + signW * 0.5, y + 2.15, signZ + 0.06, 1.0);
      b.addQuad('rooftopSign', [mX - signW * 0.48, y + 0.78, signZ + 0.08], [mX + signW * 0.48, y + 0.78, signZ + 0.08], [mX + signW * 0.48, y + 2.08, signZ + 0.08], [mX - signW * 0.48, y + 2.08, signZ + 0.08], 1, 1);
      for (const sx of [-signW * 0.38, signW * 0.38]) {
        b.addCylinder('steel', mX + sx, y + 0.02, y + 0.78, signZ - 0.04, 0.06, 0.06, 6);
      }
    }
  } else if (style === 'style-g' && isPrimaryRoof && w >= 3.2 && d >= 3.0) {
    // Chinese Urban Block rooftop: stairwell bulkhead + horizontal stainless solar water tank + ladder + TV antenna!
    const bhX = x1 - Math.min(2.4, w * 0.26);
    const bhZ = z0 + Math.min(2.2, d * 0.30);
    const bhW = Math.min(2.8, w * 0.26);
    const bhD = Math.min(2.2, d * 0.26);
    const bhH = 2.1;
    b.addBox('upperWall', bhX - bhW * 0.5, y + 0.02, bhZ - bhD * 0.5, bhX + bhW * 0.5, y + bhH, bhZ + bhD * 0.5, 1.4);
    b.addBeveledBox('cornice', bhX - bhW * 0.54, y + bhH, bhZ - bhD * 0.54, bhX + bhW * 0.54, y + bhH + 0.14, bhZ + bhD * 0.54, 0.015, 1.0);
    // Bulkhead doorway
    b.addBox('iron', bhX - 0.40, y + 0.04, bhZ + bhD * 0.5 - 0.02, bhX + 0.40, y + 1.65, bhZ + bhD * 0.5 + 0.04, 0.6);
    // Horizontal cylindrical solar water heater tank + angled evacuated glass solar collector panel atop bulkhead!
    b.addOrientedCylinder('steel', [bhX - 0.65, y + bhH + 0.55, bhZ - 0.15], [bhX + 0.65, y + bhH + 0.55, bhZ - 0.15], 0.34, 0.34, 14);
    b.addBox('iron', bhX - 0.55, y + bhH + 0.14, bhZ - 0.36, bhX - 0.47, y + bhH + 0.36, bhZ + 0.10, 0.5);
    b.addBox('iron', bhX + 0.47, y + bhH + 0.14, bhZ - 0.36, bhX + 0.55, y + bhH + 0.36, bhZ + 0.10, 0.5);
    b.addQuad(
      'upperGlass',
      [bhX - 0.62, y + bhH + 0.16, bhZ + 0.52],
      [bhX + 0.62, y + bhH + 0.16, bhZ + 0.52],
      [bhX + 0.62, y + bhH + 0.56, bhZ - 0.06],
      [bhX - 0.62, y + bhH + 0.56, bhZ - 0.06],
      1.0,
      1.0
    );
    for (const dx of [-0.58, 0.58]) {
      b.addOrientedCylinder('iron', [bhX + dx, y + bhH + 0.15, bhZ + 0.52], [bhX + dx, y + bhH + 0.56, bhZ - 0.06], 0.02, 0.02, 6);
    }
    // Roof access iron ladder along side of bulkhead
    const lx = bhX + bhW * 0.5 + 0.06;
    b.addBox('iron', lx, y + 0.05, bhZ - 0.18, lx + 0.03, y + bhH + 0.42, bhZ - 0.14, 0.4);
    b.addBox('iron', lx, y + 0.05, bhZ + 0.14, lx + 0.03, y + bhH + 0.42, bhZ + 0.18, 0.4);
    for (let ry = y + 0.32; ry < y + bhH + 0.25; ry += 0.30) {
      b.addBox('iron', lx, ry, bhZ - 0.16, lx + 0.03, ry + 0.025, bhZ + 0.16, 0.4);
    }
    // Slender rooftop TV antenna mast near corner
    const ax = x0 + 0.75;
    const az = z0 + 0.75;
    b.addCylinder('iron', ax, y + 0.02, y + 2.65, az, 0.024, 0.016, 6);
    b.addBox('iron', ax - 0.48, y + 2.25, az - 0.012, ax + 0.48, y + 2.28, az + 0.012, 0.4);
    b.addBox('iron', ax - 0.32, y + 2.52, az - 0.012, ax + 0.32, y + 2.55, az + 0.012, 0.4);
  } else if (style === 'style-f' && isPrimaryRoof && w >= 2.8 && d >= 2.6) {
    // Mumbai rooftop overhead water tank on concrete plinth piers + feeder pipe + stairwell bulkhead
    const tX = x0 + Math.min(1.5, w * 0.30);
    const tZ = z0 + Math.min(1.4, d * 0.32);
    b.addBox('cornice', tX - 0.62, y + 0.02, tZ - 0.56, tX + 0.62, y + 0.45, tZ + 0.56, 1.0);
    b.addCylinder('iron', tX, y + 0.45, y + 1.62, tZ, 0.56, 0.56, 16);
    b.addCylinder('steel', tX, y + 1.62, y + 1.72, tZ, 0.58, 0.46, 16);
    b.addOrientedCylinder('steel', [tX + 0.52, y + 0.55, tZ], [tX + 1.15, y + 0.06, tZ], 0.032, 0.032, 6);
    if (w >= 4.8 && d >= 3.8) {
      const bhX = x1 - 1.5;
      const bhZ = z0 + 1.4;
      b.addBox('upperWall', bhX - 0.95, y + 0.02, bhZ - 0.75, bhX + 0.95, y + 1.85, bhZ + 0.75, 1.3);
      b.addBeveledBox('cornice', bhX - 1.0, y + 1.85, bhZ - 0.80, bhX + 1.0, y + 1.98, bhZ + 0.80, 0.015, 1.0);
      b.addBox('iron', bhX - 0.36, y + 0.04, bhZ + 0.74, bhX + 0.36, y + 1.55, bhZ + 0.79, 0.6);
    }
  } else if (isPrimaryRoof && w >= 2.8 && d >= 2.6) {
    const skW = Math.min(w - 2.0, 2.8);
    const skD = Math.min(d - 2.0, 1.8);
    if (skW >= 1.1 && skD >= 0.9) {
      b.addBox('cornice', midX - skW * 0.5, y + 0.025, midZ - skD * 0.5, midX + skW * 0.5, y + 0.30, midZ + skD * 0.5, 1.0);
      b.addBox('iron', midX - skW * 0.5 - 0.03, y + 0.30, midZ - skD * 0.5 - 0.03, midX + skW * 0.5 + 0.03, y + 0.38, midZ + skD * 0.5 + 0.03, 0.8);
      b.addBox('upperGlass', midX - skW * 0.46, y + 0.38, midZ - skD * 0.46, midX + skW * 0.46, y + 0.44, midZ + skD * 0.46, 1.0);
      const ribs = Math.max(2, Math.round(skW / 0.72));
      for (let r = 1; r < ribs; r++) {
        const rx = midX - skW * 0.46 + (skW * 0.92 * r) / ribs;
        b.addBox('iron', rx - 0.02, y + 0.38, midZ - skD * 0.48, rx + 0.02, y + 0.46, midZ + skD * 0.48, 0.5);
      }
    }

    const chX = x0 + Math.min(1.2, w * 0.25);
    const chZ = z0 + Math.min(1.1, d * 0.25);
    if (style === 'style-c') {
      // Tokyo rooftop architecture: elevator stairwell bulkhead + dual commercial HVAC chillers + water tank + safety handrail + antenna
      if (w >= 3.6 && d >= 3.2) {
        const bhX = x0 + Math.min(1.85, w * 0.30);
        const bhZ = z0 + Math.min(1.65, d * 0.30);
        const bhW = Math.min(2.3, w * 0.32);
        const bhD = Math.min(1.9, d * 0.28);
        const bhH = 1.95;
        b.addBox('upperWall', bhX - bhW * 0.5, y + 0.02, bhZ - bhD * 0.5, bhX + bhW * 0.5, y + bhH, bhZ + bhD * 0.5, 1.4);
        b.addBeveledBox('iron', bhX - bhW * 0.54, y + bhH, bhZ - bhD * 0.54, bhX + bhW * 0.54, y + bhH + 0.12, bhZ + bhD * 0.54, 0.015, 1.0);
        b.addBox('iron', bhX - 0.36, y + 0.04, bhZ + bhD * 0.5 - 0.02, bhX + 0.36, y + 1.55, bhZ + bhD * 0.5 + 0.04, 0.6);
        // Japanese rooftop fiberglass/steel water tank atop bulkhead or beside it
        const tkX = x1 - Math.min(1.45, w * 0.24);
        const tkZ = z0 + Math.min(1.45, d * 0.26);
        b.addBox('iron', tkX - 0.55, y + 0.02, tkZ - 0.45, tkX + 0.55, y + 0.42, tkZ + 0.45, 0.8);
        b.addBox('trim', tkX - 0.52, y + 0.42, tkZ - 0.42, tkX + 0.52, y + 1.38, tkZ + 0.42, 1.2);
        b.addCylinder('steel', tkX, y + 1.38, y + 1.52, tkZ, 0.24, 0.22, 10);
      }
      // Dual commercial HVAC condenser bank with dark fan grilles
      const hvX = x1 - Math.min(1.8, w * 0.30);
      const hvZ = z1 - Math.min(1.5, d * 0.28);
      for (const ox of [-0.52, 0.52]) {
        if (hvX + ox - 0.42 < x0 + 0.4 || hvX + ox + 0.42 > x1 - 0.4) continue;
        b.addBox('steel', hvX + ox - 0.38, y + 0.06, hvZ - 0.28, hvX + ox + 0.38, y + 0.92, hvZ + 0.28, 1.0);
        b.addBox('iron', hvX + ox - 0.30, y + 0.92, hvZ - 0.22, hvX + ox + 0.30, y + 0.97, hvZ + 0.22, 0.6);
        b.addBox('iron', hvX + ox - 0.26, y + 0.20, hvZ + 0.27, hvX + ox + 0.26, y + 0.78, hvZ + 0.30, 0.6);
      }
      // Exhaust flue + TV antenna mast + steel parapet safety rail
      b.addBox('cornice', chX - 0.28, y + 0.025, chZ - 0.28, chX + 0.28, y + 0.52, chZ + 0.28, 0.8);
      b.addCylinder('steel', chX, y + 0.52, y + 1.75, chZ, 0.13, 0.12, 12);
      b.addCylinder('iron', chX, y + 1.75, y + 1.88, chZ, 0.20, 0.05, 12);
      const ax = x1 - 0.65;
      const az = z1 - 0.65;
      b.addCylinder('iron', ax, y + 0.04, y + 2.55, az, 0.024, 0.014, 6);
      b.addBox('iron', ax - 0.44, y + 2.15, az - 0.012, ax + 0.44, y + 2.18, az + 0.012, 0.4);
      b.addBox('iron', ax - 0.28, y + 2.40, az - 0.012, ax + 0.28, y + 2.43, az + 0.012, 0.4);
      // Crisp tubular rooftop safety guardrail along front parapet
      if (southSpans.length > 0 && w >= 3.2) {
        const railY = y + paraH + 0.62;
        b.addBox('iron', x0 + 0.30, railY, z1 - 0.16, x1 - 0.30, railY + 0.035, z1 - 0.12, 0.5);
        b.addBox('iron', x0 + 0.30, railY - 0.30, z1 - 0.16, x1 - 0.30, railY - 0.27, z1 - 0.12, 0.5);
        const posts = Math.max(3, Math.round((w - 0.6) / 1.5) + 1);
        for (let pi = 0; pi < posts; pi++) {
          const px = x0 + 0.30 + ((w - 0.60) * pi) / (posts - 1);
          b.addBox('iron', px - 0.018, y + paraH, z1 - 0.16, px + 0.018, railY + 0.03, z1 - 0.12, 0.4);
        }
      }
    } else {
      b.addBox('upperWall', chX - 0.50, y + 0.025, chZ - 0.28, chX + 0.50, y + 1.15, chZ + 0.28, 1.3);
      b.addBeveledBox('cornice', chX - 0.56, y + 1.15, chZ - 0.34, chX + 0.56, y + 1.26, chZ + 0.34, 0.016, 1.0);
      for (const dx of [-0.26, 0, 0.26]) {
        b.addCylinder('planterPot', chX + dx, y + 1.26, y + 1.56, chZ, 0.088, 0.072, 10);
        b.addCylinder('iron', chX + dx, y + 1.56, y + 1.62, chZ, 0.10, 0.085, 10);
      }
    }
  } else if (!isPrimaryRoof && w >= 2.6 && d >= 2.2 && (style === 'style-b' || style === 'style-c' || style === 'style-d' || style === 'style-g')) {
    // Landscaped setback penthouse roof deck terrace with cedar planter boxes, greenery & pergola!
    b.addBox('accentWood', x0 + 0.28, y + 0.025, z0 + 0.28, x1 - 0.28, y + 0.09, z1 - 0.28, 1.4);
    for (const px of [x0 + 0.65, x1 - 0.65]) {
      const pz = z1 - 0.55;
      if (px > x0 + 0.35 && px < x1 - 0.35) {
        b.addBox('counterWood', px - 0.28, y + 0.09, pz - 0.22, px + 0.28, y + 0.44, pz + 0.22, 0.8);
        if (foliage) {
          foliage.addPottedPlant(px, y + 0.43, pz, 0.46, Math.round(px * 29 + pz * 17), 'emerald');
        }
      }
    }
    // Subtle dark-iron roof deck pergola frame on wide setback terraces
    if (w >= 4.0 && d >= 3.0) {
      const pX0 = midX - 1.3;
      const pX1 = midX + 1.3;
      const pZ0 = midZ - 0.9;
      const pZ1 = midZ + 0.9;
      for (const px of [pX0, pX1]) {
        for (const pz of [pZ0, pZ1]) {
          b.addBox('iron', px - 0.04, y + 0.09, pz - 0.04, px + 0.04, y + 2.25, pz + 0.04, 0.5);
        }
      }
      b.addBox('iron', pX0, y + 2.22, pZ0 - 0.04, pX1, y + 2.30, pZ0 + 0.04, 0.5);
      b.addBox('iron', pX0, y + 2.22, pZ1 - 0.04, pX1, y + 2.30, pZ1 + 0.04, 0.5);
      for (let i = 0; i <= 4; i++) {
        const rx = pX0 + ((pX1 - pX0) * i) / 4;
        b.addBox('accentWood', rx - 0.03, y + 2.26, pZ0 - 0.12, rx + 0.03, y + 2.34, pZ1 + 0.12, 0.5);
      }
    }
  } else if (!isPrimaryRoof && w >= 2.2 && d >= 2.0 && style !== 'style-a') {
    b.addBox('iron', midX - 0.32, y + 0.025, midZ - 0.28, midX + 0.32, y + 0.32, midZ + 0.28, 0.8);
    b.addBeveledBox('steel', midX - 0.36, y + 0.32, midZ - 0.32, midX + 0.36, y + 0.39, midZ + 0.32, 0.014, 0.8);
  }

  // Commercial rooftop HVAC condenser bank on wide flat roofs (NYC, Tokyo, Mumbai, Chinese)
  if (isPrimaryRoof && w >= 4.4 && d >= 3.4 && (style === 'style-b' || style === 'style-c' || style === 'style-d' || style === 'style-g')) {
    const hvX = x0 + Math.min(1.45, w * 0.24);
    const hvZ = z1 - Math.min(1.75, d * 0.28);
    for (let u = 0; u < 2; u++) {
      const ux = hvX + u * 0.92;
      if (ux + 0.45 > x1 - 0.6) break;
      b.addBeveledBox('steel', ux - 0.38, y + 0.04, hvZ - 0.32, ux + 0.38, y + 0.78, hvZ + 0.32, 0.015, 0.7);
      b.addCylinder('iron', ux, y + 0.77, y + 0.82, hvZ, 0.24, 0.24, 12);
      b.addBox('iron', ux - 0.30, y + 0.14, hvZ + 0.31, ux + 0.30, y + 0.62, hvZ + 0.34, 0.5);
    }
  }
}

/**
 * Builds underside soffits on cantilevered overhangs (e.g., Corner Bistro covered arcade!)
 * plus grounded fluted cast-iron colonnade columns with stone plinths & capitals.
 */
function buildSoffitPatch(
  b: MaterialGeometryBatcher<ShopMatKey>,
  patch: MergedExteriorPatch,
  allBoxes: MassingBox[],
  arcadeColumns: [number, number][]
): void {
  const { u0: x0, u1: x1, v0: z0, v1: z1 } = patch.rect;
  const y = patch.plane;
  if (y < 0.3) return;
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < 0.25 || d < 0.25) return;

  // Coffered plaster underside soffit + perimeter arcade fascia beam
  b.addBox('cornice', x0 + 0.02, y - 0.04, z0 + 0.02, x1 - 0.02, y + 0.02, z1 - 0.02, 1.4);
  b.addBox('cornice', x0 + 0.04, y - 0.11, z0 + 0.04, x1 - 0.04, y - 0.04, z0 + 0.16, 1.2);
  b.addBox('cornice', x0 + 0.04, y - 0.11, z1 - 0.16, x1 - 0.04, y - 0.04, z1 - 0.04, 1.2);
  b.addBox('cornice', x0 + 0.04, y - 0.11, z0 + 0.16, x0 + 0.16, y - 0.04, z1 - 0.16, 1.2);
  b.addBox('cornice', x1 - 0.16, y - 0.11, z0 + 0.16, x1 - 0.04, y - 0.04, z1 - 0.16, 1.2);

  // Warm recessed soffit downlights
  const nx = Math.max(1, Math.floor(w / 2.2));
  const nz = Math.max(1, Math.floor(d / 2.2));
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const lx = x0 + ((ix + 0.5) * w) / nx;
      const lz = z0 + ((iz + 0.5) * d) / nz;
      b.addCylinder('brass', lx, y - 0.055, y - 0.035, lz, 0.09, 0.09, 12);
      b.addCylinder('warmGlow', lx, y - 0.062, y - 0.045, lz, 0.072, 0.072, 12);
    }
  }

  // Grounding classical cast-iron colonnade columns under outer corners of overhangs (zero floating feel!)
  if (y >= 2.2 && y <= GROUND_STORY_H + 0.6 && (w >= 0.85 || d >= 0.85)) {
    const corners: [number, number][] = [
      [x0 + 0.24, z0 + 0.24],
      [x1 - 0.24, z0 + 0.24],
      [x0 + 0.24, z1 - 0.24],
      [x1 - 0.24, z1 - 0.24],
    ];
    for (const [cx, cz] of corners) {
      if (!pointNearAnyGroundBox(allBoxes, cx, cz, 0.42)) {
        // Molded stone base pedestal + fluted dark cast-iron column + brass collar + abacus capital
        b.addBeveledBox('cornice', cx - 0.18, -0.004, cz - 0.18, cx + 0.18, 0.34, cz + 0.18, 0.015, 0.8);
        b.addCylinder('iron', cx, 0.34, 0.48, cz, 0.145, 0.115, 12);
        b.addCylinder('iron', cx, 0.48, y - 0.24, cz, 0.102, 0.088, 14);
        b.addCylinder('brass', cx, y - 0.28, y - 0.22, cz, 0.115, 0.115, 12);
        b.addCylinder('iron', cx, y - 0.22, y - 0.13, cz, 0.105, 0.145, 12);
        b.addBeveledBox('cornice', cx - 0.18, y - 0.13, cz - 0.18, cx + 0.18, y - 0.03, cz + 0.18, 0.014, 0.8);
        arcadeColumns.push([cx, cz]);
      }
    }
  }
}

/**
 * Generates the complete, 100% dynamic Facade Crafter PBR scene from any MassingState.
 */
// Independent Tokyo restaurant grammar. No European boutique storefront components.
function isTokyoRestaurant(style:StyleKey,spec?:BuildingSpec):boolean {
  return style==='style-c' && !!spec && ['Ramen shop','Sushi bar','Izakaya'].includes(spec.business);
}
function tokyoOpening(b:MaterialGeometryBatcher<ShopMatKey>,f:FacadeFrame,a:number,z:number,lo:number,hi:number,glass:ShopMatKey='vitrineGlass',door=false):void {
  if(z-a<.24||hi-lo<.28)return;
  f.addBox(b,'iron',a,lo,-.18,a+.045,hi,.035);
  f.addBox(b,'iron',z-.045,lo,-.18,z,hi,.035);
  f.addBox(b,'iron',a,hi-.045,-.18,z,hi,.035);
  f.addBox(b,'iron',a,lo,-.18,z,lo+.045,.035);
  f.addQuad(b,glass,a+.045,lo+.045,z-.045,hi-.045,-.06);
  const c=(a+z)/2;
  f.addBox(b,'iron',c-.023,lo,-.10,c+.023,hi,.012);
  if(door){
    for(const x of [c-.083,c+.083]){
      for(const y of [lo+.91,lo+1.14])f.addBox(b,'steel',x-.012,y,-.06,x+.012,y+.022,.018);
    }
    f.addBox(b,'steel',c-.10,lo+.90,.018,c-.065,lo+1.17,.065);
    f.addBox(b,'steel',c+.065,lo+.90,.018,c+.10,lo+1.17,.065);
  }
}
function tokyoAC(b:MaterialGeometryBatcher<ShopMatKey>,f:FacadeFrame,s:number,y:number,depth=.32):void {
  f.addBox(b,'porcelain',s-.38,y,.06,s+.38,y+.48,depth);
  f.addBox(b,'iron',s-.30,y+.065,depth,s+.14,y+.41,depth+.018);
  for(let j=0;j<6;j++)f.addBox(b,'steel',s-.27,y+.09+j*.05,depth+.018,s+.11,y+.106+j*.05,depth+.028);
  f.addBox(b,'steel',s-.31,y-.05,.02,s+.31,y,depth+.03);
  f.addBox(b,'iron',s+.24,y+.48,.045,s+.28,y+.80,.09);
}
function tokyoBalcony(b:MaterialGeometryBatcher<ShopMatKey>,f:FacadeFrame,lo:number,solid:boolean){
  const l=.1,r=f.width-.1,d=.95;
  f.addBox(b,'upperWall',l,lo+.01,0,r,lo+.15,d);
  f.addBox(b,'iron',l,lo+.15,d-.055,r,lo+.21,d);
  const count=Math.ceil((r-l)/1.25);
  for(let i=0;i<=count;i++){
    const x=l+.025+(r-l-.05)*i/count;
    f.addBox(b,'iron',x-.022,lo+.21,d-.05,x+.022,lo+1.23,d);
    if(i<count){
      const next=x+(r-l-.05)/count;
      if(solid)f.addBox(b,'upperWall',x+.022,lo+.21,d-.095,next-.022,lo+1.02,d-.012);
      else for(let j=1;j<10;j++){
        const s=x+(next-x)*j/10;
        f.addBox(b,'iron',s-.012,lo+.21,d-.04,s+.012,lo+1.23,d-.014);
      }
    }
  }
  for(const x of [l,r-.05]){
    f.addBox(b,'upperWall',x,lo+.15,0,x+.05,lo+1.23,d-.055);
    f.addBox(b,'iron',x,lo+1.23,0,x+.05,lo+1.28,d-.055);
  }
  f.addBox(b,'iron',l,lo+1.23,d-.055,r,lo+1.28,d+.01);
}
function buildTokyoUpper(
  b: MaterialGeometryBatcher<ShopMatKey>,
  f: FacadeFrame,
  y0: number,
  y1: number,
  spec: BuildingSpec,
  foliage?: BotanicalFoliageBatcher
): void {
  const w = f.width,
    front = f.dir === '+z',
    side = f.dir === '+x' || f.dir === '-x';
  const r = seeded(spec.seed + Math.round(w * 73) + Math.round(y0 * 191) + (front ? 1 : side ? 2 : 3));
  const wall: ShopMatKey = 'upperWall';
  let floorIdx = 0;

  for (let lo = y0; lo < y1 - 0.12; ) {
    const k = Math.floor((lo - 3.8 + 0.05) / 3.4),
      grid = 3.8 + (k + 1) * 3.4;
    const hi = Math.min(y1, grid > lo + 0.5 ? grid : lo + 3.4),
      h = hi - lo;
    const isTop = hi >= y1 - 0.15;
    const balcony = front && w >= 3 && h >= 2.65 && (spec.type === 'Mixed-use' || spec.type === 'Apartment');
    if (balcony) tokyoBalcony(b, f, lo, seeded(spec.seed + 79)() > 0.5);

    const n = Math.max(1, Math.round(w / (front ? 3.0 : 4.0)));
    const dividerEvery = n >= 5 ? 2 : 1;

    for (let i = 0; i < n; i++) {
      const a = (w * i) / n,
        z = (w * (i + 1)) / n,
        bw = z - a;
      const cellSeed = spec.seed + floorIdx * 101 + i * 37 + (front ? 7 : 19);

      // Vertical architectural pilaster fins & apartment privacy dividers on wide facades!
      if (front && n >= 4 && i > 0 && i % dividerEvery === 0) {
        f.addBox(b, 'cornice', a - 0.11, lo, 0.0, a + 0.11, hi, 0.14, 0.9);
        if (balcony) {
          // Frosted-steel apartment balcony privacy partition screen (breaks up the endless ribbon!)
          f.addBox(b, 'steel', a - 0.025, lo + 0.16, 0.02, a + 0.025, lo + 2.05, 0.88, 0.6);
          f.addBox(b, 'iron', a - 0.032, lo + 2.02, 0.02, a + 0.032, lo + 2.07, 0.90, 0.4);
        }
      }

      // Side elevation: crisp vertical glazed stairwell shaft in bay 0 + staggered (non-cloned!) AC units
      if (side && i === 0 && bw >= 1.4 && h >= 2.25) {
        const sw = Math.min(0.92, bw * 0.44);
        const sm = (a + z) * 0.5;
        const sl = sm - sw * 0.5,
          sr = sm + sw * 0.5;
        const stBot = lo + 0.42,
          stTop = hi - 0.35;
        f.addBox(b, wall, a, lo, -0.23, sl, hi, 0, 1.65);
        f.addBox(b, wall, sr, lo, -0.23, z, hi, 0, 1.65);
        f.addBox(b, wall, sl, lo, -0.23, sr, stBot, 0, 1.65);
        f.addBox(b, wall, sl, stTop, -0.23, sr, hi, 0, 1.65);
        // Frosted stairwell ribbon window with subtle horizontal mullions & warm stair landing glow
        f.addBox(b, 'iron', sl, stBot, -0.14, sr, stTop, -0.05, 0.5);
        f.addQuad(b, 'upperGlass', sl + 0.04, stBot + 0.04, sr - 0.04, stTop - 0.04, -0.04);
        f.addBox(b, floorIdx % 2 === 0 ? 'upperRoomWarm' : 'upperRoomDim', sl + 0.04, stBot + 0.04, -0.22, sr - 0.04, stTop - 0.04, -0.18);
        f.addBox(b, 'iron', sl, (stBot + stTop) * 0.5 - 0.02, -0.05, sr, (stBot + stTop) * 0.5 + 0.02, -0.01, 0.4);
        continue;
      }

      const serviceBlank = side && r() < 0.28;
      const ww = Math.min(bw - 0.52, front ? 2.0 : 1.25);
      if (h < 2.25 || ww < 0.6 || serviceBlank) {
        f.addBox(b, wall, a, lo, -0.23, z, hi, 0, 1.65);
        // Stagger AC units on only ~45% of blank side bays so they never look cloned
        if (serviceBlank && bw > 1.1 && h > 2.25 && hash2(cellSeed, 13) < 0.45) {
          tokyoAC(b, f, (a + z) * 0.5 + (hash2(cellSeed, 29) - 0.5) * 0.35, lo + 0.35);
        }
        continue;
      }

      const l = (a + z - ww) * 0.5,
        rr = l + ww,
        sill = lo + (balcony ? 0.18 : 0.88),
        head = Math.min(hi - 0.42, sill + (balcony ? 2.03 : front ? 1.22 : 0.92));
      f.addBox(b, wall, a, lo, -0.23, l, hi, 0, 1.65);
      f.addBox(b, wall, rr, lo, -0.23, z, hi, 0, 1.65);
      f.addBox(b, wall, l, lo, -0.23, rr, sill, 0, 1.65);
      f.addBox(b, wall, l, head, -0.23, rr, hi, 0, 1.65);
      tokyoOpening(b, f, l, rr, sill, head, 'upperGlass');

      // Varied apartment interior life: mix of warm lit vs dim rooms + curtains / blinds so no two windows match!
      const isLit = hash2(cellSeed, 41) > 0.54;
      f.addBox(b, isLit ? 'upperRoomWarm' : 'upperRoomDim', l + 0.04, sill + 0.04, -0.24, rr - 0.04, head - 0.04, -0.21);
      const treatRoll = hash2(cellSeed, 53);
      if (treatRoll < 0.42) {
        // Soft drawn light curtains framing one or both sides of the apartment window
        const cw = ww * (0.20 + hash2(cellSeed, 59) * 0.18);
        f.addBox(b, 'curtain', l + 0.05, sill + 0.06, -0.18, l + 0.05 + cw, head - 0.06, -0.13, 0.5);
        if (treatRoll < 0.24) {
          f.addBox(b, 'curtain', rr - 0.05 - cw, sill + 0.06, -0.18, rr - 0.05, head - 0.06, -0.13, 0.5);
        }
      } else if (treatRoll < 0.72) {
        // Half-drawn wooden/fabric roller blind
        const drop = (head - sill) * (0.20 + hash2(cellSeed, 67) * 0.48);
        f.addBox(b, 'curtain', l + 0.05, head - 0.05 - drop, -0.17, rr - 0.05, head - 0.05, -0.13, 0.5);
      }

      f.addBox(b, 'steel', l - 0.06, sill - 0.035, -0.03, rr + 0.06, sill, 0.095);

      // Lived-in per-bay Japanese residential variety (no two units identical!):
      // glass sunroom veranda, slatted cedar privacy screen, draped futon + hisashi rain hood, or laundry + plants!
      if (balcony) {
        const bayStyle = hash2(cellSeed, 83);
        const encTop = Math.min(hi - 0.12, head + 0.18);
        if (bayStyle < 0.24) {
          // 1. Frosted aluminum glass-enclosed sunroom veranda (breaks up the open balcony rhythm!)
          const b0 = Math.max(a + 0.08, l - 0.18);
          const b1 = Math.min(z - 0.08, rr + 0.18);
          f.addBox(b, 'cornice', b0, encTop, 0.0, b1, encTop + 0.09, 0.96, 0.9);
          for (const frac of [0, 0.34, 0.67, 1]) {
            const px = b0 + (b1 - b0) * frac;
            f.addBox(b, 'steel', px - 0.022, lo + 0.98, 0.88, px + 0.022, encTop, 0.94, 0.5);
          }
          f.addBox(b, 'steel', b0, lo + 0.98, 0.88, b1, lo + 1.03, 0.94, 0.5);
          f.addBox(b, 'steel', b0, encTop - 0.05, 0.88, b1, encTop, 0.94, 0.5);
          f.addQuad(b, 'upperGlass', b0 + 0.04, lo + 1.03, b1 - 0.04, encTop - 0.05, 0.91);
          addHangingLaundryLine(b, f, b0 + 0.16, b1 - 0.16, encTop - 0.18, 0.62, cellSeed + 11);
        } else if (bayStyle < 0.48) {
          // 2. Warm vertical slatted cedar privacy louver screen + floor AC + potted fern
          const scr0 = l - 0.08;
          const scr1 = l + Math.min(0.95, ww * 0.48);
          const slats = Math.max(4, Math.round((scr1 - scr0) / 0.13));
          for (let sl = 0; sl <= slats; sl++) {
            const sx = scr0 + ((scr1 - scr0) * sl) / slats;
            f.addBox(b, 'accentWood', sx - 0.022, lo + 0.96, 0.86, sx + 0.022, encTop - 0.06, 0.93, 0.6);
          }
          f.addBox(b, 'iron', scr0 - 0.02, encTop - 0.08, 0.85, scr1 + 0.02, encTop - 0.04, 0.94, 0.5);
          tokyoAC(b, f, rr - 0.34, lo + 0.18);
          if (foliage) {
            const pPt = f.pt((scr1 + rr) * 0.5, lo + 0.16, 0.54);
            b.addCylinder('planterPot', pPt[0], pPt[1], pPt[1] + 0.24, pPt[2], 0.11, 0.14, 8);
            foliage.addPottedPlant(pPt[0], pPt[1] + 0.23, pPt[2], 0.34, cellSeed + 17, 'fern');
          }
        } else if (bayStyle < 0.72) {
          // 3. Iconic Japanese air-drying futon blanket draped over the balcony rail + metal hisashi rain hood!
          const futonMat: ShopMatKey = hash2(cellSeed, 91) < 0.38 ? 'denim' : hash2(cellSeed, 91) < 0.72 ? 'trim' : 'rose';
          const fx0 = l + ww * 0.18;
          const fx1 = Math.min(rr - 0.12, fx0 + 1.05);
          f.addBeveledBox(b, futonMat, fx0, lo + 0.52, 0.86, fx1, lo + 1.12, 1.03, 0.025, 0.8);
          // Angled corrugated metal hisashi sun/rain visor over the sliding door
          f.addBox(b, 'iron', l - 0.12, head + 0.06, 0.0, rr + 0.12, head + 0.13, 0.58, 0.7);
          f.addBox(b, 'steel', l - 0.10, head + 0.02, 0.02, l - 0.06, head + 0.08, 0.50, 0.5);
          f.addBox(b, 'steel', rr + 0.06, head + 0.02, 0.02, rr + 0.10, head + 0.08, 0.50, 0.5);
        } else {
          // 4. Open veranda with steel laundry drying poles, hanging garments, potted plant & patio chair
          f.addBox(b, 'steel', l + 0.10, lo + 0.96, 0.76, l + 0.13, lo + 1.66, 0.79, 0.4);
          f.addBox(b, 'steel', rr - 0.13, lo + 0.96, 0.76, rr - 0.10, lo + 1.66, 0.79, 0.4);
          addHangingLaundryLine(b, f, l + 0.12, rr - 0.12, lo + 1.56, 0.77, cellSeed + 31);
          if (foliage) {
            const pPt = f.pt(l + 0.34, lo + 0.16, 0.48);
            b.addCylinder('planterPot', pPt[0], pPt[1], pPt[1] + 0.24, pPt[2], 0.11, 0.14, 8);
            foliage.addPottedPlant(pPt[0], pPt[1] + 0.23, pPt[2], 0.32, cellSeed + 23, 'fern');
          }
          const cx = rr - 0.38;
          f.addBox(b, 'accentWood', cx - 0.20, lo + 0.16, 0.34, cx + 0.20, lo + 0.56, 0.70, 0.5);
        }
      } else if (front) {
        // Flush Japanese front window: cantilevered hisashi metal rain visor + occasional AC unit
        if (hash2(cellSeed, 77) < 0.65) {
          f.addBox(b, 'iron', l - 0.10, head + 0.04, 0.0, rr + 0.10, head + 0.11, 0.42, 0.6);
        }
        if (bw >= 2.1 && r() > 0.45) {
          tokyoAC(b, f, (a + z) * 0.5, sill - 0.72);
        }
      }
    }

    // Thicker architectural crowning eyebrow slab on the top floor vs crisp floor joint between mid floors
    if (isTop) {
      f.addBeveledBox(b, 'cornice', -0.04, hi - 0.18, -0.02, w + 0.04, hi + 0.02, 0.26, 0.016, 1.1);
    } else {
      f.addBox(b, 'cornice', 0, hi - 0.06, -0.02, w, hi, 0.055);
    }
    lo = hi;
    floorIdx++;
  }

  if (side && w > 1.5) {
    const a = f.pt(w - 0.24, y0 + 0.08, 0.08),
      z = f.pt(w - 0.24, y1 - 0.06, 0.08);
    b.addOrientedCylinder('steel', a, z, 0.036, 0.036, 8);
    for (let y = y0 + 0.45; y < y1; y += 1.8) f.addBox(b, 'iron', w - 0.28, y, 0.018, w - 0.20, y + 0.045, 0.12);
  }
}
// Both the facade and the interior must agree on the customer circulation aisle.
function tokyoDoorLeft(seed:number,width:number){
  return seeded(seed+Math.round(width*97))()>.5;
}
function buildTokyoRestaurantFront(foliage:BotanicalFoliageBatcher,b:MaterialGeometryBatcher<ShopMatKey>,f:FacadeFrame,lo:number,hi:number,spec:BuildingSpec,primary:boolean,entrances:EntranceSpot[]):number {
  const w=f.width,h=hi-lo,ramen=spec.business==='Ramen shop',sushi=spec.business==='Sushi bar';
  const r=seeded(spec.seed+Math.round(w*97));
  const cladding:ShopMatKey=sushi?'upperWall':'counterWood';
  if(!primary||w<2.1||h<2.7){
    // Side and rear service walls are not copies of the main storefront.
    if(w>2.5&&h>=2.7){
      const a=w*.53,z=Math.min(w-.35,a+1.10),sill=lo+1.30,head=lo+2.02;
      f.addBox(b,'upperWall',0,lo,-.23,a,hi,0,1.5);f.addBox(b,'upperWall',z,lo,-.23,w,hi,0,1.5);
      f.addBox(b,'upperWall',a,lo,-.23,z,sill,0);f.addBox(b,'upperWall',a,head,-.23,z,hi,0);
      tokyoOpening(b,f,a,z,sill,head);
      if(f.dir==='+x'||f.dir==='-x'){
        const s=w*.22;tokyoAC(b,f,s,lo+.28);
        f.addBox(b,'steel',s-.21,hi-.74,.025,s+.21,hi-.32,.32);
        for(let k=0;k<6;k++)f.addBox(b,'iron',s-.17,hi-.70+k*.055,.325,s+.17,hi-.68+k*.055,.347);
        const pipe=f.pt(w-.22,lo+.15,.13),top=f.pt(w-.22,hi+.02,.13);
        b.addOrientedCylinder('steel',pipe,top,.045,.045,10);
      }
    }else f.addBox(b,'upperWall',0,lo,-.23,w,hi,0,1.5);
    return w>2.5&&h>=2.7?1:0;
  }
  const head=Math.min(lo+2.32,hi-.85),doorW=Math.min((sushi?1.35:1.58)+r()*.22,w*.40);
  const leftDoor=tokyoDoorLeft(spec.seed,w);
  const door0=leftDoor?Math.min(.38,w*.08):w-doorW-Math.min(.38,w*.08);
  const door1=door0+doorW;
  const a=leftDoor?door1+.35:.38,z=leftDoor?w-.38:door0-.35;
  const hasWindow=z-a>.65;
  const sill=lo+(sushi?1.35:ramen?.90:1.04);
  const windowHead=head-.10;
  const wall=(a:number,z:number,y0:number,y1:number)=>{if(z>a+.001&&y1>y0+.001)f.addBox(b,cladding,a,y0,-.20,z,y1,.025,1.45)};
  wall(0,w,head,hi);
  const openings=[{a:door0,z:door1,lo:lo+.035,hi:head},...(hasWindow?[{a,z,lo:sill,hi:windowHead}]:[])].sort((a,b)=>a.a-b.a);
  let prev=0;
  for(const op of openings){wall(prev,op.a,lo,head);wall(op.a,op.z,lo,op.lo);wall(op.a,op.z,op.hi,head);prev=op.z;}
  wall(prev,w,lo,head);
  // Narrow aluminum sliding entry and an opaque lower wall, unlike a boutique showcase.
  const entry=ramen?new FacadeFrame(f.dir,f.plane-.68,f.u0,f.u1):f;
  tokyoOpening(b,entry,door0,door1,lo+.035,head,'vitrineGlass',!sushi);
  f.addBox(b,'sidewalk',door0,lo,ramen?-.85:-.25,door1,lo+.038,.21);
  if(hasWindow){
    tokyoOpening(b,f,a,z,sill,windowHead);
    f.addBox(b,'counterWood',a-.04,sill-.05,-.06,z+.04,sill,.10);
    if(sushi||!ramen){
      const slats=Math.max(2,Math.floor((z-a)/.16));
      for(let i=0;i<=slats;i++){const s=a+(z-a)*i/slats;f.addBox(b,'accentWood',s-.021,sill,.015,s+.021,windowHead,.07);}
    }
  }
  // A plaster lintel over sushi, board siding over the pub, a tiled dado at the noodle shop.
  const timber:ShopMatKey=sushi?'accentWood':'counterWood';
  const eave=sushi?.82:ramen?1.06:.74;
  const box=(key:ShopMatKey,x:number,y:number,d:number,x2:number,y2:number,d2:number)=>
    f.addBox(b,key,x,y,d,x2,y2,d2);
  if(sushi){
    // Two sliding lattice leaves with a solid kick panel and a narrow central grip.
    for(let i=0;i<2;i++){
      const l=door0+i*doorW/2, right=l+doorW/2;
      box(timber,l+.01,lo+.05,.036,right-.01,lo+.38,.078);
      for(const y of [lo+.38,lo+.87,lo+1.24,head-.07]){
        box(timber,l+.01,y,.036,right-.01,y+.045,.082);
      }
      for(let j=0;j<=6;j++){
        const x=l+.028+(doorW/2-.056)*j/6;
        box(timber,x-.016,lo+.38,.082,x+.016,head-.025,.114);
      }
    }
  }
  if(!sushi&&!ramen){
    const count=Math.ceil(w/.15);
    for(let i=1;i<count;i++){
      const x=w*i/count;
      box(timber,x-.012,head+.16,.025,x+.012,hi-.015,.05);
    }
  }
  for(const x of [0,door0-.105,door1,w-.105]){
    box(timber,x,lo,.025,x+.105,head+.03,.13);
  }
  if(hasWindow){
    box(timber,a-.04,lo+.06,.025,z+.04,lo+.13,.09);
    if(ramen){
      const count=Math.ceil((z-a)/.32);
      for(let i=0;i<count;i++)for(let j=0;j<4;j++){
        const x=a+i*(z-a)/count;
        box('accentWood',x,lo+.14+j*.17,.025,x+(z-a)/count-.009,lo+.302+j*.17,.047);
      }
    }else{
      const count=Math.ceil((z-a)/.115);
      for(let i=0;i<=count;i++){
        const x=a+i*(z-a)/count;
        box(timber,x-.022,lo+.13,.025,x+.022,sill-.05,.068);
      }
    }
  }
  if(ramen){
    box(timber,0,head+.015,.84,w,head+.10,.97);
    // Sloping sheet-metal roof, standing seams and projecting timber brackets.
    const reach=1.08+r()*.22, rise=.43;
    const slope=(key:ShopMatKey,x:number,width:number,t:number,offset:number)=>{
      const geo=new THREE.BoxGeometry(width,t,Math.hypot(reach,rise));
      const matrix=new THREE.Matrix4().makeRotationX(Math.atan2(rise,reach));
      matrix.setPosition(...f.pt(x,head+.17+rise/2+offset,reach/2));
      b.addGeometry(key,geo,matrix);
      geo.dispose();
    };
    slope('counterWood',w/2,w,.095,0);
    slope('roof',w/2,w+.04,.038,.066);
    const bays=Math.ceil(w/.34);
    for(let k=0;k<=bays;k++)slope('iron',w*k/bays,.022,.035,.103);
    box('iron',-.03,head+.10,reach,w+.03,head+.25,reach+.07);
    for(const x of [.085,door0-.05,door1+.05,w-.085]){
      box(timber,x-.05,head+.02,.025,x+.05,head+.12,reach);
      b.addOrientedCylinder(timber,f.pt(x,head-.42,.115),f.pt(x,head+.02,.82),.047,.047,6);
    }
    // A framed transom behind the shop name.
    const n=Math.ceil(w/.135);
    for(let i=0;i<n;i++){
      const x=w*i/n;
      box('counterWood',x,head+.70,.025,x+w/n-.012,hi-.04,.081);
    }
    if(spec.signage!==false){
      const span=Math.min(3.3,w-.56),cx=leftDoor?w*.46:w*.54;
      const top=hi-.075, bottom=head+.74;
      if(top>bottom+.18){
        box(timber,cx-span/2-.045,bottom-.04,.081,cx+span/2+.045,top+.04,.198);
        f.addQuad(b,'fasciaSign',cx-span/2,bottom,cx+span/2,top,.20,true);
      }
    }
    // Shaded ticket bay, waiting bench and recessed sliding doors.
    const x=leftDoor?w-.48:.48;
    box('curb',x-.34,lo,.14,x+.34,lo+.11,.76);
    box('steel',x-.305,lo+.11,.18,x+.305,lo+1.67,.68);
    box('porcelain',x-.28,lo+.2,.68,x+.28,lo+1.63,.704);
    box('iron',x-.25,lo+.68,.704,x+.25,lo+1.59,.72);
    box('warmGlow',x-.22,lo+1.37,.72,x+.22,lo+1.56,.73);
    for(let j=0;j<6;j++)for(let k=0;k<4;k++){
      const u=x-.22+k*.115,y=lo+.735+j*.1;
      box(j===5?'flowerRed':j===4?'pastryGold':'porcelain',u,y,.72,u+.095,y+.071,.74);
    }
    for(let j=0;j<6;j++)for(let k=0;k<4;k++){
      const u=x-.21+k*.115,y=lo+.735+j*.1;
      box('iron',u,y+.035,.74,u+.055,y+.045,.742);
      box('bottleGreen',u+.06,y+.009,.74,u+.076,y+.022,.742);
    }
    if(spec.signage!==false)f.addQuad(b,'jpMenu',x-.24,lo+1.385,x-.14,lo+1.545,.732,true);
    box('steel',x-.11,lo+1.405,.73,x+.17,lo+1.43,.735);
    box('iron',x+.11,lo+.55,.704,x+.22,lo+.615,.723);
    box('iron',x-.20,lo+.39,.704,x+.20,lo+.5,.735);
    const l=leftDoor?a:.94, end=leftDoor?w-.94:z;
    if(end-l>.72){
      for(const p of [l+.12,end-.12])box('iron',p-.038,lo,.32,p+.038,lo+.39,.69);
      for(let j=0;j<3;j++)box('accentWood',l,lo+.39,.29+j*.145,end,lo+.46,.425+j*.145);
      const [px,py,pz]=f.pt(leftDoor?.16:w-.16,lo,.64);
      b.addCylinder('planterPot',px,py,py+.32,pz,.13,.19,12);
      foliage.addPottedPlant(px,py+.30,pz,.62,spec.seed,'fern');
    }
    if(hasWindow){
      const strips=6+Math.floor(r()*9);
      for(let j=0;j<strips;j++){
        const y=windowHead-.04-j*.033;
        box('rattan',a,y,.074,z,y+.028,.10);
      }
      for(const p of [a+.13,z-.13])box('counterWood',p,windowHead-.04-strips*.033,.10,p+.014,head+.02,.118);
      for(let p=a+.66;p<z-.28;p+=.66)box(timber,p,sill,.035,p+.037,windowHead,.073);
    }
    for(const p of [door0,door1])box(timber,p-.044,lo,-.68,p+.044,head,.025);
    box('counterWood',door0,head,-.68,door1,head+.03,.025);
    for(let i=0;i<2;i++){
      const u=door0+i*doorW/2,v=u+doorW/2;
      box(timber,u,lo+.05,-.63,v,lo+.50,-.586);
      for(const y of [lo+.5,lo+1.04,lo+1.52])box(timber,u,y,-.63,v,y+.045,-.586);
      for(const p of [u,u+(v-u)/2,v-.035])box(timber,p,lo+.05,-.586,p+.035,head,-.55);
    }
  }else{
    // Shallow metal drip edge and exposed rafter tails below deeper timber eaves.
    box(timber,0,head+.03,.025,w,head+.12,eave);
    box('iron',0,head+.12,0,w,head+.155,eave+.03);
    for(let x=.15;x<w-.07;x+=.42)box(timber,x,head-.045,.13,x+.062,head+.03,eave-.04);
    const sc=w/2, half=Math.min(w/2-.15,sushi?.85:1.45);
    const signY=head+.23,signTop=Math.min(hi-.11,signY+(sushi?.42:.77));
    if(spec.signage!==false && signTop>signY+.12){
      box(timber,sc-half-.03,signY-.03,.025,sc+half+.03,signTop+.03,.11);
      f.addQuad(b,'fasciaSign',sc-half,signY,sc+half,signTop,.111,true);
    }
  }
  const rodY=head-.105, panels=ramen?4:3;
  for(const x of [door0,door1])box('iron',x-.018,rodY-.02,.03,x+.018,head+.03,.246);
  box('iron',door0-.06,rodY-.015,.20,door1+.06,rodY+.015,.235);
  // Ripple each fabric drop while keeping the weave continuous across the folds.
  for(let i=0;i<panels;i++){
    const bot=rodY-(sushi?.86:ramen?.52:.63)+r()*.035;
    const point=(k:number,top:boolean)=>{
      const x=door0+doorW*i/panels+.009+(doorW/panels-.018)*k/8;
      return f.pt(x,top?rodY:bot,.236+(top?.005:.022)*Math.sin(k*1.57));
    };
    for(let k=0;k<8;k++){
      const u=(i+k/8)/panels,v=u+1/(8*panels);
      b.addQuadUV('noren',point(k,false),point(k+1,false),point(k+1,true),point(k,true),[u,0],[v,0],[v,1],[u,1]);
    }
  }
  if(hasWindow && !sushi && spec.signage!==false){
    const x=ramen?(leftDoor?a:z-.37):leftDoor?z-.37:a;
    box('iron',x-.02,lo+1,.035,x+.36,lo+1.7,.105);
    f.addQuad(b,'jpMenu',x,lo+1.03,x+.34,lo+1.67,.106,true);
  }
  if(sushi){
    // A low stone threshold and a single framed paper light.
    const x=leftDoor?door1+.16:door0-.16;
    box('curb',door0-.04,lo, .21,door1+.04,lo+.038,.61);
    box(timber,x-.093,lo+1.12,.025,x+.093,lo+1.72,.175);
    box('warmGlow',x-.071,lo+1.16,.175,x+.071,lo+1.68,.18);
    for(let j=1;j<4;j++)box(timber,x-.075,lo+1.15+j*.13,.18,x+.075,lo+1.16+j*.13,.19);
  }else{
    const n=ramen||!hasWindow?1:Math.max(2,Math.floor((z-a)/(.48+r()*.17)));
    for(let i=0;i<n;i++){
      const s=n===1?(leftDoor?door1+.17:door0-.17):a+(i+.5)*(z-a)/n;
      const [x,y,d]=f.pt(s,head-(ramen?.43:.37),eave-.15);
      const radius=ramen?.216:.146;
      const ring=(key:ShopMatKey,l:number,t:number,r0:number,r1=r0)=>b.addCylinder(key,x,y+l,y+t,d,r0,r1,14);
      ring('iron',.245,head+(ramen?.015:.03)-y,.012);
      const paper:ShopMatKey=!ramen&&i%3===1?'porcelain':'flowerRed';
      ring(paper,-.15,.15,radius);
      ring(paper,-.215,-.15,radius*.7,radius);
      ring(paper,.15,.215,radius,radius*.7);
      for(let j=-3;j<=3;j++)ring('iron',j*.046,j*.046+.006,radius+.002);
      for(const h of [-.245,.215])ring('iron',h,h+.03,radius*.72);
    }
  }
  const ent=f.pt((door0+door1)/2,lo,0);
  entrances.push({x:ent[0],z:ent[2],ox:f.ox,oz:f.oz,rx:f.rx,rz:f.rz});
  return hasWindow?1:0;
}

function buildPlainGround(
  b: MaterialGeometryBatcher<ShopMatKey>,
  f: FacadeFrame,
  y0: number,
  y1: number,
  spec: BuildingSpec,
  style: StyleKey,
  foliage?: BotanicalFoliageBatcher
): void {
  const w = f.width,
    office = spec.type === 'Office',
    warehouse = spec.type === 'Warehouse',
    street = f.dir === '+z';
  for (let lo = y0; lo < y1 - 0.12; ) {
    const isGround = lo < 0.15;
    const hi = Math.min(y1, lo + (isGround ? 3.8 : 3.4)),
      h = hi - lo;
    const n = Math.max(1, Math.round(w / (warehouse ? 4.5 : office ? 1.65 : 2.5)));
    const isResGround = isGround && !office && !warehouse;
    const wall: ShopMatKey = warehouse ? 'steel' : isResGround ? 'cornice' : 'upperWall';

    // Contrasting ground-floor stone plinth kick strip so tall towers feel physically grounded
    if (isResGround) {
      f.addBox(b, 'iron', 0, lo, -0.02, w, lo + 0.36, 0.04, 1.2);
    }

    for (let i = 0; i < n; i++) {
      const a = (w * i) / n,
        z = (w * (i + 1)) / n,
        bw = z - a,
        entry = street && isGround && i === Math.floor(n / 2) && bw >= 1.2;
      const sill = entry ? lo + 0.08 : lo + (office ? 0.22 : 0.92),
        head = Math.min(hi - 0.28, sill + (entry ? 2.55 : office ? h - 0.45 : 1.55));
      if (bw < 0.85 || head <= sill + 0.15) {
        f.addBox(b, wall, a, lo, -0.22, z, hi, 0);
        continue;
      }
      const gap = Math.min(office ? 0.10 : entry ? 0.22 : 0.36, bw * 0.2),
        l = a + gap,
        r = z - gap;
      f.addBox(b, wall, a, lo, -0.22, l, hi, 0);
      f.addBox(b, wall, r, lo, -0.22, z, hi, 0);
      f.addBox(b, wall, l, lo, -0.22, r, sill, 0);
      f.addBox(b, wall, l, head, -0.22, r, hi, 0);

      // Subtle vertical podium pilaster piers between bays on residential ground floors
      if (isResGround && i > 0) {
        f.addBox(b, 'cornice', a - 0.09, lo + 0.36, 0.0, a + 0.09, hi - 0.14, 0.06, 0.8);
      }

      if (warehouse && entry) {
        f.addBox(b, 'iron', l, sill, -0.16, r, head, 0.02);
        for (let yy = sill + 0.1; yy < head; yy += 0.18) f.addBox(b, 'steel', l, yy, 0.02, r, yy + 0.025, 0.045);
      } else if (entry && !office) {
        // Grand recessed glazed residential lobby entrance + warm glowing vestibule + cantilevered canopy!
        const mid = (l + r) * 0.5;
        f.addBox(b, 'iron', l, sill, -0.26, l + 0.07, head, 0.02, 0.6);
        f.addBox(b, 'iron', r - 0.07, sill, -0.26, r, head, 0.02, 0.6);
        f.addBox(b, 'iron', l, head - 0.07, -0.26, r, head, 0.02, 0.6);
        f.addBox(b, 'iron', mid - 0.03, sill, -0.22, mid + 0.03, head - 0.06, -0.16, 0.5);
        f.addQuad(b, 'vitrineGlass', l + 0.06, sill + 0.04, r - 0.06, head - 0.06, -0.18);
        // Warm illuminated lobby interior behind glass doors
        f.addBox(b, 'upperRoomWarm', l + 0.06, sill + 0.04, -0.65, r - 0.06, head - 0.06, -0.58, 0.8);
        f.addBox(b, 'warmGlow', mid - 0.36, head - 0.14, -0.48, mid + 0.36, head - 0.08, -0.32, 0.5);
        // Twin vertical brass lobby door handles & brass intercom/address plaque
        f.addBox(b, 'brass', mid - 0.09, sill + 0.92, -0.15, mid - 0.055, sill + 1.38, -0.10, 0.4);
        f.addBox(b, 'brass', mid + 0.055, sill + 0.92, -0.15, mid + 0.09, sill + 1.38, -0.10, 0.4);
        f.addBox(b, 'brass', r + 0.08, sill + 1.15, 0.0, r + 0.24, sill + 1.48, 0.035, 0.4);
        // Entry travertine stoop step
        f.addBeveledBox(b, 'cornice', l - 0.22, lo, 0.0, r + 0.22, lo + 0.09, 0.56, 0.014, 0.9);
        // Cantilevered metal & brass lobby entrance marquee canopy with warm recessed soffit lights & tie rods!
        const cL = Math.max(0.12, l - 0.48);
        const cR = Math.min(w - 0.12, r + 0.48);
        const cY0 = head + 0.08;
        const cY1 = Math.min(hi - 0.12, cY0 + 0.22);
        const cD = 1.18;
        f.addBeveledBox(b, 'iron', cL, cY0, 0.0, cR, cY1, cD, 0.015, 0.8);
        f.addBox(b, 'brass', cL - 0.01, cY0 + 0.05, cD - 0.01, cR + 0.01, cY1 - 0.05, cD + 0.025, 0.5);
        f.addBox(b, 'warmGlow', l + 0.12, cY0 - 0.015, 0.32, r - 0.12, cY0 + 0.005, cD - 0.28, 0.5);
        b.addOrientedCylinder('iron', f.pt(cL + 0.14, Math.min(hi - 0.04, cY1 + 0.45), 0.02), f.pt(cL + 0.14, cY1, cD - 0.18), 0.016, 0.016, 6);
        b.addOrientedCylinder('iron', f.pt(cR - 0.14, Math.min(hi - 0.04, cY1 + 0.45), 0.02), f.pt(cR - 0.14, cY1, cD - 0.18), 0.016, 0.016, 6);
        // Flanking lobby planter boxes with greenery
        if (foliage) {
          for (const px of [cL + 0.14, cR - 0.14]) {
            const pPt = f.pt(px, lo + 0.02, 0.42);
            b.addBeveledBox('planterPot', pPt[0] - 0.22, pPt[1], pPt[2] - 0.22, pPt[0] + 0.22, pPt[1] + 0.44, pPt[2] + 0.22, 0.014, 0.7);
            foliage.addPottedPlant(pPt[0], pPt[1] + 0.42, pPt[2], 0.42, spec.seed + Math.round(px * 31), style === 'style-c' ? 'fern' : 'olive');
          }
        }
      } else {
        const wSeed = spec.seed + i * 37 + Math.round(lo * 19);
        const isLit = hash2(wSeed, 23) > 0.52;
        f.addBox(b, office ? 'iron' : 'trim', l, sill, -0.16, r, head, -0.08);
        f.addQuad(b, 'upperGlass', l + 0.06, sill + 0.06, r - 0.06, head - 0.06, -0.06);
        f.addBox(b, isLit ? 'upperRoomWarm' : 'upperRoomDim', l + 0.06, sill + 0.06, -0.22, r - 0.06, head - 0.06, -0.18);
        // Subtle interior curtain or window mullion bar so ground windows look architectural, not blank squares
        if (!office && !warehouse) {
          f.addBox(b, 'iron', (l + r) * 0.5 - 0.018, sill + 0.05, -0.08, (l + r) * 0.5 + 0.018, head - 0.05, -0.04, 0.4);
          f.addBeveledBox(b, 'cornice', l - 0.08, sill - 0.075, -0.02, r + 0.08, sill, 0.13, 0.012, 0.8);
          if (hash2(wSeed, 59) < 0.6) {
            f.addBox(b, 'curtain', l + 0.06, sill + 0.06, -0.16, l + (r - l) * 0.34, head - 0.06, -0.12, 0.5);
          }
        }
      }
    }
    f.addBeveledBox(b, office ? 'iron' : 'cornice', 0, hi - (isResGround ? 0.16 : 0.08), -0.01, w, hi, isResGround ? 0.15 : 0.08, 0.014, 1.0);
    lo = hi;
  }
}
function buildBusinessInterior(tokyo:boolean,b:MaterialGeometryBatcher<ShopMatKey>,box:MassingBox,spec:BuildingSpec,lights:DynamicShopLight[]):void {
  if(box.min[1]>.1||box.max[1]<2.5)return;
  const x0=box.min[0]+.32,x1=box.max[0]-.32,z0=box.min[2]+.32,z1=box.max[2]-.32,w=x1-x0,d=z1-z0,cy=Math.min(box.max[1],3.8)-.2;
  if(w<2||d<2)return;
  b.addBox('interiorFloor',x0,.01,z0,x1,.06,z1);b.addBox('interiorCeiling',x0,cy,z0,x1,cy+.1,z1);
  const retail=isRetail(spec.business),r=seeded(spec.seed);
  if(spec.business==='Ramen shop' || spec.business==='Sushi bar' || spec.business==='Izakaya'){
    const ramen=spec.business==='Ramen shop', sushi=spec.business==='Sushi bar';
    const a=x0+.36,end=x1-.36,z=Math.max(z0+Math.min(2.0,d*.43),z1-2.25);
    b.addBox('counterWood',a,.06,z-.32,end,.98,z+.32);
    b.addBox('counterTop',a-.04,.98,z-.38,end+.04,1.06,z+.38);
    // Suspended task lighting and a low pass shelf behind the seats.
    const lamps=Math.max(1,Math.floor((end-a)/1.15));
    for(let i=0;i<lamps;i++){
      const x=a+(end-a)*(i+.5)/lamps;
      b.addCylinder('iron',x,2.07,cy,z,.012,.012,6);
      b.addCylinder(sushi?'accentWood':'iron',x,1.94,2.07,z,.17,.055,12);
      b.addCylinder('warmGlow',x,1.915,1.94,z,.135,.135,12);
    }
    b.addBox('counterWood',a,1.06,z-.36,end,1.30,z-.28);
    b.addBox('accentWood',a,1.30,z-.39,end,1.34,z-.23);
    if(!ramen&&!sushi){
      for(let i=0;i<Math.min(18,Math.floor((end-a)/.18));i++){
        const x=a+.09+.18*i;
        const h=1.52+r()*.12;
        const glass=i%2?'bottleGreen':'bottleAmber';
        b.addCylinder(glass,x,1.34,h,z-.31,.056,.047,8);
        b.addCylinder(glass,x,h,h+.095,z-.31,.024,.022,8);
        b.addCylinder('porcelain',x,1.38,1.47,z-.31,.057,.056,8);
      }
    }
    // A real service aisle, stainless preparation line and overhead extractor.
    const kitchenZ=Math.max(z0+.30,z-1.68);
    if(tokyo&&ramen){
      // Tiled prep wall with a light strip under the overhead shelf.
      const back=kitchenZ-.23;
      b.addBox('counterWood',x0,.06,back-.07,x1,cy,back);
      b.addBox('counterTop',x0,.96,back,x1,2.17,back+.018);
      b.addBox('iron',a,1.95,back+.018,end,2.01,back+.35);
      b.addBox('warmGlow',a,1.91,back+.24,end,1.95,back+.32);
      for(let x=a+.23;x<end-.16;x+=.56){
        for(let i=0;i<4;i++)b.addCylinder('porcelain',x,2.01+.04*i,2.05+.04*i,back+.18,.10,.13,12);
        b.addCylinder('bottleAmber',x,1.34,1.52,z-.3,.042,.039,10);
        b.addCylinder('flowerRed',x,1.52,1.555,z-.3,.041,.041,10);
        b.addCylinder('iron',x+.115,1.34,1.48,z-.3,.055,.055,10);
        for(let j=0;j<5;j++)b.addCylinder('accentWood',x+.08+.016*j,1.48,1.58+.018*r(),z-.30,.006,.006,5);
      }
    }
    b.addBox('steel',a,.06,kitchenZ-.18,end,.88,kitchenZ+.25);
    b.addBox('steel',a,.88,kitchenZ-.22,end,.96,kitchenZ+.29);
    if(ramen){
      b.addBox('iron',a+.08,.96,kitchenZ-.15,Math.min(end,a+1.03),1.01,kitchenZ+.20);
      for(let x=a+.26;x<Math.min(end-.12,a+1.03);x+=.41){
        b.addCylinder('steel',x,1.01,1.37,kitchenZ,.16,.17,16);
        b.addCylinder('iron',x,1.34,1.39,kitchenZ,.18,.18,16);
        b.addCylinder('steel',x,1.39,1.43,kitchenZ,.07,.07,12);
      }
    }
    b.addBox('steel',a,Math.min(cy-.45,2.30),kitchenZ-.21,end,Math.min(cy-.15,2.61),kitchenZ+.35);
    if(w>3.2) b.addBox('steel',(a+end)/2-.13,Math.min(cy-.45,2.30),kitchenZ-.05,(a+end)/2+.13,cy,kitchenZ+.20);
    for(let x=a+.33;x<end-.15;x+=.62){
      b.addCylinder('porcelain',x,1.06,1.16,z+.15,.065,.135,16);
      b.addCylinder(ramen?'pastryGold':'porcelain',x,1.145,1.16,z+.15,.11,.11,12);
      if(sushi)b.addBox('flowerRed',x-.055,1.16,z+.11,x+.055,1.20,z+.18);
      if(ramen){
        b.addBox('accentWood',x-.075,1.16,z+.12,x+.12,1.179,z+.132);
        b.addBox('accentWood',x-.075,1.16,z+.15,x+.12,1.179,z+.162);
      }
      b.addCylinder('iron',x,.06,.085,z+.82,.19,.19,12);
      b.addCylinder('iron',x,.085,.62,z+.82,.036,.036,12);
      b.addCylinder(ramen?'flowerRed':'chairAccent',x,.62,.71,z+.82,.19,.19,16);
    }
    // Ticket vending machine, with a screen, price-button matrix, and collection slot.
    if(!tokyo&&ramen&&w>2.8&&d>4.5){
      const x=tokyoDoorLeft(spec.seed,w+.64)?x1-.34:x0+.34,zz=z1-.46;
      b.addBox('porcelain',x-.26,.06,zz-.24,x+.26,1.58,zz+.24);
      b.addBox('iron',x-.20,1.13,zz+.241,x+.20,1.43,zz+.264);
      b.addBox('warmGlow',x-.16,1.18,zz+.265,x+.16,1.38,zz+.271);
      for(let j=0;j<4;j++)for(let k=0;k<3;k++)b.addBox((j+k)%3===0?'flowerRed':'bottleGreen',x-.16+k*.115,.78+j*.077,zz+.242,x-.08+k*.115,.83+j*.077,zz+.268);
      b.addBox('iron',x-.12,.32,zz+.241,x+.12,.42,zz+.267);
    }
    // Condiments and stacked bowls near the service counter.
    for(let k=0;k<4;k++)b.addCylinder(k%2?'bottleAmber':'bottleGreen',end-.13-k*.12,1.06,1.26,z-.14,.034,.027,8);
  } else if(retail){
    furnishRetail(b,spec,x0,z1,w,d,cy);
  } else {
    const a=x0+.45,z=z0+Math.min(1.5,d*.3),end=x1-.45;
    b.addBox('counterWood',a,.06,z-.35,end,.98,z+.35);
    b.addBox('counterTop',a-.04,.98,z-.4,end+.04,1.06,z+.4);
    for(let x=a+.3;x<end-.12;x+=.65){
      b.addCylinder('porcelain',x,1.06,1.15,z,.105,.16,12);
      b.addCylinder('iron',x,.06,.58,z+.84,.045,.045,10);
      b.addCylinder('chairAccent',x,.58,.67,z+.84,.18,.18,12);
    }
  }
  if(!retail)b.addBox('warmGlow',x0+.35,cy-.04,z0+d*.5-.06,x1-.35,cy-.01,z0+d*.5+.06);
  if(lights.length<3){const l=new THREE.PointLight(retail?'#fff2d8':'#ffc476',.4,10,1.7);l.position.set((x0+x1)/2,cy-.4,(z0+z1)/2);lights.push({light:l,kind:'interior'});}
}
function neonBlade(
  lights: DynamicShopLight[],
  b: MaterialGeometryBatcher<ShopMatKey>,
  vp: VerticalPatch,
  s: BuildingSpec,
  attachRight = false,
  addLight = true
){
  if(!s.neon||s.neon==='Off'||vp.u1-vp.u0<2)return;
  const f=new FacadeFrame('+z',vp.plane,vp.u0,vp.u1);
  const low=vp.v1>5?4.2:3.93;
  const height=Math.min(s.neonHeight??6,Math.max(2.6,vp.v1-low+.62));
  const width=Math.min(1.54,height*.255);
  const x=attachRight?Math.max(width/2+.08,f.width-width/2-.10):f.width+width/2-.24;
  const mountX=attachRight?Math.min(f.width-.06,x+width/2):f.width-.04;
  const inner=1.08,outer=inner+width;
  if(addLight){
    const light=new THREE.PointLight(neonPair(s)?.[0]??(s.neon==='Tokyo'?'#ff208e':s.neon==='Western'?'#ff902f':s.neon==='Paris'?'#39ffca':s.neon==='Mumbai'?'#ffb319':'#ff4518'),0,5,1.6);
    light.position.set(...f.pt(Math.min(f.width-.26,x),low+height*.43,.76));
    lights.push({kind:'neon',light});
  }
  for(const y of [Math.min(low+.3,vp.v1-.6),Math.min(low+height-.4,vp.v1-.15)]){
    f.addBox(b,'iron',mountX-.28,y-.13,0,mountX,y+.13,.1);
    f.addBox(b,'steel',Math.min(mountX-.21,x-.065),y-.058,.1,Math.max(mountX-.06,x+.065),y+.058,.23);
    f.addBox(b,'steel',x-.065,y-.058,.23,x+.065,y+.058,inner+.09);
  }
  f.addBox(b,'iron',x-.085,Math.min(low,vp.v1-.68),inner,x+.085,low+height,inner+.14);
  f.addBox(b,'iron',x-width/2,low,inner,x+width/2,low+height,outer);
  f.addQuad(b,'neonPanel',x-width/2,low,x+width/2,low+height,outer+.006,true);
  for(const side of [-1,1]){
    const u=x+side*(width/2+.006),a=side>0?outer:inner,z=side>0?inner:outer;
    b.addQuadUV('neonPanel',f.pt(u,low,a),f.pt(u,low,z),f.pt(u,low+height,z),f.pt(u,low+height,a),[0,0],[1,0],[1,1],[0,1]);
  }
}
function hotelRooms(b:MaterialGeometryBatcher<ShopMatKey>,f:FacadeFrame,start:number,end:number,s:BuildingSpec){
  const count=Math.max(1,Math.round(f.width/3.15)),pitch=f.width/count;
  const rng=seeded(s.seed+Math.round(start*100+f.width));
  for(let y=start;y<end-.01;y+=3.4){
    const top=Math.min(y+3.4,end);
    for(let i=0;i<count;i++){
      const x=i*pitch,c=x+pitch/2,half=Math.min(.98,pitch*.32),l=c-half,r=c+half;
      const wall=(left:number,low:number,right:number,high:number)=>f.addBox(b,'upperWall',left,low,-.24,right,high,0,1.75);
      if(top-y<2.8||pitch<1.5){wall(x,y,x+pitch,top);continue;}
      wall(x,y,l,top);wall(r,y,x+pitch,top);wall(l,y,r,y+.68);wall(l,y+2.54,r,top);
      tokyoOpening(b,f,l,r,y+.68,y+2.54,'upperGlass');
      f.addBox(b,rng()>.58?'upperRoomWarm':'upperRoomDim',l,y+.68,-.34,r,y+2.54,-.30);
      const curtain=half*(.14+.63*rng());
      for(const edge of [l,r-curtain])f.addBox(b,'curtain',edge,y+.73,-.22,edge+curtain,y+2.49,-.18);
      f.addBox(b,'iron',l-.07,y+.62,0,r+.07,y+.68,.15);
      f.addBox(b,'iron',l-.07,y+2.54,0,r+.07,y+2.60,.22);
      if(i>0)f.addBox(b,'cornice',x-.075,y,0,x+.075,top,.115);
    }
    f.addBox(b,'cornice',0,top-.1,0,f.width,top,.09);
  }
}

function lobby(foliage:BotanicalFoliageBatcher,b:MaterialGeometryBatcher<ShopMatKey>,f:FacadeFrame,top:number,hotel:boolean){
  const w=f.width,c=w/2,span=Math.min(2.6,c-.14);
  const box=(m:ShopMatKey,x:number,y:number,z:number,X:number,Y:number,Z:number)=>f.addBox(b,m,x,y,z,X,Y,Z);
  box('iron',0,2.81,-.28,w,top,.09);
  for(const x of [0,w-.32])box('counterWood',x,0,-.36,x+.32,2.81,.12);
  box('interiorFloor',.1,0,-3.35,w-.1,.06,.22);
  box('interiorCeiling',.1,2.81,-3.35,w-.1,2.95,-.28);
  box('counterWood',.1,.06,-3.38,w-.1,2.81,-3.3);
  for(const x of [.1,w-.18])box('interiorWall',x,.06,-3.3,x+.08,2.81,-.35);
  const panes=Math.max(1,Math.ceil((c-1.32)/1.65));
  for(const start of [.32,c+1]){
    const step=(c-1.32)/panes;
    for(let i=0;i<panes;i++){
      const x=start+i*step;
      box('iron',x,.06,-.12,x+.046,2.81,.03);
      f.addQuad(b,'vitrineGlass',x+.046,.12,x+step,2.8,-.065);
      box('iron',x,.06,-.12,x+step,.12,.03);
    }
  }
  tokyoOpening(b,f,c-1,c+1,.06,2.81,'vitrineGlass',true);
  box('brass',c-1,2.39,.035,c+1,2.44,.06);
  box('iron',c-span,2.82,.09,c+span,3.14,2.34);
  box('brass',c-span,2.87,2.34,c+span,2.91,2.36);
  for(const x of [c-span+.14,c+span-.28]){
    box('iron',x,0,1.89,x+.14,2.82,2.03);
    box('brass',x-.01,0,1.88,x+.15,.26,2.04);
  }
  for(let i=-2;i<=2;i++)box('warmGlow',c+i*span*.34-.06,2.79,1.13,c+i*span*.34+.06,2.82,1.25);
  const logo=Math.min(2.12,c-.14);
  if(hotel)f.addQuad(b,'hotelSign',c-logo,3.19,c+logo,3.71,.10,true);
  const a=Math.max(.42,c-2.65);
  box('accentWood',a,.06,-2.48,c+.25,1.1,-1.94);
  box('counterTop',a-.04,1.1,-2.51,c+.29,1.18,-1.90);
  box('warmGlow',a,.12,-1.94,c+.25,.17,-1.93);
  box('iron',c-.74,1.18,-2.32,c-.68,1.52,-2.25);
  box('iron',c-.97,1.27,-2.25,c-.45,1.59,-2.2);
  for(let x=a+.2;x<c;x+=.67){
    box('brass',x,2.12,-2.16,x+.018,2.81,-2.14);
    box('warmGlow',x-.09,1.91,-2.24,x+.11,2.12,-2.06);
  }
  // Keep the center path clear from the street to reception.
  box('iron',c-1.10,.002,.22,c+1.10,.024,1.65);
  for(const p of [.33,w-.33]){
    box('iron',p-.27,0,.19,p+.27,.54,.77);
    box('brass',p-.28,.48,.18,p+.28,.52,.78);
    foliage.addPottedPlant(...f.pt(p,.54,.48),.82,Math.floor(p*102),'fern');
  }
  if(w>=5.6){
    for(const p of [c-1.26,c+1.26]){
      box('brass',p-.055,.06,.03,p+.055,2.81,.115);
      box('warmGlow',p-.033,.84,.115,p+.033,2.39,.135);
    }
  }
  if(w>8){
    for(const p of [c-2.74,c+2.74]){
      box('counterWood',p-.21,0,.03,p+.21,2.82,.17);
      box('brass',p-.22,.15,.03,p+.22,.24,.18);
      box('warmGlow',p-.05,1.25,.17,p+.05,2.28,.20);
    }
    for(const p of [.76,w-1.93]){
      box('accentWood',p,.06,-1.46,p+1.17,.16,-.82);
      box('counterTop',p+.22,.16,-1.40,p+.95,.45,-.88);
      box('accentWood',p,.45,-1.46,p+1.17,.51,-.82);
    }
    box('chairAccent',.48,.06,-2.41,a-.25,.50,-1.72);
    box('chairAccent',.48,.50,-2.41,a-.25,1,-2.21);
  }
  if(w>6){
    box('chairAccent',c+1,.06,-2.45,w-.46,.50,-1.66);
    box('chairAccent',c+1,.50,-2.45,w-.46,1,-2.25);
  }
}

function shutter(b:MaterialGeometryBatcher<ShopMatKey>,f:FacadeFrame,top:number,parking:boolean){
  const w=f.width;
  for(const x of [0,w-.25])f.addBox(b,'upperWall',x,0,-.24,x+.25,top,.04);
  f.addBox(b,'upperWall',.25,2.64,-.24,w-.25,top,0);
  f.addBox(b,'iron',.25,0,-.3,w-.25,2.64,-.16);
  for(let i=0;i<22;i++)f.addBox(b,'steel',.25,i*.12,-.16,w-.25,i*.12+.105,-.11);
  if(parking){
    for(const x of [.38,w-.51]){
      f.addBox(b,'iron',x,0,.34,x+.13,.88,.47);
      for(const y of [.38,.68])f.addBox(b,'pastryGold',x-.01,y,.33,x+.14,y+.1,.48);
    }
    f.addBox(b,'iron',w/2-.8,2.65,0,w/2+.8,2.82,.18);
    f.addBox(b,'warmGlow',w/2-.72,2.68,.18,w/2+.72,2.77,.19);
  }
}

export interface BuildingBuildOptions {
  attachLeft?: boolean;
  attachRight?: boolean;
  neighborLeftHeight?: number;
  neighborRightHeight?: number;
  neighborLeftDepth?: number;
  neighborRightDepth?: number;
  styleMats?: Record<ShopMatKey, THREE.Material>;
  secondMats?: Record<ShopMatKey, THREE.Material>;
  allowNeonLight?: boolean;
  allowInteriorLights?: boolean;
  studioOptions?: StudioOptions;
  detailLevel?: 'hero' | 'mid';
}

export interface BuildingArchitectureResult {
  group: THREE.Group;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  dynamicLights: DynamicShopLight[];
  entrances: EntranceSpot[];
  arcadeColumns: [number, number][];
  groundPatches: VerticalPatch[];
  planned: boolean;
  tokyoRestaurant: boolean;
  stats: {
    stories: number;
    vitrines: number;
    tables: number;
  };
}

interface PopulatedBuildingData {
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  entrances: EntranceSpot[];
  arcadeColumns: [number, number][];
  groundPatches: VerticalPatch[];
  planned: boolean;
  tokyoRestaurant: boolean;
  secondSpec?: BuildingSpec;
  second: MaterialGeometryBatcher<ShopMatKey>;
  extraTenants: { spec: BuildingSpec; batcher: MaterialGeometryBatcher<ShopMatKey> }[];
  tableCount: number;
  vitrineCount: number;
}

function populateBuildingArchitecture(
  state: MassingState,
  style: StyleKey,
  showAwnings: boolean,
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  foliage: BotanicalFoliageBatcher,
  dynamicLights: DynamicShopLight[],
  spec?: BuildingSpec,
  options?: BuildingBuildOptions
): PopulatedBuildingData {
  const isMidDetail = options?.detailLevel === 'mid';
  const rawStudioOpts = options?.studioOptions ?? DEFAULT_STUDIO_OPTIONS;
  const studioOpts: StudioOptions = isMidDetail
    ? { ...rawStudioOpts, residentsDensity: Math.min(rawStudioOpts.residentsDensity, 0.25) }
    : rawStudioOpts;
  const groundH = Math.max(3.2, Math.min(5.6, studioOpts.groundFloorHeight));
  const tokyoRestaurant=isTokyoRestaurant(style,spec);
  const hotel=spec?.type==='Hotel';
  const tokyoHousing=style==='style-c' && !!spec && ['Apartment','Mixed-use','Townhouse','Corner building','Single-story shop'].includes(spec.type);
  const planned=hotel||!!spec&&['Lobby and storefront','Multiple storefronts','Parking','Vacant'].includes(spec.groundFloor??'');
  const second=new MaterialGeometryBatcher<ShopMatKey>();
  const secondSpec=spec?.secondBusiness?{...spec,business:spec.secondBusiness}:undefined;
  const extraTenants: { spec: BuildingSpec; batcher: MaterialGeometryBatcher<ShopMatKey> }[] = [];

  const bounds = computeStateBounds(state);
  const patches = computeMergedExteriorPatches(state);

  const attachLeft = Boolean(options?.attachLeft);
  const attachRight = Boolean(options?.attachRight);
  const contextBoxes: MassingBox[] = [...state.boxes];
  if (attachLeft) {
    const nh = options?.neighborLeftHeight ?? bounds.maxY;
    const nd = options?.neighborLeftDepth ?? (bounds.maxZ - bounds.minZ);
    contextBoxes.push({
      id: '__nbr_left',
      min: [bounds.minX - 1.2, 0, bounds.maxZ - nd],
      max: [bounds.minX, nh, bounds.maxZ],
      createdStep: 0,
    });
  }
  if (attachRight) {
    const nh = options?.neighborRightHeight ?? bounds.maxY;
    const nd = options?.neighborRightDepth ?? (bounds.maxZ - bounds.minZ);
    contextBoxes.push({
      id: '__nbr_right',
      min: [bounds.maxX, 0, bounds.maxZ - nd],
      max: [bounds.maxX + 1.2, nh, bounds.maxZ],
      createdStep: 0,
    });
  }

  const isPartyWall = (vp: VerticalPatch): boolean =>
    (attachLeft && vp.dir === '-x' && Math.abs(vp.plane - bounds.minX) < 0.08) ||
    (attachRight && vp.dir === '+x' && Math.abs(vp.plane - bounds.maxX) < 0.08);

  const roofPatches: MergedExteriorPatch[] = [];
  const verticalPatches: VerticalPatch[] = [];
  const arcadeColumns: [number, number][] = [];

  for (const p of patches) {
    if (p.dir === '+y') {
      roofPatches.push(p);
    } else if (p.dir === '-y') {
      buildSoffitPatch(batcher, p, state.boxes, arcadeColumns);
    } else {
      verticalPatches.push({
        dir: p.dir,
        plane: p.plane,
        u0: p.rect.u0,
        u1: p.rect.u1,
        v0: p.rect.v0,
        v1: p.rect.v1,
      });
    }
  }

  // Sort roof patches so ONLY ONE primary roof gets the hero chimney/skylight centerpiece (no cloned chimneys!)
  const maxRoofY = roofPatches.reduce((acc, r) => Math.max(acc, r.plane), 0);
  const sortedRoofs = [...roofPatches].sort((a, b) => {
    const topDiff = (Math.abs(b.plane - maxRoofY) < 0.2 ? 1 : 0) - (Math.abs(a.plane - maxRoofY) < 0.2 ? 1 : 0);
    if (topDiff !== 0) return topDiff;
    const areaA = (a.rect.u1 - a.rect.u0) * (a.rect.v1 - a.rect.v0);
    const areaB = (b.rect.u1 - b.rect.u0) * (b.rect.v1 - b.rect.v0);
    return areaB - areaA;
  });
  sortedRoofs.forEach((rp, idx) => {
    const isTopmost = Math.abs(rp.plane - maxRoofY) < 0.25;
    if(spec && spec.roof==='Gabled' && isTopmost && state.boxes.length===1){
      const {u0:x0,u1:x1,v0:z0,v1:z1}=rp.rect,y=rp.plane,mid=(z0+z1)/2,peak=y+Math.min(3,(z1-z0)*.24);
      const a:[number,number,number]=[x0,y,z0], c:[number,number,number]=[x1,y,z0], d:[number,number,number]=[x1,y,z1], e:[number,number,number]=[x0,y,z1], r0:[number,number,number]=[x0,peak,mid],r1:[number,number,number]=[x1,peak,mid];
      batcher.addQuad('roof',a,r0,r1,c,2,2);batcher.addQuad('roof',r0,e,d,r1,2,2);
      batcher.addQuad('upperWall',a,e,r0,r0);batcher.addQuad('upperWall',d,c,r1,r1);
      const eaveL = attachLeft ? 0 : 0.10;
      const eaveR = attachRight ? 0 : 0.10;
      batcher.addBox('cornice',x0-eaveL,y-.06,z0-.10,x1+eaveR,y+.06,z1+.10,1.5);
    }else if(spec && spec.roof==='Flat'){
      const {u0:x0,u1:x1,v0:z0,v1:z1}=rp.rect,y=rp.plane;
      batcher.addBox('roof',x0,y-.05,z0,x1,y+.08,z1,2);
    }else if((tokyoHousing||hotel) && spec?.roof==='Regional'){
      const {u0:x0,u1:x1,v0:z0,v1:z1}=rp.rect,y=rp.plane,w=x1-x0,d=z1-z0;
      batcher.addBox('roof',x0,y-.05,z0,x1,y+.08,z1,2);
      if(w>1.1&&d>1.1){
        const mat:ShopMatKey='upperWall',t=.12;
        batcher.addBox(mat,x0,y,z0,x1,y+.25,z0+t);
        batcher.addBox(mat,x0,y,z1-t,x1,y+.25,z1);
        batcher.addBox(mat,x0,y,z0+t,x0+t,y+.25,z1-t);
        batcher.addBox(mat,x1-t,y,z0+t,x1,y+.25,z1-t);
      }
      if(idx===0&&w>2.4&&d>2.4){
        const cx=x0+.7,cz=z0+.8;
        batcher.addBox('steel',cx-.34,y+.09,cz-.32,cx+.34,y+.65,cz+.32);
        batcher.addCylinder('iron',cx,y+.65,y+1.35,cz,.13,.13,14);
        batcher.addCylinder('steel',cx,y+1.35,y+1.43,cz,.22,.16,14);
      }
    }else buildRoofPatch(
      batcher,
      rp,
      contextBoxes,
      style,
      idx === 0 && (!spec || spec.business==='Coffee shop' || style === 'style-b' || style === 'style-d' || style === 'style-e' || style === 'style-f' || style === 'style-g' || style === 'style-h'),
      isTopmost,
      studioOpts,
      foliage
    );
  });

  // Pick prominent ground facades for fascia signage & projecting corner blade signs
  const groundPatches = verticalPatches.filter((vp) => vp.v0 < 0.15 && vp.v1 >= 2.2 && !isPartyWall(vp));
  let bestFrontPatch: VerticalPatch | null = null;
  let bestSidePatch: VerticalPatch | null = null;
  for (const gp of groundPatches) {
    const gw = gp.u1 - gp.u0;
    if (gp.dir === '+z' && (!bestFrontPatch || gw > bestFrontPatch.u1 - bestFrontPatch.u0)) {
      bestFrontPatch = gp;
    }
    if (gp.dir === '+x' && (!bestSidePatch || gw > bestSidePatch.u1 - bestSidePatch.u0)) {
      bestSidePatch = gp;
    }
  }

  if (bestFrontPatch && spec) {
    neonBlade(
      dynamicLights,
      batcher,
      bestFrontPatch,
      { ...spec, neon: resolveNeon(style, spec.neon) },
      attachRight,
      options?.allowNeonLight ?? true
    );
  }
  const entrances: EntranceSpot[] = [];
  let tableCount=0;
  let vitrineCount = 0;
  let placedBladeSignCount = 0;

  const interiorLightSink = options?.allowInteriorLights === false ? [] : dynamicLights;

  for (const vp of verticalPatches) {
    const frame = new FacadeFrame(vp.dir, vp.plane, vp.u0, vp.u1);

    // Blind lot-line party wall when directly attached to a neighboring building on the street
    if (isPartyWall(vp)) {
      frame.addBox(batcher, 'upperWall', 0, vp.v0, -0.24, frame.width, vp.v1, 0, style === 'style-a' ? 2.6 : 1.85);
      continue;
    }

    // Split vertically into Ground Storefront (0 .. groundH) and Upper Stories (groundH .. v1)
    if (vp.v0 < 0.15 && vp.v1 >= 2.2) {
      const shopTop = Math.min(vp.v1, groundH);
      const allowSign =
        vp === bestFrontPatch ||
        vp === bestSidePatch ||
        (vp.dir === '+z' && vp.u1 - vp.u0 >= 4.2);
      if(planned&&spec){
        if(vp!==bestFrontPatch){
          frame.addBox(batcher,'upperWall',0,0,-.25,frame.width,shopTop,0,1.65);
        }else{
          let at=frame.u0;
          for(const bay of frontagePlan(spec,frame.width)){
            const end=at+bay.width;
            const sub=new FacadeFrame('+z',frame.plane,at,end);
            if(at>frame.u0)sub.addBox(batcher,'interiorWall',-.035,0,-spec.depth+.27,.035,shopTop,-.25);
            if(bay.kind==='lobby')lobby(foliage,batcher,sub,shopTop,hotel);
            else if(bay.kind==='vacant'||bay.kind==='parking')shutter(batcher,sub,shopTop,bay.kind==='parking');
            else if(bay.kind==='plain')buildPlainGround(batcher,sub,0,shopTop,spec,style);
            else if(bay.kind==='extra'){
              const exSpec: BuildingSpec = { ...spec, seed: spec.seed + extraTenants.length * 73 + 17, business: bay.business ?? 'Bakery' };
              const exBatcher = new MaterialGeometryBatcher<ShopMatKey>();
              extraTenants.push({ spec: exSpec, batcher: exBatcher });
              if (bay.shutterClosed) {
                shutter(exBatcher, sub, shopTop, false);
                sub.addQuad(exBatcher, 'fasciaSign', 0.25, shopTop - 0.85, sub.width - 0.25, shopTop - 0.14, 0.05, true);
              } else {
                const japanese = isTokyoRestaurant(style, exSpec);
                vitrineCount += japanese
                  ? buildTokyoRestaurantFront(foliage, exBatcher, sub, 0, shopTop, exSpec, true, entrances)
                  : buildGroundStorefront(exBatcher, sub, 0, shopTop, style, showAwnings, contextBoxes, entrances, true, exSpec);
                if (!isMidDetail) {
                  const unit: MassingBox = { id: 'extra_tenant', createdStep: 0, min: [at, 0, frame.plane - spec.depth], max: [end, shopTop, frame.plane] };
                  if (exSpec.business === 'Coffee shop') tableCount += buildGroundInterior(exBatcher, unit, [unit], style, interiorLightSink);
                  else buildBusinessInterior(japanese, exBatcher, unit, exSpec, interiorLightSink);
                }
              }
            }else{
              const tenant=bay.kind==='second'&&secondSpec?secondSpec:spec;
              const target=tenant===secondSpec?second:batcher;
              const japanese=isTokyoRestaurant(style,tenant);
              vitrineCount+=japanese?buildTokyoRestaurantFront(foliage,target,sub,0,shopTop,tenant,true,entrances):
                buildGroundStorefront(target,sub,0,shopTop,style,showAwnings,contextBoxes,entrances,true,tenant);
              if (!isMidDetail) {
                const unit:MassingBox={id:'tenant',createdStep:0,min:[at,0,frame.plane-spec.depth],max:[end,shopTop,frame.plane]};
                if(tenant.business==='Coffee shop')tableCount+=buildGroundInterior(target,unit,[unit],style,interiorLightSink);
                else buildBusinessInterior(japanese,target,unit,tenant,interiorLightSink);
              }
            }
            at=end;
          }
        }
      }else if(tokyoRestaurant && spec) {
        vitrineCount += buildTokyoRestaurantFront(foliage,batcher,frame,vp.v0,shopTop,spec,vp===bestFrontPatch || (!bestFrontPatch&&vp===bestSidePatch),entrances);
      } else if(spec?.business==='None') {
        buildPlainGround(batcher,frame,vp.v0,shopTop,spec,style,foliage);
      } else vitrineCount += buildGroundStorefront(
        batcher,
        frame,
        vp.v0,
        shopTop,
        style,
        showAwnings,
        contextBoxes,
        entrances,
        allowSign,
        spec
      );

      // Projecting backlit blade sign STRICTLY on a TRUE CONVEX outer corner pier clear of overhead cantilevers & awnings!
      if (!planned && !tokyoRestaurant && spec?.business!=='None' && showAwnings && placedBladeSignCount < 2 && (vp === bestFrontPatch || vp === bestSidePatch) && frame.width >= 2.5) {
        const ySign = shopTop - 0.54; // Centered cleanly in frieze pier clear of cornice above & awning below!
        const rEnd = classifyFacadeEnd(frame, 'right', shopTop * 0.5, contextBoxes);
        const lEnd = classifyFacadeEnd(frame, 'left', shopTop * 0.5, contextBoxes);
        const rightClear = rEnd === 'convex' && !hasOverheadCantilever(frame, frame.width - 0.6, frame.width, shopTop, state.boxes);
        const leftClear = lEnd === 'convex' && !hasOverheadCantilever(frame, 0, 0.6, shopTop, state.boxes);

        if (rightClear && vp === bestFrontPatch) {
          addProjectingBladeSign(batcher, frame, frame.width - 0.20, ySign, style);
          placedBladeSignCount++;
        } else if (leftClear && vp === bestFrontPatch) {
          addProjectingBladeSign(batcher, frame, 0.20, ySign, style);
          placedBladeSignCount++;
        } else if (rightClear && vp === bestSidePatch && frame.width >= 5.0 && placedBladeSignCount < 2) {
          addProjectingBladeSign(batcher, frame, frame.width - 0.24, ySign, style);
          placedBladeSignCount++;
        }
      }

      if (vp.v1 > shopTop + 0.15) {
        if(hotel&&spec)hotelRooms(batcher,frame,shopTop,vp.v1,spec);
        else if(tokyoHousing && spec) buildTokyoUpper(batcher,frame,shopTop,vp.v1,spec,foliage);
        else if(spec && (spec.type==='Office'||spec.type==='Warehouse')) buildPlainGround(batcher,frame,shopTop,vp.v1,spec,style,foliage);
        else buildUpperFacade(batcher, foliage, frame, shopTop, vp.v1, style, contextBoxes, spec, studioOpts);
      }
    } else {
      if(hotel&&spec)hotelRooms(batcher,frame,vp.v0,vp.v1,spec);
      else if(tokyoHousing && spec) buildTokyoUpper(batcher,frame,vp.v0,vp.v1,spec,foliage);
      else if(spec && (spec.type==='Office'||spec.type==='Warehouse')) buildPlainGround(batcher,frame,vp.v0,vp.v1,spec,style,foliage);
      else buildUpperFacade(batcher, foliage, frame, vp.v0, vp.v1, style, contextBoxes, spec, studioOpts);
    }

    // Lived-in facade micro-detail: vertical rainwater downspout/conduit & wall-mounted AC condenser units
    if (!isMidDetail && frame.width >= 3.2 && vp.v1 >= GROUND_STORY_H + 1.2) {
      const pipeS = 0.22;
      const pipeY0 = Math.max(0.15, vp.v0);
      const pipeY1 = vp.v1 - 0.15;
      if (pipeY1 - pipeY0 > 2.2) {
        const [px, , pz] = frame.pt(pipeS, pipeY0, 0.075);
        batcher.addCylinder('iron', px, pipeY0, pipeY1, pz, 0.042, 0.042, 6);
        for (let cy = pipeY0 + 1.2; cy < pipeY1 - 0.6; cy += 2.6) {
          batcher.addCylinder('iron', px, cy - 0.03, cy + 0.03, pz, 0.056, 0.056, 6);
        }
      }
      // External wall-mounted AC compressor boxes on dense urban styles (Tokyo, Chinese, Mumbai, Midtown)
      if (style === 'style-c' || style === 'style-g' || style === 'style-f' || style === 'style-d') {
        const acStartY = Math.max(vp.v0 + 0.5, GROUND_STORY_H + 0.55);
        for (let ay = acStartY; ay < vp.v1 - 1.1; ay += UPPER_STORY_H) {
          const roll = hash2(Math.round(frame.plane * 7 + ay * 3), Math.round(frame.u0 * 11 + (spec?.seed ?? 1)));
          if (roll > 0.58) continue;
          const acS = roll < 0.28 ? 0.58 : frame.width - 0.58;
          if (acS < 0.45 || acS > frame.width - 0.45) continue;
          frame.addBox(batcher, 'trim', acS - 0.34, ay, 0.02, acS + 0.34, ay + 0.48, 0.34, 0.8);
          frame.addBox(batcher, 'iron', acS - 0.24, ay + 0.07, 0.33, acS + 0.12, ay + 0.41, 0.36, 0.6);
          frame.addBox(batcher, 'iron', acS - 0.30, ay - 0.06, 0.01, acS - 0.24, ay + 0.01, 0.32, 0.5);
          frame.addBox(batcher, 'iron', acS + 0.24, ay - 0.06, 0.01, acS + 0.30, ay + 0.01, 0.32, 0.5);
        }
      }
    }
  }

  // Real 3D illuminated ground café interior inside EVERY ground-level massing box
  if (!planned) {
    if (isMidDetail) {
      for (const bx of state.boxes) {
        if (bx.min[1] > 0.2) continue;
        const w = bx.max[0] - bx.min[0];
        const d = bx.max[2] - bx.min[2];
        const topY = Math.min(bx.max[1] - 0.18, groundH - 0.22);
        // Deeply recessed dark shadow-box interior so vitrines show real architectural depth instead of flat grey panels
        const outerInset = Math.min(1.05, Math.min(w, d) * 0.22);
        if (w > outerInset * 2.4 && d > outerInset * 2.4) {
          // Dark shaded interior walls/floor depth box
          batcher.addBox(
            'upperRoomDim',
            bx.min[0] + outerInset,
            0.06,
            bx.min[2] + outerInset,
            bx.max[0] - outerInset,
            topY,
            bx.max[2] - outerInset,
            2.0
          );
          // Warm backlit rear retail wall & wooden counter silhouette visible inside the dark shop
          const innerInset = Math.min(1.85, Math.min(w, d) * 0.36);
          if (w > innerInset * 2.2 && d > innerInset * 2.2) {
            batcher.addBox(
              'upperRoomWarm',
              bx.min[0] + innerInset,
              0.95,
              bx.min[2] + innerInset,
              bx.max[0] - innerInset,
              Math.max(1.3, topY - 0.35),
              bx.max[2] - innerInset,
              2.0
            );
            batcher.addBox(
              'counterWood',
              bx.min[0] + outerInset + 0.18,
              0.08,
              bx.min[2] + outerInset + 0.18,
              bx.max[0] - outerInset - 0.18,
              0.94,
              bx.max[2] - outerInset - 0.18,
              1.6
            );
          }
        }
      }
    } else {
      for (const bx of state.boxes) {
        if(!spec || spec.business==='Coffee shop') tableCount += buildGroundInterior(batcher, bx, state.boxes, style, interiorLightSink);
        else if(spec.business!=='None') buildBusinessInterior(tokyoRestaurant,batcher,bx,spec,interiorLightSink);
      }
    }
  }

  return {
    bounds,
    entrances,
    arcadeColumns,
    groundPatches,
    planned,
    tokyoRestaurant,
    secondSpec,
    second,
    extraTenants,
    tableCount,
    vitrineCount,
  };
}

export function buildBuildingArchitecture(
  state: MassingState,
  style: StyleKey,
  showAwnings: boolean,
  materials: ShopfrontMaterials,
  spec?: BuildingSpec,
  options?: BuildingBuildOptions
): BuildingArchitectureResult {
  const batcher = new MaterialGeometryBatcher<ShopMatKey>();
  const foliage = new BotanicalFoliageBatcher();
  const dynamicLights: DynamicShopLight[] = [];

  const data = populateBuildingArchitecture(
    state,
    style,
    showAwnings,
    batcher,
    foliage,
    dynamicLights,
    spec,
    options
  );

  const styleMats = options?.styleMats ?? materials.getStyleSet(style);
  const group = batcher.buildMeshes(styleMats, {
    transparentKeys: ['vitrineGlass', 'upperGlass'],
    nonShadowKeys: ['street', 'crosswalk', 'warmGlow', 'lampGlobe', 'upperRoomWarm', 'upperRoomDim', 'curtain', 'rooftopSign'],
  });

  if (data.secondSpec) {
    const secondMats = options?.secondMats ?? materials.tenantSet(style, data.secondSpec);
    group.add(
      data.second.buildMeshes(secondMats, {
        transparentKeys: ['vitrineGlass', 'upperGlass'],
        nonShadowKeys: ['warmGlow', 'lampGlobe'],
      })
    );
  }

  for (let ei = 0; ei < data.extraTenants.length; ei++) {
    const ex = data.extraTenants[ei];
    const exMats = materials.extraTenantSet ? materials.extraTenantSet(style, ex.spec, ei) : materials.tenantSet(style, ex.spec);
    group.add(
      ex.batcher.buildMeshes(exMats, {
        transparentKeys: ['vitrineGlass', 'upperGlass'],
        nonShadowKeys: ['warmGlow', 'lampGlobe'],
      })
    );
  }

  const foliageGroup = foliage.buildGroup(materials.barkMat, materials.foliageMat);
  group.add(foliageGroup);

  const fH = options?.studioOptions?.floorHeight ?? UPPER_STORY_H;
  const gH = options?.studioOptions?.groundFloorHeight ?? GROUND_STORY_H;
  const stories = Math.max(1, 1 + Math.round(Math.max(0, data.bounds.maxY - gH) / fH));
  return {
    group,
    bounds: data.bounds,
    dynamicLights,
    entrances: data.entrances,
    arcadeColumns: data.arcadeColumns,
    groundPatches: data.groundPatches,
    planned: data.planned,
    tokyoRestaurant: data.tokyoRestaurant,
    stats: {
      stories,
      vitrines: data.vitrineCount,
      tables: data.tableCount,
    },
  };
}

export function generateShopfrontScene(
  state: MassingState,
  style: StyleKey,
  lighting: LightingKey,
  showTerrace: boolean,
  showAwnings: boolean,
  materials: ShopfrontMaterials,
  spec?: BuildingSpec,
  studioOptions: StudioOptions = DEFAULT_STUDIO_OPTIONS
): ShopfrontBuildResult {
  const batcher = new MaterialGeometryBatcher<ShopMatKey>();
  const foliage = new BotanicalFoliageBatcher();
  const dynamicLights: DynamicShopLight[] = [];

  const data = populateBuildingArchitecture(
    state,
    style,
    showAwnings,
    batcher,
    foliage,
    dynamicLights,
    spec,
    { studioOptions }
  );
  const { bounds, entrances, arcadeColumns, groundPatches, planned, tokyoRestaurant, secondSpec, second, extraTenants } = data;
  let tableCount = data.tableCount;
  const vitrineCount = data.vitrineCount;

  // === URBAN FRAMING: CRISP LIMESTONE SIDEWALK + PALE ARCHITECTURAL MODEL STREET + CROSSWALKS ===
  const padFront = 4.2;
  const padRight = 3.6;
  const padLeft = 3.2;
  const padBack = 2.2;
  const swMinX = bounds.minX - padLeft;
  const swMaxX = bounds.maxX + padRight;
  const swMinZ = bounds.minZ - padBack;
  const swMaxZ = bounds.maxZ + padFront;

  // Human-scaled limestone sidewalk platform (uvScale 1.15 -> realistic architectural flagstone scale!)
  batcher.addBox('sidewalk', swMinX, -0.14, swMinZ, swMaxX, -0.004, swMaxZ, 1.15);

  // Yellow tactile paving strip along sidewalk perimeter for Chinese urban blocks!
  if (style === 'style-g') {
    batcher.addBox('pastryGold', swMinX + 0.45, -0.003, swMaxZ - 0.62, swMaxX - 0.45, 0.008, swMaxZ - 0.34, 0.8);
    batcher.addBox('pastryGold', swMaxX - 0.62, -0.003, swMinZ + 0.45, swMaxX - 0.34, 0.008, swMaxZ - 0.34, 0.8);
  }

  // Raised granite street curbs framing the sidewalk block cleanly
  const curbW = 0.22;
  batcher.addBeveledBox('curb', swMinX - curbW, -0.15, swMaxZ, swMaxX + curbW, 0.012, swMaxZ + curbW, 0.018, 1.2);
  batcher.addBeveledBox('curb', swMinX - curbW, -0.15, swMinZ - curbW, swMaxX + curbW, 0.012, swMinZ, 0.018, 1.2);
  batcher.addBeveledBox('curb', swMaxX, -0.15, swMinZ, swMaxX + curbW, 0.012, swMaxZ, 0.018, 1.2);
  batcher.addBeveledBox('curb', swMinX - curbW, -0.15, swMinZ, swMinX, 0.012, swMaxZ, 0.018, 1.2);

  // Clean compact architectural model street plinth framing the sidewalk & crosswalks
  const stMinX = swMinX - 1.4;
  const stMaxX = swMaxX + 4.8;
  const stMinZ = swMinZ - 1.4;
  const stMaxZ = swMaxZ + 5.6;
  batcher.addBeveledBox('street', stMinX, -0.28, stMinZ, stMaxX, -0.145, stMaxZ, 0.025, 5.0);

  // Crisp white pedestrian crosswalk stripes along front boulevard & east cross-street (+0.008m above street!)
  const cwY0 = -0.144;
  const cwY1 = -0.135;
  const frontCwZ0 = swMaxZ + 0.95;
  const frontCwZ1 = swMaxZ + 3.55;
  for (let i = 0; i < 6; i++) {
    const sx = swMaxX - 3.6 + i * 0.68;
    batcher.addBox('crosswalk', sx, cwY0, frontCwZ0, sx + 0.36, cwY1, frontCwZ1, 1.0);
  }
  const eastCwX0 = swMaxX + 0.95;
  const eastCwX1 = swMaxX + 3.55;
  for (let i = 0; i < 6; i++) {
    const sz = swMaxZ - 3.6 + i * 0.68;
    batcher.addBox('crosswalk', eastCwX0, cwY0, sz, eastCwX1, cwY1, sz + 0.36, 1.0);
  }

  // Subtle dashed boulevard center-line dashes along front street
  const roadMidZ = swMaxZ + 4.75;
  for (let x = stMinX + 0.9; x + 2.0 <= stMaxX - 0.9; x += 4.0) {
    batcher.addBox('crosswalk', x, cwY0, roadMidZ - 0.07, x + 2.0, cwY1, roadMidZ + 0.07, 1.0);
  }

  // === SIDEWALK TERRACE (TOGGLE A): BISTRO TABLES, CHALKBOARD MENU, POTTED LAURELS, STREETLAMPS & URBAN PROPS ===
  if (!planned && !tokyoRestaurant && showTerrace && (!spec || ['Coffee shop','Restaurant','Pub','Izakaya'].includes(spec.business))) {
    const placed: PlacedCircle[] = [];
    const foliagePalette: FoliagePaletteKind =
      style === 'style-a' || style === 'style-e'
        ? 'olive'
        : style === 'style-b' || style === 'style-d' || style === 'style-f' || style === 'style-g'
          ? 'emerald'
          : 'fern';

    const reserve = (x: number, z: number, r: number) => placed.push({ x, z, r });

    for (const [acx, acz] of arcadeColumns) {
      reserve(acx, acz, 0.52);
    }

    const canPlace = (x: number, z: number, r: number, wallClear = 0.72): boolean => {
      if (x < swMinX + r + 0.25 || x > swMaxX - r - 0.25) return false;
      if (z < swMinZ + r + 0.25 || z > swMaxZ - r - 0.25) return false;
      if (pointNearAnyGroundBox(state.boxes, x, z, wallClear)) return false;
      for (const p of placed) {
        if (Math.hypot(x - p.x, z - p.z) < r + p.r) return false;
      }
      return true;
    };

    let placedChalkboard = false;
    for (let eIdx = 0; eIdx < entrances.length; eIdx++) {
      const ent = entrances[eIdx];
      reserve(ent.x + ent.ox * 1.15, ent.z + ent.oz * 1.15, 0.92);

      for (const side of [-1, 1]) {
        const px = ent.x + ent.ox * 0.42 + ent.rx * side * 1.08;
        const pz = ent.z + ent.oz * 0.42 + ent.rz * side * 1.08;
        if (canPlace(px, pz, 0.34, 0.28)) {
          addPottedLaurel(batcher, foliage, px, -0.004, pz, 301 + eIdx * 53 + side * 19, foliagePalette);
          reserve(px, pz, 0.44);
        }
      }

      if (!placedChalkboard && (ent.oz > 0.5 || ent.ox > 0.5)) {
        const cx = ent.x + ent.ox * 1.55 + ent.rx * 1.25;
        const cz = ent.z + ent.oz * 1.55 + ent.rz * 1.25;
        if (canPlace(cx, cz, 0.45, 0.55)) {
          const yaw = Math.atan2(ent.ox, ent.oz) - 0.38;
          addChalkboardEasel(batcher, cx, -0.004, cz, yaw);
          reserve(cx, cz, 0.58);
          placedChalkboard = true;
        }
      }
    }

    const lampSpots: [number, number][] = [
      [swMaxX - 0.65, swMaxZ - 0.65],
      [swMinX + 0.75, swMaxZ - 0.65],
      [swMaxX - 0.65, swMinZ + 0.95],
    ];
    for (const [lx, lz] of lampSpots) {
      if (canPlace(lx, lz, 0.35, 0.85)) {
        addVintageStreetlamp(batcher, lx, -0.004, lz, style, dynamicLights);
        reserve(lx, lz, 0.52);
      }
    }

    // Boulevard tree in flush iron tree-pit grate
    const treeX = swMinX + 1.15;
    const treeZ = swMaxZ - 1.35;
    if (canPlace(treeX, treeZ, 0.65, 1.05)) {
      addTreePitGrate(batcher, treeX, -0.004, treeZ);
      foliage.addArchitecturalTree(treeX, 0.04, treeZ, 0.68, 709, foliagePalette);
      reserve(treeX, treeZ, 0.95);
    }

    // Lived-in urban street props: red fire hydrant, utility cabinet, and parked e-scooters (Chinese/Mumbai/Tokyo/SoHo!)
    if (studioOptions.residentsDensity > 0.15) {
      const hydX = swMaxX - 0.72;
      const hydZ = swMaxZ - 1.75;
      if (canPlace(hydX, hydZ, 0.30, 0.8)) {
        addFireHydrant(batcher, hydX, -0.004, hydZ);
        reserve(hydX, hydZ, 0.42);
      }
      if (style === 'style-g' || style === 'style-b' || style === 'style-c') {
        const cabX = swMaxX - 1.1;
        const cabZ = swMaxZ - 0.88;
        if (canPlace(cabX, cabZ, 0.48, 0.85)) {
          addUtilityCabinet(batcher, cabX, -0.004, cabZ, 0);
          reserve(cabX, cabZ, 0.62);
        }
      }
      if (style === 'style-g' || style === 'style-f' || style === 'style-c') {
        const scooterSpots: [number, number, number, ShopMatKey][] = [
          [swMinX + 2.4, swMaxZ - 1.05, 0.45, 'mint'],
          [swMinX + 3.4, swMaxZ - 1.05, 0.35, 'flowerRed'],
          [swMaxX - 1.2, swMinZ + 2.4, -1.2, 'mint'],
        ];
        for (const [sx, sz, syaw, smat] of scooterSpots) {
          if (canPlace(sx, sz, 0.55, 0.85)) {
            addParkedScooter(batcher, sx, -0.004, sz, syaw, smat);
            reserve(sx, sz, 0.72);
          }
        }
      }
    }

    const streetGroundPatches = groundPatches.filter((gp) => gp.dir === '+z' || gp.dir === '+x');
    for (const gp of streetGroundPatches) {
      const frame = new FacadeFrame(gp.dir, gp.plane, gp.u0, gp.u1);
      const tSpan = frame.width - 1.0;
      if (tSpan < 0.8) continue;
      const count = Math.max(1, Math.floor(frame.width / 2.45));
      for (let i = 0; i < count; i++) {
        const sPos = 0.85 + ((frame.width - 1.7) * (i + 0.5)) / count;
        const tPt = frame.pt(sPos, -0.004, 1.62);
        if (canPlace(tPt[0], tPt[2], 0.92, 1.05)) {
          const facing = frame.dir === '+z' ? 0.08 * (i % 2 === 0 ? 1 : -1) : Math.PI * 0.5 + 0.08;
          addBistroTableSet(batcher, tPt[0], -0.004, tPt[2], facing, style, true);
          reserve(tPt[0], tPt[2], 1.02);
          tableCount++;
        }
      }
    }

    const cornerPotX = swMaxX - 1.75;
    const cornerPotZ = swMaxZ - 0.72;
    if (canPlace(cornerPotX, cornerPotZ, 0.36, 0.6)) {
      addPottedLaurel(batcher, foliage, cornerPotX, -0.004, cornerPotZ, 881, foliagePalette);
      reserve(cornerPotX, cornerPotZ, 0.48);
    }
  }

  // Build final merged GPU meshes with calibrated shadow & transparency flags
  const styleMats = materials.getStyleSet(style);
  const group = batcher.buildMeshes(styleMats, {
    transparentKeys: ['vitrineGlass', 'upperGlass'],
    nonShadowKeys: ['street', 'crosswalk', 'warmGlow', 'lampGlobe', 'upperRoomWarm', 'upperRoomDim', 'curtain', 'rooftopSign'],
  });

  if(secondSpec)group.add(second.buildMeshes(materials.tenantSet(style,secondSpec),{
    transparentKeys:['vitrineGlass','upperGlass'],nonShadowKeys:['warmGlow','lampGlobe']
  }));
  for (let ei = 0; ei < extraTenants.length; ei++) {
    const ex = extraTenants[ei];
    const exMats = materials.extraTenantSet ? materials.extraTenantSet(style, ex.spec, ei) : materials.tenantSet(style, ex.spec);
    group.add(
      ex.batcher.buildMeshes(exMats, {
        transparentKeys: ['vitrineGlass', 'upperGlass'],
        nonShadowKeys: ['warmGlow', 'lampGlobe'],
      })
    );
  }
  const foliageGroup = foliage.buildGroup(materials.barkMat, materials.foliageMat);
  group.add(foliageGroup);

  for (const dl of dynamicLights) {
    group.add(dl.light);
  }

  const stories = Math.max(1, 1 + Math.round(Math.max(0, bounds.maxY - studioOptions.groundFloorHeight) / studioOptions.floorHeight));
  const sceneBounds = new THREE.Box3(
    new THREE.Vector3(swMinX, -0.15, swMinZ),
    new THREE.Vector3(swMaxX, bounds.maxY + 1.5, swMaxZ)
  );

  void lighting;
  return {
    group,
    bounds: sceneBounds,
    dynamicLights,
    stats: {
      stories,
      vitrines: vitrineCount,
      tables: tableCount,
    },
  };
}
