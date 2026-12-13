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
  ShopfrontBuildResult,
  addSidewalkBollard,
  addTreePitGrate,
  addVintageStreetlamp,
  buildBuildingArchitecture,
} from '../project/generator';
import {
  BridgeDef,
  LandmarkDef,
  SettlementSpec,
  sampleRiverCenterZ,
} from './types';

type EnvMatKey = 'water' | 'grass' | 'riverbed' | 'quayStone';

function distPtToSegSq(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const vx = x1 - x0;
  const vz = z1 - z0;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return (px - x0) ** 2 + (pz - z0) ** 2;
  const t = Math.max(0, Math.min(1, ((px - x0) * vx + (pz - z0) * vz) / lenSq));
  return (px - (x0 + vx * t)) ** 2 + (pz - (z0 + vz * t)) ** 2;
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
  // Timber deck & pilings
  batcher.addBox('accentWood', px - pierW * 0.5, -0.26, zMin, px + pierW * 0.5, -0.16, zMax, 1.4);
  for (const sx of [-pierW * 0.42, pierW * 0.42]) {
    for (const tz of [zMin + 0.3, (zMin + zMax) * 0.5, zMax - 0.3]) {
      batcher.addCylinder('counterWood', px + sx, -1.6, 0.15, tz, 0.09, 0.09, 8);
    }
  }
  // Moored wooden rowboat beside the pier
  const bx = px + pierW * 0.5 + 1.05;
  const bz = bankZ + dirZ * (pierLen * 0.65);
  const yaw = (seed % 5 - 2) * 0.08;
  batcher.addRotatedBox('counterWood', bx, -0.44, bz, 3.2, 0.34, 1.15, 0, yaw, 0, 1.2);
  batcher.addRotatedBox('accentWood', bx, -0.29, bz, 2.7, 0.10, 0.92, 0, yaw, 0, 1.2);
  batcher.addRotatedBox('trim', bx, -0.24, bz, 0.35, 0.08, 0.98, 0, yaw, 0, 1.0);
}

