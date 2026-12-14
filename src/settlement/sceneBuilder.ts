import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEFAULT_STUDIO_OPTIONS, LightingKey, StudioOptions, StyleKey } from '../core/types';
import { createMassingFromBoxes } from '../core/massingEngine';
import {
  BotanicalFoliageBatcher,
  FoliagePaletteKind,
  MaterialGeometryBatcher,
} from '../building/geometryBatcher';
import { ShopfrontMaterials, ShopMatKey } from '../project/materials';
import { massingForSpec, seeded } from '../project/procedural';
import {
  DynamicShopLight,
  GROUND_STORY_H,
  UPPER_STORY_H,
  ShopfrontBuildResult,
  addBistroTableSet,
  addPalmTree,
  addSidewalkBollard,
  addTreePitGrate,
  addVintageStreetlamp,
  buildBuildingArchitecture,
} from '../project/generator';
import {
  BridgeDef,
  LandmarkDef,
  SettlementParcel,
  SettlementSpec,
  SuperStadiumDef,
  sampleRiverCenterZ,
} from './types';

type EnvMatKey = 'water' | 'grass' | 'hill' | 'riverbed' | 'quayStone';
type Pt2 = [number, number];

/** Triangulate any simple polygon (convex OR concave!) cleanly for raised block islands */
function addPolygonCap<K extends string>(
  batcher: MaterialGeometryBatcher<K>,
  mat: K,
  poly: Pt2[],
  y: number,
  uvScale: number
): void {
  if (poly.length < 3) return;
  const contour = poly.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const inv = 1 / Math.max(0.1, uvScale);
  for (const [ia, ib, ic] of tris) {
    const a = poly[ia];
    const b = poly[ib];
    const c = poly[ic];
    // Ensure upward (+Y) normal in Three.js (X-right, Z-forward)
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (cross >= 0) {
      batcher.addTriangleUV(
        mat,
        [a[0], y, a[1]],
        [c[0], y, c[1]],
        [b[0], y, b[1]],
        [a[0] * inv, a[1] * inv],
        [c[0] * inv, c[1] * inv],
        [b[0] * inv, b[1] * inv]
      );
    } else {
      batcher.addTriangleUV(
        mat,
        [a[0], y, a[1]],
        [b[0], y, b[1]],
        [c[0], y, c[1]],
        [a[0] * inv, a[1] * inv],
        [b[0] * inv, b[1] * inv],
        [c[0] * inv, c[1] * inv]
      );
    }
  }
}

function polySignedArea2(poly: Pt2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    a += x0 * z1 - x1 * z0;
  }
  return a * 0.5;
}

function addPolygonWalls<K extends string>(
  batcher: MaterialGeometryBatcher<K>,
  mat: K,
  poly: Pt2[],
  yBot: number,
  yTop: number,
  uvScale = 1.5
): void {
  const ccw = polySignedArea2(poly) >= 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const p0 = ccw ? b : a;
    const p1 = ccw ? a : b;
    batcher.addQuad(
      mat,
      [p0[0], yBot, p0[1]],
      [p1[0], yBot, p1[1]],
      [p1[0], yTop, p1[1]],
      [p0[0], yTop, p0[1]],
      uvScale,
      Math.max(0.2, yTop - yBot)
    );
  }
}

/** Shrink or expand a simple polygon radially around its centroid */
function scalePolyFromCenter(poly: Pt2[], factor: number): Pt2[] {
  let cx = 0;
  let cz = 0;
  for (const [x, z] of poly) {
    cx += x;
    cz += z;
  }
  cx /= Math.max(1, poly.length);
  cz /= Math.max(1, poly.length);
  return poly.map(([x, z]) => [cx + (x - cx) * factor, cz + (z - cz) * factor]);
}

/**
 * Custom polygonal Haussmann / urban "pan coupé" corner building that fits the exact street angle
 * at any block vertex (60° prow, 90° corner, 120° Parisian star) with chamfered entrance,
 * ground-floor shopfront, upper windows, cornice, mansard/regional roof, and optional Paris rotunda dome.
 */
function addPanCoupeCornerBuilding(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  footprint: Pt2[],
  streetEdgeIndices: number[],
  floors: number,
  style: StyleKey,
  seed: number,
  showAwnings: boolean
): void {
  if (footprint.length < 4) return;
  const totalH = GROUND_STORY_H + Math.max(1, floors - 1) * UPPER_STORY_H;
  const isParis = style === 'style-a';
  const isHistoric = isParis || style === 'style-h';

  // 1. Ground-floor shopfront volume + belt cornice
  addPolygonWalls(batcher, 'shopfront', footprint, 0.0, GROUND_STORY_H, 2.2);
  const beltPoly = scalePolyFromCenter(footprint, 1.028);
  addPolygonWalls(batcher, 'cornice', beltPoly, GROUND_STORY_H - 0.04, GROUND_STORY_H + 0.24, 1.6);
  addPolygonCap(batcher, 'cornice', beltPoly, GROUND_STORY_H + 0.24, 1.8);

  // 2. Upper stone/brick shaft + top cornice
  addPolygonWalls(batcher, 'upperWall', footprint, GROUND_STORY_H + 0.24, totalH, 2.6);
  const topCornicePoly = scalePolyFromCenter(footprint, 1.035);
  addPolygonWalls(batcher, 'cornice', topCornicePoly, totalH - 0.05, totalH + 0.30, 1.6);
  addPolygonCap(batcher, 'cornice', topCornicePoly, totalH + 0.30, 1.8);

  // 3. Street-facing architectural bays: ground vitrines, corner awning, upper windows & pilasters
  const ccw = polySignedArea2(footprint) >= 0;
  for (const ei of streetEdgeIndices) {
    const a = footprint[ei];
    const b = footprint[(ei + 1) % footprint.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1.5) continue;
    const tx = dx / len;
    const tz = dz / len;
    // Outward normal for this street face
    const ox = ccw ? dz / len : -dz / len;
    const oz = ccw ? -dx / len : dx / len;
    const rotY = Math.atan2(ox, oz);
    const mx = (a[0] + b[0]) * 0.5;
    const mz = (a[1] + b[1]) * 0.5;

    // Ground-floor vitrine glazing + warm interior glow
    const vitW = Math.max(1.1, len - 0.85);
    batcher.addRotatedBox(
      'upperRoomWarm',
      mx + ox * 0.04,
      GROUND_STORY_H * 0.46,
      mz + oz * 0.04,
      vitW,
      GROUND_STORY_H * 0.64,
      0.08,
      0,
      rotY,
      0,
      1.4
    );
    batcher.addRotatedBox(
      'vitrineGlass',
      mx + ox * 0.09,
      GROUND_STORY_H * 0.46,
      mz + oz * 0.09,
      vitW + 0.04,
      GROUND_STORY_H * 0.66,
      0.04,
      0,
      rotY,
      0,
      1.4
    );
    if (showAwnings && len >= 2.2) {
      batcher.addRotatedBox(
        'awning',
        mx + ox * 0.56,
        GROUND_STORY_H - 0.62,
        mz + oz * 0.56,
        vitW + 0.12,
        0.14,
        1.05,
        0.28,
        rotY,
        0,
        1.2
      );
    }

    // Upper-story windows spaced cleanly across the facade
    const bayCount = Math.max(1, Math.min(3, Math.floor((len - 0.5) / 1.95)));
    const bayPitch = len / (bayCount + 0.35);
    const startOff = -((bayCount - 1) * bayPitch) * 0.5;
    for (let f = 1; f < floors; f++) {
      const fy = GROUND_STORY_H + (f - 0.5) * UPPER_STORY_H + 0.18;
      for (let bi = 0; bi < bayCount; bi++) {
        const off = startOff + bi * bayPitch;
        const wx = mx + tx * off + ox * 0.06;
        const wz = mz + tz * off + oz * 0.06;
        const winMat: ShopMatKey = (seed + f * 13 + bi * 7) % 5 === 0 ? 'upperRoomWarm' : 'upperRoomDim';
        batcher.addRotatedBox(winMat, wx, fy, wz, 1.02, 1.62, 0.08, 0, rotY, 0, 1.2);
        // Subtle stone sill + iron Juliette railing
        batcher.addRotatedBox('trim', wx + ox * 0.06, fy - 0.86, wz + oz * 0.06, 1.16, 0.12, 0.14, 0, rotY, 0, 1.0);
        if (isParis) {
          batcher.addRotatedBox('iron', wx + ox * 0.10, fy - 0.52, wz + oz * 0.10, 1.08, 0.58, 0.06, 0, rotY, 0, 1.0);
        }
      }
    }
  }

  // 4. Roof + optional Parisian corner rotunda dome right behind the chamfered prow
  const roofBase = totalH + 0.30;
  if (isHistoric) {
    const roofMat: ShopMatKey = isParis ? 'mansardZinc' : 'roof';
    const mansardPoly = scalePolyFromCenter(footprint, 0.88);
    addPolygonWalls(batcher, roofMat, mansardPoly, roofBase, roofBase + 1.65, 2.0);
    addPolygonCap(batcher, roofMat, mansardPoly, roofBase + 1.65, 2.0);

    // Iconic Parisian Haussmann corner cupola / rotunda on prominent corners
    if (isParis && floors >= 4 && seed % 2 === 0 && streetEdgeIndices.length >= 2) {
      const chamfIdx = streetEdgeIndices[1];
      const ca = footprint[chamfIdx];
      const cb = footprint[(chamfIdx + 1) % footprint.length];
      let cx = 0;
      let cz = 0;
      for (const [x, z] of footprint) {
        cx += x;
        cz += z;
      }
      cx /= footprint.length;
      cz /= footprint.length;
      const midX = (ca[0] + cb[0]) * 0.5;
      const midZ = (ca[1] + cb[1]) * 0.5;
      const domeX = midX + (cx - midX) * 0.42;
      const domeZ = midZ + (cz - midZ) * 0.42;
      const rDome = Math.min(2.05, Math.max(1.15, Math.hypot(cb[0] - ca[0], cb[1] - ca[1]) * 0.48));
      batcher.addCylinder('mansardZinc', domeX, roofBase + 1.4, roofBase + 2.55, domeZ, rDome, rDome * 0.88, 12);
      batcher.addCylinder('mansardZinc', domeX, roofBase + 2.55, roofBase + 3.45, domeZ, rDome * 0.88, rDome * 0.25, 12);
      batcher.addCylinder('brass', domeX, roofBase + 3.40, roofBase + 4.35, domeZ, 0.045, 0.015, 6);
    }
  } else {
    const parapetPoly = scalePolyFromCenter(footprint, 0.96);
    addPolygonWalls(batcher, 'roof', parapetPoly, roofBase, roofBase + 0.55, 2.0);
    addPolygonCap(batcher, 'roof', parapetPoly, roofBase + 0.55, 2.2);
  }
}

function addFountain(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  cx: number,
  cz: number
): void {
  // Stepped stone plaza rim + octagonal carved stone basin + deep reflective water
  batcher.addCylinder('curb', cx, 0.0, 0.16, cz, 2.55, 2.48, 8);
  batcher.addCylinder('cornice', cx, 0.16, 0.66, cz, 2.15, 2.22, 8);
  envBatcher.addCylinder('water', cx, 0.48, 0.60, cz, 1.92, 1.92, 16);
  // Sculpted classical central pedestal + upper basin + subtle crystalline water jet
  batcher.addCylinder('cornice', cx, 0.45, 1.72, cz, 0.36, 0.24, 12);
  batcher.addCylinder('cornice', cx, 1.52, 1.78, cz, 0.82, 0.94, 12);
  envBatcher.addCylinder('water', cx, 1.68, 1.76, cz, 0.74, 0.74, 12);
  batcher.addCylinder('iron', cx, 1.76, 2.18, cz, 0.09, 0.05, 8);
  batcher.addCylinder('upperGlass', cx, 2.18, 2.75, cz, 0.06, 0.18, 8);
}

function addParkBench(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  cz: number,
  rotY: number
): void {
  batcher.addRotatedBox('accentWood', cx, 0.44, cz, 1.65, 0.07, 0.44, 0, rotY, 0, 1.0);
  const bx = cx - Math.sin(rotY) * 0.20;
  const bz = cz - Math.cos(rotY) * 0.20;
  batcher.addRotatedBox('accentWood', bx, 0.78, bz, 1.65, 0.36, 0.06, -0.15, rotY, 0, 1.0);
  for (const s of [-0.68, 0.68]) {
    const lx = cx + Math.cos(rotY) * s;
    const lz = cz - Math.sin(rotY) * s;
    batcher.addRotatedBox('iron', lx, 0.22, lz, 0.08, 0.44, 0.46, 0, rotY, 0, 1.0);
  }
}

/** Iconic Parisian Morris column / cast-iron corner newsstand kiosk */
function addMorrisColumn(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  cz: number
): void {
  batcher.addCylinder('shopfront', cx, 0.0, 0.42, cz, 0.68, 0.62, 12);
  batcher.addCylinder('upperWall', cx, 0.42, 2.65, cz, 0.56, 0.56, 12);
  batcher.addCylinder('shopfront', cx, 2.65, 2.95, cz, 0.74, 0.72, 12);
  batcher.addCylinder('mansardZinc', cx, 2.95, 3.65, cz, 0.66, 0.18, 12);
  batcher.addCylinder('brass', cx, 3.65, 4.15, cz, 0.06, 0.02, 8);
}

/** Sculpted low-poly urban sedan with sloped windshields, bumpers, headlights, taillights & hubcaps */
function addParkedCar(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  cz: number,
  rotY: number,
  paintMat: ShopMatKey
): void {
  const y0 = -0.14;
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const localPt = (lx: number, lz: number): [number, number] => [
    cx + lx * cosR + lz * sinR,
    cz - lx * sinR + lz * cosR,
  ];

  // Grounded underbody contact shadow pad
  batcher.addRotatedBox('iron', cx, y0 + 0.02, cz, 1.82, 0.02, 4.25, 0, rotY, 0, 1.0);
  // Dark lower rocker sills + front/rear bumpers
  batcher.addRotatedBox('iron', cx, y0 + 0.28, cz, 1.70, 0.22, 4.30, 0, rotY, 0, 1.2);
  // Main lower body beltline
  batcher.addRotatedBox(paintMat, cx, y0 + 0.56, cz, 1.76, 0.44, 4.18, 0, rotY, 0, 1.5);
  // Tapered front hood (slightly lower)
  const [hx, hz] = localPt(0, 1.28);
  batcher.addRotatedBox(paintMat, hx, y0 + 0.74, hz, 1.66, 0.14, 1.45, 0.06, rotY, 0, 1.5);
  // Rear trunk deck
  const [tx, tz] = localPt(0, -1.48);
  batcher.addRotatedBox(paintMat, tx, y0 + 0.76, tz, 1.66, 0.16, 0.96, -0.04, rotY, 0, 1.5);
  // Greenhouse roof + recessed dark glazing
  const [rx, rz] = localPt(0, -0.18);
  batcher.addRotatedBox(paintMat, rx, y0 + 1.26, rz, 1.40, 0.08, 1.52, 0, rotY, 0, 1.5);
  batcher.addRotatedBox('upperGlass', rx, y0 + 1.00, rz, 1.44, 0.44, 1.62, 0, rotY, 0, 1.0);
  // Sloped front windshield & rear glass
  const [fx, fz] = localPt(0, 0.66);
  batcher.addRotatedBox('upperGlass', fx, y0 + 0.99, fz, 1.42, 0.54, 0.08, -0.58, rotY, 0, 1.0);
  const [bx, bz] = localPt(0, -0.98);
  batcher.addRotatedBox('upperGlass', bx, y0 + 0.99, bz, 1.42, 0.50, 0.08, 0.54, rotY, 0, 1.0);
  // Front grille + glowing headlights + red taillights
  const [gx, gz] = localPt(0, 2.10);
  batcher.addRotatedBox('iron', gx, y0 + 0.46, gz, 0.96, 0.22, 0.08, 0, rotY, 0, 1.0);
  for (const sx of [-0.62, 0.62]) {
    const [hlx, hlz] = localPt(sx, 2.09);
    batcher.addRotatedBox('lampGlobe', hlx, y0 + 0.56, hlz, 0.30, 0.14, 0.08, 0, rotY, 0, 1.0);
    const [tlx, tlz] = localPt(sx, -2.09);
    batcher.addRotatedBox('flowerRed', tlx, y0 + 0.58, tlz, 0.34, 0.14, 0.08, 0, rotY, 0, 1.0);
  }
  // 4 Wheels with metallic silver rims
  for (const sx of [-0.84, 0.84]) {
    for (const sz of [-1.24, 1.24]) {
      const [wx, wz] = localPt(sx, sz);
      batcher.addRotatedBox('iron', wx, y0 + 0.29, wz, 0.22, 0.54, 0.54, 0, rotY, 0, 1.0);
      const [hubx, hubz] = localPt(sx + Math.sign(sx) * 0.04, sz);
      batcher.addRotatedBox('steel', hubx, y0 + 0.29, hubz, 0.18, 0.30, 0.30, 0, rotY, 0, 1.0);
    }
  }
}

/** Zebra crosswalk perpendicular to a road segment */
function addCrosswalk(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  cz: number,
  roadWidth: number,
  rotY: number
): void {
  const stripeCount = Math.max(4, Math.floor((roadWidth - 0.8) / 0.72));
  const pitch = (roadWidth - 0.8) / stripeCount;
  const start = -((stripeCount - 1) * pitch) * 0.5;
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  for (let i = 0; i < stripeCount; i++) {
    const off = start + i * pitch;
    const sx = cx + off * cosR;
    const sz = cz - off * sinR;
    batcher.addRotatedBox('crosswalk', sx, -0.133, sz, 0.36, 0.012, 2.1, 0, rotY, 0, 1.0);
  }
}

