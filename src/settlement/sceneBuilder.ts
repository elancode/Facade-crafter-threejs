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
  sampleRiverCenterZ,
} from './types';

type EnvMatKey = 'water' | 'grass' | 'riverbed' | 'quayStone';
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

function addPolygonWalls<K extends string>(
  batcher: MaterialGeometryBatcher<K>,
  mat: K,
  poly: Pt2[],
  yBot: number,
  yTop: number,
  uvScale = 1.5
): void {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    batcher.addQuad(
      mat,
      [a[0], yBot, a[1]],
      [b[0], yBot, b[1]],
      [b[0], yTop, b[1]],
      [a[0], yTop, a[1]],
      uvScale,
      Math.max(0.2, yTop - yBot)
    );
  }
}

function addFountain(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  cx: number,
  cz: number
): void {
  batcher.addCylinder('curb', cx, 0.0, 0.62, cz, 2.35, 2.45, 16);
  batcher.addCylinder('curb', cx, 0.0, 0.18, cz, 2.85, 2.75, 16);
  envBatcher.addCylinder('water', cx, 0.44, 0.56, cz, 2.05, 2.05, 16);
  batcher.addCylinder('cornice', cx, 0.4, 1.85, cz, 0.42, 0.28, 12);
  batcher.addCylinder('curb', cx, 1.55, 1.82, cz, 0.95, 1.05, 14);
  envBatcher.addCylinder('water', cx, 1.72, 1.80, cz, 0.82, 0.82, 14);
  batcher.addCylinder('brass', cx, 1.82, 2.45, cz, 0.14, 0.06, 10);
  batcher.addSphere('brass', cx, 2.52, cz, 0.14, 10, 8);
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

/** Clean low-poly realistic parked sedan/compact car aligned along curb */
function addParkedCar(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  cx: number,
  cz: number,
  rotY: number,
  paintMat: ShopMatKey
): void {
  const y0 = -0.14;
  // Lower chassis body
  batcher.addRotatedBox(paintMat, cx, y0 + 0.52, cz, 1.72, 0.64, 4.15, 0, rotY, 0, 1.5);
  // Greenhouse cabin
  const cX = cx - Math.sin(rotY) * 0.22;
  const cZ = cz - Math.cos(rotY) * 0.22;
  batcher.addRotatedBox(paintMat, cX, y0 + 1.08, cZ, 1.48, 0.52, 2.15, 0, rotY, 0, 1.5);
  batcher.addRotatedBox('upperGlass', cX, y0 + 1.06, cZ, 1.51, 0.36, 1.98, 0, rotY, 0, 1.0);
  // 4 Wheels
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  for (const sx of [-0.82, 0.82]) {
    for (const sz of [-1.25, 1.25]) {
      const wx = cx + sx * cosR + sz * sinR;
      const wz = cz - sx * sinR + sz * cosR;
      batcher.addRotatedBox('iron', wx, y0 + 0.28, wz, 0.24, 0.54, 0.54, 0, rotY, 0, 1.0);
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

/** Fast architectural LOD2 builder for City skyscrapers & outer-ring skyline buildings (~80-150 tris) */
function addLod2Building(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  parcel: SettlementParcel,
  style: StyleKey
): void {
  const { x, z, rotY, width: w, depth: d, spec } = parcel;
  const floors = spec.floors;
  const totalH = GROUND_STORY_H + Math.max(0, floors - 1) * UPPER_STORY_H;
  const isHistoric = style === 'style-a' || style === 'style-h';
  const isTallTower = floors >= 8;

  // Ground podium
  batcher.addRotatedBox('shopfront', x, GROUND_STORY_H * 0.5, z, w, GROUND_STORY_H, d, 0, rotY, 0, 2.0);
  batcher.addRotatedBox('cornice', x, GROUND_STORY_H + 0.14, z, w + 0.28, 0.28, d + 0.28, 0, rotY, 0, 1.8);

  // Main upper shaft
  const shaftBot = GROUND_STORY_H + 0.28;
  const setbackH = isTallTower ? shaftBot + (totalH - shaftBot) * 0.68 : totalH;
  const shaftH = Math.max(1.5, setbackH - shaftBot);
  batcher.addRotatedBox('upperWall', x, shaftBot + shaftH * 0.5, z, w - 0.12, shaftH, d - 0.12, 0, rotY, 0, 2.6);

  // Crisp ribbon window bands on every floor (alternating lit/reflective glass)
  const stepF = floors > 12 ? 2 : 1;
  for (let f = 1; f < floors; f += stepF) {
    const fy = GROUND_STORY_H + (f - 0.5) * UPPER_STORY_H;
    if (fy > setbackH - 0.8) break;
    const winMat: ShopMatKey = (spec.seed + f * 17) % 5 === 0 ? 'upperRoomWarm' : 'upperGlass';
    batcher.addRotatedBox(winMat, x, fy, z, w + 0.02, 1.45, d - 0.8, 0, rotY, 0, 1.6);
    batcher.addRotatedBox(winMat, x, fy, z, w - 0.8, 1.45, d + 0.02, 0, rotY, 0, 1.6);
  }

  // Top cornice
  batcher.addRotatedBox('cornice', x, setbackH + 0.16, z, w + 0.30, 0.32, d + 0.30, 0, rotY, 0, 1.8);

  if (isTallTower) {
    // Stepped skyscraper upper tier + crown + spire
    const upperH = Math.max(3.4, totalH - setbackH);
    const uw = w * 0.74;
    const ud = d * 0.74;
    batcher.addRotatedBox('upperWall', x, setbackH + upperH * 0.5, z, uw, upperH, ud, 0, rotY, 0, 2.6);
    batcher.addRotatedBox('upperGlass', x, setbackH + upperH * 0.5, z, uw + 0.04, upperH * 0.72, ud * 0.78, 0, rotY, 0, 2.0);
    batcher.addRotatedBox('upperGlass', x, setbackH + upperH * 0.5, z, uw * 0.78, upperH * 0.72, ud + 0.04, 0, rotY, 0, 2.0);
    batcher.addRotatedBox('cornice', x, totalH + 0.2, z, uw + 0.3, 0.4, ud + 0.3, 0, rotY, 0, 1.6);
    // Rooftop mechanical penthouse + antenna spire
    batcher.addRotatedBox('steel', x, totalH + 1.4, z, uw * 0.46, 2.0, ud * 0.46, 0, rotY, 0, 1.5);
    if (floors >= 11) {
      batcher.addCylinder('steel', x, totalH + 2.4, totalH + 6.8, z, 0.14, 0.03, 6);
    }
  } else if (isHistoric) {
    // Parisian mansard / Roman terracotta cap
    const roofMat: ShopMatKey = style === 'style-a' ? 'mansardZinc' : 'roof';
    batcher.addRotatedBox(roofMat, x, totalH + 0.95, z, w - 0.55, 1.7, d - 0.55, 0, rotY, 0, 2.0);
  } else {
    // Parapet & rooftop HVAC unit
    batcher.addRotatedBox('roof', x, totalH + 0.35, z, w - 0.2, 0.45, d - 0.2, 0, rotY, 0, 2.2);
    batcher.addRotatedBox('steel', x, totalH + 0.95, z, w * 0.28, 0.9, d * 0.28, 0, rotY, 0, 1.5);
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

/** Arbitrary-angle arched stone bridge seamlessly connecting L-System highway nodes across the river! */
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
  const hw = br.width * 0.5;
  const segs = 12;
  const archRise = 0.72;

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const tm = (t0 + t1) * 0.5;
    const segLen = span / segs + 0.08;
    const cx = br.x0 + dx * tm;
    const cz = br.z0 + dz * tm;
    const y0 = -0.10 + Math.sin(t0 * Math.PI) * archRise;
    const y1 = -0.10 + Math.sin(t1 * Math.PI) * archRise;
    const ym = (y0 + y1) * 0.5;

    // Roadway deck quad
    const p0x = br.x0 + dx * t0;
    const p0z = br.z0 + dz * t0;
    const p1x = br.x0 + dx * t1;
    const p1z = br.z0 + dz * t1;
    const dw = hw - 0.42;
    batcher.addQuad(
      'street',
      [p0x - nx * dw, y0 + 0.06, p0z - nz * dw],
      [p0x + nx * dw, y0 + 0.06, p0z + nz * dw],
      [p1x + nx * dw, y1 + 0.06, p1z + nz * dw],
      [p1x - nx * dw, y1 + 0.06, p1z - nz * dw],
      3.0,
      3.0
    );

    // Stone arch structural belly
    const thickness = 0.52 + (1 - Math.sin(tm * Math.PI)) * 0.65;
    envBatcher.addRotatedBox('quayStone', cx, ym - thickness * 0.5, cz, br.width, thickness, segLen, 0, rotY, 0, 2.0);

    // Left & right stone parapets + coping
    for (const side of [-1, 1]) {
      const px = cx + nx * side * (hw - 0.21);
      const pz = cz + nz * side * (hw - 0.21);
      envBatcher.addRotatedBox('quayStone', px, ym + 0.50, pz, 0.42, 0.92, segLen, 0, rotY, 0, 1.5);
      batcher.addRotatedBox('curb', px, ym + 1.02, pz, 0.52, 0.14, segLen, 0, rotY, 0, 1.4);
    }
  }

  // Mid-river cutwater stone pier
  const mx = (br.x0 + br.x1) * 0.5;
  const mz = (br.z0 + br.z1) * 0.5;
  envBatcher.addRotatedBox('quayStone', mx, -0.95, mz, br.width + 0.7, 1.8, 1.4, 0, rotY, 0, 2.0);

  // Vintage bridge lamps at all 4 ends
  let lIdx = 0;
  for (const frac of [0.08, 0.92]) {
    for (const side of [-1, 1]) {
      const lx = br.x0 + dx * frac + nx * side * (hw - 0.22);
      const lz = br.z0 + dz * frac + nz * side * (hw - 0.22);
      addVintageStreetlamp(batcher, lx, 1.08, lz, style, dynamicLights, allowLights && lIdx === 0);
      lIdx++;
    }
  }
}

function addLandmark(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  lm: LandmarkDef
): void {
  const hw = lm.width * 0.5;
  const hd = lm.depth * 0.5;
  const cx = lm.x;
  const cz = lm.z;

  batcher.addBeveledBox('curb', cx - hw - 1.2, -0.04, cz - hd - 1.2, cx + hw + 1.2, 0.22, cz + hd + 1.2, 0.04, 1.6);
  batcher.addBeveledBox('sidewalk', cx - hw - 0.6, 0.22, cz - hd - 0.6, cx + hw + 0.6, 0.46, cz + hd + 0.6, 0.03, 1.5);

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

  // Bell Tower / Clock Tower
  const podiumH = 5.6;
  batcher.addBox('upperWall', cx - hw, 0.46, cz - hd, cx + hw, podiumH, cz + hd, 2.4);
  batcher.addBeveledBox('cornice', cx - hw - 0.28, podiumH - 0.1, cz - hd - 0.28, cx + hw + 0.28, podiumH + 0.30, cz + hd + 0.28, 0.04, 1.6);
  for (const sx of [-hw, hw]) {
    for (const sz of [-hd, hd]) {
      batcher.addBox('trim', cx + sx - 0.34, 0.46, cz + sz - 0.34, cx + sx + 0.34, podiumH, cz + sz + 0.34, 1.5);
    }
  }
  batcher.addBox('accentWood', cx - 1.3, 0.46, cz + hd - 0.12, cx + 1.3, 3.2, cz + hd + 0.14, 1.2);
  batcher.addBox('upperRoomWarm', cx - 1.1, 3.3, cz + hd - 0.05, cx + 1.1, 4.2, cz + hd + 0.12, 1.0);
  batcher.addBox('trim', cx - 1.65, 0.46, cz + hd - 0.1, cx - 1.3, 4.4, cz + hd + 0.22, 1.2);
  batcher.addBox('trim', cx + 1.3, 0.46, cz + hd - 0.1, cx + 1.65, 4.4, cz + hd + 0.22, 1.2);
  batcher.addBox('trim', cx - 1.65, 4.3, cz + hd - 0.1, cx + 1.65, 4.65, cz + hd + 0.22, 1.2);

  const tw = hw * 0.56;
  const td = hd * 0.56;
  const belfryY = lm.height - 3.8;
  batcher.addBox('upperWall', cx - tw, podiumH + 0.30, cz - td, cx + tw, belfryY, cz + td, 2.4);
  batcher.addBox('upperRoomWarm', cx - 0.65, podiumH + 1.4, cz + td - 0.04, cx + 0.65, belfryY - 3.2, cz + td + 0.08, 1.0);
  batcher.addBox('upperRoomWarm', cx - 0.65, podiumH + 1.4, cz - td - 0.08, cx + 0.65, belfryY - 3.2, cz - td + 0.04, 1.0);
  batcher.addBeveledBox('cornice', cx - tw - 0.24, belfryY - 0.15, cz - td - 0.24, cx + tw + 0.24, belfryY + 0.24, cz + td + 0.24, 0.04, 1.4);

  const clockY = belfryY - 1.65;
  for (const [dx, dz, ry] of [
    [0, td + 0.06, 0],
    [0, -td - 0.06, Math.PI],
    [tw + 0.06, 0, Math.PI * 0.5],
    [-tw - 0.06, 0, -Math.PI * 0.5],
  ] as [number, number, number][]) {
    batcher.addRotatedBox('brass', cx + dx, clockY, cz + dz, 1.7, 1.7, 0.10, 0, ry, 0, 1.0);
    batcher.addRotatedBox('lampGlobe', cx + dx * 1.01, clockY, cz + dz * 1.01, 1.38, 1.38, 0.12, 0, ry, 0, 1.0);
  }

  const roofBaseY = belfryY + 2.65;
  for (const sx of [-tw * 0.85, tw * 0.85]) {
    for (const sz of [-td * 0.85, td * 0.85]) {
      batcher.addBox('trim', cx + sx - 0.24, belfryY + 0.24, cz + sz - 0.24, cx + sx + 0.24, roofBaseY, cz + sz + 0.24, 1.4);
    }
  }
  batcher.addBeveledBox('cornice', cx - tw - 0.30, roofBaseY - 0.1, cz - td - 0.30, cx + tw + 0.30, roofBaseY + 0.26, cz + td + 0.30, 0.04, 1.4);

  const spireTop = roofBaseY + 4.0;
  const r0: [number, number, number] = [cx - tw - 0.2, roofBaseY + 0.26, cz - td - 0.2];
  const r1: [number, number, number] = [cx + tw + 0.2, roofBaseY + 0.26, cz - td - 0.2];
  const r2: [number, number, number] = [cx + tw + 0.2, roofBaseY + 0.26, cz + td + 0.2];
  const r3: [number, number, number] = [cx - tw - 0.2, roofBaseY + 0.26, cz + td + 0.2];
  const apex: [number, number, number] = [cx, spireTop, cz];
  batcher.addTriangleUV('roof', r3, r2, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addTriangleUV('roof', r2, r1, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addTriangleUV('roof', r1, r0, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addTriangleUV('roof', r0, r3, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addCylinder('brass', cx, spireTop - 0.1, spireTop + 1.5, cz, 0.07, 0.02, 8);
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
  } else {
    envBatcher.addBox('grass', -horizonX, -0.35, -horizonZ, horizonX, -0.24, horizonZ, 24.0);
  }

  // === 2. PARISH & MÜLLER L-SYSTEM ROAD GRAPH (HIGHWAYS, STREETS, CROSSWALKS & LANE MARKINGS) ===
  const roadMat: ShopMatKey = settlement.scale === 'Village' ? 'curb' : 'street';
  const roadY = -0.14;
  const centerLineMat: ShopMatKey =
    style === 'style-b' || style === 'style-d' || style === 'style-e' || style === 'style-g' ? 'pastryGold' : 'crosswalk';

  const nodeDegree = new Int32Array(nodes.length);
  const nodeMaxWidth = new Float32Array(nodes.length);
  for (const e of edges) {
    if (e.isBridge) continue;
    nodeDegree[e.a]++;
    nodeDegree[e.b]++;
    if (e.width > nodeMaxWidth[e.a]) nodeMaxWidth[e.a] = e.width;
    if (e.width > nodeMaxWidth[e.b]) nodeMaxWidth[e.b] = e.width;
  }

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
      settlement.scale === 'Village' ? 2.4 : 4.2,
      settlement.scale === 'Village' ? 2.4 : 4.2
    );

    // Dashed centerlines on wide avenues/highways (non-Village)
    if (settlement.scale !== 'Village' && e.tier === 'highway' && len > 14) {
      const startOff = nodeMaxWidth[e.a] * 0.5 + 4.5;
      const endOff = len - (nodeMaxWidth[e.b] * 0.5 + 4.5);
      for (let d = startOff; d + 2.2 < endOff; d += 5.4) {
        const cx = na.x + tx * (d + 1.1);
        const cz = na.z + tz * (d + 1.1);
        batcher.addRotatedBox(centerLineMat, cx, -0.133, cz, 0.14, 0.012, 2.2, 0, rotY, 0, 1.0);
      }
    }

    // Zebra crosswalks at major multi-way junctions
    if (settlement.scale !== 'Village' && len > 14) {
      if (nodeDegree[e.a] >= 3) {
        const cwDist = nodeMaxWidth[e.a] * 0.5 + 2.2;
        addCrosswalk(batcher, na.x + tx * cwDist, na.z + tz * cwDist, e.width, rotY);
      }
      if (nodeDegree[e.b] >= 3) {
        const cwDist = nodeMaxWidth[e.b] * 0.5 + 2.2;
        addCrosswalk(batcher, nb.x - tx * cwDist, nb.z - tz * cwDist, e.width, rotY);
      }
    }
  }

  for (const n of nodes) {
    const w = nodeMaxWidth[n.id];
    if (w <= 0) continue;
    const rad = w * 0.5 + 0.6;
    batcher.addCylinder(roadMat, n.x, roadY - 0.06, roadY + 0.002, n.z, rad, rad, 16);
  }

  // === 3. RAISED POLYGONAL URBAN BLOCKS, CORNER ACCENTS, SQUARES, PARKS & PARKED CARS ===
  let treeSeed = 911 + (settlement.seed % 997);
  let streetLampLights = 6;
  const carPaints: ShopMatKey[] = ['iron', 'steel', 'denim', 'shopfront', 'trim'];
  const accentRng = seeded(settlement.seed ^ 0x39e2a1);

  const nearAnyParcel = (px: number, pz: number, margin: number): boolean => {
    for (const p of settlement.parcels) {
      const r = Math.hypot(p.width, p.depth) * 0.5 + margin;
      if (Math.hypot(px - p.x, pz - p.z) < r) return true;
    }
    return false;
  };

  for (const blk of blocks) {
    if (blk.kind === 'park') {
      addPolygonCap(envBatcher, 'grass', blk.poly, -0.01, 6.0);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.02, 1.5);
      for (const [vx, vz] of blk.poly) {
        const tx = blk.cx + (vx - blk.cx) * 0.62;
        const tz = blk.cz + (vz - blk.cz) * 0.62;
        foliage.addArchitecturalTree(tx, 0.01, tz, 1.05, treeSeed++, foliagePalette);
      }
      foliage.addArchitecturalTree(blk.cx, 0.01, blk.cz, 1.25, treeSeed++, foliagePalette);
      if (showTerrace) {
        addParkBench(batcher, blk.cx - 3.5, blk.cz, Math.PI * 0.5);
        addParkBench(batcher, blk.cx + 3.5, blk.cz, -Math.PI * 0.5);
      }
    } else if (blk.kind === 'square') {
      addPolygonCap(batcher, 'sidewalk', blk.poly, -0.005, 1.5);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.02, 1.5);
      if (blk.hasFountain) {
        addFountain(batcher, envBatcher, blk.cx, blk.cz + 4.0);
      }
      for (const [vx, vz] of blk.poly) {
        const tx = blk.cx + (vx - blk.cx) * 0.72;
        const tz = blk.cz + (vz - blk.cz) * 0.72;
        if (tz < blk.cz - 1.5) continue;
        addTreePitGrate(batcher, tx, 0.0, tz);
        foliage.addArchitecturalTree(tx, 0.02, tz, 1.0, treeSeed++, foliagePalette);
      }
      if (showTerrace) {
        addParkBench(batcher, blk.cx - 4.4, blk.cz + 4.0, Math.PI * 0.5);
        addParkBench(batcher, blk.cx + 4.4, blk.cz + 4.0, -Math.PI * 0.5);
      }
    } else {
      addPolygonCap(batcher, 'sidewalk', blk.poly, -0.005, 1.5);
      addPolygonWalls(batcher, 'curb', blk.poly, -0.145, 0.015, 1.5);

      if (blk.area > 480) {
        foliage.addArchitecturalTree(blk.cx, 0.01, blk.cz, 1.05, treeSeed++, foliagePalette);
      }

      if (showTerrace) {
        // Populate open triangular radial corner tips with Morris columns, café tables, or corner plane trees!
        for (let vi = 0; vi < blk.poly.length; vi++) {
          const [vx, vz] = blk.poly[vi];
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

        // Vintage streetlamps + curbside parked cars along block edges
        for (let e = 0; e < blk.poly.length; e++) {
          const a = blk.poly[e];
          const b = blk.poly[(e + 1) % blk.poly.length];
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
    addLandmark(batcher, lm);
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

  // === 7. RIVERSIDE & COUNTRYSIDE PERIMETER TREES ===
  const rng = seeded(settlement.seed ^ 0x82c41f);
  if (riverDef.enabled) {
    for (let tx = bounds.minX - 60; tx <= bounds.maxX + 60; tx += 12) {
      const nearBridge = settlement.bridges.some((b) => Math.abs(tx - (b.x0 + b.x1) * 0.5) < b.width * 1.1);
      if (nearBridge) continue;
      const rz = sampleRiverCenterZ(riverDef, tx);
      if (rng() < 0.78) {
        foliage.addArchitecturalTree(tx, -0.02, rz - riverDef.halfWidth - 1.5, 0.95 + rng() * 0.35, treeSeed++, foliagePalette);
      }
      if (rng() < 0.78) {
        foliage.addArchitecturalTree(tx + 4, -0.02, rz + riverDef.halfWidth + 1.5, 0.95 + rng() * 0.35, treeSeed++, foliagePalette);
      }
    }
  }

  const ringCount = settlement.scale === 'Village' ? 54 : 72;
  const rxBase = (bounds.maxX - bounds.minX) * 0.5 + 14;
  const rzBase = (bounds.maxZ - bounds.minZ) * 0.5 + 14;
  const cxB = (bounds.minX + bounds.maxX) * 0.5;
  const czB = (bounds.minZ + bounds.maxZ) * 0.5;
  for (let i = 0; i < ringCount; i++) {
    const ang = (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    const distMul = 0.98 + rng() * 0.65;
    const tx = cxB + Math.cos(ang) * rxBase * distMul;
    const tz = czB + Math.sin(ang) * rzBase * distMul;
    if (riverDef.enabled && Math.abs(tz - sampleRiverCenterZ(riverDef, tx)) < riverDef.halfWidth + 4) continue;
    foliage.addArchitecturalTree(tx, -0.22, tz, 1.05 + rng() * 0.55, treeSeed++, foliagePalette);
  }

  // Build environment & streetscape meshes
  const baseMats = materials.getStyleSet(style);
  const streetMeshGroup = batcher.buildMeshes(baseMats, {
    transparentKeys: ['vitrineGlass', 'upperGlass'],
    nonShadowKeys: ['street', 'crosswalk', 'warmGlow', 'lampGlobe'],
  });
  root.add(streetMeshGroup);

  const envMats: Record<EnvMatKey, THREE.Material> = {
    water: materials.waterMat,
    grass: materials.grassMat,
    riverbed: materials.riverbedMat,
    quayStone: materials.quayStoneMat,
  };
  const envGroup = envBatcher.buildMeshes(envMats, {
    transparentKeys: ['water'],
    nonShadowKeys: ['water', 'grass', 'riverbed'],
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