function addBridge(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  br: BridgeDef,
  style: StyleKey,
  dynamicLights: DynamicShopLight[],
  allowLights: boolean
): void {
  const segs = 12;
  const hw = br.width * 0.5;
  const zSpan = br.zEnd - br.zStart;
  const archRise = br.isFootbridge ? 0.92 : 0.72;

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const tm = (t0 + t1) * 0.5;
    const z0 = br.zStart + t0 * zSpan;
    const z1 = br.zStart + t1 * zSpan;
    const y0 = -0.10 + Math.sin(t0 * Math.PI) * archRise;
    const y1 = -0.10 + Math.sin(t1 * Math.PI) * archRise;
    const ym = (y0 + y1) * 0.5;
    const deckMat: ShopMatKey = br.isFootbridge ? 'accentWood' : 'sidewalk';

    batcher.addQuad(
      deckMat,
      [br.x - hw + 0.45, y0 + 0.08, z0],
      [br.x + hw - 0.45, y0 + 0.08, z0],
      [br.x + hw - 0.45, y1 + 0.08, z1],
      [br.x - hw + 0.45, y1 + 0.08, z1],
      2.4,
      2.4
    );

    const thickness = 0.52 + (1 - Math.sin(tm * Math.PI)) * 0.65;
    envBatcher.addBox('quayStone', br.x - hw, ym - thickness, z0, br.x + hw, ym + 0.06, z1, 2.0);

    // Stone parapets + stone coping cap
    for (const side of [-1, 1]) {
      const px0 = side === -1 ? br.x - hw : br.x + hw - 0.42;
      const px1 = side === -1 ? br.x - hw + 0.42 : br.x + hw;
      envBatcher.addBox('quayStone', px0, ym + 0.06, z0, px1, ym + 0.96, z1, 1.6);
      batcher.addBox('curb', px0 - 0.05, ym + 0.96, z0, px1 + 0.05, ym + 1.10, z1, 1.4);
    }
  }

  // Stone abutments + mid-river cutwater piers
  for (const ez of [br.zStart + 0.55, br.zEnd - 0.55]) {
    envBatcher.addBox('quayStone', br.x - hw - 0.45, -1.75, ez - 1.15, br.x + hw + 0.45, 0.14, ez + 1.15, 2.0);
  }
  const midZ = (br.zStart + br.zEnd) * 0.5;
  envBatcher.addBox('quayStone', br.x - hw - 0.35, -1.75, midZ - 0.65, br.x + hw + 0.35, -0.05, midZ + 0.65, 2.0);

  if (!br.isFootbridge) {
    let idx = 0;
    for (const ez of [br.zStart + 1.0, br.zEnd - 1.0]) {
      for (const side of [-1, 1]) {
        const lx = br.x + side * (hw - 0.22);
        addVintageStreetlamp(batcher, lx, 1.08, ez, style, dynamicLights, allowLights && idx === 0);
        idx++;
      }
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

  // Stepped stone courtyard podium
  batcher.addBeveledBox('curb', cx - hw - 1.4, -0.06, cz - hd - 1.4, cx + hw + 1.4, 0.22, cz + hd + 1.4, 0.04, 1.6);
  batcher.addBeveledBox('sidewalk', cx - hw - 0.7, 0.22, cz - hd - 0.7, cx + hw + 0.7, 0.48, cz + hd + 0.7, 0.03, 1.5);

  if (lm.kind === 'pagoda') {
    const tiers = 3;
    let curY = 0.48;
    for (let t = 0; t < tiers; t++) {
      const shrink = 1 - t * 0.19;
      const tw = hw * shrink;
      const td = hd * shrink;
      const th = (lm.height - 2.6) / tiers;
      const wallW = tw * 0.76;
      const wallD = td * 0.76;

      // Core timber/plaster chamber
      batcher.addBox('upperWall', cx - wallW, curY, cz - wallD, cx + wallW, curY + th, cz + wallD, 2.0);
      // Warm glowing lattice window bands on all 4 faces
      const winY0 = curY + th * 0.28;
      const winY1 = curY + th * 0.74;
      batcher.addBox('upperRoomWarm', cx - wallW * 0.55, winY0, cz + wallD - 0.02, cx + wallW * 0.55, winY1, cz + wallD + 0.06, 1.0);
      batcher.addBox('upperRoomWarm', cx - wallW * 0.55, winY0, cz - wallD - 0.06, cx + wallW * 0.55, winY1, cz - wallD + 0.02, 1.0);
      batcher.addBox('upperRoomWarm', cx + wallW - 0.02, winY0, cz - wallD * 0.55, cx + wallW + 0.06, winY1, cz + wallD * 0.55, 1.0);
      batcher.addBox('upperRoomWarm', cx - wallW - 0.06, winY0, cz - wallD * 0.55, cx - wallW + 0.02, winY1, cz + wallD * 0.55, 1.0);

      // Vermilion lacquered perimeter colonnade pillars & dark timber railings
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
      // Balcony balustrade rail
      const rY = curY + 0.78;
      batcher.addBox('flowerRed', cx - colW, rY, cz + colD - 0.06, cx + colW, rY + 0.12, cz + colD + 0.06, 1.0);
      batcher.addBox('flowerRed', cx - colW, rY, cz - colD - 0.06, cx + colW, rY + 0.12, cz - colD + 0.06, 1.0);
      batcher.addBox('flowerRed', cx - colW - 0.06, rY, cz - colD, cx - colW + 0.06, rY + 0.12, cz + colD, 1.0);
      batcher.addBox('flowerRed', cx + colW - 0.06, rY, cz - colD, cx + colW + 0.06, rY + 0.12, cz + colD, 1.0);

      // Dark timber eaves fascia + sweeping curved pagoda roof
      batcher.addBox('shopfront', cx - colW, curY + th - 0.25, cz - colD, cx + colW, curY + th + 0.05, cz + colD, 1.5);
      batcher.addCurvedRoofTier('roof', cx - tw, cx + tw, cz - td, cz + td, curY + th - 0.04, 1.4, 1.15, 0.62, 1.6);

      // Hanging corner lanterns on the ground tier
      if (t === 0) {
        for (const sx of [-colW * 0.85, colW * 0.85]) {
          batcher.addSphere('lampGlobe', cx + sx, curY + th - 0.55, cz + colD + 0.22, 0.24, 10, 8);
        }
      }
      curY += th + 0.52;
    }
    // Ornate golden finial spire
    batcher.addCylinder('brass', cx, curY + 0.4, curY + 3.0, cz, 0.16, 0.04, 10);
    batcher.addSphere('brass', cx, curY + 1.5, cz, 0.28, 10, 8);
    batcher.addSphere('brass', cx, curY + 2.2, cz, 0.20, 10, 8);
    return;
  }

  if (lm.kind === 'shrine') {
    const baseH = 4.4;
    batcher.addBox('upperWall', cx - hw * 0.80, 0.48, cz - hd * 0.76, cx + hw * 0.80, baseH, cz + hd * 0.76, 2.2);
    batcher.addBox('upperRoomWarm', cx - hw * 0.45, 1.1, cz + hd * 0.75, cx + hw * 0.45, 3.2, cz + hd * 0.80, 1.2);
    for (const sx of [-hw * 0.78, -hw * 0.28, hw * 0.28, hw * 0.78]) {
      batcher.addCylinder('flowerRed', cx + sx, 0.48, baseH + 0.1, cz + hd * 0.88, 0.22, 0.20, 12);
    }
    batcher.addCurvedRoofTier('roof', cx - hw, cx + hw, cz - hd, cz + hd, baseH - 0.08, 2.7, 1.35, 0.75, 1.8);
    const tz = cz + hd + 2.6;
    for (const sx of [-1.9, 1.9]) {
      batcher.addCylinder('flowerRed', cx + sx, 0.0, 4.3, tz, 0.19, 0.17, 10);
    }
    batcher.addBox('flowerRed', cx - 2.8, 4.0, tz - 0.20, cx + 2.8, 4.4, tz + 0.20, 1.2);
    batcher.addBox('flowerRed', cx - 2.2, 3.25, tz - 0.13, cx + 2.2, 3.55, tz + 0.13, 1.2);
    return;
  }

  // Bell Tower / Clock Tower (Paris, Rome, SoHo, Midtown, California, Mumbai)
  const podiumH = 5.6;
  batcher.addBox('upperWall', cx - hw, 0.48, cz - hd, cx + hw, podiumH, cz + hd, 2.4);
  batcher.addBeveledBox('cornice', cx - hw - 0.28, podiumH - 0.1, cz - hd - 0.28, cx + hw + 0.28, podiumH + 0.30, cz + hd + 0.28, 0.04, 1.6);
  // Corner stone pilasters
  for (const sx of [-hw, hw]) {
    for (const sz of [-hd, hd]) {
      batcher.addBox('trim', cx + sx - 0.34, 0.48, cz + sz - 0.34, cx + sx + 0.34, podiumH, cz + sz + 0.34, 1.5);
    }
  }
  // Portal & glowing transom
  batcher.addBox('accentWood', cx - 1.3, 0.48, cz + hd - 0.12, cx + 1.3, 3.2, cz + hd + 0.14, 1.2);
  batcher.addBox('upperRoomWarm', cx - 1.1, 3.3, cz + hd - 0.05, cx + 1.1, 4.2, cz + hd + 0.12, 1.0);
  batcher.addBox('trim', cx - 1.65, 0.48, cz + hd - 0.1, cx - 1.3, 4.4, cz + hd + 0.22, 1.2);
  batcher.addBox('trim', cx + 1.3, 0.48, cz + hd - 0.1, cx + 1.65, 4.4, cz + hd + 0.22, 1.2);
  batcher.addBox('trim', cx - 1.65, 4.3, cz + hd - 0.1, cx + 1.65, 4.65, cz + hd + 0.22, 1.2);

  // Slender tower shaft with tall windows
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

// Compute smooth mitered left/right vertex normals along a polyline
function computePolylineNormals(pts: [number, number][]): [number, number][] {
  const n = pts.length;
  const norms: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    let tx = 0;
    let tz = 0;
    if (i > 0) {
      const dx = pts[i][0] - pts[i - 1][0];
      const dz = pts[i][1] - pts[i - 1][1];
      const l = Math.hypot(dx, dz) || 1;
      tx += dx / l;
      tz += dz / l;
    }
    if (i < n - 1) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dz = pts[i + 1][1] - pts[i][1];
      const l = Math.hypot(dx, dz) || 1;
      tx += dx / l;
      tz += dz / l;
    }
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    norms.push([-tz, tx]);
  }
  return norms;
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

  const { bounds, riverDef, roads, junctions } = settlement;

  // === 1. 600m HORIZON COUNTRYSIDE GROUND SKIRT + WINDING RIVER + STONE QUAYS ===
  const horizonX = 300;
  const horizonZ = 300;

  if (riverDef.enabled) {
    const segs = 110;
    const totalW = horizonX * 2;
    const hw = riverDef.halfWidth;
    const quayW = 2.6;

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

      const inTown = xm >= bounds.minX - 16 && xm <= bounds.maxX + 16;
      const qW = inTown ? quayW : 0.6;

      // North & South countryside meadow ground all the way to horizon
      envBatcher.addQuad(
        'grass',
        [x0, -0.24, -horizonZ],
        [x0, -0.24, nBank0 - qW],
        [x1, -0.24, nBank1 - qW],
        [x1, -0.24, -horizonZ],
        24,
        24
      );
      envBatcher.addQuad(
        'grass',
        [x0, -0.24, sBank0 + qW],
        [x0, -0.24, horizonZ],
        [x1, -0.24, horizonZ],
        [x1, -0.24, sBank1 + qW],
        24,
        24
      );

      // Stone quay promenades & vertical stone embankment walls
      envBatcher.addQuad(
        'quayStone',
        [x0, -0.04, nBank0 - qW],
        [x0, -0.04, nBank0],
        [x1, -0.04, nBank1],
        [x1, -0.04, nBank1 - qW],
        2.6,
        2.6
      );
      envBatcher.addQuad(
        'quayStone',
        [x0, -0.04, sBank0],
        [x0, -0.04, sBank0 + qW],
        [x1, -0.04, sBank1 + qW],
        [x1, -0.04, sBank1],
        2.6,
        2.6
      );
      envBatcher.addQuad(
        'quayStone',
        [x0, -0.04, nBank0],
        [x0, -1.65, nBank0],
        [x1, -1.65, nBank1],
        [x1, -0.04, nBank1],
        2.2,
        2.2
      );
      envBatcher.addQuad(
        'quayStone',
        [x1, -0.04, sBank1],
        [x1, -1.65, sBank1],
        [x0, -1.65, sBank0],
        [x0, -0.04, sBank0],
        2.2,
        2.2
      );

      // Riverbed & rippled water surface
      envBatcher.addQuad(
        'riverbed',
        [x0, -1.58, nBank0],
        [x0, -1.58, sBank0],
        [x1, -1.58, sBank1],
        [x1, -1.58, nBank1],
        8,
        8
      );
      envBatcher.addQuad(
        'water',
        [x0, -0.50, nBank0],
        [x0, -0.50, sBank0],
        [x1, -0.50, sBank1],
        [x1, -0.50, nBank1],
        7,
        7
      );

      if (inTown && i % 2 === 0 && showTerrace) {
        const nearBridge = settlement.bridges.some((b) => Math.abs(xm - b.x) < b.width * 0.72);
        if (!nearBridge) {
          addSidewalkBollard(batcher, xm, -0.04, (nBank0 + nBank1) * 0.5 - 0.36);
          addSidewalkBollard(batcher, xm, -0.04, (sBank0 + sBank1) * 0.5 + 0.36);
        }
      }
    }

    // Wooden riverside piers & moored rowboats
    const pierXs = settlement.scale === 'Village' ? [-20, 22] : [-12, 50, -48];
    pierXs.forEach((px, idx) => {
      const nearBridge = settlement.bridges.some((b) => Math.abs(px - b.x) < b.width * 0.9);
      if (!nearBridge) {
        const rz = sampleRiverCenterZ(riverDef, px);
        const side: 1 | -1 = idx % 2 === 0 ? 1 : -1;
        addWoodenPierAndBoat(
          batcher,
          px,
          side === 1 ? rz - riverDef.halfWidth : rz + riverDef.halfWidth,
          side,
          settlement.seed + idx * 31
        );
      }
    });
  } else {
    envBatcher.addBox('grass', -horizonX, -0.35, -horizonZ, horizonX, -0.24, horizonZ, 24.0);
  }

  // === 2. ARCHED STONE BRIDGES ===
  let bridgeLightsBudget = 2;
  for (const br of settlement.bridges) {
    addBridge(batcher, envBatcher, br, style, dynamicLights, showTerrace && bridgeLightsBudget > 0);
    if (!br.isFootbridge && bridgeLightsBudget > 0) bridgeLightsBudget--;
  }

  // === 3. CURVED POLYLINE ROADS, CLEAN TRIMMED SIDEWALKS & ROUNDED JUNCTIONS ===
  const isPointInAnyOtherRoadAsphalt = (px: number, pz: number, selfId: string): boolean => {
    for (const other of roads) {
      if (other.id === selfId) continue;
      const clearSq = (other.roadWidth * 0.5 + 0.25) ** 2;
      for (let s = 0; s < other.pts.length - 1; s++) {
        if (distPtToSegSq(px, pz, other.pts[s][0], other.pts[s][1], other.pts[s + 1][0], other.pts[s + 1][1]) < clearSq) {
          return true;
        }
      }
    }
    return false;
  };

  const isPointInAnyJunction = (px: number, pz: number, extraPad = 0.2): boolean => {
    for (const j of junctions) {
      if (Math.hypot(px - j.x, pz - j.z) < j.radius + extraPad) return true;
    }
    return false;
  };

  const isOverRiver = (px: number, pz: number): boolean => {
    if (!riverDef.enabled) return false;
    const rz = sampleRiverCenterZ(riverDef, px);
    return Math.abs(pz - rz) < riverDef.halfWidth + 1.4;
  };

  let streetLampLights = 6;

  for (const rd of roads) {
    const pts = rd.pts;
    const norms = computePolylineNormals(pts);
    const hw = rd.roadWidth * 0.5;
    const sw = rd.sidewalkWidth;
    const isAlley = rd.kind === 'alley';
    const roadMat: ShopMatKey = rd.cobblestone ? 'sidewalk' : 'street';
    const roadY = rd.cobblestone ? -0.10 : -0.145;
    const swY = isAlley ? -0.095 : -0.012;

    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      if (isOverRiver(mx, mz)) continue;

      const [nx0, nz0] = norms[i];
      const [nx1, nz1] = norms[i + 1];

      // Roadway quad
      batcher.addQuad(
        roadMat,
        [x0 - nx0 * hw, roadY, z0 - nz0 * hw],
        [x0 + nx0 * hw, roadY, z0 + nz0 * hw],
        [x1 + nx1 * hw, roadY, z1 + nz1 * hw],
        [x1 - nx1 * hw, roadY, z1 - nz1 * hw],
        rd.cobblestone ? 1.8 : 4.2,
        rd.cobblestone ? 1.8 : 4.2
      );

      // Left & Right Sidewalks + Curbs — STRICTLY TRIMMED around junctions & other road asphalt!
      if (!isAlley && sw > 0.4) {
        for (const side of [-1, 1] as const) {
          const smx = mx + ((nx0 + nx1) * 0.5) * side * (hw + sw * 0.5);
          const smz = mz + ((nz0 + nz1) * 0.5) * side * (hw + sw * 0.5);
          if (isPointInAnyJunction(smx, smz, 0.35) || isPointInAnyOtherRoadAsphalt(smx, smz, rd.id)) {
            continue;
          }
          const in0x = x0 + nx0 * side * hw;
          const in0z = z0 + nz0 * side * hw;
          const out0x = x0 + nx0 * side * (hw + sw);
          const out0z = z0 + nz0 * side * (hw + sw);
          const in1x = x1 + nx1 * side * hw;
          const in1z = z1 + nz1 * side * hw;
          const out1x = x1 + nx1 * side * (hw + sw);
          const out1z = z1 + nz1 * side * (hw + sw);

          if (side === 1) {
            batcher.addQuad('sidewalk', [in0x, swY, in0z], [out0x, swY, out0z], [out1x, swY, out1z], [in1x, swY, in1z], 1.4, 1.4);
          } else {
            batcher.addQuad('sidewalk', [out0x, swY, out0z], [in0x, swY, in0z], [in1x, swY, in1z], [out1x, swY, out1z], 1.4, 1.4);
          }
          // Vertical curb riser face
          batcher.addQuad(
            'curb',
            [in0x, roadY, in0z],
            [in1x, roadY, in1z],
            [in1x, swY + 0.015, in1z],
            [in0x, swY + 0.015, in0z],
            1.4,
            0.3
          );

          // Curved boulevard streetlamps spaced organically along sidewalks
          if (showTerrace && rd.kind !== 'riverside' && i % 3 === 1 && side === (i % 2 === 0 ? 1 : -1)) {
            const lx = (in0x + in1x) * 0.5 + ((nx0 + nx1) * 0.5) * side * 0.42;
            const lz = (in0z + in1z) * 0.5 + ((nz0 + nz1) * 0.5) * side * 0.42;
            if (!isPointInAnyJunction(lx, lz, 1.8) && !isOverRiver(lx, lz)) {
              const addLight = streetLampLights > 0 && i % 6 === 1;
              addVintageStreetlamp(batcher, lx, swY, lz, style, dynamicLights, addLight);
              if (addLight) streetLampLights--;
            }
          }
        }
      }
    }
  }

  // Stamp clean rounded junction paving discs so angled intersections join seamlessly with ZERO cracks
  for (const j of junctions) {
    if (isOverRiver(j.x, j.z)) continue;
    const jMat: ShopMatKey = j.cobblestone ? 'sidewalk' : 'street';
    const jY = j.cobblestone ? -0.098 : -0.143;
    batcher.addCylinder(jMat, j.x, jY - 0.06, jY, j.z, j.radius, j.radius, 18);
  }

  // === 4. PLAZAS, VILLAGE GREEN & PARKS (ROTATED TO MATCH CURVED TOWN) ===
  let treeSeed = 911 + (settlement.seed % 997);
  for (const pl of settlement.plazas) {
    const cosR = Math.cos(pl.rotY);
    const sinR = Math.sin(pl.rotY);
    const toW = (lx: number, lz: number): [number, number] => [
      pl.cx + lx * cosR + lz * sinR,
      pl.cz - lx * sinR + lz * cosR,
    ];

    if (pl.kind === 'square') {
      batcher.addRotatedBox('sidewalk', pl.cx, -0.05, pl.cz, pl.width, 0.14, pl.depth, 0, pl.rotY, 0, 1.5);
      batcher.addRotatedBox('curb', pl.cx, -0.03, pl.cz, pl.width + 0.45, 0.12, pl.depth + 0.45, 0, pl.rotY, 0, 1.4);
    } else {
      envBatcher.addRotatedBox('grass', pl.cx, -0.06, pl.cz, pl.width, 0.14, pl.depth, 0, pl.rotY, 0, 4.0);
      batcher.addRotatedBox('sidewalk', pl.cx, 0.015, pl.cz, 2.4, 0.03, pl.depth, 0, pl.rotY, 0, 1.4);
      batcher.addRotatedBox('sidewalk', pl.cx, 0.015, pl.cz, pl.width, 0.03, 2.4, 0, pl.rotY, 0, 1.4);
    }

    if (pl.hasFountain) {
      addFountain(batcher, envBatcher, pl.cx, pl.cz);
    }

    const hw = pl.width * 0.5 - 2.2;
    const hd = pl.depth * 0.5 - 2.2;
    const treeOffsets: [number, number][] = [
      [-hw, -hd],
      [hw, -hd],
      [-hw, hd],
      [hw, hd],
    ];
    if (pl.width > 20) treeOffsets.push([0, -hd], [0, hd]);
    for (const [lx, lz] of treeOffsets) {
      const [tx, tz] = toW(lx, lz);
      if (pl.kind === 'square') addTreePitGrate(batcher, tx, 0.02, tz);
      foliage.addArchitecturalTree(tx, 0.04, tz, 1.05, treeSeed++, foliagePalette);
    }

    if (showTerrace && pl.depth >= 11) {
      for (const [lx, lz, rot] of [
        [-4.8, 0, Math.PI * 0.5 + pl.rotY],
        [4.8, 0, -Math.PI * 0.5 + pl.rotY],
        [0, -4.6, pl.rotY],
        [0, 4.6, Math.PI + pl.rotY],
      ] as [number, number, number][]) {
        const [bx, bz] = toW(lx, lz);
        addParkBench(batcher, bx, bz, rot);
      }
    }
  }

  // === 5. CIVIC LANDMARKS ===
  let maxY = GROUND_STORY_H;
  for (const lm of settlement.landmarks) {
    addLandmark(batcher, lm);
    maxY = Math.max(maxY, lm.height + 4.0);
  }

  // === 6. SETTLEMENT BUILDINGS + PAVED COURTYARD / LOT PADS ===
  let neonLightsRemaining = 4;
  let totalVitrines = 0;
  let totalTables = 0;
  let maxStories = 1;

  for (let i = 0; i < settlement.parcels.length; i++) {
    const parcel = settlement.parcels[i];
    const isHero = parcel.id === selectedParcelId;
    const localState = createMassingFromBoxes(massingForSpec(parcel.spec));
    const styleMats = materials.getSettlementBuildingSet(style, parcel.spec);
    const secondSpec = parcel.spec.secondBusiness
      ? { ...parcel.spec, business: parcel.spec.secondBusiness }
      : undefined;
    const secondMats = secondSpec ? materials.getSettlementBuildingSet(style, secondSpec) : undefined;

    // Paved urban courtyard/lot pad beneath and slightly around each parcel so urban blocks feel cohesive
    const padExtra = parcel.zone === 'residential' ? 1.8 : 2.8;
    batcher.addRotatedBox(
      'sidewalk',
      parcel.x,
      -0.09,
      parcel.z,
      parcel.width + padExtra,
      0.16,
      parcel.depth + padExtra,
      0,
      parcel.rotY,
      0,
      1.6
    );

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

  // === 7. LUSH RIVERSIDE TREES & COUNTRYSIDE PERIMETER GROVES ===
  const rng = seeded(settlement.seed ^ 0x82c41f);
  if (riverDef.enabled) {
    for (let tx = bounds.minX - 60; tx <= bounds.maxX + 60; tx += 11) {
      const nearBridge = settlement.bridges.some((b) => Math.abs(tx - b.x) < b.width * 0.95);
      if (nearBridge) continue;
      const rz = sampleRiverCenterZ(riverDef, tx);
      if (rng() < 0.78) {
        const tz = rz - riverDef.halfWidth - 1.6 - rng() * 1.4;
        foliage.addArchitecturalTree(tx, -0.02, tz, 0.95 + rng() * 0.42, treeSeed++, foliagePalette);
      }
      if (rng() < 0.78) {
        const tz = rz + riverDef.halfWidth + 1.6 + rng() * 1.4;
        foliage.addArchitecturalTree(tx + 4, -0.02, tz, 0.95 + rng() * 0.42, treeSeed++, foliagePalette);
      }
    }
  }

  // Natural tree belt framing the outskirts of the village/town so it dissolves into countryside
  const ringCount = settlement.scale === 'Village' ? 58 : 76;
  const rxBase = (bounds.maxX - bounds.minX) * 0.5 + 14;
  const rzBase = (bounds.maxZ - bounds.minZ) * 0.5 + 14;
  for (let i = 0; i < ringCount; i++) {
    const ang = (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    const distMul = 0.95 + rng() * 0.65;
    const tx = Math.cos(ang) * rxBase * distMul;
    const tz = Math.sin(ang) * rzBase * distMul;
    if (isOverRiver(tx, tz)) continue;
    // Skip if right on top of a road exit
    const onRoad = roads.some((rd) =>
      rd.pts.some((_, s) =>
        s < rd.pts.length - 1 &&
        distPtToSegSq(tx, tz, rd.pts[s][0], rd.pts[s][1], rd.pts[s + 1][0], rd.pts[s + 1][1]) < (rd.roadWidth + 4) ** 2
      )
    );
    if (onRoad) continue;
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
