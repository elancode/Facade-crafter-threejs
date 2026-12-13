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

function addFountain(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  cx: number,
  cz: number
): void {
  // Octagonal / circular stone basin
  batcher.addCylinder('curb', cx, 0.0, 0.62, cz, 2.35, 2.45, 16);
  batcher.addCylinder('curb', cx, 0.0, 0.18, cz, 2.85, 2.75, 16);
  envBatcher.addCylinder('water', cx, 0.44, 0.56, cz, 2.05, 2.05, 16);
  // Central pedestal & upper bowl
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

function addBridge(
  batcher: MaterialGeometryBatcher<ShopMatKey>,
  envBatcher: MaterialGeometryBatcher<EnvMatKey>,
  br: BridgeDef,
  style: StyleKey,
  dynamicLights: DynamicShopLight[],
  allowLights: boolean
): void {
  const segs = 10;
  const hw = br.width * 0.5;
  const zSpan = br.zEnd - br.zStart;
  const archRise = br.isFootbridge ? 0.85 : 0.62;

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const tm = (t0 + t1) * 0.5;
    const z0 = br.zStart + t0 * zSpan;
    const z1 = br.zStart + t1 * zSpan;
    const y0 = -0.12 + Math.sin(t0 * Math.PI) * archRise;
    const y1 = -0.12 + Math.sin(t1 * Math.PI) * archRise;
    const ym = (y0 + y1) * 0.5;
    const deckMat: ShopMatKey = br.isFootbridge ? 'accentWood' : 'street';

    // Bridge road/foot deck
    batcher.addQuad(
      deckMat,
      [br.x - hw + 0.45, y0 + 0.08, z0],
      [br.x + hw - 0.45, y0 + 0.08, z0],
      [br.x + hw - 0.45, y1 + 0.08, z1],
      [br.x - hw + 0.45, y1 + 0.08, z1],
      2.5,
      2.5
    );
    // Stone arch structural belly
    const thickness = 0.55 + (1 - Math.sin(tm * Math.PI)) * 0.55;
    envBatcher.addBox('quayStone', br.x - hw, ym - thickness, z0, br.x + hw, ym + 0.06, z1, 2.0);

    // Sidewalk strips + stone parapets on left & right edges
    for (const side of [-1, 1]) {
      const px0 = side === -1 ? br.x - hw : br.x + hw - 0.42;
      const px1 = side === -1 ? br.x - hw + 0.42 : br.x + hw;
      envBatcher.addBox('quayStone', px0, ym + 0.06, z0, px1, ym + 0.98, z1, 1.6);
      batcher.addBox('curb', px0 - 0.04, ym + 0.98, z0, px1 + 0.04, ym + 1.10, z1, 1.4);
    }
  }

  // Stone abutments at both ends dipping into riverbed
  for (const ez of [br.zStart + 0.6, br.zEnd - 0.6]) {
    envBatcher.addBox('quayStone', br.x - hw - 0.45, -1.65, ez - 1.1, br.x + hw + 0.45, 0.12, ez + 1.1, 2.0);
  }

  // Vintage bridge lamps at the 4 parapet ends
  if (!br.isFootbridge) {
    let idx = 0;
    for (const ez of [br.zStart + 1.0, br.zEnd - 1.0]) {
      for (const side of [-1, 1]) {
        const lx = br.x + side * (hw - 0.22);
        addVintageStreetlamp(
          batcher,
          lx,
          1.08,
          ez,
          style,
          dynamicLights,
          allowLights && idx === 0
        );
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

  // Raised stone plaza plinth
  batcher.addBeveledBox('curb', cx - hw - 0.9, -0.05, cz - hd - 0.9, cx + hw + 0.9, 0.32, cz + hd + 0.9, 0.04, 1.6);

  if (lm.kind === 'pagoda') {
    const tiers = 3;
    let curY = 0.32;
    for (let t = 0; t < tiers; t++) {
      const shrink = 1 - t * 0.2;
      const tw = hw * shrink;
      const td = hd * shrink;
      const th = (lm.height - 2.5) / tiers;
      batcher.addBox('upperWall', cx - tw * 0.82, curY, cz - td * 0.82, cx + tw * 0.82, curY + th, cz + td * 0.82, 2.2);
      batcher.addBox('shopfront', cx - tw * 0.86, curY + th - 0.3, cz - td * 0.86, cx + tw * 0.86, curY + th, cz + td * 0.86, 1.5);
      batcher.addCurvedRoofTier('roof', cx - tw, cx + tw, cz - td, cz + td, curY + th - 0.05, 1.35, 1.05, 0.55, 1.6);
      curY += th + 0.55;
    }
    batcher.addCylinder('brass', cx, curY + 0.4, curY + 2.6, cz, 0.14, 0.04, 10);
    return;
  }

  if (lm.kind === 'shrine') {
    const baseH = 4.2;
    batcher.addBox('upperWall', cx - hw * 0.82, 0.32, cz - hd * 0.78, cx + hw * 0.82, baseH, cz + hd * 0.78, 2.2);
    // Vermilion / timber front columns
    for (const sx of [-hw * 0.75, -hw * 0.28, hw * 0.28, hw * 0.75]) {
      batcher.addCylinder('flowerRed', cx + sx, 0.32, baseH + 0.1, cz + hd * 0.86, 0.22, 0.20, 12);
    }
    batcher.addCurvedRoofTier('roof', cx - hw, cx + hw, cz - hd, cz + hd, baseH - 0.1, 2.6, 1.3, 0.72, 1.8);
    // Torii-like entrance arch in front
    const tz = cz + hd + 2.4;
    for (const sx of [-1.8, 1.8]) {
      batcher.addCylinder('flowerRed', cx + sx, 0.0, 4.1, tz, 0.18, 0.16, 10);
    }
    batcher.addBox('flowerRed', cx - 2.6, 3.85, tz - 0.18, cx + 2.6, 4.22, tz + 0.18, 1.2);
    batcher.addBox('flowerRed', cx - 2.1, 3.15, tz - 0.12, cx + 2.1, 3.42, tz + 0.12, 1.2);
    return;
  }

  // Bell Tower / Clock Tower (European / American civic focal point)
  const podiumH = 5.4;
  batcher.addBox('upperWall', cx - hw, 0.32, cz - hd, cx + hw, podiumH, cz + hd, 2.4);
  batcher.addBeveledBox('cornice', cx - hw - 0.25, podiumH - 0.1, cz - hd - 0.25, cx + hw + 0.25, podiumH + 0.28, cz + hd + 0.25, 0.04, 1.6);
  // Arched entrance portal
  batcher.addBox('accentWood', cx - 1.25, 0.32, cz + hd - 0.15, cx + 1.25, 3.2, cz + hd + 0.12, 1.2);
  batcher.addBox('trim', cx - 1.55, 0.32, cz + hd - 0.1, cx - 1.25, 3.4, cz + hd + 0.18, 1.2);
  batcher.addBox('trim', cx + 1.25, 0.32, cz + hd - 0.1, cx + 1.55, 3.4, cz + hd + 0.18, 1.2);
  batcher.addBox('trim', cx - 1.55, 3.2, cz + hd - 0.1, cx + 1.55, 3.55, cz + hd + 0.18, 1.2);

  // Slender tower shaft
  const tw = hw * 0.58;
  const td = hd * 0.58;
  const belfryY = lm.height - 3.8;
  batcher.addBox('upperWall', cx - tw, podiumH + 0.28, cz - td, cx + tw, belfryY, cz + td, 2.4);
  batcher.addBeveledBox('cornice', cx - tw - 0.22, belfryY - 0.15, cz - td - 0.22, cx + tw + 0.22, belfryY + 0.22, cz + td + 0.22, 0.04, 1.4);

  // Clock faces (glowing warm/cream circular discs on all 4 sides)
  const clockY = belfryY - 1.65;
  for (const [dx, dz, ry] of [
    [0, td + 0.06, 0],
    [0, -td - 0.06, Math.PI],
    [tw + 0.06, 0, Math.PI * 0.5],
    [-tw - 0.06, 0, -Math.PI * 0.5],
  ] as [number, number, number][]) {
    batcher.addRotatedBox('brass', cx + dx, clockY, cz + dz, 1.65, 1.65, 0.10, 0, ry, 0, 1.0);
    batcher.addRotatedBox('lampGlobe', cx + dx * 1.01, clockY, cz + dz * 1.01, 1.35, 1.35, 0.12, 0, ry, 0, 1.0);
  }

  // Belfry open colonnade
  const roofBaseY = belfryY + 2.6;
  for (const sx of [-tw * 0.85, tw * 0.85]) {
    for (const sz of [-td * 0.85, td * 0.85]) {
      batcher.addBox('trim', cx + sx - 0.24, belfryY + 0.22, cz + sz - 0.24, cx + sx + 0.24, roofBaseY, cz + sz + 0.24, 1.4);
    }
  }
  batcher.addBeveledBox('cornice', cx - tw - 0.28, roofBaseY - 0.1, cz - td - 0.28, cx + tw + 0.28, roofBaseY + 0.25, cz + td + 0.28, 0.04, 1.4);

  // Pyramidal spire roof + brass finial
  const spireTop = roofBaseY + 3.6;
  const r0: [number, number, number] = [cx - tw - 0.2, roofBaseY + 0.25, cz - td - 0.2];
  const r1: [number, number, number] = [cx + tw + 0.2, roofBaseY + 0.25, cz - td - 0.2];
  const r2: [number, number, number] = [cx + tw + 0.2, roofBaseY + 0.25, cz + td + 0.2];
  const r3: [number, number, number] = [cx - tw - 0.2, roofBaseY + 0.25, cz + td + 0.2];
  const apex: [number, number, number] = [cx, spireTop, cz];
  batcher.addTriangleUV('roof', r3, r2, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addTriangleUV('roof', r2, r1, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addTriangleUV('roof', r1, r0, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addTriangleUV('roof', r0, r3, apex, [0, 0], [2, 0], [1, 2]);
  batcher.addCylinder('brass', cx, spireTop - 0.1, spireTop + 1.4, cz, 0.07, 0.02, 8);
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

  const { bounds, riverDef } = settlement;
  const pad = 26;
  const gMinX = bounds.minX - pad;
  const gMaxX = bounds.maxX + pad;
  const gMinZ = bounds.minZ - pad;
  const gMaxZ = bounds.maxZ + pad;

  // === 1. FLAT GROUND TERRAIN + WINDING RIVER + STONE QUAYS ===
  if (riverDef.enabled) {
    const segStep = 3.0;
    const totalW = gMaxX - gMinX;
    const segs = Math.max(16, Math.ceil(totalW / segStep));
    const hw = riverDef.halfWidth;
    const quayW = 2.4;

    for (let i = 0; i < segs; i++) {
      const x0 = gMinX + (i / segs) * totalW;
      const x1 = gMinX + ((i + 1) / segs) * totalW;
      const cz0 = sampleRiverCenterZ(riverDef, x0);
      const cz1 = sampleRiverCenterZ(riverDef, x1);

      const nBank0 = cz0 - hw;
      const nBank1 = cz1 - hw;
      const sBank0 = cz0 + hw;
      const sBank1 = cz1 + hw;

      // North grass ground (from gMinZ to north quay edge)
      envBatcher.addQuad(
        'grass',
        [x0, -0.24, gMinZ],
        [x0, -0.24, nBank0 - quayW],
        [x1, -0.24, nBank1 - quayW],
        [x1, -0.24, gMinZ],
        8,
        8
      );
      // South grass ground (from south quay edge to gMaxZ)
      envBatcher.addQuad(
        'grass',
        [x0, -0.24, sBank0 + quayW],
        [x0, -0.24, gMaxZ],
        [x1, -0.24, gMaxZ],
        [x1, -0.24, sBank1 + quayW],
        8,
        8
      );

      // North & South stone quay promenades
      envBatcher.addQuad(
        'quayStone',
        [x0, -0.02, nBank0 - quayW],
        [x0, -0.02, nBank0],
        [x1, -0.02, nBank1],
        [x1, -0.02, nBank1 - quayW],
        2.5,
        2.5
      );
      envBatcher.addQuad(
        'quayStone',
        [x0, -0.02, sBank0],
        [x0, -0.02, sBank0 + quayW],
        [x1, -0.02, sBank1 + quayW],
        [x1, -0.02, sBank1],
        2.5,
        2.5
      );

      // Vertical stone embankment walls dipping down into riverbed
      envBatcher.addQuad(
        'quayStone',
        [x0, -0.02, nBank0],
        [x0, -1.60, nBank0],
        [x1, -1.60, nBank1],
        [x1, -0.02, nBank1],
        2.0,
        2.0
      );
      envBatcher.addQuad(
        'quayStone',
        [x1, -0.02, sBank1],
        [x1, -1.60, sBank1],
        [x0, -1.60, sBank0],
        [x0, -0.02, sBank0],
        2.0,
        2.0
      );

      // Riverbed & water surface
      envBatcher.addQuad(
        'riverbed',
        [x0, -1.55, nBank0],
        [x0, -1.55, sBank0],
        [x1, -1.55, sBank1],
        [x1, -1.55, nBank1],
        6,
        6
      );
      envBatcher.addQuad(
        'water',
        [x0, -0.52, nBank0],
        [x0, -0.52, sBank0],
        [x1, -0.52, sBank1],
        [x1, -0.52, nBank1],
        6,
        6
      );

      // Riverside quay bollards every few segments (skip bridge openings)
      if (i % 3 === 1 && showTerrace) {
        const xm = (x0 + x1) * 0.5;
        const nearBridge = settlement.bridges.some((b) => Math.abs(xm - b.x) < b.width * 0.65);
        if (!nearBridge) {
          addSidewalkBollard(batcher, xm, -0.02, (nBank0 + nBank1) * 0.5 - 0.35);
          addSidewalkBollard(batcher, xm, -0.02, (sBank0 + sBank1) * 0.5 + 0.35);
        }
      }
    }
  } else {
    envBatcher.addBox('grass', gMinX, -0.35, gMinZ, gMaxX, -0.24, gMaxZ, 8.0);
  }

  // === 2. BRIDGES ===
  let bridgeLightsBudget = 2;
  for (const br of settlement.bridges) {
    addBridge(batcher, envBatcher, br, style, dynamicLights, showTerrace && bridgeLightsBudget > 0);
    if (!br.isFootbridge && bridgeLightsBudget > 0) bridgeLightsBudget--;
  }

  // === 3. ROADS, SIDEWALKS & CURBS ===
  const centerLineMat: ShopMatKey =
    style === 'style-b' || style === 'style-d' || style === 'style-e' || style === 'style-g' ? 'pastryGold' : 'crosswalk';

  for (const rd of settlement.roads) {
    const isHoriz = Math.abs(rd.z1 - rd.z0) < 0.1;
    const hw = rd.roadWidth * 0.5;
    const sw = rd.sidewalkWidth;

    if (isHoriz) {
      const x0 = Math.min(rd.x0, rd.x1);
      const x1 = Math.max(rd.x0, rd.x1);
      const z = rd.z0;
      batcher.addBox('street', x0, -0.24, z - hw, x1, -0.145, z + hw, 4.5);
      // North & South sidewalks + curbs
      batcher.addBox('sidewalk', x0, -0.145, z - hw - sw, x1, -0.004, z - hw, 1.3);
      batcher.addBox('sidewalk', x0, -0.145, z + hw, x1, -0.004, z + hw + sw, 1.3);
      batcher.addBox('curb', x0, -0.15, z - hw - 0.18, x1, 0.012, z - hw, 1.2);
      batcher.addBox('curb', x0, -0.15, z + hw, x1, 0.012, z + hw + 0.18, 1.2);

      // Dashed centerline on boulevards & streets
      if (rd.kind !== 'lane') {
        for (let dx = x0 + 3; dx + 2.2 <= x1 - 3; dx += 5.2) {
          batcher.addBox(centerLineMat, dx, -0.144, z - 0.07, dx + 2.2, -0.135, z + 0.07, 1.0);
        }
      }
    } else {
      // Vertical road: split cleanly around the river if it crosses it!
      const z0 = Math.min(rd.z0, rd.z1);
      const z1 = Math.max(rd.z0, rd.z1);
      const x = rd.x0;
      const spans: [number, number][] = [];
      if (riverDef.enabled) {
        const rz = sampleRiverCenterZ(riverDef, x);
        const rMin = rz - riverDef.halfWidth - 1.8;
        const rMax = rz + riverDef.halfWidth + 1.8;
        if (z0 < rMin) spans.push([z0, Math.min(z1, rMin)]);
        if (z1 > rMax) spans.push([Math.max(z0, rMax), z1]);
      } else {
        spans.push([z0, z1]);
      }

      for (const [sz0, sz1] of spans) {
        if (sz1 - sz0 < 1.0) continue;
        batcher.addBox('street', x - hw, -0.24, sz0, x + hw, -0.145, sz1, 4.5);
        batcher.addBox('sidewalk', x - hw - sw, -0.145, sz0, x - hw, -0.004, sz1, 1.3);
        batcher.addBox('sidewalk', x + hw, -0.145, sz0, x + hw + sw, -0.004, sz1, 1.3);
        batcher.addBox('curb', x - hw - 0.18, -0.15, sz0, x - hw, 0.012, sz1, 1.2);
        batcher.addBox('curb', x + hw, -0.15, sz0, x + hw + 0.18, 0.012, sz1, 1.2);

        if (rd.kind !== 'lane') {
          for (let dz = sz0 + 3; dz + 2.2 <= sz1 - 3; dz += 5.2) {
            batcher.addBox(centerLineMat, x - 0.07, -0.144, dz, x + 0.07, -0.135, dz + 2.2, 1.0);
          }
        }
      }
    }
  }

  // === 4. PLAZAS, VILLAGE GREEN & PARKS ===
  let treeSeed = 911 + (settlement.seed % 997);
  for (const pl of settlement.plazas) {
    const cx = (pl.x0 + pl.x1) * 0.5;
    const cz = (pl.z0 + pl.z1) * 0.5;
    const pw = pl.x1 - pl.x0;
    const pd = pl.z1 - pl.z0;

    if (pl.kind === 'square') {
      batcher.addBox('sidewalk', pl.x0, -0.14, pl.z0, pl.x1, 0.01, pl.z1, 1.4);
      batcher.addBeveledBox('curb', pl.x0 - 0.25, -0.14, pl.z0 - 0.25, pl.x1 + 0.25, 0.04, pl.z0, 0.02, 1.2);
      batcher.addBeveledBox('curb', pl.x0 - 0.25, -0.14, pl.z1, pl.x1 + 0.25, 0.04, pl.z1 + 0.25, 0.02, 1.2);
      batcher.addBeveledBox('curb', pl.x0 - 0.25, -0.14, pl.z0, pl.x0, 0.04, pl.z1, 0.02, 1.2);
      batcher.addBeveledBox('curb', pl.x1, -0.14, pl.z0, pl.x1 + 0.25, 0.04, pl.z1, 0.02, 1.2);
    } else {
      // Green / Park with stone perimeter curb & central paved path
      envBatcher.addBox('grass', pl.x0, -0.14, pl.z0, pl.x1, 0.01, pl.z1, 4.0);
      batcher.addBox('curb', pl.x0 - 0.2, -0.14, pl.z0 - 0.2, pl.x1 + 0.2, 0.06, pl.z0, 1.2);
      batcher.addBox('curb', pl.x0 - 0.2, -0.14, pl.z1, pl.x1 + 0.2, 0.06, pl.z1 + 0.2, 1.2);
      batcher.addBox('sidewalk', cx - 1.4, -0.02, pl.z0, cx + 1.4, 0.02, pl.z1, 1.4);
      batcher.addBox('sidewalk', pl.x0, -0.02, cz - 1.4, pl.x1, 0.02, cz + 1.4, 1.4);
    }

    if (pl.hasFountain) {
      addFountain(batcher, envBatcher, cx, cz);
    }

    // Perimeter trees & benches
    const corners: [number, number][] = [
      [pl.x0 + 2.4, pl.z0 + 2.4],
      [pl.x1 - 2.4, pl.z0 + 2.4],
      [pl.x0 + 2.4, pl.z1 - 2.4],
      [pl.x1 - 2.4, pl.z1 - 2.4],
    ];
    if (pw > 22) {
      corners.push([cx, pl.z0 + 2.2], [cx, pl.z1 - 2.2]);
    }
    for (const [tx, tz] of corners) {
      if (pl.kind === 'square') addTreePitGrate(batcher, tx, 0.01, tz);
      foliage.addArchitecturalTree(tx, 0.04, tz, 1.05, treeSeed++, foliagePalette);
    }

    if (showTerrace && pd >= 12) {
      addParkBench(batcher, cx - 4.8, cz, Math.PI * 0.5);
      addParkBench(batcher, cx + 4.8, cz, -Math.PI * 0.5);
      addParkBench(batcher, cx, cz - 4.8, 0);
      addParkBench(batcher, cx, cz + 4.8, Math.PI);
    }
  }

  // === 5. CIVIC LANDMARKS ===
  let maxY = GROUND_STORY_H;
  for (const lm of settlement.landmarks) {
    addLandmark(batcher, lm);
    maxY = Math.max(maxY, lm.height + 3.5);
  }

  // === 6. SETTLEMENT BUILDINGS (MID-LOD + POOLED MATERIALS) ===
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

  // === 7. SCATTERED RIVERSIDE & COUNTRYSIDE TREES ===
  const rng = seeded(settlement.seed ^ 0x82c41f);
  if (riverDef.enabled) {
    for (let tx = bounds.minX; tx <= bounds.maxX; tx += 15) {
      const nearBridge = settlement.bridges.some((b) => Math.abs(tx - b.x) < b.width * 0.9);
      if (nearBridge) continue;
      const rz = sampleRiverCenterZ(riverDef, tx);
      if (rng() < 0.7) {
        const tz = rz - riverDef.halfWidth - 1.5;
        foliage.addArchitecturalTree(tx, 0.02, tz, 0.9 + rng() * 0.3, treeSeed++, foliagePalette);
      }
      if (rng() < 0.7) {
        const tz = rz + riverDef.halfWidth + 1.5;
        foliage.addArchitecturalTree(tx + 5, 0.02, tz, 0.9 + rng() * 0.3, treeSeed++, foliagePalette);
      }
    }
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

  // === 8. MERGE ALL MESHES BY MATERIAL UUID FOR HIGH-FPS WEBGPU RENDERING ===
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