/** Architectural LOD2 builder for City skyscrapers & outer-ring buildings with real spaced dark-backed windows & dormered roofs */
function addLod2Building(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  parcel: SettlementParcel,
  style: StyleKey
): void {
  const { x, z, rotY, width: w, depth: d, spec } = parcel;
  const floors = spec.floors;
  const totalH = GROUND_STORY_H + Math.max(0, floors - 1) * UPPER_STORY_H;
  const isParis = style === 'style-a';
  const isHistoric = isParis || style === 'style-h';
  const isTallTower = floors >= 8;

  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const toWorld = (lx: number, lz: number): [number, number] => [
    x + lx * cosR + lz * sinR,
    z - lx * sinR + lz * cosR,
  ];

  // 1. Ground podium + dark recessed storefront glazing + belt cornice
  batcher.addRotatedBox('shopfront', x, GROUND_STORY_H * 0.5, z, w, GROUND_STORY_H, d, 0, rotY, 0, 2.0);
  for (const sgn of [-1, 1]) {
    const [gx, gz] = toWorld(0, sgn * (d * 0.5 + 0.02));
    batcher.addRotatedBox('upperRoomDim', gx, GROUND_STORY_H * 0.46, gz, Math.max(1.2, w - 1.0), GROUND_STORY_H * 0.62, 0.08, 0, rotY, 0, 1.4);
  }
  batcher.addRotatedBox('cornice', x, GROUND_STORY_H + 0.14, z, w + 0.28, 0.28, d + 0.28, 0, rotY, 0, 1.8);

  // 2. Main upper shaft
  const crownRoll = spec.seed % 4;
  const hasSetback = isTallTower && (crownRoll === 1 || crownRoll === 3);
  const shaftBot = GROUND_STORY_H + 0.28;
  const setbackH = hasSetback ? shaftBot + (totalH - shaftBot) * 0.72 : totalH;
  const shaftH = Math.max(1.5, setbackH - shaftBot);
  batcher.addRotatedBox('upperWall', x, shaftBot + shaftH * 0.5, z, w - 0.12, shaftH, d - 0.12, 0, rotY, 0, 2.6);

  // Helper to stamp real spaced individual window bays on a box tier (never a giant solid black slab!)
  const stampWindowTier = (
    tierW: number,
    tierD: number,
    yStart: number,
    yEnd: number,
    ribbonMode: boolean,
    seedOff: number
  ) => {
    const baysX = Math.max(2, Math.min(5, Math.floor((tierW - 0.8) / 2.1)));
    const pitchX = (tierW - 1.1) / baysX;
    const startX = -((baysX - 1) * pitchX) * 0.5;
    const baysZ = Math.max(1, Math.min(4, Math.floor((tierD - 0.8) / 2.3)));
    const pitchZ = (tierD - 1.1) / baysZ;
    const startZ = -((baysZ - 1) * pitchZ) * 0.5;

    for (let fy = yStart + UPPER_STORY_H * 0.5 + 0.12; fy < yEnd - 0.65; fy += UPPER_STORY_H) {
      const fIdx = Math.round(fy / UPPER_STORY_H);
      if (ribbonMode) {
        // Horizontal office ribbon window band separated by crisp stone floor spandrels
        const winMat: ShopMatKey = (spec.seed + seedOff + fIdx * 17) % 5 === 0 ? 'upperRoomWarm' : 'upperRoomDim';
        for (const sgn of [-1, 1]) {
          const [wx, wz] = toWorld(0, sgn * (tierD * 0.5 - 0.02));
          batcher.addRotatedBox(winMat, wx, fy, wz, Math.max(1.2, tierW - 1.0), 1.38, 0.10, 0, rotY, 0, 1.4);
          const [sx, sz] = toWorld(sgn * (tierW * 0.5 - 0.02), 0);
          batcher.addRotatedBox(winMat, sx, fy, sz, 0.10, 1.38, Math.max(1.2, tierD - 1.0), 0, rotY, 0, 1.4);
        }
      } else {
        for (let bi = 0; bi < baysX; bi++) {
          const lx = startX + bi * pitchX;
          const winMat: ShopMatKey = (spec.seed + seedOff + fIdx * 17 + bi * 11) % 6 === 0 ? 'upperRoomWarm' : 'upperRoomDim';
          for (const sgn of [-1, 1]) {
            const [wx, wz] = toWorld(lx, sgn * (tierD * 0.5 - 0.02));
            batcher.addRotatedBox(winMat, wx, fy, wz, 1.06, 1.56, 0.10, 0, rotY, 0, 1.2);
          }
        }
        for (let bi = 0; bi < baysZ; bi++) {
          const lz = startZ + bi * pitchZ;
          const winMat: ShopMatKey = (spec.seed + seedOff + fIdx * 23 + bi * 13) % 7 === 0 ? 'upperRoomWarm' : 'upperRoomDim';
          for (const sgn of [-1, 1]) {
            const [wx, wz] = toWorld(sgn * (tierW * 0.5 - 0.02), lz);
            batcher.addRotatedBox(winMat, wx, fy, wz, 0.10, 1.56, 1.06, 0, rotY, 0, 1.2);
          }
        }
      }
    }
  };

  // 3. Window bays on main shaft
  const isRibbonOffice = isTallTower && crownRoll === 2;
  stampWindowTier(w, d, shaftBot, setbackH, isRibbonOffice, 0);

  // 4. Cornice at main shaft top
  batcher.addRotatedBox('cornice', x, setbackH + 0.16, z, w + 0.26, 0.30, d + 0.26, 0, rotY, 0, 1.8);

  if (isTallTower) {
    if (hasSetback) {
      // Stepped architectural upper tier with real spaced window bays (NO giant black box!)
      const upperH = Math.max(3.4, totalH - setbackH);
      const shrink = crownRoll === 1 ? 0.78 : 0.84;
      const uw = Math.max(3.6, w * shrink);
      const ud = Math.max(3.6, d * shrink);
      batcher.addRotatedBox('upperWall', x, setbackH + upperH * 0.5, z, uw - 0.08, upperH, ud - 0.08, 0, rotY, 0, 2.6);
      stampWindowTier(uw, ud, setbackH, totalH, false, 31);
      batcher.addRotatedBox('cornice', x, totalH + 0.16, z, uw + 0.24, 0.30, ud + 0.24, 0, rotY, 0, 1.6);
      // Modest recessed rooftop bulkhead; slender spire ONLY on tallest 14F+ landmark towers
      batcher.addRotatedBox('upperWall', x, totalH + 0.95, z, uw * 0.38, 1.3, ud * 0.38, 0, rotY, 0, 1.8);
      if (floors >= 14 && spec.seed % 3 === 0) {
        batcher.addCylinder('steel', x, totalH + 1.6, totalH + 6.4, z, 0.12, 0.025, 6);
      }
    } else {
      // Flat high-rise parapet + modest rooftop HVAC / stair bulkhead (clean, realistic urban high-rise)
      batcher.addRotatedBox('roof', x, totalH + 0.32, z, w - 0.22, 0.42, d - 0.22, 0, rotY, 0, 2.2);
      const [bx, bz] = toWorld(w * 0.18, -d * 0.16);
      batcher.addRotatedBox('upperWall', bx, totalH + 1.05, bz, Math.min(2.6, w * 0.32), 1.4, Math.min(2.2, d * 0.30), 0, rotY, 0, 1.8);
      const [hx, hz] = toWorld(-w * 0.18, d * 0.14);
      batcher.addRotatedBox('steel', hx, totalH + 0.78, hz, Math.min(1.6, w * 0.22), 0.75, Math.min(1.4, d * 0.20), 0, rotY, 0, 1.4);
    }
  } else if (isHistoric) {
    const baysX = Math.max(2, Math.min(5, Math.floor((w - 0.8) / 2.1)));
    const pitchX = (w - 1.1) / baysX;
    const startX = -((baysX - 1) * pitchX) * 0.5;
    // Stepped Parisian mansard roof with dormers + chimney stack (matches detailed core!)
    const roofMat: ShopMatKey = isParis ? 'mansardZinc' : 'roof';
    batcher.addRotatedBox(roofMat, x, totalH + 0.72, z, w - 0.36, 1.12, d - 0.36, 0, rotY, 0, 2.0);
    batcher.addRotatedBox(roofMat, x, totalH + 1.50, z, w - 1.15, 0.62, d - 1.15, 0, rotY, 0, 2.0);
    for (let bi = 0; bi < Math.min(3, baysX); bi++) {
      const lx = startX + bi * pitchX;
      for (const sgn of [-1, 1]) {
        const [dx, dz] = toWorld(lx, sgn * (d * 0.5 - 0.34));
        batcher.addRotatedBox('trim', dx, totalH + 0.88, dz, 0.88, 0.92, 0.42, 0, rotY, 0, 1.2);
        batcher.addRotatedBox('upperRoomDim', dx, totalH + 0.86, dz, 0.64, 0.68, 0.46, 0, rotY, 0, 1.0);
      }
    }
    const [chx, chz] = toWorld(w * 0.28, 0);
    batcher.addRotatedBox('upperWall', chx, totalH + 2.15, chz, 0.75, 1.1, 1.2, 0, rotY, 0, 1.5);

    if (isParis && floors >= 5 && spec.seed % 7 === 0) {
      const cr = Math.min(w, d) * 0.26;
      batcher.addCylinder('trim', x, totalH + 1.8, totalH + 2.25, z, cr * 1.04, cr * 1.04, 8);
      batcher.addCylinder('mansardZinc', x, totalH + 2.25, totalH + 3.55, z, cr * 1.02, cr * 0.52, 8);
      batcher.addCylinder('mansardZinc', x, totalH + 3.55, totalH + 4.15, z, cr * 0.52, 0.14, 8);
      batcher.addCylinder('iron', x, totalH + 4.15, totalH + 4.95, z, 0.05, 0.015, 6);
    }
  } else {
    // Parapet & rooftop HVAC unit
    batcher.addRotatedBox('roof', x, totalH + 0.35, z, w - 0.2, 0.45, d - 0.2, 0, rotY, 0, 2.2);
    batcher.addRotatedBox('steel', x, totalH + 0.95, z, w * 0.28, 0.9, d * 0.28, 0, rotY, 0, 1.5);
  }

  // Cyberpunk Neo-Metro megatower exoskeletons, glowing wall billboards & twin industrial exhaust stacks!
  if (style === 'style-i') {
    // Bold dark-steel vertical exoskeleton corner columns
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const [ex, ez] = toWorld(sx * (w * 0.5 + 0.04), sz * (d * 0.5 + 0.04));
        batcher.addRotatedBox('iron', ex, totalH * 0.5, ez, 0.42, totalH + 0.6, 0.42, 0, rotY, 0, 1.8);
      }
    }
    // Glowing vertical wall billboards (ZAZ! / VULP / NISHI / ECHO / 09) from the cyberBoard poster atlas
    if (floors >= 4 && spec.seed % 2 === 0) {
      const cellIdx = Math.abs(spec.seed) % 7; // 0..6 portrait posters
      const col = cellIdx % 4;
      const row = Math.floor(cellIdx / 4);
      const u0 = col / 4, u1 = (col + 1) / 4;
      const vTop = 1 - row * 0.5, vBot = vTop - 0.5;
      const by = Math.min(totalH - 2.6, Math.max(5.5, totalH * 0.58));
      const bw = Math.min(3.6, w * 0.48);
      const bh = Math.min(7.2, Math.max(4.0, bw * 2));
      const [bx, bz] = toWorld(0, d * 0.5 + 0.16);
      batcher.addRotatedBox('iron', bx, by, bz, bw + 0.24, bh + 0.24, 0.18, 0, rotY, 0, 1.2);
      const [p0x, p0z] = toWorld(-bw * 0.5, d * 0.5 + 0.28);
      const [p1x, p1z] = toWorld(bw * 0.5, d * 0.5 + 0.28);
      batcher.addQuadUV(
        'cyberBoard',
        [p0x, by - bh * 0.5, p0z],
        [p1x, by - bh * 0.5, p1z],
        [p1x, by + bh * 0.5, p1z],
        [p0x, by + bh * 0.5, p0z],
        [u0, vBot], [u1, vBot], [u1, vTop], [u0, vTop]
      );
    }
    // Twin industrial exhaust stacks + tall beacon comms mast
    const [sx1, sz1] = toWorld(w * 0.22, -d * 0.20);
    const [sx2, sz2] = toWorld(w * 0.22 + 0.85, -d * 0.16);
    batcher.addCylinder('iron', sx1, totalH + 0.2, totalH + 3.8, sz1, 0.34, 0.28, 8);
    batcher.addCylinder('iron', sx2, totalH + 0.2, totalH + 3.1, sz2, 0.28, 0.22, 8);
    if (floors >= 7) {
      const [ax, az] = toWorld(-w * 0.24, d * 0.18);
      batcher.addCylinder('steel', ax, totalH + 0.2, totalH + 7.2, az, 0.10, 0.025, 6);
      batcher.addBox('warmGlow', ax - 0.12, totalH + 7.05, az - 0.12, ax + 0.12, totalH + 7.38, az + 0.12, 0.5);
    }
  }
}

/** Lofted 3D sculpted maritime hull (pointed bow, curved sheerline, V-keel, stern transom & teak deck) */
function addSculptedHull(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  hullMat: ShopMatKey,
  deckMat: ShopMatKey,
  cx: number,
  yWater: number,
  cz: number,
  rotY: number,
  length: number,
  beam: number,
  freeboard: number,
  draft: number,
  kind: 'yacht' | 'barge'
): void {
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  // Local +X is bow, local +Z is starboard, local +Y is up
  const toW = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * cosR + lz * sinR,
    yWater + ly,
    cz - lx * sinR + lz * cosR,
  ];

  const stations =
    kind === 'yacht'
      ? [
          { s: -0.50, w: 0.62, sheer: 0.02, keel: -0.35 },
          { s: -0.34, w: 0.88, sheer: -0.02, keel: -0.82 },
          { s: -0.10, w: 1.00, sheer: -0.04, keel: -1.00 },
          { s: 0.14, w: 0.94, sheer: 0.02, keel: -0.92 },
          { s: 0.32, w: 0.68, sheer: 0.12, keel: -0.62 },
          { s: 0.44, w: 0.34, sheer: 0.22, keel: -0.22 },
          { s: 0.50, w: 0.0, sheer: 0.32, keel: 0.22 },
        ]
      : [
          { s: -0.50, w: 0.26, sheer: 0.16, keel: -0.28 },
          { s: -0.42, w: 0.76, sheer: 0.06, keel: -0.82 },
          { s: -0.30, w: 1.00, sheer: 0.0, keel: -1.00 },
          { s: 0.0, w: 1.00, sheer: 0.0, keel: -1.00 },
          { s: 0.30, w: 1.00, sheer: 0.0, keel: -1.00 },
          { s: 0.42, w: 0.78, sheer: 0.08, keel: -0.82 },
          { s: 0.50, w: 0.12, sheer: 0.22, keel: -0.12 },
        ];

  const halfB = beam * 0.5;
  const chineMul = kind === 'yacht' ? 0.72 : 0.90;
  // Build 5-point cross-sections per station: [portGunwale, portChine, keel, stbdChine, stbdGunwale]
  const rings: [number, number, number][][] = stations.map((st) => {
    const lx = st.s * length;
    const hw = st.w * halfB;
    const yTop = freeboard + st.sheer * freeboard;
    const yChine = -draft * 0.28 + st.sheer * freeboard * 0.3;
    const yKeel = st.keel * draft;
    return [
      toW(lx, yTop, -hw),
      toW(lx, yChine, -hw * chineMul),
      toW(lx, yKeel, 0),
      toW(lx, yChine, hw * chineMul),
      toW(lx, yTop, hw),
    ];
  });

  // Loft outer hull skin between consecutive stations (verified outward CCW normals)
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    for (let j = 0; j < 4; j++) {
      batcher.addQuad(hullMat, r0[j], r1[j], r1[j + 1], r0[j + 1], 1.8, 1.8);
    }
    // Top deck strip (verified upward +Y normal)
    const d0L = r0[0];
    const d0R = r0[4];
    const d1R = r1[4];
    const d1L = r1[0];
    batcher.addQuad(deckMat, d0L, d0R, d1R, d1L, 1.6, 1.6);
  }

  // Close stern transom (verified -X normal)
  const stern = rings[0];
  batcher.addQuad(hullMat, stern[0], stern[1], stern[3], stern[4], 1.4, 1.4);
  batcher.addQuad(hullMat, stern[1], stern[2], stern[2], stern[3], 1.4, 1.4);
  // Close bow stem if barge has small blunt tip (verified +X normal)
  const bow = rings[rings.length - 1];
  if (stations[stations.length - 1].w > 0.01) {
    batcher.addQuad(hullMat, bow[4], bow[3], bow[1], bow[0], 1.4, 1.4);
  }
}

/** Realistic moored canal/river barge aligned to river tangent with sculpted tapered hull */
function addRiverBarge(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  cz: number,
  rotY: number,
  length: number,
  seed: number
): void {
  const w = 2.95;
  const waterY = -0.50;
  const hullMat: ShopMatKey = seed % 2 === 0 ? 'iron' : 'denim';
  // Sculpted curved canal péniche hull with tapered bow/stern & teak deck
  addSculptedHull(batcher, hullMat, 'accentWood', cx, waterY, cz, rotY, length, w, 0.54, 0.42, 'barge');

  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const toW = (lx: number, lz: number): [number, number] => [cx + lx * cosR + lz * sinR, cz - lx * sinR + lz * cosR];

  // Raised coaming & curved cargo hold hatch midships
  const [hx, hz] = toW(length * 0.05, 0);
  batcher.addRotatedBox('trim', hx, waterY + 0.68, hz, length * 0.50, 0.28, w * 0.72, 0, rotY, 0, 1.6);
  batcher.addRotatedBox('accentWood', hx, waterY + 0.88, hz, length * 0.48, 0.16, w * 0.64, 0, rotY, 0, 1.4);

  // Cream stern wheelhouse cabin + wrap-around windows + roof radar mast
  const [cabX, cabZ] = toW(-length * 0.30, 0);
  batcher.addRotatedBox('trim', cabX, waterY + 1.02, cabZ, 2.35, 1.05, w * 0.68, 0, rotY, 0, 1.4);
  batcher.addRotatedBox('upperGlass', cabX, waterY + 1.12, cabZ, 2.41, 0.42, w * 0.52, 0, rotY, 0, 1.0);
  batcher.addRotatedBox('upperGlass', cabX, waterY + 1.12, cabZ, 1.85, 0.42, w * 0.72, 0, rotY, 0, 1.0);
  batcher.addRotatedBox('mansardZinc', cabX, waterY + 1.58, cabZ, 2.55, 0.10, w * 0.74, 0, rotY, 0, 1.2);
  batcher.addCylinder('steel', cabX, waterY + 1.62, waterY + 2.55, cabZ, 0.04, 0.025, 6);

  // Bow brass bollard / navigation light post
  const [bx, bz] = toW(length * 0.40, 0);
  batcher.addCylinder('brass', bx, waterY + 0.58, waterY + 1.42, bz, 0.05, 0.03, 6);
}

