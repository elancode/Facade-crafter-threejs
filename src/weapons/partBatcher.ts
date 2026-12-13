import * as THREE from 'three/webgpu';
import { MaterialGeometryBatcher } from '../building/geometryBatcher';
import { WeaponMatKey } from './materials';
import { WeaponLODLevel } from './types';

export function lodSegs(lod: WeaponLODLevel, high: number, mid: number, low: number): number {
  return lod === 0 ? high : lod === 1 ? mid : low;
}

export function seededPrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Weapon-focused geometry builder extending MaterialGeometryBatcher with
 * X-axis barrels, Z-axis pins/bolts, beveled housings, Picatinny rails,
 * hollow rings/tubes, and swept 2D extrusions.
 */
export class WeaponPartBatcher extends MaterialGeometryBatcher<WeaponMatKey> {
  public readonly lod: WeaponLODLevel;

  constructor(lod: WeaponLODLevel) {
    super();
    this.lod = lod;
  }

  /** Cylinder aligned along +X (barrels, suppressors, buffer tubes, scopes, cylinders) */
  public addCylinderX(
    mat: WeaponMatKey,
    x0: number,
    x1: number,
    cy: number,
    cz: number,
    rBack: number,
    rFront = rBack,
    segs?: number
  ): void {
    const len = Math.abs(x1 - x0);
    if (len < 1e-4) return;
    const s = segs ?? lodSegs(this.lod, 24, 14, 8);
    const geo = new THREE.CylinderGeometry(rFront, rBack, len, s);
    geo.rotateZ(-Math.PI / 2);
    const m = new THREE.Matrix4().makeTranslation((x0 + x1) * 0.5, cy, cz);
    this.addGeometry(mat, geo, m, 0.25);
    geo.dispose();
  }

  /** Cylinder aligned along +Z (pins, cross-bolts, rivets, trigger pivot, optic dials) */
  public addCylinderZ(
    mat: WeaponMatKey,
    cx: number,
    cy: number,
    z0: number,
    z1: number,
    r0: number,
    r1 = r0,
    segs?: number
  ): void {
    const len = Math.abs(z1 - z0);
    if (len < 1e-4) return;
    const s = segs ?? lodSegs(this.lod, 16, 10, 6);
    const geo = new THREE.CylinderGeometry(r1, r0, len, s);
    geo.rotateX(Math.PI / 2);
    const m = new THREE.Matrix4().makeTranslation(cx, cy, (z0 + z1) * 0.5);
    this.addGeometry(mat, geo, m, 0.25);
    geo.dispose();
  }