/** Continuous smooth rolling countryside hills ringing the valley (organic fBM heightfield, river-valley carved, zero flat-top craters) */
function addDistantHillsRing(
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  cx: number,
  cz: number,
  innerR: number,
  outerR: number,
  riverDef: SettlementSpec['riverDef'],
  seed: number
): void {
  const rng = seeded(seed ^ 0x51a9c3);
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  const p4 = rng() * Math.PI * 2;
  const p5 = rng() * Math.PI * 2;

  const rings = 26;
  const segs = 96;
  const smoothstep = (t: number) => {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  };

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ri = 0; ri <= rings; ri++) {
    const rt = ri / rings;
    // Quadratic radial spacing gives gentler slope detail near the valley and broad ridges at the horizon
    const r = innerR + (outerR - innerR) * (rt * 0.45 + rt * rt * 0.55);
    const radialEnvelope = smoothstep(rt * 1.15);

    for (let si = 0; si <= segs; si++) {
      const ang = (si / segs) * Math.PI * 2;
      const wx = cx + Math.cos(ang) * r;
      const wz = cz + Math.sin(ang) * r;

      // Multi-octave organic ridge elevation (non-aligned wave directions -> zero concentric rings)
      const n1 = Math.sin(wx * 0.011 + wz * 0.008 + p1) * 0.5 + 0.5;
      const n2 = Math.sin(wx * -0.009 + wz * 0.015 + p2) * 0.5 + 0.5;
      const n3 = Math.sin(wx * 0.023 + wz * -0.019 + p3) * 0.5 + 0.5;
      const n4 = Math.sin(wx * 0.041 + wz * 0.037 + p4) * 0.5 + 0.5;
      const n5 = Math.sin(ang * 5.0 + p5) * 0.5 + 0.5;

      const rawRidge = n1 * 0.36 + n2 * 0.28 + n3 * 0.18 + n4 * 0.08 + n5 * 0.10;
      const baseHeight = (3.5 + rawRidge * 28.0) * radialEnvelope;

      // Carve a wide natural valley gap wherever the river passes through the hills
      let riverAtten = 1.0;
      if (riverDef.enabled) {
        const distRiver = Math.abs(wz - sampleRiverCenterZ(riverDef, wx));
        riverAtten = smoothstep((distRiver - (riverDef.halfWidth + 14)) / 42);
      }

      // Sink inner rim slightly below -0.24 grass plane so there is zero visible seam
      const y = -0.32 + baseHeight * riverAtten;

      positions.push(wx, y, wz);
      uvs.push(wx / 95, wz / 95);
    }
  }

  const stride = segs + 1;
  for (let ri = 0; ri < rings; ri++) {
    for (let si = 0; si < segs; si++) {
      const a = ri * stride + si;
      const b = a + 1;
      const c = (ri + 1) * stride + si;
      const d = c + 1;
      // Upward-facing (+Y) CCW winding
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  envBatcher.addGeometry('hill', geo, new THREE.Matrix4(), 1);
  geo.dispose();
}

/** Cantilevered metallic traffic signal pole with hooded visors and recessed signal lenses */
function addTrafficSignal(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  cz: number,
  rotY: number
): void {
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  // Base flange + tapered mast
  batcher.addCylinder('iron', cx, 0.0, 0.35, cz, 0.18, 0.14, 10);
  batcher.addCylinder('iron', cx, 0.35, 4.95, cz, 0.11, 0.08, 10);
  const armLen = 2.6;
  const armX = cx + cosR * (armLen * 0.5);
  const armZ = cz - sinR * (armLen * 0.5);
  batcher.addRotatedBox('iron', armX, 4.78, armZ, armLen, 0.09, 0.09, 0, rotY, 0, 1.0);
  // Signal head housing + backplate + hooded visors over red/amber/green lenses
  const headX = cx + cosR * (armLen - 0.35);
  const headZ = cz - sinR * (armLen - 0.35);
  const faceX = sinR;
  const faceZ = cosR;
  batcher.addRotatedBox('iron', headX, 4.44, headZ, 0.40, 0.94, 0.24, 0, rotY, 0, 1.0);
  const lenses: [ShopMatKey, number][] = [
    ['flowerRed', 4.70],
    ['pastryGold', 4.44],
    ['mint', 4.18],
  ];
  for (const [mat, ly] of lenses) {
    batcher.addSphere(mat, headX + faceX * 0.13, ly, headZ + faceZ * 0.13, 0.08, 8, 8);
    // Sun visor hood above each lens
    batcher.addRotatedBox('iron', headX + faceX * 0.19, ly + 0.08, headZ + faceZ * 0.19, 0.22, 0.03, 0.16, 0, rotY, 0, 1.0);
  }
}

function addWoodenPierAndBoat(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  px: number,
  bankZ: number,
  dirZ: 1 | -1,
  seed: number
): void {
  const pierLen = 3.6;
  const pierW = 2.0;
  const z0 = bankZ;
  const z1 = bankZ + dirZ * pierLen;
  const zMin = Math.min(z0, z1);
  const zMax = Math.max(z0, z1);
  batcher.addBox('accentWood', px - pierW * 0.5, -0.26, zMin, px + pierW * 0.5, -0.16, zMax, 1.4);
  for (const sx of [-pierW * 0.42, pierW * 0.42]) {
    for (const tz of [zMin + 0.3, (zMin + zMax) * 0.5, zMax - 0.3]) {
      batcher.addCylinder('counterWood', px + sx, -1.6, 0.15, tz, 0.09, 0.09, 8);
    }
  }
  const bx = px + pierW * 0.5 + 1.05;
  const bz = bankZ + dirZ * (pierLen * 0.65);
  const yaw = ((seed % 5) - 2) * 0.08;
  batcher.addRotatedBox('counterWood', bx, -0.44, bz, 3.2, 0.34, 1.15, 0, yaw, 0, 1.2);
  batcher.addRotatedBox('accentWood', bx, -0.29, bz, 2.7, 0.10, 0.92, 0, yaw, 0, 1.2);
  batcher.addRotatedBox('trim', bx, -0.24, bz, 0.35, 0.08, 0.98, 0, yaw, 0, 1.0);
}

/** Smooth continuous twin-arch masonry bridge with sloped decks, curved arch spandrels, balustrades & cutwater pier */
function addConnectedBridge(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  br: BridgeDef,
  style: StyleKey,
  dynamicLights: DynamicShopLight[],
  allowLights: boolean
): void {
  const dx = br.x1 - br.x0;
  const dz = br.z1 - br.z0;
  const span = Math.hypot(dx, dz);
  if (span < 2) return;
  const tx = dx / span;
  const tz = dz / span;
  const nx = -tz;
  const nz = tx;
  const rotY = Math.atan2(tx, tz);
  const hw = br.width * 0.5 + 0.55;
  const segs = 20;
  const archRise = 0.78;
  const walkW = 0.96;
  const roadHW = Math.max(1.4, hw - walkW - 0.24);
  const paraIn = hw - 0.28;
  const paraOut = hw;

  // Smooth deck profile y(t) and graceful twin semicircular arch soffit curve soffitY(t)
  const deckY = (t: number) => -0.10 + Math.sin(t * Math.PI) * archRise;
  const soffitY = (t: number) => {
    // Two graceful arches meeting at t = 0.5 (mid-river cutwater pier)
    const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
    const archCurve = Math.sin(u * Math.PI);
    return -1.05 + archCurve * (0.72 + Math.sin(t * Math.PI) * 0.42);
  };

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const tm = (t0 + t1) * 0.5;
    const p0x = br.x0 + dx * t0;
    const p0z = br.z0 + dz * t0;
    const p1x = br.x0 + dx * t1;
    const p1z = br.z0 + dz * t1;
    const y0 = deckY(t0);
    const y1 = deckY(t1);
    const s0 = Math.min(y0 - 0.26, soffitY(t0));
    const s1 = Math.min(y1 - 0.26, soffitY(t1));

    // 1. Continuous sloped asphalt roadway deck
    batcher.addQuad(
      'street',
      [p0x - nx * roadHW, y0 + 0.04, p0z - nz * roadHW],
      [p0x + nx * roadHW, y0 + 0.04, p0z + nz * roadHW],
      [p1x + nx * roadHW, y1 + 0.04, p1z + nz * roadHW],
      [p1x - nx * roadHW, y1 + 0.04, p1z - nz * roadHW],
      2.4,
      2.4
    );

    // 2. Smooth underside arch soffit ceiling
    envBatcher.addQuad(
      'quayStone',
      [p0x + nx * hw, s0, p0z + nz * hw],
      [p0x - nx * hw, s0, p0z - nz * hw],
      [p1x - nx * hw, s1, p1z - nz * hw],
      [p1x + nx * hw, s1, p1z + nz * hw],
      2.2,
      2.2
    );

    // 3. Flanking raised continuous sloped stone sidewalks, curved arch spandrel walls & ornate railings
    for (const side of [-1, 1]) {
      const sIn = roadHW * side;
      const sOut = paraIn * side;
      const pOut = paraOut * side;
      const wTop0 = y0 + 0.18;
      const wTop1 = y1 + 0.18;

      // Sidewalk top surface (continuous sloped quad)
      if (side === 1) {
        batcher.addQuad(
          'sidewalk',
          [p0x + nx * sIn, wTop0, p0z + nz * sIn],
          [p0x + nx * sOut, wTop0, p0z + nz * sOut],
          [p1x + nx * sOut, wTop1, p1z + nz * sOut],
          [p1x + nx * sIn, wTop1, p1z + nz * sIn],
          1.6,
          1.6
        );
      } else {
        batcher.addQuad(
          'sidewalk',
          [p0x + nx * sOut, wTop0, p0z + nz * sOut],
          [p0x + nx * sIn, wTop0, p0z + nz * sIn],
          [p1x + nx * sIn, wTop1, p1z + nz * sIn],
          [p1x + nx * sOut, wTop1, p1z + nz * sOut],
          1.6,
          1.6
        );
      }
      // Curb vertical riser facing the roadway
      batcher.addQuad(
        'curb',
        [p0x + nx * sIn, y0 + 0.04, p0z + nz * sIn],
        [p1x + nx * sIn, y1 + 0.04, p1z + nz * sIn],
        [p1x + nx * sIn, wTop1, p1z + nz * sIn],
        [p0x + nx * sIn, wTop0, p0z + nz * sIn],
        1.4,
        0.2
      );

      // Smooth outer arched masonry spandrel wall (between curved soffit s0..s1 and deck cornice wTop0..wTop1)
      if (side === 1) {
        envBatcher.addQuad(
          'quayStone',
          [p0x + nx * pOut, s0, p0z + nz * pOut],
          [p1x + nx * pOut, s1, p1z + nz * pOut],
          [p1x + nx * pOut, wTop1 + 0.14, p1z + nz * pOut],
          [p0x + nx * pOut, wTop0 + 0.14, p0z + nz * pOut],
          2.0,
          1.6
        );
      } else {
        envBatcher.addQuad(
          'quayStone',
          [p1x + nx * pOut, s1, p1z + nz * pOut],
          [p0x + nx * pOut, s0, p0z + nz * pOut],
          [p0x + nx * pOut, wTop0 + 0.14, p0z + nz * pOut],
          [p1x + nx * pOut, wTop1 + 0.14, p1z + nz * pOut],
          2.0,
          1.6
        );
      }

      // Continuous low stone curb plinth + slender iron balustrade handrail (NO blocky stair-stepped walls!)
      const railX0 = p0x + nx * ((sOut + pOut) * 0.5);
      const railZ0 = p0z + nz * ((sOut + pOut) * 0.5);
      const railX1 = p1x + nx * ((sOut + pOut) * 0.5);
      const railZ1 = p1z + nz * ((sOut + pOut) * 0.5);
      // Low molded stone curb rail along bridge edge
      batcher.addOrientedCylinder('curb', [railX0, wTop0 + 0.12, railZ0], [railX1, wTop1 + 0.12, railZ1], 0.14, 0.14, 6);
      // Smooth continuous wrought-iron top & mid balustrade rails following the exact arch slope!
      batcher.addOrientedCylinder('iron', [railX0, wTop0 + 0.96, railZ0], [railX1, wTop1 + 0.96, railZ1], 0.042, 0.042, 6);
      batcher.addOrientedCylinder('iron', [railX0, wTop0 + 0.82, railZ0], [railX1, wTop1 + 0.82, railZ1], 0.024, 0.024, 6);
      // Graceful arch-ring stone voussoir molding along the curved arch underside
      batcher.addOrientedCylinder(
        'curb',
        [p0x + nx * (pOut + side * 0.05), s0 + 0.06, p0z + nz * (pOut + side * 0.05)],
        [p1x + nx * (pOut + side * 0.05), s1 + 0.06, p1z + nz * (pOut + side * 0.05)],
        0.09,
        0.09,
        6
      );

      // Vertical wrought-iron balusters (2 per segment)
      for (const bf of [0.25, 0.75]) {
        const bx = railX0 + (railX1 - railX0) * bf;
        const bz = railZ0 + (railZ1 - railZ0) * bf;
        const by = wTop0 + (wTop1 - wTop0) * bf;
        batcher.addCylinder('iron', bx, by + 0.18, by + 0.96, bz, 0.022, 0.022, 6);
      }
    }

    // Carved stone balustrade pedestals at banks (i=0, segs-1) and mid-river pier (i=segs/2)
    if (i === 0 || i === segs / 2 || i === segs - 1) {
      const pedT = i === 0 ? 0.02 : i === segs - 1 ? 0.98 : 0.5;
      const pedY = deckY(pedT) + 0.18;
      for (const side of [-1, 1]) {
        const px = br.x0 + dx * pedT + nx * side * (hw - 0.14);
        const pz = br.z0 + dz * pedT + nz * side * (hw - 0.14);
        envBatcher.addRotatedBox('quayStone', px, pedY + 0.56, pz, 0.54, 1.12, 0.62, 0, rotY, 0, 1.4);
        batcher.addRotatedBox('curb', px, pedY + 1.18, pz, 0.64, 0.12, 0.72, 0, rotY, 0, 1.2);
      }
    }
    void tm;
  }

  // Graceful mid-river cutwater stone pier + bank abutment piers with rounded prows
  for (const frac of [0.02, 0.5, 0.98]) {
    const mx = br.x0 + dx * frac;
    const mz = br.z0 + dz * frac;
    const isCenter = frac === 0.5;
    envBatcher.addRotatedBox('quayStone', mx, -1.05, mz, hw * 2 + 0.35, 1.75, isCenter ? 1.45 : 1.15, 0, rotY, 0, 2.0);
    if (isCenter) {
      for (const side of [-1, 1]) {
        const cxP = mx + nx * side * (hw + 0.35);
        const czP = mz + nz * side * (hw + 0.35);
        envBatcher.addCylinder('quayStone', cxP, -1.75, 0.14, czP, 0.78, 0.62, 10);
        batcher.addCylinder('curb', cxP, 0.14, 0.32, czP, 0.66, 0.12, 10);
      }
    }
  }

  // Vintage bridge lamps perched atop the 4 corner stone pedestals + 2 center pier pedestals
  let lIdx = 0;
  for (const frac of [0.02, 0.5, 0.98]) {
    const pedY = deckY(frac) + 1.42;
    for (const side of [-1, 1]) {
      const lx = br.x0 + dx * frac + nx * side * (hw - 0.14);
      const lz = br.z0 + dz * frac + nz * side * (hw - 0.14);
      addVintageStreetlamp(batcher, lx, pedY, lz, style, dynamicLights, allowLights && lIdx === 0);
      lIdx++;
    }
  }
}

/** Solid 3D pitched gable roof with thick sloped slabs, ridge beam, and closed triangular gable end walls */
function addPitchedGableRoof(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  roofMat: ShopMatKey,
  wallMat: ShopMatKey,
  cx: number,
  yBase: number,
  cz: number,
  halfW: number,
  halfD: number,
  peakH: number,
  axis: 'z' | 'x' = 'z'
): void {
  const oh = 0.32;
  const thick = 0.24;
  if (axis === 'z') {
    const slopeRatio = peakH / Math.max(0.1, halfW);
    const run = halfW + oh;
    const rise = run * slopeRatio;
    const slopeLen = Math.hypot(run, rise);
    const ang = Math.atan2(peakH, halfW);
    const lenZ = halfD * 2 + oh * 2;
    for (const side of [-1, 1]) {
      const mx = cx + side * (run * 0.5);
      const my = yBase + peakH - rise * 0.5 + thick * 0.35;
      batcher.addRotatedBox(roofMat, mx, my, cz, slopeLen, thick, lenZ, 0, 0, side < 0 ? ang : -ang, 2.0);
    }
    batcher.addBox('trim', cx - 0.14, yBase + peakH - 0.04, cz - halfD - oh, cx + 0.14, yBase + peakH + 0.22, cz + halfD + oh, 1.4);
    // Solid triangular stone gable end walls (+Z and -Z)
    batcher.addQuad(
      wallMat,
      [cx - halfW, yBase, cz + halfD],
      [cx + halfW, yBase, cz + halfD],
      [cx, yBase + peakH, cz + halfD],
      [cx, yBase + peakH, cz + halfD],
      2.2,
      2.2
    );
    batcher.addQuad(
      wallMat,
      [cx + halfW, yBase, cz - halfD],
      [cx - halfW, yBase, cz - halfD],
      [cx, yBase + peakH, cz - halfD],
      [cx, yBase + peakH, cz - halfD],
      2.2,
      2.2
    );
  } else {
    const slopeRatio = peakH / Math.max(0.1, halfD);
    const run = halfD + oh;
    const rise = run * slopeRatio;
    const slopeLen = Math.hypot(run, rise);
    const ang = Math.atan2(peakH, halfD);
    const lenX = halfW * 2 + oh * 2;
    for (const side of [-1, 1]) {
      const mz = cz + side * (run * 0.5);
      const my = yBase + peakH - rise * 0.5 + thick * 0.35;
      batcher.addRotatedBox(roofMat, cx, my, mz, lenX, thick, slopeLen, side < 0 ? -ang : ang, 0, 0, 2.0);
    }
    batcher.addBox('trim', cx - halfW - oh, yBase + peakH - 0.04, cz - 0.14, cx + halfW + oh, yBase + peakH + 0.22, cz + 0.14, 1.4);
    // Solid triangular stone gable end walls (+X and -X)
    batcher.addQuad(
      wallMat,
      [cx + halfW, yBase, cz + halfD],
      [cx + halfW, yBase, cz - halfD],
      [cx + halfW, yBase + peakH, cz],
      [cx + halfW, yBase + peakH, cz],
      2.2,
      2.2
    );
    batcher.addQuad(
      wallMat,
      [cx - halfW, yBase, cz - halfD],
      [cx - halfW, yBase, cz + halfD],
      [cx - halfW, yBase + peakH, cz],
      [cx - halfW, yBase + peakH, cz],
      2.2,
      2.2
    );
  }
}

function addLandmark(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  lm: LandmarkDef,
  style: StyleKey
): void {
  const hw = lm.width * 0.5;
  const hd = lm.depth * 0.5;
  const cx = lm.x;
  const cz = lm.z;

  batcher.addBeveledBox('curb', cx - hw - 1.2, -0.04, cz - hd - 1.2, cx + hw + 1.2, 0.22, cz + hd + 1.2, 0.04, 1.6);
  batcher.addBeveledBox('sidewalk', cx - hw - 0.6, 0.22, cz - hd - 0.6, cx + hw + 0.6, 0.46, cz + hd + 0.6, 0.03, 1.5);

  if (lm.kind === 'cathedral') {
    // Gothic / Renaissance Cathedral: cruciform nave, flying buttresses, semicircular apse, twin bell towers & crossing spire
    const naveW = hw * 0.68;
    const naveD = hd * 0.84;
    const naveH = 9.2;
    const trW = hw * 1.05;
    const trD = hd * 0.24;
    const trH = naveH - 0.5;
    const roofMat: ShopMatKey = style === 'style-a' ? 'mansardZinc' : 'roof';

    // Main nave + eaves cornice + solid 3D pitched roof with closed stone gables
    batcher.addBox('upperWall', cx - naveW, 0.46, cz - naveD, cx + naveW, naveH, cz + naveD, 2.4);
    batcher.addBeveledBox('cornice', cx - naveW - 0.16, naveH - 0.22, cz - naveD - 0.12, cx + naveW + 0.16, naveH + 0.08, cz + naveD + 0.12, 0.03, 1.5);
    const peakH = 3.4;
    const rPeak = naveH + peakH;
    addPitchedGableRoof(batcher, roofMat, 'upperWall', cx, naveH, cz, naveW, naveD, peakH, 'z');

    // Transept cross arms + eaves cornice + solid 3D pitched roof with closed stone gables
    batcher.addBox('upperWall', cx - trW, 0.46, cz - trD, cx + trW, trH, cz + trD, 2.4);
    batcher.addBeveledBox('cornice', cx - trW - 0.14, trH - 0.22, cz - trD - 0.14, cx + trW + 0.14, trH + 0.08, cz + trD + 0.14, 0.03, 1.5);
    addPitchedGableRoof(batcher, roofMat, 'upperWall', cx, trH, cz, trW, trD, 2.6, 'x');
    // Transept rose windows on both +X and -X gable facades
    for (const side of [-1, 1]) {
      const ex = cx + side * trW;
      batcher.addOrientedCylinder('trim', [ex - side * 0.06, 6.2, cz], [ex + side * 0.12, 6.2, cz], 1.15, 1.15, 14);
      batcher.addOrientedCylinder('upperRoomWarm', [ex + side * 0.08, 6.2, cz], [ex + side * 0.15, 6.2, cz], 0.92, 0.92, 14);
    }

    // Semicircular Gothic Apse at the rear (-Z) with conical zinc roof & radiating lancet windows
    const apseR = naveW * 0.78;
    const apseZ = cz - naveD;
    const apseH = naveH - 0.7;
    batcher.addCylinder('upperWall', cx, 0.46, apseH, apseZ, apseR, apseR, 12);
    batcher.addCylinder('cornice', cx, apseH - 0.18, apseH + 0.12, apseZ, apseR + 0.18, apseR + 0.18, 12);
    batcher.addCylinder(roofMat, cx, apseH + 0.12, naveH + peakH * 0.62, apseZ, apseR + 0.24, 0.08, 12);
    for (const aDeg of [-145, -180, -215]) {
      const rad = (aDeg * Math.PI) / 180;
      const wx = cx + Math.sin(rad) * (apseR + 0.02);
      const wz = apseZ + Math.cos(rad) * (apseR + 0.02);
      batcher.addRotatedBox('upperRoomWarm', wx, 4.9, wz, 0.72, 3.6, 0.14, 0, rad, 0, 1.0);
    }

    // Clerestory stained-glass windows + stone buttress piers along nave flanks
    for (let zOff = -hd * 0.62; zOff <= hd * 0.52; zOff += 2.4) {
      if (Math.abs(zOff) < hd * 0.28) continue;
      for (const side of [-1, 1]) {
        batcher.addBox('trim', cx + side * (naveW + 0.12) - 0.22, 0.46, cz + zOff - 0.24, cx + side * (naveW + 0.12) + 0.22, naveH - 0.4, cz + zOff + 0.24, 1.4);
        batcher.addBox('upperRoomWarm', cx + side * naveW - 0.04, 3.6, cz + zOff - 0.45, cx + side * naveW + 0.06, 7.6, cz + zOff + 0.45, 1.0);
      }
    }

    // Grand twin westwork bell towers flanking sculpted portal & circular rose window
    const tw = hw * 0.36;
    const towerH = Math.max(16.5, lm.height - 4.5);
    for (const side of [-1, 1]) {
      const tx = cx + side * (hw * 0.62);
      const tz = cz + hd * 0.72;
      batcher.addBox('upperWall', tx - tw, 0.46, tz - tw, tx + tw, towerH, tz + tw, 2.2);
      // Mid-tower stringcourse bands to break up tall stonework
      for (const bandY of [naveH, towerH - 4.8]) {
        batcher.addBeveledBox('cornice', tx - tw - 0.14, bandY - 0.12, tz - tw - 0.14, tx + tw + 0.14, bandY + 0.14, tz + tw + 0.14, 0.02, 1.4);
      }
      batcher.addBeveledBox('cornice', tx - tw - 0.22, towerH - 0.1, tz - tw - 0.22, tx + tw + 0.22, towerH + 0.32, tz + tw + 0.22, 0.04, 1.4);
      // Tall louvered Gothic belfry lancets on all 4 sides of each tower
      batcher.addBox('upperRoomDim', tx - tw * 0.40, towerH - 4.2, tz + tw - 0.02, tx + tw * 0.40, towerH - 0.8, tz + tw + 0.06, 1.0);
      batcher.addBox('upperRoomDim', tx - tw * 0.40, towerH - 4.2, tz - tw - 0.06, tx + tw * 0.40, towerH - 0.8, tz - tw + 0.02, 1.0);
      batcher.addBox('upperRoomDim', tx + tw - 0.02, towerH - 4.2, tz - tw * 0.40, tx + tw + 0.06, towerH - 0.8, tz + tw * 0.40, 1.0);
      batcher.addBox('upperRoomDim', tx - tw - 0.06, towerH - 4.2, tz - tw * 0.40, tx - tw + 0.02, towerH - 0.8, tz + tw * 0.40, 1.0);
      // Tower corner pinnacles + tapered slate-zinc spire
      for (const px of [-tw * 0.85, tw * 0.85]) {
        for (const pz of [-tw * 0.85, tw * 0.85]) {
          batcher.addCylinder('trim', tx + px, towerH + 0.32, towerH + 1.85, tz + pz, 0.22, 0.04, 6);
        }
      }
      batcher.addCylinder('mansardZinc', tx, towerH + 0.32, towerH + 3.8, tz, tw * 0.82, 0.08, 8);
      batcher.addCylinder('brass', tx, towerH + 3.7, towerH + 4.9, tz, 0.05, 0.02, 6);
    }

    // Sculpted recessed portal + glowing circular Rose Window on front facade
    const frontZ = cz + naveD;
    batcher.addBox('accentWood', cx - 1.35, 0.46, frontZ - 0.12, cx + 1.35, 4.1, frontZ + 0.12, 1.2);
    batcher.addBeveledBox('cornice', cx - 1.75, 4.1, frontZ - 0.12, cx + 1.75, 4.55, frontZ + 0.28, 0.04, 1.2);
    const roseY = 6.8;
    const roseR = Math.min(1.55, naveW * 0.46);
    batcher.addOrientedCylinder('trim', [cx, roseY, frontZ - 0.05], [cx, roseY, frontZ + 0.16], roseR + 0.22, roseR + 0.22, 18);
    batcher.addOrientedCylinder('upperRoomWarm', [cx, roseY, frontZ + 0.14], [cx, roseY, frontZ + 0.20], roseR, roseR, 18);
    batcher.addOrientedCylinder('brass', [cx, roseY, frontZ + 0.18], [cx, roseY, frontZ + 0.23], roseR * 0.36, roseR * 0.36, 12);

    // Central crossing lantern & weathered zinc spire/dome
    if (style === 'style-h') {
      batcher.addCylinder('trim', cx, rPeak - 0.5, rPeak + 2.2, cz, naveW * 0.72, naveW * 0.68, 16);
      batcher.addCylinder('mansardZinc', cx, rPeak + 2.2, rPeak + 4.4, cz, naveW * 0.68, naveW * 0.22, 16);
      batcher.addCylinder('brass', cx, rPeak + 4.3, rPeak + 6.4, cz, 0.06, 0.02, 6);
    } else {
      batcher.addCylinder('mansardZinc', cx, rPeak - 0.4, rPeak + 7.2, cz, 0.75, 0.06, 8);
      batcher.addCylinder('brass', cx, rPeak + 7.0, rPeak + 8.6, cz, 0.05, 0.02, 6);
    }
    return;
  }

  if (lm.kind === 'church') {
    const naveW = hw * 0.72;
    const naveD = hd * 0.84;
    const naveH = 7.4;
    const isMission = style === 'style-e';
    const roofMat: ShopMatKey = isMission ? 'roof' : 'mansardZinc';
    batcher.addBox('upperWall', cx - naveW, 0.46, cz - naveD, cx + naveW, naveH, cz + naveD, 2.2);
    batcher.addBeveledBox('cornice', cx - naveW - 0.14, naveH - 0.20, cz - naveD - 0.12, cx + naveW + 0.14, naveH + 0.08, cz + naveD + 0.12, 0.03, 1.4);
    const peakH = 2.8;
    const rPeak = naveH + peakH;
    addPitchedGableRoof(batcher, roofMat, 'upperWall', cx, naveH, cz, naveW, naveD, peakH, 'z');

    // Warm stained-glass side windows + rear choir lancet
    for (let zOff = -hd * 0.56; zOff <= hd * 0.56; zOff += 2.3) {
      for (const side of [-1, 1]) {
        batcher.addBox('upperRoomWarm', cx + side * naveW - 0.04, 2.6, cz + zOff - 0.42, cx + side * naveW + 0.06, 5.8, cz + zOff + 0.42, 1.0);
      }
    }
    batcher.addBox('upperRoomWarm', cx - 0.65, 2.8, cz - naveD - 0.06, cx + 0.65, 6.2, cz - naveD + 0.04, 1.0);
    const frontZ = cz + naveD;
    batcher.addBox('accentWood', cx - 1.15, 0.46, frontZ - 0.10, cx + 1.15, 3.6, frontZ + 0.12, 1.2);

    if (isMission) {
      // California Spanish Mission Basilica: twin stepped stucco bell towers + terracotta domes + arched gable
      for (const side of [-1, 1]) {
        const tx = cx + side * (naveW * 0.72);
        const tH = 12.6;
        batcher.addBox('upperWall', tx - 1.25, 0.46, frontZ - 1.2, tx + 1.25, tH, frontZ + 0.9, 2.0);
        batcher.addBeveledBox('cornice', tx - 1.4, tH, frontZ - 1.35, tx + 1.4, tH + 0.28, frontZ + 1.05, 0.03, 1.2);
        batcher.addCylinder('brass', tx, tH - 1.8, tH - 0.6, frontZ + 0.1, 0.34, 0.16, 10);
        batcher.addSphere('roof', tx, tH + 0.28, frontZ - 0.15, 1.15, 12, 8);
        batcher.addCylinder('brass', tx, tH + 1.2, tH + 2.5, frontZ - 0.15, 0.05, 0.02, 6);
      }
      batcher.addBox('upperWall', cx - naveW * 0.55, naveH, frontZ - 0.2, cx + naveW * 0.55, rPeak + 1.2, frontZ + 0.22, 1.8);
      batcher.addOrientedCylinder('upperRoomWarm', [cx, 5.4, frontZ + 0.16], [cx, 5.4, frontZ + 0.24], 0.95, 0.95, 16);
    } else {
      // Historic Parish Church: tall central stone bell tower + octagonal steeple + gilded cross
      const tw = 2.05;
      const towerH = Math.max(13.5, lm.height - 6.0);
      batcher.addBox('upperWall', cx - tw, 0.46, frontZ - tw * 1.1, cx + tw, towerH, frontZ + tw * 0.7, 2.2);
      batcher.addBeveledBox('cornice', cx - tw - 0.22, towerH, frontZ - tw * 1.1 - 0.22, cx + tw + 0.22, towerH + 0.3, frontZ + tw * 0.7 + 0.22, 0.04, 1.4);
      batcher.addOrientedCylinder('upperRoomWarm', [cx, 5.6, frontZ + tw * 0.7 - 0.02], [cx, 5.6, frontZ + tw * 0.7 + 0.10], 1.05, 1.05, 16);
      // Tapered octagonal spire + cross
      const spireZ = frontZ - tw * 0.2;
      batcher.addCylinder(roofMat, cx, towerH + 0.3, towerH + 7.2, spireZ, tw * 0.85, 0.08, 8);
      batcher.addCylinder('brass', cx, towerH + 7.0, towerH + 8.8, spireZ, 0.055, 0.03, 6);
      batcher.addBox('brass', cx - 0.48, towerH + 8.15, spireZ - 0.04, cx + 0.48, towerH + 8.27, spireZ + 0.04, 0.5);
    }
    return;
  }

  if (lm.kind === 'hindu_temple') {
    // South Asian / Mumbai Hindu Mandir: stepped sandstone Jagati plinth, pillared Mandapa & ornate tiered Shikhara tower!
    batcher.addBeveledBox('cornice', cx - hw * 0.95, 0.46, cz - hd * 0.95, cx + hw * 0.95, 1.45, cz + hd * 0.95, 0.05, 1.8);
    // Pillared Mandapa front hall
    const hallH = 5.0;
    batcher.addBox('upperWall', cx - hw * 0.72, 1.45, cz - hd * 0.65, cx + hw * 0.72, hallH, cz + hd * 0.52, 2.0);
    for (const ox of [-hw * 0.65, -hw * 0.24, hw * 0.24, hw * 0.65]) {
      batcher.addCylinder('trim', cx + ox, 1.45, hallH, cz + hd * 0.78, 0.22, 0.18, 10);
    }
    batcher.addBeveledBox('cornice', cx - hw * 0.82, hallH, cz - hd * 0.72, cx + hw * 0.82, hallH + 0.42, cz + hd * 0.90, 0.04, 1.5);
    // Glowing sanctum doorway + front steps
    batcher.addBox('upperRoomWarm', cx - 1.05, 1.45, cz + hd * 0.50, cx + 1.05, 3.85, cz + hd * 0.56, 1.0);
    batcher.addBox('curb', cx - 1.6, 0.46, cz + hd * 0.90, cx + 1.6, 1.15, cz + hd * 1.25, 1.2);
    // Ornate carved 8-tier curvilinear Shikhara tower + corner Urushringa miniature spires
    const tiers = 8;
    let curY = hallH + 0.42;
    const shZ = cz - hd * 0.12;
    for (let t = 0; t < tiers; t++) {
      const frac = 1 - Math.pow(t / tiers, 1.15) * 0.74;
      const tw = hw * 0.64 * frac;
      const td = hd * 0.64 * frac;
      const th = 1.42;
      batcher.addBeveledBox('upperWall', cx - tw, curY, shZ - td, cx + tw, curY + th * 0.78, shZ + td, 0.03, 1.6);
      batcher.addBeveledBox('cornice', cx - tw - 0.14, curY + th * 0.78, shZ - td - 0.14, cx + tw + 0.14, curY + th, shZ + td + 0.14, 0.02, 1.4);
      if (t < 4) {
        // Corner miniature Urushringa shrines flanking the main Shikhara
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            batcher.addCylinder('trim', cx + sx * (tw + 0.12), curY, curY + th * 1.15, shZ + sz * (td + 0.12), 0.28, 0.10, 8);
          }
        }
      }
      curY += th;
    }
    // Ribbed Amalaka stone disc + gilded brass Kalasha finial + saffron temple flag!
    batcher.addCylinder('cornice', cx, curY, curY + 0.58, shZ, 1.05, 0.92, 14);
    batcher.addSphere('brass', cx, curY + 0.92, shZ, 0.42, 10, 8);
    batcher.addCylinder('brass', cx, curY + 1.25, curY + 3.25, shZ, 0.06, 0.02, 8);
    batcher.addBox('flowerRed', cx + 0.05, curY + 2.35, shZ - 0.03, cx + 1.15, curY + 3.05, shZ + 0.03, 0.8);
    return;
  }

  if (lm.kind === 'pagoda') {
    const tiers = 3;
    let curY = 0.46;
    for (let t = 0; t < tiers; t++) {
      const shrink = 1 - t * 0.19;
      const tw = hw * shrink;
      const td = hd * shrink;
      const th = (lm.height - 2.6) / tiers;
      const wallW = tw * 0.76;
      const wallD = td * 0.76;

      batcher.addBox('upperWall', cx - wallW, curY, cz - wallD, cx + wallW, curY + th, cz + wallD, 2.0);
      const winY0 = curY + th * 0.28;
      const winY1 = curY + th * 0.74;
      batcher.addBox('upperRoomWarm', cx - wallW * 0.55, winY0, cz + wallD - 0.02, cx + wallW * 0.55, winY1, cz + wallD + 0.06, 1.0);
      batcher.addBox('upperRoomWarm', cx - wallW * 0.55, winY0, cz - wallD - 0.06, cx + wallW * 0.55, winY1, cz - wallD + 0.02, 1.0);
      batcher.addBox('upperRoomWarm', cx + wallW - 0.02, winY0, cz - wallD * 0.55, cx + wallW + 0.06, winY1, cz + wallD * 0.55, 1.0);
      batcher.addBox('upperRoomWarm', cx - wallW - 0.06, winY0, cz - wallD * 0.55, cx - wallW + 0.02, winY1, cz + wallD * 0.55, 1.0);

      const colW = tw * 0.92;
      const colD = td * 0.92;
      for (const sx of [-colW, 0, colW]) {
        for (const sz of [-colD, colD]) {
          batcher.addCylinder('flowerRed', cx + sx, curY, curY + th, cz + sz, 0.14, 0.13, 8);
        }
      }
      for (const sx of [-colW, colW]) {
        batcher.addCylinder('flowerRed', cx + sx, curY, curY + th, cz, 0.14, 0.13, 8);
      }
      const rY = curY + 0.78;
      batcher.addBox('flowerRed', cx - colW, rY, cz + colD - 0.06, cx + colW, rY + 0.12, cz + colD + 0.06, 1.0);
      batcher.addBox('flowerRed', cx - colW, rY, cz - colD - 0.06, cx + colW, rY + 0.12, cz - colD + 0.06, 1.0);
      batcher.addBox('flowerRed', cx - colW - 0.06, rY, cz - colD, cx - colW + 0.06, rY + 0.12, cz + colD, 1.0);
      batcher.addBox('flowerRed', cx + colW - 0.06, rY, cz - colD, cx + colW + 0.06, rY + 0.12, cz + colD, 1.0);

      batcher.addBox('shopfront', cx - colW, curY + th - 0.25, cz - colD, cx + colW, curY + th + 0.05, cz + colD, 1.5);
      batcher.addCurvedRoofTier('roof', cx - tw, cx + tw, cz - td, cz + td, curY + th - 0.04, 1.4, 1.15, 0.62, 1.6);

      if (t === 0) {
        for (const sx of [-colW * 0.85, colW * 0.85]) {
          batcher.addSphere('lampGlobe', cx + sx, curY + th - 0.55, cz + colD + 0.22, 0.24, 10, 8);
        }
      }
      curY += th + 0.52;
    }
    batcher.addCylinder('brass', cx, curY + 0.4, curY + 3.0, cz, 0.16, 0.04, 10);
    batcher.addSphere('brass', cx, curY + 1.5, cz, 0.28, 10, 8);
    batcher.addSphere('brass', cx, curY + 2.2, cz, 0.20, 10, 8);
    return;
  }

  if (lm.kind === 'shrine') {
    const baseH = 4.4;
    batcher.addBox('upperWall', cx - hw * 0.80, 0.46, cz - hd * 0.76, cx + hw * 0.80, baseH, cz + hd * 0.76, 2.2);
    batcher.addBox('upperRoomWarm', cx - hw * 0.45, 1.1, cz + hd * 0.75, cx + hw * 0.45, 3.2, cz + hd * 0.80, 1.2);
    for (const sx of [-hw * 0.78, -hw * 0.28, hw * 0.28, hw * 0.78]) {
      batcher.addCylinder('flowerRed', cx + sx, 0.46, baseH + 0.1, cz + hd * 0.88, 0.22, 0.20, 12);
    }
    batcher.addCurvedRoofTier('roof', cx - hw, cx + hw, cz - hd, cz + hd, baseH - 0.08, 2.7, 1.35, 0.75, 1.8);
    const tz = cz + hd + 2.2;
    for (const sx of [-1.9, 1.9]) {
      batcher.addCylinder('flowerRed', cx + sx, 0.0, 4.3, tz, 0.19, 0.17, 10);
    }
    batcher.addBox('flowerRed', cx - 2.8, 4.0, tz - 0.20, cx + 2.8, 4.4, tz + 0.20, 1.2);
    batcher.addBox('flowerRed', cx - 2.2, 3.25, tz - 0.13, cx + 2.2, 3.55, tz + 0.13, 1.2);
    return;
  }

  // Ornate Classical Beaux-Arts Civic Campanile / Domed Clock Tower
  const podiumH = 5.4;
  // 1. Stepped classical colonnaded portico base
  batcher.addBeveledBox('curb', cx - hw - 0.5, 0.46, cz - hd - 0.5, cx + hw + 0.5, 0.88, cz + hd + 0.5, 0.04, 1.6);
  batcher.addBox('upperWall', cx - hw * 0.78, 0.88, cz - hd * 0.78, cx + hw * 0.78, podiumH, cz + hd * 0.78, 2.2);
  // 8 classical fluted stone columns ringing the portico perimeter
  const colOffX = hw * 0.92;
  const colOffZ = hd * 0.92;
  const colCoords: [number, number][] = [
    [-colOffX, colOffZ], [-colOffX * 0.34, colOffZ], [colOffX * 0.34, colOffZ], [colOffX, colOffZ],
    [-colOffX, -colOffZ], [colOffX, -colOffZ], [-colOffX, 0], [colOffX, 0],
  ];
  for (const [ox, oz] of colCoords) {
    batcher.addBox('curb', cx + ox - 0.28, 0.88, cz + oz - 0.28, cx + ox + 0.28, 1.24, cz + oz + 0.28, 1.0);
    batcher.addCylinder('trim', cx + ox, 1.24, podiumH - 0.24, cz + oz, 0.20, 0.17, 12);
    batcher.addBox('cornice', cx + ox - 0.26, podiumH - 0.24, cz + oz - 0.26, cx + ox + 0.26, podiumH, cz + oz + 0.26, 1.0);
  }
  // Carved timber entrance portal + brass lintel + overhanging podium cornice & iron terrace balustrade
  batcher.addBox('accentWood', cx - 1.15, 0.88, cz + hd * 0.76, cx + 1.15, 3.65, cz + hd * 0.82, 1.2);
  batcher.addBox('upperRoomWarm', cx - 0.92, 3.72, cz + hd * 0.77, cx + 0.92, 4.32, cz + hd * 0.82, 1.0);
  batcher.addBeveledBox('cornice', cx - hw - 0.22, podiumH, cz - hd - 0.22, cx + hw + 0.22, podiumH + 0.34, cz + hd + 0.22, 0.04, 1.5);
  // Podium roof grounded wrought-iron balustrade (corner stone pedestals + top/bottom rails + dense vertical balusters)
  const galY = podiumH + 0.34;
  for (const sx of [-hw, hw]) {
    for (const sz of [-hd, hd]) {
      batcher.addBox('cornice', cx + sx - 0.20, galY, cz + sz - 0.20, cx + sx + 0.20, galY + 0.92, cz + sz + 0.20, 1.0);
    }
  }
  const addRailRun = (x0: number, z0: number, x1: number, z1: number) => {
    batcher.addOrientedCylinder('iron', [x0, galY + 0.82, z0], [x1, galY + 0.82, z1], 0.032, 0.032, 6);
    batcher.addOrientedCylinder('iron', [x0, galY + 0.14, z0], [x1, galY + 0.14, z1], 0.026, 0.026, 6);
    const len = Math.hypot(x1 - x0, z1 - z0);
    const cnt = Math.max(4, Math.round(len / 0.42));
    for (let i = 1; i < cnt; i++) {
      const f = i / cnt;
      batcher.addCylinder('iron', x0 + (x1 - x0) * f, galY + 0.02, galY + 0.82, z0 + (z1 - z0) * f, 0.016, 0.016, 5);
    }
  };
  addRailRun(cx - hw, cz + hd, cx + hw, cz + hd);
  addRailRun(cx - hw, cz - hd, cx + hw, cz - hd);
  addRailRun(cx - hw, cz - hd, cx - hw, cz + hd);
  addRailRun(cx + hw, cz - hd, cx + hw, cz + hd);

  // 2. Sculpted stone campanile shaft with corner pilasters, string courses & recessed multi-tier windows
  const tw = hw * 0.52;
  const td = hd * 0.52;
  const belfryY = Math.max(podiumH + 7.5, lm.height - 4.2);
  batcher.addBox('upperWall', cx - tw, galY, cz - td, cx + tw, belfryY, cz + td, 2.2);
  for (const sx of [-tw, tw]) {
    for (const sz of [-td, td]) {
      batcher.addBox('trim', cx + sx - 0.24, galY, cz + sz - 0.24, cx + sx + 0.24, belfryY, cz + sz + 0.24, 1.4);
    }
  }
  const midCourseY = galY + (belfryY - galY) * 0.48;
  batcher.addBeveledBox('cornice', cx - tw - 0.16, midCourseY - 0.12, cz - td - 0.16, cx + tw + 0.16, midCourseY + 0.12, cz + td + 0.16, 0.03, 1.4);
  for (const wy of [galY + 1.85, midCourseY + 1.55]) {
    if (wy + 1.3 > belfryY - 2.6) continue;
    batcher.addBox('upperRoomDim', cx - 0.42, wy, cz + td - 0.02, cx + 0.42, wy + 1.35, cz + td + 0.06, 1.0);
    batcher.addBox('upperRoomDim', cx - 0.42, wy, cz - td - 0.06, cx + 0.42, wy + 1.35, cz - td + 0.02, 1.0);
    batcher.addBox('upperRoomDim', cx + tw - 0.02, wy, cz - 0.42, cx + tw + 0.06, wy + 1.35, cz + 0.42, 1.0);
    batcher.addBox('upperRoomDim', cx - tw - 0.06, wy, cz - 0.42, cx - tw + 0.02, wy + 1.35, cz + 0.42, 1.0);
  }
  batcher.addBeveledBox('cornice', cx - tw - 0.26, belfryY - 0.14, cz - td - 0.26, cx + tw + 0.26, belfryY + 0.24, cz + td + 0.26, 0.04, 1.4);

  // 3. REAL ROUND CLOCK FACES with dark iron & brass bezel, 12 hour markers, and properly pivoted 10:10 hands
  const clockY = belfryY - 1.55;
  const clockR = Math.min(0.95, tw * 0.42);
  const faces: [number, number, number, number, number, number][] = [
    [0, td, 0, 1, 1, 0],
    [0, -td, 0, -1, -1, 0],
    [tw, 0, 1, 0, 0, -1],
    [-tw, 0, -1, 0, 0, 1],
  ];
  for (const [fx, fz, nxF, nzF, txF, tzF] of faces) {
    const p0: [number, number, number] = [cx + fx - nxF * 0.02, clockY, cz + fz - nzF * 0.02];
    const p1: [number, number, number] = [cx + fx + nxF * 0.10, clockY, cz + fz + nzF * 0.10];
    const p2: [number, number, number] = [cx + fx + nxF * 0.14, clockY, cz + fz + nzF * 0.14];
    const p3: [number, number, number] = [cx + fx + nxF * 0.16, clockY, cz + fz + nzF * 0.16];
    batcher.addOrientedCylinder('iron', p0, p1, clockR + 0.16, clockR + 0.16, 20);
    batcher.addOrientedCylinder('brass', p1, p2, clockR + 0.09, clockR + 0.09, 20);
    batcher.addOrientedCylinder('lampGlobe', p2, p3, clockR, clockR, 20);
    // 12 hour markers around the dial perimeter
    const faceBaseX = cx + fx + nxF * 0.175;
    const faceBaseZ = cz + fz + nzF * 0.175;
    for (let h = 0; h < 12; h++) {
      const a = (h / 12) * Math.PI * 2;
      const rIn = clockR * (h % 3 === 0 ? 0.72 : 0.80);
      const rOut = clockR * 0.92;
      batcher.addOrientedCylinder(
        'iron',
        [faceBaseX + txF * Math.sin(a) * rIn, clockY + Math.cos(a) * rIn, faceBaseZ + tzF * Math.sin(a) * rIn],
        [faceBaseX + txF * Math.sin(a) * rOut, clockY + Math.cos(a) * rOut, faceBaseZ + tzF * Math.sin(a) * rOut],
        h % 3 === 0 ? 0.032 : 0.020,
        h % 3 === 0 ? 0.032 : 0.020,
        5
      );
    }
    // Properly pivoted center hub + Hour hand (10 o'clock) + Minute hand (2 o'clock)
    const hub: [number, number, number] = [faceBaseX, clockY, faceBaseZ];
    const hAng = -Math.PI / 3; // 10 o'clock
    const mAng = Math.PI / 3;  // 2 o'clock
    batcher.addSphere('brass', faceBaseX, clockY, faceBaseZ, 0.06, 6, 6);
    batcher.addOrientedCylinder(
      'iron',
      hub,
      [faceBaseX + txF * Math.sin(hAng) * clockR * 0.52, clockY + Math.cos(hAng) * clockR * 0.52, faceBaseZ + tzF * Math.sin(hAng) * clockR * 0.52],
      0.038,
      0.022,
      6
    );
    batcher.addOrientedCylinder(
      'iron',
      hub,
      [faceBaseX + txF * Math.sin(mAng) * clockR * 0.74, clockY + Math.cos(mAng) * clockR * 0.74, faceBaseZ + tzF * Math.sin(mAng) * clockR * 0.74],
      0.028,
      0.016,
      6
    );
  }

  // 4. Open colonnaded belfry lantern with hanging gilded bronze bell inside
  const belfryTop = belfryY + 2.85;
  const belfR = tw * 0.82;
  for (let ci = 0; ci < 8; ci++) {
    const ang = (ci / 8) * Math.PI * 2 + Math.PI / 8;
    const px = cx + Math.cos(ang) * belfR;
    const pz = cz + Math.sin(ang) * belfR;
    batcher.addCylinder('trim', px, belfryY + 0.24, belfryTop, pz, 0.14, 0.12, 8);
  }
  batcher.addCylinder('iron', cx, belfryTop - 0.55, belfryTop + 0.05, cz, 0.06, 0.06, 6);
  batcher.addCylinder('brass', cx, belfryY + 1.15, belfryTop - 0.55, cz, 0.58, 0.24, 14);
  batcher.addSphere('brass', cx, belfryY + 1.12, cz, 0.11, 8, 8);
  batcher.addCylinder('cornice', cx, belfryTop - 0.08, belfryTop + 0.28, cz, belfR + 0.34, belfR + 0.28, 12);

  // 5. Refined Parisian octagonal slate-zinc mansard cupola (sits cleanly ON TOP of belfry cornice — zero sphere clipping!)
  const domeBase = belfryTop + 0.28;
  const domeR = belfR + 0.08;
  batcher.addCylinder('mansardZinc', cx, domeBase, domeBase + 1.25, cz, domeR, domeR * 0.76, 8);
  batcher.addCylinder('mansardZinc', cx, domeBase + 1.25, domeBase + 2.35, cz, domeR * 0.76, domeR * 0.28, 8);
  const lanternBase = domeBase + 2.35;
  batcher.addCylinder('cornice', cx, lanternBase, lanternBase + 0.22, cz, domeR * 0.34, domeR * 0.32, 8);
  batcher.addCylinder('mansardZinc', cx, lanternBase + 0.22, lanternBase + 1.05, cz, domeR * 0.28, 0.08, 8);
  batcher.addCylinder('brass', cx, lanternBase + 1.0, lanternBase + 2.35, cz, 0.045, 0.015, 6);
  batcher.addSphere('brass', cx, lanternBase + 1.25, cz, 0.10, 8, 8);
}