  /** Hollow cylinder/sleeve along +X (muzzle bore, scope hood, barrel shroud, handguard tube) */
  public addHollowTubeX(
    mat: WeaponMatKey,
    x0: number,
    x1: number,
    cy: number,
    cz: number,
    rOuter: number,
    rInner: number,
    segs?: number
  ): void {
    const len = Math.abs(x1 - x0);
    if (len < 1e-4 || rOuter <= rInner) return;
    const s = segs ?? lodSegs(this.lod, 24, 14, 8);
    const shape = new THREE.Shape();
    shape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, rInner, 0, Math.PI * 2, true);
    shape.holes.push(hole);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: len,
      bevelEnabled: false,
      curveSegments: Math.max(6, Math.round(s / 2)),
    });
    geo.rotateY(Math.PI / 2);
    const m = new THREE.Matrix4().makeTranslation(Math.min(x0, x1), cy, cz);
    this.addGeometry(mat, geo, m, 0.25);
    geo.dispose();
  }

  /** Extrude a 2D XY profile centered in Z (receivers, pistol grips, stocks, curved mags, axe heads) */
  public addExtrudedXY(
    mat: WeaponMatKey,
    points: [number, number][],
    thicknessZ: number,
    cz = 0,
    bevel = 0.002
  ): void {
    if (points.length < 3 || thicknessZ < 1e-4) return;
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      shape.lineTo(points[i][0], points[i][1]);
    }
    shape.closePath();

    const useBevel = this.lod === 0 && bevel > 0.0004;
    const b = useBevel ? Math.min(bevel, thicknessZ * 0.28) : 0;
    const depth = Math.max(0.001, thicknessZ - b * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: useBevel,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: 2,
    });
    const m = new THREE.Matrix4().makeTranslation(0, 0, cz - depth * 0.5);
    this.addGeometry(mat, geo, m, 0.25);
    geo.dispose();
  }

  /** Crisp beveled box for machined weapon blocks (LOD-aware) */
  public addMachinedBox(
    mat: WeaponMatKey,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    bevel = 0.0025
  ): void {
    if (this.lod === 2 || bevel <= 0.0005) {
      this.addBox(mat, x0, y0, z0, x1, y1, z1, 0.25);
    } else {
      this.addBeveledBox(mat, x0, y0, z0, x1, y1, z1, bevel, 0.25);
    }
  }

  /** Standard MIL-STD-1913 Picatinny rail along +X */
  public addPicatinnyRail(
    mat: WeaponMatKey,
    x0: number,
    x1: number,
    yBase: number,
    face: 'top' | 'bottom' | 'left' | 'right' = 'top',
    offset = 0
  ): void {
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const len = maxX - minX;
    if (len < 0.015) return;

    const railW = 0.021; // 21mm Picatinny width
    const railH = 0.007;
    const toothPitch = 0.01;
    const toothLen = 0.0052;

    if (face === 'top' || face === 'bottom') {
      const sign = face === 'top' ? 1 : -1;
      const y0 = yBase;
      const y1 = yBase + sign * (railH * 0.55);
      this.addBox(mat, minX, Math.min(y0, y1), -railW * 0.38, maxX, Math.max(y0, y1), railW * 0.38, 0.15);
      if (this.lod === 2) {
        const y2 = yBase + sign * railH;
        this.addBox(mat, minX, Math.min(y1, y2), -railW * 0.5, maxX, Math.max(y1, y2), railW * 0.5, 0.15);
        return;
      }
      const step = this.lod === 1 ? toothPitch * 2 : toothPitch;
      const tLen = this.lod === 1 ? toothLen * 1.6 : toothLen;
      const y2 = yBase + sign * railH;
      for (let x = minX + 0.004; x + tLen < maxX - 0.002; x += step) {
        this.addBox(mat, x, Math.min(y1, y2), -railW * 0.5, x + tLen, Math.max(y1, y2), railW * 0.5, 0.15);
      }
    } else {
      const sign = face === 'right' ? 1 : -1;
      const z0 = offset;
      const z1 = offset + sign * (railH * 0.55);
      const z2 = offset + sign * railH;
      this.addBox(mat, minX, yBase - railW * 0.36, Math.min(z0, z1), maxX, yBase + railW * 0.36, Math.max(z0, z1), 0.15);
      if (this.lod === 2) {
        this.addBox(mat, minX, yBase - railW * 0.48, Math.min(z1, z2), maxX, yBase + railW * 0.48, Math.max(z1, z2), 0.15);
        return;
      }
      const step = this.lod === 1 ? toothPitch * 2 : toothPitch;
      const tLen = this.lod === 1 ? toothLen * 1.6 : toothLen;
      for (let x = minX + 0.004; x + tLen < maxX - 0.002; x += step) {
        this.addBox(mat, x, yBase - railW * 0.48, Math.min(z1, z2), x + tLen, yBase + railW * 0.48, Math.max(z1, z2), 0.15);
      }
    }
  }
}

export interface ModularPartSpec {
  name: string;
  role: string;
  animatable: boolean;
  explodeOffset: [number, number, number];
  batcher: WeaponPartBatcher;
}

export function buildModularPartsGroup(
  partSpecs: ModularPartSpec[],
  materials: Record<WeaponMatKey, THREE.Material>
): {
  root: THREE.Group;
  parts: Map<string, THREE.Group>;
  partInfos: { name: string; role: string; animatable: boolean; explodeOffset: [number, number, number]; triangles: number }[];
  usedSlots: Set<string>;
} {
  const root = new THREE.Group();
  root.name = 'WeaponRoot';
  const parts = new Map<string, THREE.Group>();
  const partInfos: { name: string; role: string; animatable: boolean; explodeOffset: [number, number, number]; triangles: number }[] = [];
  const usedSlots = new Set<string>();

  for (const ps of partSpecs) {
    const built = ps.batcher.buildMeshes(materials, {
      transparentKeys: ['opticLens'],
      nonShadowKeys: ['opticLens', 'emissive'],
    });
    if (built.children.length === 0) continue;

    built.name = ps.name;
    let tris = 0;
    built.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const matKey = mesh.name.replace(/^batch_/, '');
        mesh.name = `${ps.name}_${matKey}`;
        const mat = mesh.material as THREE.Material;
        if (mat?.name) usedSlots.add(mat.name);
        const geo = mesh.geometry;
        if (geo.index) tris += geo.index.count / 3;
        else if (geo.attributes.position) tris += geo.attributes.position.count / 3;
      }
    });

    root.add(built);
    parts.set(ps.name, built);
    partInfos.push({
      name: ps.name,
      role: ps.role,
      animatable: ps.animatable,
      explodeOffset: ps.explodeOffset,
      triangles: Math.round(tris),
    });
  }

  return { root, parts, partInfos, usedSlots };
}