/** Find the orientation angle of the longest straight edge of a block so stadiums/courts align cleanly to surrounding streets */
function blockPrimaryAngle(poly: Pt2[]): number {
  let bestLen = 0;
  let bestAng = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l = Math.hypot(dx, dz);
    if (l > bestLen) {
      bestLen = l;
      bestAng = Math.atan2(dx, dz);
    }
  }
  return bestAng;
}

/** Municipal Sports Stadium with marked grass pitch, goalposts, tiered colored grandstands, canopy roofs & 4 floodlight towers */
function addSportsStadium(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  blk: SettlementSpec['blocks'][number],
  style: StyleKey
): void {
  const rotY = blockPrimaryAngle(blk.rawInsetPoly ?? blk.poly);
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const toWorld = (lx: number, lz: number): [number, number] => [
    blk.cx + lx * cosR + lz * sinR,
    blk.cz - lx * sinR + lz * cosR,
  ];

  // Fit cleanly inside the polygonal block
  const approxR = Math.min(18.5, Math.max(9.5, Math.sqrt(blk.area) * 0.42));
  const pitchL = approxR * 1.42;
  const pitchW = approxR * 0.88;
  const seatMat: ShopMatKey = style === 'style-a' || style === 'style-b' || style === 'style-d' ? 'denim' : 'flowerRed';

  // 1. Lush emerald soccer/football pitch + crisp white touchlines, halfway line, penalty boxes & goals
  envBatcher.addRotatedBox('grass', blk.cx, 0.015, blk.cz, pitchW, 0.04, pitchL, 0, rotY, 0, 8.0);
  const lineY = 0.042;
  // Touchlines & goal lines
  for (const sx of [-pitchW * 0.46, pitchW * 0.46]) {
    const [lx, lz] = toWorld(sx, 0);
    batcher.addRotatedBox('crosswalk', lx, lineY, lz, 0.14, 0.014, pitchL * 0.92, 0, rotY, 0, 1.0);
  }
  for (const sz of [-pitchL * 0.46, 0, pitchL * 0.46]) {
    const [lx, lz] = toWorld(0, sz);
    batcher.addRotatedBox('crosswalk', lx, lineY, lz, pitchW * 0.92, 0.014, 0.14, 0, rotY, 0, 1.0);
  }
  // Center circle + goalposts at both ends
  batcher.addCylinder('crosswalk', blk.cx, lineY - 0.005, lineY + 0.008, blk.cz, pitchW * 0.14, pitchW * 0.14, 16);
  envBatcher.addCylinder('grass', blk.cx, lineY - 0.002, lineY + 0.011, blk.cz, pitchW * 0.14 - 0.15, pitchW * 0.14 - 0.15, 16);
  for (const sgn of [-1, 1]) {
    const gz = sgn * (pitchL * 0.46);
    const [glx, glz] = toWorld(-1.6, gz);
    const [grx, grz] = toWorld(1.6, gz);
    const [gmx, gmz] = toWorld(0, gz);
    batcher.addCylinder('trim', glx, 0.04, 1.45, glz, 0.055, 0.055, 6);
    batcher.addCylinder('trim', grx, 0.04, 1.45, grz, 0.055, 0.055, 6);
    batcher.addRotatedBox('trim', gmx, 1.45, gmz, 3.25, 0.09, 0.09, 0, rotY, 0, 0.8);
  }

  // 2. Tiered concrete & colored-seat grandstands along both long sidelines + cantilevered steel canopy roofs
  const standLen = pitchL * 0.84;
  for (const side of [-1, 1]) {
    const baseOff = side * (pitchW * 0.5 + 0.75);
    for (let tier = 0; tier < 4; tier++) {
      const tOff = baseOff + side * (tier * 0.68);
      const tH = 0.62 + tier * 0.62;
      const [sx, sz] = toWorld(tOff, 0);
      batcher.addRotatedBox('curb', sx, tH * 0.5, sz, 0.72, tH, standLen, 0, rotY, 0, 1.6);
      batcher.addRotatedBox(seatMat, sx, tH + 0.08, sz, 0.44, 0.14, standLen - 0.3, 0, rotY, 0, 1.2);
    }
    // Outer stadium concrete back wall + cantilevered roof canopy
    const wallOff = baseOff + side * 2.55;
    const [wx, wz] = toWorld(wallOff, 0);
    batcher.addRotatedBox('upperWall', wx, 2.25, wz, 0.36, 4.5, standLen + 0.4, 0, rotY, 0, 2.0);
    const [rx, rz] = toWorld(baseOff + side * 1.35, 0);
    batcher.addRotatedBox('steel', rx, 4.65, rz, 3.1, 0.18, standLen + 0.5, 0, rotY, side * 0.10, 1.6);
  }

  // 3. Four tall corner stadium floodlight masts with glowing light banks
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const [fx, fz] = toWorld(sx * (pitchW * 0.5 + 2.4), sz * (pitchL * 0.47));
      batcher.addCylinder('steel', fx, 0.0, 12.2, fz, 0.22, 0.13, 8);
      batcher.addRotatedBox('iron', fx, 12.3, fz, 1.9, 1.15, 0.28, 0, rotY + (sx * sz > 0 ? 0.5 : -0.5), 0, 1.0);
      batcher.addRotatedBox('lampGlobe', fx, 12.3, fz, 1.68, 0.92, 0.32, 0, rotY + (sx * sz > 0 ? 0.5 : -0.5), 0, 1.0);
    }
  }
}

/** Monumental City-Scale Super Bowl Mega-Stadium: 360° dual-tier elliptical bowl, club suites, NFL turf & goalposts, cantilevered oculus canopy, twin soaring parabolic arches & dual jumbotrons */
function addSuperBowlStadium(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  st: SuperStadiumDef,
  style: StyleKey
): void {
  const { x: cx, z: cz, rx, rz } = st;
  const homeMat: ShopMatKey = style === 'style-a' || style === 'style-b' || style === 'style-d' ? 'denim' : 'flowerRed';
  const awayMat: ShopMatKey = homeMat === 'denim' ? 'flowerRed' : 'denim';
  const canopyMat: ShopMatKey = style === 'style-a' || style === 'style-h' ? 'mansardZinc' : 'steel';

  // 1. Grand oval paved concourse apron & stepped plaza ring (36 smooth oval facets)
  const segs = 36;
  const apronRx = rx + 6.5;
  const apronRz = rz + 6.5;
  const apronPoly: [number, number][] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    apronPoly.push([cx + Math.cos(a) * apronRx, cz + Math.sin(a) * apronRz]);
  }
  addPolygonCap(batcher, 'sidewalk', apronPoly, 0.06, 2.6);
  addPolygonWalls(batcher, 'curb', apronPoly, -0.26, 0.08, 2.0);

  // 2. Regulation American Football / Super Bowl Field (36m x 18.4m oriented along X)
  const fieldL = rx * 1.04; // ~35.4m total including both end zones
  const fieldW = rz * 0.72; // ~18.7m
  const ezDepth = fieldL * 0.11; // painted end zones
  const playL = fieldL - ezDepth * 2;
  const lineY = 0.135;

  // Emerald turf floor filling the inner bowl
  envBatcher.addBox('grass', cx - fieldL * 0.58, -0.02, cz - fieldW * 0.62, cx + fieldL * 0.58, 0.11, cz + fieldW * 0.62, 6.0);
  // Painted Team End Zones
  batcher.addBox(homeMat, cx - fieldL * 0.5, 0.112, cz - fieldW * 0.5, cx - playL * 0.5, 0.128, cz + fieldW * 0.5, 2.0);
  batcher.addBox(awayMat, cx + playL * 0.5, 0.112, cz - fieldW * 0.5, cx + fieldL * 0.5, 0.128, cz + fieldW * 0.5, 2.0);

  // Crisp white sidelines & end lines
  for (const sz of [-fieldW * 0.5, fieldW * 0.5]) {
    batcher.addBox('crosswalk', cx - fieldL * 0.5, lineY - 0.01, cz + sz - 0.10, cx + fieldL * 0.5, lineY + 0.01, cz + sz + 0.10, 1.0);
  }
  for (const sx of [-fieldL * 0.5, fieldL * 0.5]) {
    batcher.addBox('crosswalk', cx + sx - 0.10, lineY - 0.01, cz - fieldW * 0.5, cx + sx + 0.10, lineY + 0.01, cz + fieldW * 0.5, 1.0);
  }
  // Yard lines every 10 yards (Goal line, 10, 20, 30, 40, 50, 40, 30, 20, 10, Goal line)
  for (let yi = 0; yi <= 10; yi++) {
    const yx = cx - playL * 0.5 + (yi / 10) * playL;
    const lw = yi === 5 || yi === 0 || yi === 10 ? 0.14 : 0.085;
    batcher.addBox('crosswalk', yx - lw, lineY - 0.008, cz - fieldW * 0.5, yx + lw, lineY + 0.01, cz + fieldW * 0.5, 1.0);
  }
  // Midfield 50-yard championship emblem
  batcher.addCylinder('pastryGold', cx, lineY - 0.004, lineY + 0.014, cz, 2.15, 2.15, 20);
  batcher.addCylinder(homeMat, cx, lineY - 0.002, lineY + 0.018, cz, 1.55, 1.55, 20);

  // Iconic bright gold NFL Y-shaped Goalpost Uprights at back of both end zones
  for (const sgn of [-1, 1]) {
    const gx = cx + sgn * (fieldL * 0.495);
    batcher.addCylinder('pastryGold', gx, 0.11, 2.05, cz, 0.09, 0.08, 8);
    batcher.addBox('pastryGold', gx - 0.08, 1.98, cz - 2.05, gx + 0.08, 2.14, cz + 2.05, 0.6);
    batcher.addCylinder('pastryGold', gx, 2.05, 5.2, cz - 2.0, 0.065, 0.055, 6);
    batcher.addCylinder('pastryGold', gx, 2.05, 5.2, cz + 2.0, 0.065, 0.055, 6);
  }

  // 3. 360° Multi-Tier Elliptical Seating Bowl, Luxury Club Suite Ribbon, Sculpted Exterior Ribs & Cantilevered Oculus Roof
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const cosM = Math.cos(am);
    const sinM = Math.sin(am);

    // Outward normal & tangent along the ellipse at angle am
    const tx = -rx * Math.sin(am);
    const tz = rz * Math.cos(am);
    const rotY = Math.atan2(-tz, tx);

    const segWidthAt = (s: number): number => {
      const dx = Math.cos(a1) * rx * s - Math.cos(a0) * rx * s;
      const dz = Math.sin(a1) * rz * s - Math.sin(a0) * rz * s;
      return Math.hypot(dx, dz) + 0.22;
    };

    // Lower Bowl (6 steep tiered rows)
    for (let t = 0; t < 6; t++) {
      const s = 0.56 + t * 0.030;
      const yTop = 0.85 + t * 0.84;
      const px = cx + cosM * rx * s;
      const pz = cz + sinM * rz * s;
      const sw = segWidthAt(s);
      batcher.addRotatedBox('curb', px, yTop * 0.5, pz, sw, yTop, 1.05, 0, rotY, 0, 1.8);
      batcher.addRotatedBox(t % 2 === 0 ? homeMat : awayMat, px, yTop + 0.08, pz, sw - 0.14, 0.16, 0.65, 0, rotY, 0, 1.4);
    }

    // Club / VIP Skybox Suite Ribbon (glowing wrap-around glass ring between lower & upper decks)
    {
      const s = 0.76;
      const px = cx + cosM * rx * s;
      const pz = cz + sinM * rz * s;
      const sw = segWidthAt(s);
      batcher.addRotatedBox('trim', px, 6.05, pz, sw, 0.45, 1.35, 0, rotY, 0, 1.6);
      batcher.addRotatedBox('warmGlow', px, 7.15, pz, sw * 0.94, 1.75, 0.85, 0, rotY, 0, 1.2);
      batcher.addRotatedBox('upperGlass', px, 7.15, pz, sw, 1.85, 1.05, 0, rotY, 0, 1.2);
      batcher.addRotatedBox('trim', px, 8.25, pz, sw, 0.48, 1.55, 0, rotY, 0, 1.6);
    }

    // Upper Deck (5 steep overhanging seating tiers)
    for (let t = 0; t < 5; t++) {
      const s = 0.76 + t * 0.040;
      const yBot = 8.4 + t * 1.12;
      const yTop = yBot + 1.15;
      const px = cx + cosM * rx * s;
      const pz = cz + sinM * rz * s;
      const sw = segWidthAt(s);
      batcher.addRotatedBox('curb', px, (yBot + yTop) * 0.5, pz, sw, 1.25, 1.35, 0, rotY, 0, 1.8);
      batcher.addRotatedBox(homeMat, px, yTop + 0.09, pz, sw - 0.16, 0.18, 0.82, 0, rotY, 0, 1.4);
    }

    // Exterior Architectural Concrete Shell + Glowing Stadium Rim Band
    {
      const s = 0.975;
      const px = cx + cosM * rx * s;
      const pz = cz + sinM * rz * s;
      const sw = segWidthAt(s);
      const isGate = i % 9 === 0;
      if (isGate) {
        // Grand illuminated entrance portal at N/S/E/W
        batcher.addRotatedBox('upperWall', px, 10.8, pz, sw, 10.6, 1.45, 0, rotY, 0, 2.4);
        batcher.addRotatedBox('warmGlow', px, 2.8, pz, sw * 0.78, 5.2, 1.15, 0, rotY, 0, 1.2);
      } else {
        batcher.addRotatedBox('upperWall', px, 8.0, pz, sw, 16.0, 1.35, 0, rotY, 0, 2.6);
      }
      // Glowing stadium exterior LED marquee ribbon
      batcher.addRotatedBox('warmGlow', px, 15.2, pz, sw, 0.72, 1.58, 0, rotY, 0, 1.2);
    }

    // Sweeping Exterior Structural Steel/Concrete Ribs (every segment -> dramatic sculpted stadium silhouette)
    {
      const xBot = cx + Math.cos(a0) * (rx * 1.03);
      const zBot = cz + Math.sin(a0) * (rz * 1.03);
      const xTop = cx + Math.cos(a0) * (rx * 1.01);
      const zTop = cz + Math.sin(a0) * (rz * 1.01);
      batcher.addOrientedCylinder('trim', [xBot, 0.06, zBot], [xTop, 16.4, zTop], 0.42, 0.34, 6);
    }

    // Cantilevered 360° Oculus Roof Canopy (sloping gently upward toward the open central sky oculus)
    {
      const sOut = 1.04;
      const sIn = 0.58;
      const p0: [number, number, number] = [cx + Math.cos(a0) * rx * sOut, 16.4, cz + Math.sin(a0) * rz * sOut];
      const p1: [number, number, number] = [cx + Math.cos(a1) * rx * sOut, 16.4, cz + Math.sin(a1) * rz * sOut];
      const p2: [number, number, number] = [cx + Math.cos(a1) * rx * sIn, 18.2, cz + Math.sin(a1) * rz * sIn];
      const p3: [number, number, number] = [cx + Math.cos(a0) * rx * sIn, 18.2, cz + Math.sin(a0) * rz * sIn];
      // Top canopy skin (normal +Y) + underside fascia skin (normal -Y) so it's solid from every angle
      batcher.addQuad(canopyMat, p0, p1, p2, p3, 4.0, 4.0);
      batcher.addQuad('trim', p3, p2, p1, p0, 4.0, 4.0);

      // Inner oculus stadium floodlight ring
      const lx = cx + cosM * rx * (sIn + 0.01);
      const lz = cz + sinM * rz * (sIn + 0.01);
      batcher.addRotatedBox('lampGlobe', lx, 17.85, lz, segWidthAt(sIn) * 0.72, 0.48, 0.55, 0, rotY, 0, 1.0);
    }
  }

  // 4. Twin Monumental Parabolic Steel Roof Arches (signature Super Bowl / Wembley / SoFi silhouette!)
  const archSteps = 22;
  for (const zSide of [-1, 1]) {
    const archZ = cz + zSide * (rz * 0.44);
    const spanX = rx * 0.92;
    const baseY = 16.2;
    const archPeakY = 26.5;
    for (let k = 0; k < archSteps; k++) {
      const t0 = (k / archSteps) * 2 - 1;
      const t1 = ((k + 1) / archSteps) * 2 - 1;
      const x0 = cx + t0 * spanX;
      const x1 = cx + t1 * spanX;
      const y0 = baseY + (1 - t0 * t0) * (archPeakY - baseY);
      const y1 = baseY + (1 - t1 * t1) * (archPeakY - baseY);
      batcher.addOrientedCylinder('trim', [x0, y0, archZ], [x1, y1, archZ], 0.58, 0.58, 8);
      // Vertical steel suspension cables tying the parabolic arch to the canopy ring
      if (k > 2 && k < archSteps - 2 && k % 2 === 0) {
        batcher.addCylinder('steel', x0, 17.9, y0 - 0.3, archZ, 0.06, 0.06, 5);
      }
    }
  }

  // 5. Dual Hanging End-Zone Jumbotron Scoreboard Video Walls
  for (const sgn of [-1, 1]) {
    const jx = cx + sgn * (rx * 0.62);
    const jy = 14.2;
    batcher.addBox('iron', jx - 0.45, jy - 2.1, cz - 5.2, jx + 0.45, jy + 2.1, cz + 5.2, 1.2);
    batcher.addBox('warmGlow', jx - sgn * 0.50, jy - 1.75, cz - 4.7, jx - sgn * 0.40, jy + 1.75, cz + 4.7, 1.0);
    // Roof hanger struts
    for (const sz of [-3.6, 3.6]) {
      batcher.addCylinder('steel', jx, jy + 2.1, 18.0, cz + sz, 0.11, 0.11, 6);
    }
  }
}

/** 2-Court Municipal Tennis Club with regional clay/hardcourt surface, crisp white lines, nets & perimeter fence */
function addTennisCourts(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  blk: SettlementSpec['blocks'][number],
  style: StyleKey
): void {
  const rotY = blockPrimaryAngle(blk.rawInsetPoly ?? blk.poly);
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const toWorld = (lx: number, lz: number): [number, number] => [
    blk.cx + lx * cosR + lz * sinR,
    blk.cz - lx * sinR + lz * cosR,
  ];

  // Authentic regional surface: Roland-Garros / Rome terracotta clay vs NYC/Tokyo blue-green hardcourt
  const isClay = style === 'style-a' || style === 'style-h' || style === 'style-e';
  const courtMat: ShopMatKey = isClay ? 'planterPot' : style === 'style-b' || style === 'style-d' ? 'denim' : 'mint';
  const approxR = Math.min(13.0, Math.max(7.5, Math.sqrt(blk.area) * 0.38));
  const courtL = Math.min(11.8, approxR * 1.15);
  const courtW = Math.min(5.6, approxR * 0.55);
  const spacing = courtW + 1.45;

  for (const side of [-0.5, 0.5]) {
    const cxOff = side * spacing;
    const [ccx, ccz] = toWorld(cxOff, 0);
    // Court playing slab
    batcher.addRotatedBox(courtMat, ccx, 0.025, ccz, courtW, 0.04, courtL, 0, rotY, 0, 2.5);
    const ly = 0.052;
    // White baselines & sidelines
    for (const dx of [-courtW * 0.45, courtW * 0.45]) {
      const [lx, lz] = toWorld(cxOff + dx, 0);
      batcher.addRotatedBox('crosswalk', lx, ly, lz, 0.09, 0.01, courtL * 0.90, 0, rotY, 0, 1.0);
    }
    for (const dz of [-courtL * 0.45, -courtL * 0.22, courtL * 0.22, courtL * 0.45]) {
      const [lx, lz] = toWorld(cxOff, dz);
      batcher.addRotatedBox('crosswalk', lx, ly, lz, courtW * 0.90, 0.01, 0.09, 0, rotY, 0, 1.0);
    }
    // Center service line
    batcher.addRotatedBox('crosswalk', ccx, ly, ccz, 0.09, 0.01, courtL * 0.44, 0, rotY, 0, 1.0);
    // Net posts & taut center net with white top tape
    const [nlx, nlz] = toWorld(cxOff - courtW * 0.48, 0);
    const [nrx, nrz] = toWorld(cxOff + courtW * 0.48, 0);
    batcher.addCylinder('iron', nlx, 0.04, 0.92, nlz, 0.045, 0.045, 6);
    batcher.addCylinder('iron', nrx, 0.04, 0.92, nrz, 0.045, 0.045, 6);
    batcher.addRotatedBox('iron', ccx, 0.46, ccz, courtW * 0.94, 0.72, 0.03, 0, rotY, 0, 0.8);
    batcher.addRotatedBox('trim', ccx, 0.86, ccz, courtW * 0.96, 0.08, 0.045, 0, rotY, 0, 0.8);
  }

  // Perimeter fence posts + top rail framing both courts
  const fw = spacing + courtW * 0.5 + 0.9;
  const fl = courtL * 0.5 + 1.1;
  for (const sx of [-fw, fw]) {
    for (const sz of [-fl, 0, fl]) {
      const [px, pz] = toWorld(sx, sz);
      batcher.addCylinder('iron', px, 0.0, 2.85, pz, 0.045, 0.045, 6);
    }
    const [rx, rz] = toWorld(sx, 0);
    batcher.addRotatedBox('iron', rx, 2.82, rz, 0.05, 0.05, fl * 2, 0, rotY, 0, 0.6);
  }
  for (const sz of [-fl, fl]) {
    const [rx, rz] = toWorld(0, sz);
    batcher.addRotatedBox('iron', rx, 2.82, rz, fw * 2, 0.05, 0.05, 0, rotY, 0, 0.6);
  }
}

/** River Marina with floating timber pontoons, finger slips, moored yachts & sailboats, and a quay Harbormaster boathouse */
function addRiverMarina(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  riverDef: SettlementSpec['riverDef'],
  bridges: BridgeDef[],
  bounds: SettlementSpec['bounds'],
  seed: number
): void {
  if (!riverDef.enabled) return;
  // Find a calm stretch of north bank clear of all bridges
  let marinaX = (bounds.minX + bounds.maxX) * 0.5;
  let found = false;
  const candidates = [
    bounds.minX + (bounds.maxX - bounds.minX) * 0.22,
    bounds.minX + (bounds.maxX - bounds.minX) * 0.78,
    bounds.minX + (bounds.maxX - bounds.minX) * 0.35,
    bounds.minX + (bounds.maxX - bounds.minX) * 0.65,
    bounds.maxX + 18,
  ];
  for (const cx of candidates) {
    const clear = bridges.every((b) => Math.abs(cx - (b.x0 + b.x1) * 0.5) > b.width * 1.5 + 18);
    if (clear) {
      marinaX = cx;
      found = true;
      break;
    }
  }
  if (!found) return;

  const rz = sampleRiverCenterZ(riverDef, marinaX);
  const bankZ = rz - riverDef.halfWidth;
  const dzdx = (sampleRiverCenterZ(riverDef, marinaX + 4) - sampleRiverCenterZ(riverDef, marinaX - 4)) / 8;
  const rotY = -Math.atan(dzdx);
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const toWorld = (lx: number, lz: number): [number, number] => [
    marinaX + lx * cosR + lz * sinR,
    bankZ - lx * sinR + lz * cosR,
  ];

  const marinaLen = 28;
  const pontoonZ = 2.6;
  // 1. Floating main timber pontoon walkway + access gangway from stone quay
  const [px, pz] = toWorld(0, pontoonZ);
  batcher.addRotatedBox('accentWood', px, -0.24, pz, marinaLen, 0.16, 1.5, 0, rotY, 0, 1.4);
  const [gx, gz] = toWorld(-marinaLen * 0.35, pontoonZ * 0.5);
  batcher.addRotatedBox('accentWood', gx, -0.14, gz, 1.8, 0.12, pontoonZ + 0.8, 0, rotY, 0, 1.2);

  // 2. 5 perpendicular finger slips + wooden mooring pilings + moored yachts & sailboats!
  const slips = 5;
  const slipPitch = (marinaLen - 3.0) / (slips - 1);
  for (let i = 0; i < slips; i++) {
    const lx = -((slips - 1) * slipPitch) * 0.5 + i * slipPitch;
    const [fx, fz] = toWorld(lx, pontoonZ + 2.6);
    batcher.addRotatedBox('accentWood', fx, -0.25, fz, 0.72, 0.14, 4.4, 0, rotY, 0, 1.2);
    // Mooring pilings
    for (const pzOff of [pontoonZ - 0.65, pontoonZ + 4.7]) {
      const [pilX, pilZ] = toWorld(lx, pzOff);
      batcher.addCylinder('counterWood', pilX, -1.65, 0.42, pilZ, 0.11, 0.10, 8);
    }

    // Moored sculpted yacht or sailboat in every slip!
    if (i < slips - 1) {
      const boatX = lx + slipPitch * 0.5;
      const boatZ = pontoonZ + 3.1;
      const [bx, bz] = toWorld(boatX, boatZ);
      const isSailboat = (seed + i) % 2 === 0;
      const hullMat: ShopMatKey = i % 3 === 0 ? 'denim' : i % 3 === 1 ? 'trim' : 'flowerRed';
      // Point bow outward into the river (+local Z => boatRotY = rotY - PI/2 so +X aligns with +local Z)
      const boatRotY = rotY - Math.PI * 0.5;
      const boatLen = isSailboat ? 6.0 : 5.6;
      const boatBeam = isSailboat ? 2.05 : 2.15;
      const waterY = -0.50;

      // Sculpted curved V-hull with pointed bow, graceful sheerline & teak deck!
      addSculptedHull(batcher, hullMat, 'accentWood', bx, waterY, bz, boatRotY, boatLen, boatBeam, 0.52, 0.44, 'yacht');

      // Swept cabin coachroof + tinted wrap-around windshield
      const [cabX, cabZ] = toWorld(boatX, boatZ - 0.35);
      batcher.addRotatedBox('trim', cabX, waterY + 0.72, cabZ, 1.24, 0.44, 2.05, 0, rotY, 0, 1.2);
      batcher.addRotatedBox('upperRoomDim', cabX, waterY + 0.78, cabZ + 0.14, 1.28, 0.24, 1.65, 0, rotY, 0, 1.0);

      if (isSailboat) {
        // Tall slender aluminum sailboat mast, boom, forestay/backstay rigging, mainsail & jib!
        const [mx, mz] = toWorld(boatX, boatZ + 0.25);
        batcher.addCylinder('steel', mx, waterY + 0.90, waterY + 6.7, mz, 0.055, 0.028, 8);
        const [boomX, boomZ] = toWorld(boatX, boatZ - 0.85);
        batcher.addRotatedBox('steel', boomX, waterY + 1.85, boomZ, 0.06, 0.06, 2.25, 0, rotY, 0, 0.8);
        // Forestay & backstay stainless cables
        const [bowTipX, bowTipZ] = toWorld(boatX, boatZ + boatLen * 0.48);
        const [sternX, sternZ] = toWorld(boatX, boatZ - boatLen * 0.46);
        const pMastTop: [number, number, number] = [mx, waterY + 6.45, mz];
        batcher.addOrientedCylinder('steel', [bowTipX, waterY + 0.68, bowTipZ], pMastTop, 0.016, 0.016, 4);
        batcher.addOrientedCylinder('steel', [sternX, waterY + 0.56, sternZ], pMastTop, 0.016, 0.016, 4);
        // Crisp double-sided white mainsail & forward jib triangle
        const pMastBot: [number, number, number] = [mx, waterY + 1.90, mz];
        const [aftX, aftZ] = toWorld(boatX, boatZ - 1.90);
        const pBoomEnd: [number, number, number] = [aftX, waterY + 1.90, aftZ];
        batcher.addTriangleUV('trim', pMastBot, pBoomEnd, pMastTop, [0, 0], [1, 0], [0, 1]);
        batcher.addTriangleUV('trim', pBoomEnd, pMastBot, pMastTop, [1, 0], [0, 0], [0, 1]);
        const pJibClew: [number, number, number] = [mx, waterY + 2.15, mz];
        const pJibTack: [number, number, number] = [bowTipX, waterY + 0.95, bowTipZ];
        const pJibHead: [number, number, number] = [mx, waterY + 5.75, mz];
        batcher.addTriangleUV('trim', pJibTack, pJibClew, pJibHead, [0, 0], [1, 0], [0, 1]);
        batcher.addTriangleUV('trim', pJibClew, pJibTack, pJibHead, [1, 0], [0, 0], [0, 1]);
      } else {
        // Sleek motor yacht flybridge, twin curved radar arch & aft railing
        const [flyX, flyZ] = toWorld(boatX, boatZ - 0.65);
        batcher.addRotatedBox('trim', flyX, waterY + 1.05, flyZ, 1.05, 0.24, 1.25, 0, rotY, 0, 1.0);
        const [archL_x, archL_z] = toWorld(boatX - 0.62, boatZ - 1.15);
        const [archR_x, archR_z] = toWorld(boatX + 0.62, boatZ - 1.15);
        const [archTopL_x, archTopL_z] = toWorld(boatX - 0.45, boatZ - 1.45);
        const [archTopR_x, archTopR_z] = toWorld(boatX + 0.45, boatZ - 1.45);
        batcher.addOrientedCylinder('trim', [archL_x, waterY + 0.85, archL_z], [archTopL_x, waterY + 1.75, archTopL_z], 0.08, 0.065, 6);
        batcher.addOrientedCylinder('trim', [archR_x, waterY + 0.85, archR_z], [archTopR_x, waterY + 1.75, archTopR_z], 0.08, 0.065, 6);
        batcher.addOrientedCylinder('trim', [archTopL_x, waterY + 1.75, archTopL_z], [archTopR_x, waterY + 1.75, archTopR_z], 0.07, 0.07, 6);
      }
    }
  }

  // 3. Harbormaster / Yacht Club Boathouse on the stone quay
  const [bhX, bhZ] = toWorld(-marinaLen * 0.35, -1.75);
  batcher.addRotatedBox('upperWall', bhX, 1.45, bhZ, 4.6, 2.9, 3.0, 0, rotY, 0, 1.8);
  batcher.addRotatedBox('roof', bhX, 3.12, bhZ, 5.1, 0.48, 3.5, 0, rotY, 0, 1.6);
  batcher.addRotatedBox('upperRoomWarm', bhX, 1.45, bhZ + 1.52, 2.2, 1.25, 0.08, 0, rotY, 0, 1.0);
}

/** Cyberpunk Neo-Metro: Tubular Ribbed Monorail Loop, Elevated Highway Overpass with Cyber-Vans & Steel Arch Span, and Multi-Altitude VIVARIUM Skybridges */
function addCyberpunkSkyways(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  settlement: SettlementSpec
): void {
  const { bounds, parcels, riverDef } = settlement;
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const rx = Math.max(38, (bounds.maxX - bounds.minX) * 0.34);
  const rz = Math.max(30, (bounds.maxZ - bounds.minZ) * 0.32);

  // 1. Sweeping 52-segment Tubular Ribbed Monorail Loop curving high across the city & river!
  const segs = 52;
  const monoY = settlement.scale === 'City' ? 16.4 : 11.8;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const wobble0 = 1 + 0.12 * Math.sin(a0 * 3 + 0.4);
    const wobble1 = 1 + 0.12 * Math.sin(a1 * 3 + 0.4);
    const x0 = cx + Math.cos(a0) * rx * wobble0;
    const z0 = cz + Math.sin(a0) * rz * wobble0;
    const x1 = cx + Math.cos(a1) * rx * wobble1;
    const z1 = cz + Math.sin(a1) * rz * wobble1;
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const segLen = Math.hypot(x1 - x0, z1 - z0) + 0.18;
    const rotY = -Math.atan2(z1 - z0, x1 - x0);
    const nx = Math.sin(rotY);
    const nz = Math.cos(rotY);

    // Cylindrical dark-steel monorail tube + metallic structural hoop ribs + warm LED belly
    batcher.addOrientedCylinder('iron', [x0, monoY, z0], [x1, monoY, z1], 1.48, 1.48, 10);
    batcher.addOrientedCylinder('trim', [x0, monoY, z0], [x0 + (x1 - x0) * 0.16, monoY, z0 + (z1 - z0) * 0.16], 1.66, 1.66, 10);
    batcher.addRotatedBox('accentWood', mx, monoY - 1.25, mz, segLen, 0.34, 2.3, 0, rotY, 0, 1.8);
    if (i % 2 === 0) {
      batcher.addRotatedBox('warmGlow', mx, monoY - 1.44, mz, segLen * 0.58, 0.10, 0.48, 0, rotY, 0, 1.0);
    }

    // Massive concrete & steel Y-pylons every 4 segments (skipping mid-river piers)
    if (i % 4 === 0) {
      const inRiver = riverDef.enabled && Math.abs(mz - sampleRiverCenterZ(riverDef, mx)) < riverDef.halfWidth + 2.0;
      if (!inRiver) {
        batcher.addCylinder('cornice', mx, -0.25, monoY - 3.2, mz, 0.78, 0.58, 10);
        batcher.addOrientedCylinder('iron', [mx, monoY - 3.4, mz], [mx + nx * 1.45, monoY - 0.9, mz + nz * 1.45], 0.36, 0.28, 6);
        batcher.addOrientedCylinder('iron', [mx, monoY - 3.4, mz], [mx - nx * 1.45, monoY - 0.9, mz - nz * 1.45], 0.36, 0.28, 6);
      }
    }
  }

  // 2. Elevated Cyberpunk Highway Overpass sweeping across the river/city with concrete deck, guardrails, steel arch span & boxy white cyber-vans (matches reference #2!)
  if (settlement.scale !== 'Village') {
    const hwY = 9.4;
    const hwStartX = bounds.minX - 18;
    const hwEndX = bounds.maxX + 18;
    const hwSpan = hwEndX - hwStartX;
    const hwSegs = 28;
    const hwZAt = (x: number): number => {
      const t = (x - hwStartX) / Math.max(1, hwSpan);
      const riverBase = riverDef.enabled ? sampleRiverCenterZ(riverDef, x) + riverDef.halfWidth * 0.55 : cz;
      return riverBase + Math.sin(t * Math.PI * 1.4 - 0.3) * 14.0;
    };
    for (let i = 0; i < hwSegs; i++) {
      const x0 = hwStartX + (i / hwSegs) * hwSpan;
      const x1 = hwStartX + ((i + 1) / hwSegs) * hwSpan;
      const z0 = hwZAt(x0);
      const z1 = hwZAt(x1);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const segLen = Math.hypot(x1 - x0, z1 - z0) + 0.25;
      const rotY = -Math.atan2(z1 - z0, x1 - x0);
      const nx = Math.sin(rotY);
      const nz = Math.cos(rotY);

      // Wide elevated concrete highway deck + dark asphalt surface + white lane dashes + steel side barriers
      batcher.addRotatedBox('cornice', mx, hwY - 0.48, mz, segLen, 0.92, 6.8, 0, rotY, 0, 2.4);
      batcher.addRotatedBox('street', mx, hwY + 0.02, mz, segLen, 0.12, 6.0, 0, rotY, 0, 2.6);
      if (i % 2 === 0) {
        batcher.addRotatedBox('crosswalk', mx, hwY + 0.09, mz, segLen * 0.45, 0.03, 0.16, 0, rotY, 0, 1.0);
      }
      batcher.addRotatedBox('trim', mx + nx * 3.25, hwY + 0.45, mz + nz * 3.25, segLen, 0.82, 0.34, 0, rotY, 0, 1.6);
      batcher.addRotatedBox('trim', mx - nx * 3.25, hwY + 0.45, mz - nz * 3.25, segLen, 0.82, 0.34, 0, rotY, 0, 1.6);

      // Massive concrete viaduct piers every 4 segments
      if (i % 4 === 2) {
        batcher.addCylinder('cornice', mx, -1.2, hwY - 1.1, mz, 0.95, 0.82, 10);
        batcher.addRotatedBox('cornice', mx, hwY - 1.25, mz, 1.4, 0.95, 6.2, 0, rotY, 0, 1.8);
      }

      // Futuristic boxy white Cyber-Vans & sleek low coupes cruising along the elevated highway!
      if (i === 7 || i === 14 || i === 21) {
        const laneOff = i % 2 === 0 ? 1.55 : -1.55;
        const vx = mx + nx * laneOff;
        const vz = mz + nz * laneOff;
        // Boxy white cyber-van (straight from screenshot #2!)
        batcher.addRotatedBox('trim', vx, hwY + 0.95, vz, 3.8, 1.55, 1.78, 0, rotY, 0, 1.2);
        batcher.addRotatedBox('upperGlass', vx + Math.cos(rotY) * 1.45, hwY + 1.12, vz - Math.sin(rotY) * 1.45, 0.95, 0.62, 1.62, 0, rotY, 0, 1.0);
        batcher.addRotatedBox('warmGlow', vx + Math.cos(rotY) * 1.92, hwY + 0.62, vz - Math.sin(rotY) * 1.92, 0.08, 0.18, 1.4, 0, rotY, 0, 1.0);
      }
    }

    // Iconic Sweeping Steel Arch Span crowning the center section of the elevated highway (matches screenshot #2!)
    const archStart = Math.floor(hwSegs * 0.32);
    const archEnd = Math.floor(hwSegs * 0.68);
    const archSteps = archEnd - archStart;
    for (let k = 0; k < archSteps; k++) {
      const t0 = (k / archSteps) * 2 - 1;
      const t1 = ((k + 1) / archSteps) * 2 - 1;
      const x0 = hwStartX + ((archStart + k) / hwSegs) * hwSpan;
      const x1 = hwStartX + ((archStart + k + 1) / hwSegs) * hwSpan;
      const z0 = hwZAt(x0);
      const z1 = hwZAt(x1);
      const y0 = hwY + 0.4 + (1 - t0 * t0) * 12.5;
      const y1 = hwY + 0.4 + (1 - t1 * t1) * 12.5;
      batcher.addOrientedCylinder('trim', [x0, y0, z0 - 3.3], [x1, y1, z1 - 3.3], 0.42, 0.42, 8);
      batcher.addOrientedCylinder('trim', [x0, y0, z0 + 3.3], [x1, y1, z1 + 3.3], 0.42, 0.42, 8);
      if (k > 1 && k < archSteps - 1) {
        batcher.addCylinder('steel', x0, hwY + 0.5, y0, z0 - 3.3, 0.06, 0.06, 5);
        batcher.addCylinder('steel', x0, hwY + 0.5, y0, z0 + 3.3, 0.06, 0.06, 5);
      }
    }
  }

  // 3. Multi-Altitude Arch-Ribbed Glass Skybridges ("VIVARIUM" / "ZAZI" style) linking tall neighboring megatowers
  const tallParcels = parcels
    .filter((p) => p.spec.floors >= (settlement.scale === 'City' ? 6 : 4))
    .slice(0, 70);
  const used = new Set<string>();
  let bridgeCount = 0;
  const maxBridges = settlement.scale === 'City' ? 18 : 8;

  for (let i = 0; i < tallParcels.length && bridgeCount < maxBridges; i++) {
    const a = tallParcels[i];
    if (used.has(a.id)) continue;
    let best: SettlementParcel | null = null;
    let bestDist = Infinity;
    for (let j = i + 1; j < tallParcels.length; j++) {
      const b = tallParcels[j];
      if (used.has(b.id)) continue;
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      if (dist >= 12 && dist <= 34 && dist < bestDist) {
        bestDist = dist;
        best = b;
      }
    }
    if (!best) continue;
    used.add(a.id);
    used.add(best.id);

    const hA = GROUND_STORY_H + (a.spec.floors - 1) * UPPER_STORY_H;
    const hB = GROUND_STORY_H + (best.spec.floors - 1) * UPPER_STORY_H;
    const by = Math.max(10.5, Math.min(hA, hB) * (0.55 + (bridgeCount % 3) * 0.14));
    const mx = (a.x + best.x) * 0.5;
    const mz = (a.z + best.z) * 0.5;
    const rotY = -Math.atan2(best.z - a.z, best.x - a.x);
    const len = bestDist;

    // Enclosed dark-steel & glass skybridge tube + lush interior green strip + glowing amber trim + billboard!
    batcher.addRotatedBox('iron', mx, by - 0.35, mz, len, 0.45, 2.9, 0, rotY, 0, 2.0);
    batcher.addRotatedBox('upperGlass', mx, by + 1.05, mz, len, 2.4, 2.5, 0, rotY, 0, 2.0);
    batcher.addRotatedBox('bottleGreen', mx, by + 0.35, mz, len * 0.92, 0.6, 2.1, 0, rotY, 0, 1.4);
    batcher.addRotatedBox('iron', mx, by + 2.42, mz, len, 0.38, 2.95, 0, rotY, 0, 2.0);
    batcher.addRotatedBox('pastryGold', mx, by - 0.10, mz, len * 0.90, 0.12, 3.02, 0, rotY, 0, 1.0);
    batcher.addRotatedBox('warmGlow', mx, by + 2.26, mz, len * 0.90, 0.10, 3.02, 0, rotY, 0, 1.0);
    // Glowing "VIVARIUM" fascia label mounted along both sides of the skybridge
    const nx = Math.sin(rotY);
    const nz = Math.cos(rotY);
    const tx = Math.cos(rotY);
    const tz = -Math.sin(rotY);
    const signHalfW = Math.min(3.2, len * 0.24);
    const u0 = (3 + 0.27) / 4, u1 = (3 + 0.73) / 4;
    for (const sgn of [-1, 1]) {
      const sx = mx + nx * sgn * 1.56;
      const sz = mz + nz * sgn * 1.56;
      batcher.addQuadUV(
        'cyberBoard',
        [sx - tx * signHalfW, by - 0.95, sz - tz * signHalfW],
        [sx + tx * signHalfW, by - 0.95, sz + tz * signHalfW],
        [sx + tx * signHalfW, by - 0.12, sz + tz * signHalfW],
        [sx - tx * signHalfW, by - 0.12, sz - tz * signHalfW],
        [u0, 0.5], [u0, 0.0], [u1, 0.0], [u1, 0.5]
      );
    }
    bridgeCount++;
  }
}

export function generateSettlementScene(
  settlement: SettlementSpec,
  style: StyleKey,
  lighting: LightingKey,
  showTerrace: boolean,
  showAwnings: boolean,
  materials: ShopfrontMaterials,
  studioOptions: StudioOptions = DEFAULT_STUDIO_OPTIONS,
  selectedParcelId: string | null = null
): ShopfrontBuildResult {
  const root = new THREE.Group();
  root.name = 'settlement_root';

  const batcher = new MaterialGeometryBatcher<ShopMatKey>();
  const envBatcher = new MaterialGeometryBatcher<EnvMatKey>();
  const foliage = new BotanicalFoliageBatcher();
  const dynamicLights: DynamicShopLight[] = [];

  const foliagePalette: FoliagePaletteKind =
    style === 'style-a' || style === 'style-e' || style === 'style-h'
      ? 'olive'
      : style === 'style-b' || style === 'style-d' || style === 'style-f'
        ? 'emerald'
        : 'fern';

  const { bounds, riverDef, nodes, edges, blocks } = settlement;
  const horizonX = settlement.scale === 'City' ? 420 : 300;
  const horizonZ = settlement.scale === 'City' ? 420 : 300;

  // === 1. HORIZON COUNTRYSIDE SKIRT + WINDING RIVER + STONE QUAYS ===
  if (riverDef.enabled) {
    const segs = 110;
    const totalW = horizonX * 2;
    const hw = riverDef.halfWidth;
    const quayW = 2.8;

    for (let i = 0; i < segs; i++) {
      const x0 = -horizonX + (i / segs) * totalW;
      const x1 = -horizonX + ((i + 1) / segs) * totalW;
      const xm = (x0 + x1) * 0.5;
      const cz0 = sampleRiverCenterZ(riverDef, x0);
      const cz1 = sampleRiverCenterZ(riverDef, x1);

      const nBank0 = cz0 - hw;
      const nBank1 = cz1 - hw;
      const sBank0 = cz0 + hw;
      const sBank1 = cz1 + hw;
      const inTown = xm >= bounds.minX - 18 && xm <= bounds.maxX + 18;
      const qW = inTown ? quayW : 0.7;

      envBatcher.addQuad('grass', [x0, -0.24, -horizonZ], [x0, -0.24, nBank0 - qW], [x1, -0.24, nBank1 - qW], [x1, -0.24, -horizonZ], 24, 24);
      envBatcher.addQuad('grass', [x0, -0.24, sBank0 + qW], [x0, -0.24, horizonZ], [x1, -0.24, horizonZ], [x1, -0.24, sBank1 + qW], 24, 24);

      envBatcher.addQuad('quayStone', [x0, -0.04, nBank0 - qW], [x0, -0.04, nBank0], [x1, -0.04, nBank1], [x1, -0.04, nBank1 - qW], 2.6, 2.6);
      envBatcher.addQuad('quayStone', [x0, -0.04, sBank0], [x0, -0.04, sBank0 + qW], [x1, -0.04, sBank1 + qW], [x1, -0.04, sBank1], 2.6, 2.6);
      envBatcher.addQuad('quayStone', [x0, -0.04, nBank0], [x0, -1.65, nBank0], [x1, -1.65, nBank1], [x1, -0.04, nBank1], 2.2, 2.2);
      envBatcher.addQuad('quayStone', [x1, -0.04, sBank1], [x1, -1.65, sBank1], [x0, -1.65, sBank0], [x0, -0.04, sBank0], 2.2, 2.2);

      envBatcher.addQuad('riverbed', [x0, -1.58, nBank0], [x0, -1.58, sBank0], [x1, -1.58, sBank1], [x1, -1.58, nBank1], 8, 8);
      envBatcher.addQuad('water', [x0, -0.50, nBank0], [x0, -0.50, sBank0], [x1, -0.50, sBank1], [x1, -0.50, nBank1], 7, 7);

      if (inTown && i % 2 === 0 && showTerrace) {
        const nearBridge = settlement.bridges.some((b) => Math.abs(xm - (b.x0 + b.x1) * 0.5) < b.width * 0.85);
        if (!nearBridge) {
          addSidewalkBollard(batcher, xm, -0.04, (nBank0 + nBank1) * 0.5 - 0.36);
          addSidewalkBollard(batcher, xm, -0.04, (sBank0 + sBank1) * 0.5 + 0.36);
        }
      }
    }

    const pierXs = settlement.scale === 'Village' ? [-18, 22] : [-14, 46, -48];
    pierXs.forEach((px, idx) => {
      const nearBridge = settlement.bridges.some((b) => Math.abs(px - (b.x0 + b.x1) * 0.5) < b.width * 1.1);
      if (!nearBridge) {
        const rz = sampleRiverCenterZ(riverDef, px);
        const side: 1 | -1 = idx % 2 === 0 ? 1 : -1;
        addWoodenPierAndBoat(batcher, px, side === 1 ? rz - riverDef.halfWidth : rz + riverDef.halfWidth, side, settlement.seed + idx * 31);
      }
    });

    // Moored canal/river barges along the town quays (aligned with river tangent)
    const bargeXs = settlement.scale === 'Village' ? [4] : settlement.scale === 'City' ? [-82, -28, 18, 68, 112] : [-58, -8, 32, 74];
    bargeXs.forEach((bx, idx) => {
      const nearBridge = settlement.bridges.some((b) => Math.abs(bx - (b.x0 + b.x1) * 0.5) < b.width * 1.35 + 7.0);
      if (nearBridge) return;
      const rz = sampleRiverCenterZ(riverDef, bx);
      const dzdx = (sampleRiverCenterZ(riverDef, bx + 1.5) - sampleRiverCenterZ(riverDef, bx - 1.5)) / 3.0;
      const rotY = -Math.atan(dzdx);
      const side: 1 | -1 = idx % 2 === 0 ? -1 : 1;
      const bankOffset = Math.max(1.8, riverDef.halfWidth - 2.35);
      addRiverBarge(batcher, bx, rz + side * bankOffset, rotY, 10.5 + (idx % 3) * 1.8, settlement.seed + idx * 53);
    });

    // Dedicated River Marina with floating timber pontoons, finger slips, yachts, sailboats & harbormaster boathouse
    addRiverMarina(batcher, riverDef, settlement.bridges, bounds, settlement.seed);
  } else {
    envBatcher.addBox('grass', -horizonX, -0.35, -horizonZ, horizonX, -0.24, horizonZ, 24.0);
  }

  // Distant rolling countryside hills (smooth heightfield rising gently from the valley edge)
  const boundsSpan = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
  addDistantHillsRing(
    envBatcher,
    (bounds.minX + bounds.maxX) * 0.5,
    (bounds.minZ + bounds.maxZ) * 0.5,
    Math.max(boundsSpan * 0.62, settlement.scale === 'City' ? 195 : 145),
    horizonX * 1.16,
    riverDef,
    settlement.seed
  );

  // === 2. PARISH & MÜLLER L-SYSTEM ROAD GRAPH (HIGHWAYS, STREETS, CROSSWALKS & LANE MARKINGS) ===
  const roadMat: ShopMatKey = settlement.scale === 'Village' ? 'curb' : 'street';
  const roadY = -0.14;
  const centerLineMat: ShopMatKey =
    style === 'style-b' || style === 'style-d' || style === 'style-e' || style === 'style-g' ? 'pastryGold' : 'crosswalk';

  const nodeDegree = new Int32Array(nodes.length);
  const nodeMaxWidth = new Float32Array(nodes.length);
  const nodeEdgeAngles: { ang: number; width: number }[][] = Array.from({ length: nodes.length }, () => []);
  for (const e of edges) {
    if (e.isBridge) continue;
    nodeDegree[e.a]++;
    nodeDegree[e.b]++;
    if (e.width > nodeMaxWidth[e.a]) nodeMaxWidth[e.a] = e.width;
    if (e.width > nodeMaxWidth[e.b]) nodeMaxWidth[e.b] = e.width;
    const na = nodes[e.a];
    const nb = nodes[e.b];
    nodeEdgeAngles[e.a].push({ ang: Math.atan2(nb.z - na.z, nb.x - na.x), width: e.width });
    nodeEdgeAngles[e.b].push({ ang: Math.atan2(na.z - nb.z, na.x - nb.x), width: e.width });
  }

  /** Compute exact geometric setback along an edge leaving nodeId so crosswalks NEVER overlap at acute junctions */
  const crosswalkSetback = (nodeId: number, edgeAng: number, edgeWidth: number): number => {
    const list = nodeEdgeAngles[nodeId];
    let minDiff = Math.PI;
    let neighborW = edgeWidth;
    for (const item of list) {
      let diff = Math.abs(item.ang - edgeAng);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff > 0.05 && diff < minDiff) {
        minDiff = diff;
        neighborW = item.width;
      }
    }
    const halfAng = Math.max(0.28, Math.min(Math.PI * 0.5, minDiff * 0.5));
    const sepDist = (edgeWidth * 0.5 + neighborW * 0.5 + 1.2) / Math.tan(halfAng);
    return Math.max(nodeMaxWidth[nodeId] * 0.5 + 2.4, sepDist + 1.5);
  };

  const placedCrosswalks: [number, number, number][] = [];
  const tryAddCrosswalk = (cx: number, cz: number, width: number, rotY: number) => {
    const r = width * 0.5 + 1.35;
    for (const [ox, oz, or] of placedCrosswalks) {
      if (Math.hypot(cx - ox, cz - oz) < r + or) return;
    }
    placedCrosswalks.push([cx, cz, r]);
    addCrosswalk(batcher, cx, cz, width, rotY);
  };

  for (const e of edges) {
    if (e.isBridge) continue;
    const na = nodes[e.a];
    const nb = nodes[e.b];
    const dx = nb.x - na.x;
    const dz = nb.z - na.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) continue;
    const tx = dx / len;
    const tz = dz / len;
    const nx = -tz;
    const nz = tx;
    const hw = e.width * 0.5 + 0.55;
    const rotY = Math.atan2(tx, tz);

    batcher.addQuad(
      roadMat,
      [na.x - nx * hw, roadY, na.z - nz * hw],
      [na.x + nx * hw, roadY, na.z + nz * hw],
      [nb.x + nx * hw, roadY, nb.z + nz * hw],
      [nb.x - nx * hw, roadY, nb.z - nz * hw],
      settlement.scale === 'Village' ? 1.8 : 2.2,
      settlement.scale === 'Village' ? 1.8 : 2.2
    );

    // Subtle dark curb-gutter AO strips along both road edges to ground sidewalks & curbs
    if (settlement.scale !== 'Village' && len > 8) {
      const gutterOff = e.width * 0.5 - 0.14;
      const trimStart = nodeMaxWidth[e.a] * 0.5 + 0.8;
      const trimEnd = len - (nodeMaxWidth[e.b] * 0.5 + 0.8);
      if (trimEnd > trimStart + 2.0) {
        const gLen = trimEnd - trimStart;
        const gMid = (trimStart + trimEnd) * 0.5;
        for (const side of [-1, 1]) {
          const gx = na.x + tx * gMid + nx * side * gutterOff;
          const gz = na.z + tz * gMid + nz * side * gutterOff;
          batcher.addRotatedBox('iron', gx, roadY + 0.005, gz, 0.22, 0.008, gLen, 0, rotY, 0, 1.0);
        }
      }
    }

    const angA = Math.atan2(dz, dx);
    const angB = Math.atan2(-dz, -dx);
    const cwDistA = nodeDegree[e.a] >= 3 ? crosswalkSetback(e.a, angA, e.width) : nodeMaxWidth[e.a] * 0.5 + 2.4;
    const cwDistB = nodeDegree[e.b] >= 3 ? crosswalkSetback(e.b, angB, e.width) : nodeMaxWidth[e.b] * 0.5 + 2.4;

    // Dashed centerlines on wide avenues/highways (non-Village)
    if (settlement.scale !== 'Village' && e.tier === 'highway' && len > cwDistA + cwDistB + 6.0) {
      const startOff = cwDistA + 2.4;
      const endOff = len - (cwDistB + 2.4);
      for (let d = startOff; d + 2.2 < endOff; d += 5.4) {
        const cx = na.x + tx * (d + 1.1);
        const cz = na.z + tz * (d + 1.1);
        batcher.addRotatedBox(centerLineMat, cx, -0.133, cz, 0.14, 0.012, 2.2, 0, rotY, 0, 1.0);
      }
    }

    // Angle-aware non-overlapping zebra crosswalks at major multi-way junctions
    if (settlement.scale !== 'Village' && len > cwDistA + cwDistB + 4.8) {
      if (nodeDegree[e.a] >= 3) {
        tryAddCrosswalk(na.x + tx * cwDistA, na.z + tz * cwDistA, e.width, rotY);
      }
      if (nodeDegree[e.b] >= 3) {
        tryAddCrosswalk(nb.x - tx * cwDistB, nb.z - tz * cwDistB, e.width, rotY);
      }
    }
  }

  let trafficSignalsPlaced = 0;
  for (const n of nodes) {
    const w = nodeMaxWidth[n.id];
    if (w <= 0) continue;
    const rad = w * 0.5 + 0.6;
    batcher.addCylinder(roadMat, n.x, roadY - 0.06, roadY + 0.002, n.z, rad, rad, 16);

    // Cantilevered traffic signal poles at major 4-way urban intersections
    if (showTerrace && settlement.scale !== 'Village' && nodeDegree[n.id] >= 4 && trafficSignalsPlaced < 18) {
      const nearRiver = riverDef.enabled && Math.abs(n.z - sampleRiverCenterZ(riverDef, n.x)) < riverDef.halfWidth + 4.5;
      if (!nearRiver) {
        const off = rad + 0.7;
        addTrafficSignal(batcher, n.x + off * 0.72, n.z + off * 0.72, Math.PI * 0.75);
        addTrafficSignal(batcher, n.x - off * 0.72, n.z - off * 0.72, -Math.PI * 0.25);
        trafficSignalsPlaced++;
      }
    }
  }

  // === 3. RAISED POLYGONAL URBAN BLOCKS, TRAFFIC ISLANDS, PAN-COUPÉ CORNER BUILDINGS, SQUARES & PARKS ===
  let treeSeed = 911 + (settlement.seed % 997);
  let streetLampLights = 6;
  const carPaints: ShopMatKey[] = ['iron', 'steel', 'denim', 'shopfront', 'trim'];
  const accentRng = seeded(settlement.seed ^ 0x39e2a1);

  const cornerOccupied: [number, number, number][] = [];
  const nearAnyParcel = (px: number, pz: number, margin: number): boolean => {
    for (const p of settlement.parcels) {
      const r = Math.hypot(p.width, p.depth) * 0.5 + margin;
      if (Math.hypot(px - p.x, pz - p.z) < r) return true;
    }
    for (const [cx, cz, cr] of cornerOccupied) {
      if (Math.hypot(px - cx, pz - cz) < cr + margin) return true;
    }
    return false;
  };

  for (const blk of blocks) {
    if (blk.kind === 'island') {
      // Always pave the intersection cycle with road asphalt so no bare green triangles appear between roads
      addPolygonCap(batcher, roadMat, blk.outerPoly, roadY - 0.004, settlement.scale === 'Village' ? 2.4 : 4.2);
      if (blk.poly.length >= 3 && blk.area >= 16) {
        // Raised stone traffic island with curb + civic accent
        addPolygonCap(batcher, 'sidewalk', blk.poly, -0.005, 1.5);
        addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.02, 1.5);
        if (blk.area >= 32) {
          addTreePitGrate(batcher, blk.cx, 0.0, blk.cz);
          foliage.addArchitecturalTree(blk.cx, 0.02, blk.cz, 0.95, treeSeed++, foliagePalette);
        } else if (showTerrace) {
          addMorrisColumn(batcher, blk.cx, blk.cz);
        }
      }
      continue;
    }

    if (blk.kind === 'stadium') {
      addPolygonCap(batcher, 'sidewalk', blk.poly, -0.005, 1.8);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.02, 1.5);
      addSportsStadium(batcher, envBatcher, blk, style);
      continue;
    }

    if (blk.kind === 'tennis') {
      addPolygonCap(batcher, 'sidewalk', blk.poly, -0.005, 1.6);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.02, 1.5);
      addTennisCourts(batcher, blk, style);
      for (const [vx, vz] of blk.poly) {
        const tx = blk.cx + (vx - blk.cx) * 0.84;
        const tz = blk.cz + (vz - blk.cz) * 0.84;
        if (accentRng() < 0.55) {
          foliage.addArchitecturalTree(tx, 0.01, tz, 0.88, treeSeed++, foliagePalette);
        }
      }
      continue;
    }

    if (blk.kind === 'park') {
      addPolygonCap(envBatcher, 'grass', blk.poly, -0.01, 6.0);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.02, 1.5);

      // Criss-crossing gravel/stone park walkways connecting edges to central plaza/pond
      const hasPond = blk.area > 340;
      const pondR = hasPond ? Math.min(4.2, Math.sqrt(blk.area) * 0.14) : 0;
      for (let ei = 0; ei < blk.poly.length; ei++) {
        const a = blk.poly[ei];
        const b = blk.poly[(ei + 1) % blk.poly.length];
        const mx = (a[0] + b[0]) * 0.5;
        const mz = (a[1] + b[1]) * 0.5;
        const dx = mx - blk.cx;
        const dz = mz - blk.cz;
        const dLen = Math.hypot(dx, dz);
        if (dLen > 3.5) {
          const rotY = Math.atan2(dx, dz);
          batcher.addRotatedBox('sidewalk', (blk.cx + mx) * 0.5, 0.002, (blk.cz + mz) * 0.5, 1.85, 0.024, dLen * 0.94, 0, rotY, 0, 1.6);
        }
      }

      if (hasPond) {
        // Central stone-rimmed park pond
        batcher.addCylinder('curb', blk.cx, -0.02, 0.20, blk.cz, pondR + 0.45, pondR + 0.35, 18);
        envBatcher.addCylinder('water', blk.cx, 0.02, 0.14, blk.cz, pondR, pondR, 18);
      } else {
        batcher.addCylinder('sidewalk', blk.cx, -0.01, 0.02, blk.cz, 2.8, 2.8, 16);
      }

      // Lush multi-scale tree groves (perimeter + interior clusters avoiding the central pond)
      for (let vi = 0; vi < blk.poly.length; vi++) {
        const a = blk.poly[vi];
        const b = blk.poly[(vi + 1) % blk.poly.length];
        for (const frac of [0.28, 0.55, 0.78]) {
          const tx = blk.cx + (a[0] - blk.cx) * frac + (b[0] - a[0]) * (0.15 + accentRng() * 0.55);
          const tz = blk.cz + (a[1] - blk.cz) * frac + (b[1] - a[1]) * (0.15 + accentRng() * 0.55);
          const dC = Math.hypot(tx - blk.cx, tz - blk.cz);
          if (dC < pondR + 2.4) continue;
          const sc = 0.78 + accentRng() * 0.62;
          foliage.addArchitecturalTree(tx, 0.01, tz, sc, treeSeed++, foliagePalette);
        }
      }
      if (!hasPond) {
        foliage.addArchitecturalTree(blk.cx, 0.01, blk.cz, 1.32, treeSeed++, foliagePalette);
      }
      if (showTerrace) {
        const bDist = hasPond ? pondR + 1.45 : 3.5;
        addParkBench(batcher, blk.cx - bDist, blk.cz, Math.PI * 0.5);
        addParkBench(batcher, blk.cx + bDist, blk.cz, -Math.PI * 0.5);
        addParkBench(batcher, blk.cx, blk.cz - bDist, 0);
        addParkBench(batcher, blk.cx, blk.cz + bDist, Math.PI);
        addVintageStreetlamp(batcher, blk.cx + bDist * 0.85, 0.0, blk.cz + bDist * 0.85, style, dynamicLights, false);
        addVintageStreetlamp(batcher, blk.cx - bDist * 0.85, 0.0, blk.cz - bDist * 0.85, style, dynamicLights, false);
      }
    } else if (blk.kind === 'square') {
      addPolygonCap(batcher, 'sidewalk', blk.poly, -0.005, 1.5);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.02, 1.5);
      const isClearOfLandmarks = (px: number, pz: number, pad: number): boolean =>
        settlement.landmarks.every(
          (lm) => Math.hypot(px - lm.x, pz - lm.z) > Math.max(lm.width, lm.depth) * 0.5 + pad
        );
      const fx = blk.cx;
      const fz = blk.cz + 6.4;
      const fountainClear = blk.hasFountain && blk.area >= 320 && isClearOfLandmarks(fx, fz, 3.6);
      if (fountainClear) {
        addFountain(batcher, envBatcher, fx, fz);
      }
      for (const [vx, vz] of blk.poly) {
        const tx = blk.cx + (vx - blk.cx) * 0.72;
        const tz = blk.cz + (vz - blk.cz) * 0.72;
        if (!isClearOfLandmarks(tx, tz, 2.2)) continue;
        if (fountainClear && Math.hypot(tx - fx, tz - fz) < 3.4) continue;
        if (style === 'style-i') {
          addPalmTree(batcher, foliage, tx, 0.0, tz, 1.0, treeSeed++, true);
        } else {
          addTreePitGrate(batcher, tx, 0.0, tz);
          foliage.addArchitecturalTree(tx, 0.02, tz, 1.0, treeSeed++, foliagePalette);
        }
      }
      if (showTerrace && fountainClear) {
        if (isClearOfLandmarks(fx - 4.4, fz, 1.6)) addParkBench(batcher, fx - 4.4, fz, Math.PI * 0.5);
        if (isClearOfLandmarks(fx + 4.4, fz, 1.6)) addParkBench(batcher, fx + 4.4, fz, -Math.PI * 0.5);
      }
    } else {
      addPolygonCap(batcher, 'sidewalk', blk.poly, -0.005, 1.5);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.015, 1.5);

      // Custom pan-coupé architectural corner buildings that wrap every street corner angle cleanly!
      if (settlement.scale !== 'Village' && (settlement.density ?? 80) >= 55) {
        const rawPoly = blk.rawInsetPoly ?? blk.poly;
        const blkParcels = settlement.parcels.filter((p) => p.blockId === blk.id);
        const avgFloors =
          blkParcels.length > 0
            ? Math.round(blkParcels.reduce((s, p) => s + p.spec.floors, 0) / blkParcels.length)
            : settlement.scale === 'City'
              ? 6
              : 4;

        for (let vi = 0; vi < rawPoly.length; vi++) {
          const prev = rawPoly[(vi - 1 + rawPoly.length) % rawPoly.length];
          const curr = rawPoly[vi];
          const next = rawPoly[(vi + 1) % rawPoly.length];

          const d1x = prev[0] - curr[0];
          const d1z = prev[1] - curr[1];
          const l1 = Math.hypot(d1x, d1z);
          const d2x = next[0] - curr[0];
          const d2z = next[1] - curr[1];
          const l2 = Math.hypot(d2x, d2z);
          if (l1 < 5.5 || l2 < 5.5) continue;

          const u1x = d1x / l1;
          const u1z = d1z / l1;
          const u2x = d2x / l2;
          const u2z = d2z / l2;
          const dot = Math.max(-0.98, Math.min(0.98, u1x * u2x + u1z * u2z));
          const theta = Math.acos(dot);
          if (theta < 0.45 || theta > 2.65) continue;

          const bx = u1x + u2x;
          const bz = u1z + u2z;
          const bLen = Math.hypot(bx, bz);
          if (bLen < 1e-3) continue;
          const setback = 0.95;
          const vShift = Math.min(3.4, setback / Math.max(0.25, Math.sin(theta * 0.5)));
          const vinX = curr[0] + (bx / bLen) * vShift;
          const vinZ = curr[1] + (bz / bLen) * vShift;

          const chamfer = Math.max(1.3, Math.min(2.3, 1.3 / Math.max(0.35, Math.tan(theta * 0.5))));
          const maxW1 = Math.min(7.6, l1 * 0.40);
          const maxW2 = Math.min(7.6, l2 * 0.40);

          let w1 = chamfer + 1.4;
          while (w1 + 0.6 <= maxW1 && !nearAnyParcel(vinX + u1x * (w1 + 0.6), vinZ + u1z * (w1 + 0.6), 0.35)) {
            w1 += 0.6;
          }
          let w2 = chamfer + 1.4;
          while (w2 + 0.6 <= maxW2 && !nearAnyParcel(vinX + u2x * (w2 + 0.6), vinZ + u2z * (w2 + 0.6), 0.35)) {
            w2 += 0.6;
          }

          if (w1 < chamfer + 1.6 || w2 < chamfer + 1.6) continue;

          const ptE: Pt2 = [vinX + u1x * w1, vinZ + u1z * w1];
          const ptA: Pt2 = [vinX + u1x * chamfer, vinZ + u1z * chamfer];
          const ptB: Pt2 = [vinX + u2x * chamfer, vinZ + u2z * chamfer];
          const ptC: Pt2 = [vinX + u2x * w2, vinZ + u2z * w2];
          const ptD: Pt2 = [vinX + u1x * (w1 * 0.72) + u2x * (w2 * 0.72), vinZ + u1z * (w1 * 0.72) + u2z * (w2 * 0.72)];
          const fp: Pt2[] = [ptE, ptA, ptB, ptC, ptD];
          const fpArea = Math.abs(polySignedArea2(fp));
          if (fpArea < 14) continue;

          const fcx = (ptE[0] + ptA[0] + ptB[0] + ptC[0] + ptD[0]) / 5;
          const fcz = (ptE[1] + ptA[1] + ptB[1] + ptC[1] + ptD[1]) / 5;
          if (nearAnyParcel(fcx, fcz, 0.55) || nearAnyParcel(ptD[0], ptD[1], 0.35)) continue;

          const cornerFloors = Math.max(2, Math.min(settlement.scale === 'City' ? 9 : 6, avgFloors + (vi % 3 === 0 ? 1 : 0)));
          addPanCoupeCornerBuilding(batcher, fp, [0, 1, 2], cornerFloors, style, settlement.seed + vi * 71 + blocks.indexOf(blk) * 19, showAwnings);
          cornerOccupied.push([fcx, fcz, Math.sqrt(fpArea) * 0.58]);
        }
      }

      // Fill interior urban block courtyards with lush garden lawns, trees, low walls & mews outbuildings
      if (blk.area > 220) {
        if (!nearAnyParcel(blk.cx, blk.cz, 2.4)) {
          const lawnR = Math.min(5.2, Math.sqrt(blk.area) * 0.17);
          envBatcher.addCylinder('grass', blk.cx, -0.005, 0.018, blk.cz, lawnR, lawnR, 14);
          batcher.addCylinder('curb', blk.cx, -0.005, 0.14, blk.cz, lawnR + 0.18, lawnR + 0.14, 14);
          foliage.addArchitecturalTree(blk.cx, 0.02, blk.cz, 0.95 + accentRng() * 0.40, treeSeed++, foliagePalette);
        }
        // Scatter 2-4 additional courtyard trees & occasional low courtyard outbuilding/garden wall
        for (let vi = 0; vi < blk.poly.length; vi++) {
          const [vx, vz] = blk.poly[vi];
          const px = blk.cx + (vx - blk.cx) * 0.36;
          const pz = blk.cz + (vz - blk.cz) * 0.36;
          if (nearAnyParcel(px, pz, 1.4)) continue;
          const cRoll = accentRng();
          if (cRoll < 0.56) {
            foliage.addArchitecturalTree(px, 0.01, pz, 0.78 + accentRng() * 0.38, treeSeed++, foliagePalette);
          } else if (cRoll < 0.78 && !nearAnyParcel(px, pz, 2.8)) {
            // Low 1-story courtyard annex / mews pavilion
            const yaw = Math.atan2(vx - blk.cx, vz - blk.cz);
            const aw = 3.6 + accentRng() * 1.8;
            const ad = 2.8 + accentRng() * 1.2;
            const ah = 3.0 + accentRng() * 1.4;
            batcher.addRotatedBox('upperWall', px, ah * 0.5, pz, aw, ah, ad, 0, yaw, 0, 2.0);
            batcher.addRotatedBox('roof', px, ah + 0.22, pz, aw + 0.24, 0.44, ad + 0.24, 0, yaw, 0, 1.8);
            batcher.addRotatedBox('upperRoomWarm', px, ah * 0.52, pz, aw + 0.04, 1.0, ad * 0.45, 0, yaw, 0, 1.2);
          } else {
            // Low stone courtyard garden wall
            const yaw = Math.atan2(vx - blk.cx, vz - blk.cz) + Math.PI * 0.5;
            batcher.addRotatedBox('curb', px, 0.55, pz, 3.2, 1.1, 0.28, 0, yaw, 0, 1.4);
          }
        }
      }

      if (showTerrace) {
        // Populate any remaining open sidewalk corner plazas with Morris columns, café tables, or corner plane trees
        const rawCorners = blk.rawInsetPoly ?? blk.poly;
        for (let vi = 0; vi < rawCorners.length; vi++) {
          const [vx, vz] = rawCorners[vi];
          const toCenterX = blk.cx - vx;
          const toCenterZ = blk.cz - vz;
          const dC = Math.hypot(toCenterX, toCenterZ);
          if (dC < 4.5) continue;
          const cx = vx + (toCenterX / dC) * 2.1;
          const cz = vz + (toCenterZ / dC) * 2.1;
          if (!nearAnyParcel(cx, cz, 0.9)) {
            const roll = accentRng();
            if (roll < 0.34) {
              addMorrisColumn(batcher, cx, cz);
            } else if (roll < 0.72) {
              addTreePitGrate(batcher, cx, 0.0, cz);
              foliage.addArchitecturalTree(cx, 0.02, cz, 0.92, treeSeed++, foliagePalette);
            } else {
              addBistroTableSet(batcher, cx, 0.0, cz, accentRng() * Math.PI, style, true);
            }
          }
        }

        // Vintage streetlamps + curbside parked cars along straight block edges
        const edgePoly = blk.rawInsetPoly ?? blk.poly;
        for (let e = 0; e < edgePoly.length; e++) {
          const a = edgePoly[e];
          const b = edgePoly[(e + 1) % edgePoly.length];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (len < 11) continue;
          const tx = (b[0] - a[0]) / len;
          const tz = (b[1] - a[1]) / len;
          const inx = -tz;
          const inz = tx;
          const mx = (a[0] + b[0]) * 0.5;
          const mz = (a[1] + b[1]) * 0.5;

          const lx = mx + inx * 0.55;
          const lz = mz + inz * 0.55;
          const addLight = streetLampLights > 0 && e === 0;
          addVintageStreetlamp(batcher, lx, -0.005, lz, style, dynamicLights, addLight);
          if (addLight) streetLampLights--;

          // Curbside parked car on longer urban edges (outside curb in parking lane)
          if (settlement.scale !== 'Village' && len >= 18 && accentRng() < 0.45) {
            const carX = mx - inx * 1.15;
            const carZ = mz - inz * 1.15;
            const carRot = Math.atan2(tx, tz);
            const paint = carPaints[Math.floor(accentRng() * carPaints.length)];
            addParkedCar(batcher, carX, carZ, carRot, paint);
          }
        }
      }
    }
  }

  // === 4. CONNECTED ARCHED STONE BRIDGES ===
  let bridgeLightsBudget = 2;
  for (const br of settlement.bridges) {
    addConnectedBridge(batcher, envBatcher, br, style, dynamicLights, showTerrace && bridgeLightsBudget > 0);
    if (bridgeLightsBudget > 0) bridgeLightsBudget--;
  }

  // === 5. CIVIC LANDMARKS ===
  let maxY = GROUND_STORY_H;
  for (const lm of settlement.landmarks) {
    addLandmark(batcher, lm, style);
    maxY = Math.max(maxY, lm.height + 4.0);
  }

  // === 6. DENSE PERIMETER BUILDINGS + FAST LOD2 CITY SKYSCRAPERS ===
  let neonLightsRemaining = 4;
  let totalVitrines = 0;
  let totalTables = 0;
  let maxStories = 1;

  // In City scale, prioritize full detailed architecture for the ~165 parcels closest to center; use crisp LOD2 for tall skyscrapers & outer skyline
  const isCity = settlement.scale === 'City';
  const centerX = (bounds.minX + bounds.maxX) * 0.5;
  const centerZ = (bounds.minZ + bounds.maxZ) * 0.5;
  const sortedIndices = settlement.parcels
    .map((p, idx) => ({ idx, d: Math.hypot(p.x - centerX, p.z - centerZ) }))
    .sort((a, b) => a.d - b.d);
  const detailedSet = new Set<number>(
    sortedIndices.slice(0, isCity ? 165 : 340).map((o) => o.idx)
  );

  for (let i = 0; i < settlement.parcels.length; i++) {
    const parcel = settlement.parcels[i];
    const isHero = parcel.id === selectedParcelId;
    const useLod2 = !isHero && ((isCity && !detailedSet.has(i)) || parcel.spec.floors >= 8);

    if (parcel.blockId === 'outer') {
      batcher.addRotatedBox('sidewalk', parcel.x, -0.10, parcel.z, parcel.width + 1.8, 0.16, parcel.depth + 1.8, 0, parcel.rotY, 0, 1.6);
    }

    if (useLod2) {
      addLod2Building(batcher, parcel, style);
      const h = GROUND_STORY_H + Math.max(0, parcel.spec.floors - 1) * UPPER_STORY_H + (parcel.spec.floors >= 11 ? 7 : 2);
      maxY = Math.max(maxY, h);
      maxStories = Math.max(maxStories, parcel.spec.floors);
      continue;
    }

    const localState = createMassingFromBoxes(massingForSpec(parcel.spec));
    const styleMats = materials.getSettlementBuildingSet(style, parcel.spec);
    const secondSpec = parcel.spec.secondBusiness
      ? { ...parcel.spec, business: parcel.spec.secondBusiness }
      : undefined;
    const secondMats = secondSpec ? materials.getSettlementBuildingSet(style, secondSpec) : undefined;

    const wantsNeonLight = Boolean(parcel.spec.neon && parcel.spec.neon !== 'Off' && neonLightsRemaining > 0);
    const built = buildBuildingArchitecture(localState, style, showAwnings, materials, parcel.spec, {
      attachLeft: parcel.attachLeft,
      attachRight: parcel.attachRight,
      neighborLeftHeight: parcel.neighborLeftHeight,
      neighborRightHeight: parcel.neighborRightHeight,
      neighborLeftDepth: parcel.neighborLeftDepth,
      neighborRightDepth: parcel.neighborRightDepth,
      styleMats,
      secondMats,
      allowNeonLight: wantsNeonLight,
      allowInteriorLights: false,
      studioOptions,
      detailLevel: isHero ? 'hero' : 'mid',
    });

    if (wantsNeonLight && built.dynamicLights.some((l) => l.kind === 'neon')) {
      neonLightsRemaining--;
    }

    built.group.name = `settlement_bldg_${parcel.id}`;
    built.group.position.set(parcel.x, 0, parcel.z);
    built.group.rotation.y = parcel.rotY;
    root.add(built.group);

    for (const dl of built.dynamicLights) {
      built.group.add(dl.light);
      dynamicLights.push(dl);
    }

    maxY = Math.max(maxY, built.bounds.maxY);
    totalVitrines += built.stats.vitrines;
    totalTables += built.stats.tables;
    maxStories = Math.max(maxStories, built.stats.stories);
  }

  // === 7. RIVERSIDE PROMENADE & COUNTRYSIDE WOODLAND GROVES ===
  const rng = seeded(settlement.seed ^ 0x82c41f);
  if (riverDef.enabled) {
    for (let tx = bounds.minX - 75; tx <= bounds.maxX + 75; tx += 9) {
      const nearBridge = settlement.bridges.some((b) => Math.abs(tx - (b.x0 + b.x1) * 0.5) < b.width * 1.15);
      if (nearBridge) continue;
      const rz = sampleRiverCenterZ(riverDef, tx);
      if (rng() < 0.86) {
        if (style === 'style-i') {
          addPalmTree(batcher, foliage, tx, -0.02, rz - riverDef.halfWidth - 1.5, 0.90 + rng() * 0.35, treeSeed++, true);
        } else {
          foliage.addArchitecturalTree(tx, -0.02, rz - riverDef.halfWidth - 1.5, 0.90 + rng() * 0.45, treeSeed++, foliagePalette);
        }
      }
      if (rng() < 0.86) {
        if (style === 'style-i') {
          addPalmTree(batcher, foliage, tx + 3.5, -0.02, rz + riverDef.halfWidth + 1.5, 0.90 + rng() * 0.35, treeSeed++, true);
        } else {
          foliage.addArchitecturalTree(tx + 3.5, -0.02, rz + riverDef.halfWidth + 1.5, 0.90 + rng() * 0.45, treeSeed++, foliagePalette);
        }
      }
    }
  }

  // Super Bowl Mega-Stadium (City mode)
  if (settlement.superStadium) {
    addSuperBowlStadium(batcher, envBatcher, settlement.superStadium, style);
  }

  // Cyberpunk Neo-Metro Overhead Monorail Viaduct & High-Altitude Skybridges
  if (style === 'style-i') {
    addCyberpunkSkyways(batcher, settlement);
  }

  // Organic clustered woodland groves ringing the outskirts and foothills
  const ringCount = settlement.scale === 'Village' ? 76 : settlement.scale === 'City' ? 110 : 92;
  const rxBase = (bounds.maxX - bounds.minX) * 0.5 + 14;
  const rzBase = (bounds.maxZ - bounds.minZ) * 0.5 + 14;
  const cxB = (bounds.minX + bounds.maxX) * 0.5;
  const czB = (bounds.minZ + bounds.maxZ) * 0.5;
  const isClearOfSuperStadium = (px: number, pz: number): boolean => {
    const st = settlement.superStadium;
    if (!st) return true;
    const nx = (px - st.x) / (st.rx + 12);
    const nz = (pz - st.z) / (st.rz + 12);
    return nx * nx + nz * nz > 1.0;
  };
  for (let i = 0; i < ringCount; i++) {
    const ang = (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.16;
    const distMul = 0.98 + rng() * 0.95;
    const tx = cxB + Math.cos(ang) * rxBase * distMul;
    const tz = czB + Math.sin(ang) * rzBase * distMul;
    if (riverDef.enabled && Math.abs(tz - sampleRiverCenterZ(riverDef, tx)) < riverDef.halfWidth + 4.5) continue;
    if (!isClearOfSuperStadium(tx, tz)) continue;
    foliage.addArchitecturalTree(tx, -0.22, tz, 1.0 + rng() * 0.72, treeSeed++, foliagePalette);
    // Add a companion tree on 40% of spots to form natural woodland copses
    if (rng() < 0.42) {
      const ox = tx + (rng() - 0.5) * 9.0;
      const oz = tz + (rng() - 0.5) * 9.0;
      if (
        isClearOfSuperStadium(ox, oz) &&
        (!riverDef.enabled || Math.abs(oz - sampleRiverCenterZ(riverDef, ox)) >= riverDef.halfWidth + 4.5)
      ) {
        foliage.addArchitecturalTree(ox, -0.22, oz, 0.80 + rng() * 0.55, treeSeed++, foliagePalette);
      }
    }
  }

  // Build environment & streetscape meshes
  const baseMats = materials.getStyleSet(style);
  const streetMeshGroup = batcher.buildMeshes(baseMats, {
    transparentKeys: ['vitrineGlass', 'upperGlass'],
    nonShadowKeys: ['street', 'sidewalk', 'curb', 'crosswalk', 'warmGlow', 'lampGlobe', 'upperRoomDim', 'upperRoomWarm', 'trim'],
  });
  root.add(streetMeshGroup);

  const envMats: Record<EnvMatKey, THREE.Material> = {
    water: materials.waterMat,
    grass: materials.grassMat,
    hill: materials.hillMat,
    riverbed: materials.riverbedMat,
    quayStone: materials.quayStoneMat,
  };
  const envGroup = envBatcher.buildMeshes(envMats, {
    transparentKeys: ['water'],
    nonShadowKeys: ['water', 'grass', 'hill', 'riverbed'],
  });
  root.add(envGroup);

  const foliageGroup = foliage.buildGroup(materials.barkMat, materials.foliageMat);
  root.add(foliageGroup);

  // === 8. MERGE ALL MESHES BY MATERIAL UUID ===
  root.updateMatrixWorld(true);
  const mergedRoot = new THREE.Group();
  mergedRoot.name = 'settlement_root';

  interface MergeBucket {
    mat: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    renderOrder: number;
    name: string;
    geos: THREE.BufferGeometry[];
  }
  const buckets = new Map<string, MergeBucket>();
  const toDispose: THREE.BufferGeometry[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const mat = mesh.material;
    const g = mesh.geometry;
    const attrKeys = Object.keys(g.attributes).sort().join(',');
    const indexed = g.index ? '1' : '0';
    const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${indexed}|${attrKeys}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        mat,
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow,
        renderOrder: mesh.renderOrder,
        name: mesh.name || 'settlement_batch',
        geos: [],
      };
      buckets.set(key, bucket);
    }
    const cloned = g.clone();
    cloned.applyMatrix4(mesh.matrixWorld);
    bucket.geos.push(cloned);
    toDispose.push(g);
  });

  for (const bucket of buckets.values()) {
    const mergedGeo = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (bucket.geos.length > 1) {
      for (const cg of bucket.geos) cg.dispose();
    }
    if (!mergedGeo) continue;
    const mesh = new THREE.Mesh(mergedGeo, bucket.mat);
    mesh.name = bucket.name;
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.renderOrder = bucket.renderOrder;
    mergedRoot.add(mesh);
  }
  for (const g of toDispose) g.dispose();

  const worldPos = new THREE.Vector3();
  for (const dl of dynamicLights) {
    if (dl.light.parent) {
      dl.light.getWorldPosition(worldPos);
      dl.light.parent.remove(dl.light);
      dl.light.position.copy(worldPos);
    }
    mergedRoot.add(dl.light);
  }

  const sceneBounds = new THREE.Box3(
    new THREE.Vector3(bounds.minX, -1.5, bounds.minZ),
    new THREE.Vector3(bounds.maxX, maxY + 2.0, bounds.maxZ)
  );

  void lighting;
  return {
    group: mergedRoot,
    bounds: sceneBounds,
    dynamicLights,
    stats: {
      stories: maxStories,
      vitrines: totalVitrines,
      tables: totalTables,
    },
  };
}
