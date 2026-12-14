import type { StyleKey } from '../core/types';
import { seeded } from '../project/procedural';
import {
  BridgeDef,
  RiverDef,
  RoadEdge,
  RoadNode,
  RoadPattern,
  SettlementScale,
  SettlementSize,
  sampleRiverCenterZ,
} from './types';

export type Pt2 = [number, number];

interface PopPeak {
  x: number;
  z: number;
  radius: number;
  weight: number;
}

interface Proposal {
  delay: number;
  fromNode: number;
  angle: number;
  length: number;
  tier: 'highway' | 'street';
  depth: number;
}

export interface RoadGraphResult {
  nodes: RoadNode[];
  edges: RoadEdge[];
  bridges: BridgeDef[];
  cycles: Pt2[][];
  peaks: PopPeak[];
  center: Pt2;
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function angleDiff(a: number, b: number): number {
  return Math.abs(normalizeAngle(a - b));
}

function segIntersect(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number
): { x: number; z: number; t: number; u: number } | null {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-6) return null;
  const qpx = cx - ax;
  const qpz = cz - az;
  const t = (qpx * sz - qpz * sx) / denom;
  const u = (qpx * rz - qpz * rx) / denom;
  if (t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99) {
    return { x: ax + t * rx, z: az + t * rz, t, u };
  }
  return null;
}

export function resolvePattern(pattern: RoadPattern, style: StyleKey, scale: SettlementScale): Exclude<RoadPattern, 'Auto'> {
  if (pattern !== 'Auto') return pattern;
  if (scale === 'Village') return 'Organic';
  if (style === 'style-a') return 'Radial'; // Paris radial boulevards & rings!
  if (style === 'style-h' || style === 'style-c' || style === 'style-f') return 'Organic'; // Rome, Tokyo, Mumbai
  return 'Grid'; // SoHo, Midtown, California, Chinese
}

/**
 * Parish & Müller (SIGGRAPH 2001) Extended L-System Road Generator:
 * - Stage 1: Population Density Peaks + Water Boundary Map
 * - Stage 2: Priority-queued Global Goals (Population-seeking Highways + Pattern Rules)
 * - Stage 3: Self-Sensitive Local Constraints (River-hugging, Auto-Bridges, Loop Snapping, T-Junctions)
 * - Stage 4: Planar Half-Edge Minimal Cycle Extraction -> Organic City Blocks
 */
export function generateParishMullerRoadGraph(
  seed: number,
  scale: SettlementScale,
  size: SettlementSize,
  patternPref: RoadPattern,
  style: StyleKey,
  riverDef: RiverDef,
  blockSize = 34
): RoadGraphResult {
  const rng = seeded(seed ^ 0x71c3a5);
  const isVillage = scale === 'Village';
  const isCity = scale === 'City';
  const pattern = resolvePattern(patternPref, style, scale);
  const clampedBlock = Math.max(22, Math.min(48, blockSize));

  const sizeMul = size === 'Compact' ? 0.80 : size === 'Sprawling' ? 1.24 : 1.0;
  const maxRadius = (isVillage ? 78 : isCity ? 168 : 118) * sizeMul * (clampedBlock / 34);

  // === 1. POPULATION DENSITY MAP (Multiple Gaussian Peaks — Fig. 2 & Fig. 4) ===
  const centerX = (rng() - 0.5) * 6;
  const centerZ = riverDef.enabled ? riverDef.baseZ - riverDef.halfWidth - (isVillage ? 28 : isCity ? 58 : 42) : -4;
  const peaks: PopPeak[] = [
    { x: centerX, z: centerZ, radius: maxRadius * 0.58, weight: 1.0 },
    { x: centerX - maxRadius * 0.44, z: centerZ + (rng() - 0.5) * 24, radius: maxRadius * 0.40, weight: 0.78 },
    { x: centerX + maxRadius * 0.46, z: centerZ + (rng() - 0.5) * 24, radius: maxRadius * 0.40, weight: 0.78 },
  ];
  if (isCity) {
    peaks.push({ x: centerX + (rng() - 0.5) * 30, z: centerZ - maxRadius * 0.42, radius: maxRadius * 0.36, weight: 0.74 });
  }
  if (riverDef.enabled) {
    peaks.push({
      x: centerX + (rng() - 0.5) * 18,
      z: riverDef.baseZ + riverDef.halfWidth + (isVillage ? 24 : isCity ? 48 : 36),
      radius: maxRadius * 0.48,
      weight: 0.88,
    });
  }

  const samplePopulation = (x: number, z: number): number => {
    let val = 0;
    for (const p of peaks) {
      const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
      val += p.weight * Math.exp(-d2 / (2 * p.radius * p.radius));
    }
    return val;
  };

  const isInWater = (x: number, z: number, pad = 2.6): boolean => {
    if (!riverDef.enabled) return false;
    const rz = sampleRiverCenterZ(riverDef, x);
    return Math.abs(z - rz) < riverDef.halfWidth + pad;
  };

  const crossesWater = (x0: number, z0: number, x1: number, z1: number): boolean => {
    if (!riverDef.enabled) return false;
    for (let i = 1; i <= 5; i++) {
      const t = i / 5;
      if (isInWater(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 1.8)) return true;
    }
    return false;
  };

  // === 2. GRAPH DATA STRUCTURES ===
  const nodes: RoadNode[] = [];
  const edges: RoadEdge[] = [];
  const bridges: BridgeDef[] = [];

  const hwWidth = isVillage ? 5.2 : isCity ? 8.2 : 6.6;
  const stWidth = isVillage ? 3.8 : isCity ? 5.4 : 4.6;
  const hwSegLen = clampedBlock * (isVillage ? 0.92 : isCity ? 1.15 : 1.08);
  const stSegLen = clampedBlock * (isVillage ? 0.84 : isCity ? 1.02 : 0.96);
  const snapDist = clampedBlock * 0.42;
  const minEdgeAngle = 0.52; // ~30° avoids narrow unbuildable wedges

  const addNode = (x: number, z: number, isHighway: boolean): number => {
    const id = nodes.length;
    nodes.push({ id, x, z, isHighway });
    return id;
  };

  const hasEdgeBetween = (a: number, b: number): boolean =>
    edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));

  const nodeIncidentAngles = (nodeId: number): number[] => {
    const n = nodes[nodeId];
    const angs: number[] = [];
    for (const e of edges) {
      if (e.a === nodeId) angs.push(Math.atan2(nodes[e.b].z - n.z, nodes[e.b].x - n.x));
      else if (e.b === nodeId) angs.push(Math.atan2(nodes[e.a].z - n.z, nodes[e.a].x - n.x));
    }
    return angs;
  };

  const splitEdgeAt = (edgeIdx: number, x: number, z: number, isHighway: boolean): number => {
    const e = edges[edgeIdx];
    const newId = addNode(x, z, isHighway || e.tier === 'highway');
    const oldB = e.b;
    e.b = newId;
    edges.push({
      id: edges.length,
      a: newId,
      b: oldB,
      tier: e.tier,
      width: e.width,
      isBridge: e.isBridge,
    });
    return newId;
  };

  // === 3. PRIORITY QUEUE & INITIAL AXIOM ===
  const queue: Proposal[] = [];
  const pushProp = (p: Proposal) => {
    queue.push(p);
  };

  const rootId = addNode(centerX, centerZ, true);
  if (pattern === 'Radial') {
    // Paris-style 5 or 6 radial spokes fanning out from the central Place!
    const spokes = isVillage ? 5 : 6;
    const baseAng = rng() * Math.PI * 0.35;
    for (let i = 0; i < spokes; i++) {
      const ang = baseAng + (i / spokes) * Math.PI * 2 + (rng() - 0.5) * 0.12;
      pushProp({ delay: 0, fromNode: rootId, angle: ang, length: hwSegLen, tier: 'highway', depth: 0 });
    }
  } else {
    // Organic / Grid: 4 main cardinal/angled highways radiating from the central hub
    const baseAng = pattern === 'Grid' ? (rng() - 0.5) * 0.22 : (rng() - 0.5) * 0.6;
    for (let i = 0; i < 4; i++) {
      const jitter = pattern === 'Organic' ? (rng() - 0.5) * 0.35 : 0;
      pushProp({
        delay: 0,
        fromNode: rootId,
        angle: baseAng + i * (Math.PI * 0.5) + jitter,
        length: hwSegLen,
        tier: 'highway',
        depth: 0,
      });
    }
  }

  // === 4. GLOBAL GOALS (Parish & Müller Section 3.2) ===
  const emitSuccessors = (nodeId: number, inAngle: number, tier: 'highway' | 'street', depth: number) => {
    const n = nodes[nodeId];
    const pop = samplePopulation(n.x, n.z);
    if (pop < (isVillage ? 0.24 : 0.16)) return;
    const distFromCenter = Math.hypot(n.x - centerX, n.z - centerZ);
    if (distFromCenter > maxRadius * 1.05) return;

    if (tier === 'highway') {
      // Population-seeking ray fan (Fig. 4 of Parish & Müller)
      let bestAng = inAngle;
      let bestScore = -1;
      const fanAngles =
        pattern === 'Grid'
          ? [0, -0.06, 0.06]
          : [-0.42, -0.21, 0, 0.21, 0.42];
      for (const da of fanAngles) {
        const cand = inAngle + da;
        const sx = n.x + Math.cos(cand) * hwSegLen * 1.4;
        const sz = n.z + Math.sin(cand) * hwSegLen * 1.4;
        let score = samplePopulation(sx, sz) * (1 - Math.abs(da) * 0.35);
        if (pattern === 'Radial') {
          // Encourage radial continuity outward from center
          const radialAng = Math.atan2(n.z - centerZ, n.x - centerX);
          score *= 1 + 0.35 * Math.cos(cand - radialAng);
        }
        if (score > bestScore) {
          bestScore = score;
          bestAng = cand;
        }
      }
      // Continue highway
      pushProp({
        delay: depth + 1,
        fromNode: nodeId,
        angle: bestAng + (pattern === 'Organic' ? (rng() - 0.5) * 0.16 : 0),
        length: hwSegLen * (0.9 + rng() * 0.2),
        tier: 'highway',
        depth: depth + 1,
      });

      // Radial concentric ring roads OR Grid/Organic cross-branches!
      if (pattern === 'Radial' && depth >= 1) {
        const radialAng = Math.atan2(n.z - centerZ, n.x - centerX);
        const tangentL = radialAng + Math.PI * 0.5;
        const tangentR = radialAng - Math.PI * 0.5;
        const ringTier: 'highway' | 'street' = depth === 1 || depth === 3 ? 'highway' : 'street';
        const ringDelay = ringTier === 'highway' ? depth + 2 : depth + 5;
        pushProp({ delay: ringDelay, fromNode: nodeId, angle: tangentL, length: stSegLen, tier: ringTier, depth: depth + 1 });
        pushProp({ delay: ringDelay, fromNode: nodeId, angle: tangentR, length: stSegLen, tier: ringTier, depth: depth + 1 });
      } else {
        // Branch left & right secondary streets (delayed so highways establish first!)
        const bJitter = pattern === 'Organic' ? 0.28 : 0.05;
        for (const side of [-1, 1]) {
          if (rng() < (isVillage ? 0.68 : 0.85)) {
            pushProp({
              delay: depth + 5,
              fromNode: nodeId,
              angle: inAngle + side * (Math.PI * 0.5) + (rng() - 0.5) * bJitter,
              length: stSegLen * (0.85 + rng() * 0.25),
              tier: 'street',
              depth: depth + 1,
            });
          }
        }
      }
    } else {
      // Secondary street continuation & branching
      const sJitter = pattern === 'Organic' ? 0.24 : pattern === 'Radial' ? 0.14 : 0.03;
      let nextAng = inAngle + (rng() - 0.5) * sJitter;
      if (pattern === 'Radial') {
        // Gently curve concentric streets around the center!
        const radialAng = Math.atan2(n.z - centerZ, n.x - centerX);
        const t1 = radialAng + Math.PI * 0.5;
        const t2 = radialAng - Math.PI * 0.5;
        const targetTang = angleDiff(inAngle, t1) < angleDiff(inAngle, t2) ? t1 : t2;
        if (angleDiff(inAngle, targetTang) < 0.65) {
          nextAng = targetTang;
        }
      }
      pushProp({
        delay: depth + 6,
        fromNode: nodeId,
        angle: nextAng,
        length: stSegLen * (0.88 + rng() * 0.22),
        tier: 'street',
        depth: depth + 1,
      });

      if (rng() < (isVillage ? 0.45 : 0.68)) {
        const side = rng() < 0.5 ? 1 : -1;
        pushProp({
          delay: depth + 8,
          fromNode: nodeId,
          angle: inAngle + side * (Math.PI * 0.5) + (rng() - 0.5) * sJitter,
          length: stSegLen * (0.85 + rng() * 0.2),
          tier: 'street',
          depth: depth + 1,
        });
      }
    }
  };

  // === 5. LOCAL CONSTRAINTS LOOP (Parish & Müller Section 3.3, Fig. 8) ===
  const maxEdges = isVillage
    ? size === 'Compact' ? 42 : size === 'Sprawling' ? 78 : 58
    : isCity
      ? size === 'Compact' ? 165 : size === 'Sprawling' ? 280 : 220
      : size === 'Compact' ? 85 : size === 'Sprawling' ? 165 : 120;

  while (queue.length > 0 && edges.length < maxEdges) {
    // Pop lowest-delay proposal (highways run before streets)
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].delay < queue[bestIdx].delay) bestIdx = i;
    }
    const prop = queue.splice(bestIdx, 1)[0];
    const startNode = nodes[prop.fromNode];
    let ang = prop.angle;
    let len = prop.length;

    // Check angle spacing against existing edges at startNode
    const incAngs = nodeIncidentAngles(prop.fromNode);
    if (incAngs.some((ia) => angleDiff(ia, ang) < minEdgeAngle)) continue;

    let tx = startNode.x + Math.cos(ang) * len;
    let tz = startNode.z + Math.sin(ang) * len;
    let isBridge = false;

    // --- Water Constraint (Rotate to hug riverbank OR span as a connected Bridge!) ---
    if (isInWater(tx, tz, 2.2) || crossesWater(startNode.x, startNode.z, tx, tz)) {
      const canBridge =
        prop.tier === 'highway' &&
        Math.abs(Math.sin(ang)) > 0.55 &&
        bridges.length < (isVillage ? 1 : isCity ? 3 : 2) &&
        bridges.every((b) => Math.hypot((b.x0 + b.x1) * 0.5 - startNode.x, (b.z0 + b.z1) * 0.5 - startNode.z) > 36);

      if (canBridge) {
        // March straight across the river to dry land on the far bank!
        let crossLen = len;
        let foundLand = false;
        for (let step = 1; step <= 10; step++) {
          crossLen = riverDef.halfWidth * 2 + 5.5 + step * 2.5;
          tx = startNode.x + Math.cos(ang) * crossLen;
          tz = startNode.z + Math.sin(ang) * crossLen;
          if (!isInWater(tx, tz, 3.0)) {
            foundLand = true;
            break;
          }
        }
        if (!foundLand) continue;
        len = crossLen;
        isBridge = true;
      } else {
        // Rotate segment to hug the riverbank (creates natural curved Quai / waterfront roads!)
        let hugged = false;
        for (const deg of [18, -18, 36, -36, 54, -54, 72, -72]) {
          const candAng = ang + (deg * Math.PI) / 180;
          if (incAngs.some((ia) => angleDiff(ia, candAng) < minEdgeAngle)) continue;
          const cx = startNode.x + Math.cos(candAng) * len;
          const cz = startNode.z + Math.sin(candAng) * len;
          if (!isInWater(cx, cz, 2.4) && !crossesWater(startNode.x, startNode.z, cx, cz)) {
            ang = candAng;
            tx = cx;
            tz = cz;
            hugged = true;
            break;
          }
        }
        if (!hugged) continue;
      }
    }

    // --- Self-Sensitive Intersection & Snapping (Fig. 8) ---
    let hitEdgeIdx = -1;
    let bestT = Infinity;
    let hitX = tx;
    let hitZ = tz;

    // 1. Check direct crossing with any existing edge
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (e.a === prop.fromNode || e.b === prop.fromNode) continue;
      const na = nodes[e.a];
      const nb = nodes[e.b];
      const inter = segIntersect(startNode.x, startNode.z, tx, tz, na.x, na.z, nb.x, nb.z);
      if (inter && inter.t < bestT) {
        bestT = inter.t;
        hitEdgeIdx = i;
        hitX = inter.x;
        hitZ = inter.z;
      }
    }

    let endNodeId = -1;
    let stopped = false;

    if (hitEdgeIdx >= 0) {
      // Truncate at intersection & split existing edge -> clean crossing!
      if (Math.hypot(hitX - startNode.x, hitZ - startNode.z) < 4.5) continue;
      const e = edges[hitEdgeIdx];
      // Snap to endpoint of hit edge if very close
      const da = Math.hypot(hitX - nodes[e.a].x, hitZ - nodes[e.a].z);
      const db = Math.hypot(hitX - nodes[e.b].x, hitZ - nodes[e.b].z);
      if (da < 4.5) endNodeId = e.a;
      else if (db < 4.5) endNodeId = e.b;
      else endNodeId = splitEdgeAt(hitEdgeIdx, hitX, hitZ, prop.tier === 'highway');
      stopped = true;
    } else {
      // 2. Check if endpoint is near an existing node -> snap & close loop!
      let nearestId = -1;
      let nearestD = snapDist;
      for (const cand of nodes) {
        if (cand.id === prop.fromNode) continue;
        const d = Math.hypot(cand.x - tx, cand.z - tz);
        if (d < nearestD) {
          nearestD = d;
          nearestId = cand.id;
        }
      }
      if (nearestId >= 0) {
        const cand = nodes[nearestId];
        if (hasEdgeBetween(prop.fromNode, nearestId)) continue;
        if (!isBridge && crossesWater(startNode.x, startNode.z, cand.x, cand.z)) continue;
        // Verify snapped segment doesn't cross another edge
        let snapCrosses = false;
        for (const e of edges) {
          if (e.a === prop.fromNode || e.b === prop.fromNode || e.a === nearestId || e.b === nearestId) continue;
          if (segIntersect(startNode.x, startNode.z, cand.x, cand.z, nodes[e.a].x, nodes[e.a].z, nodes[e.b].x, nodes[e.b].z)) {
            snapCrosses = true;
            break;
          }
        }
        if (snapCrosses) continue;
        endNodeId = nearestId;
        stopped = true;
      } else {
        // 3. Check if extending slightly intersects an existing road -> T-junction!
        const extX = startNode.x + Math.cos(ang) * (len + snapDist * 0.75);
        const extZ = startNode.z + Math.sin(ang) * (len + snapDist * 0.75);
        let extHitIdx = -1;
        let extBestT = Infinity;
        let ex = tx;
        let ez = tz;
        for (let i = 0; i < edges.length; i++) {
          const e = edges[i];
          if (e.a === prop.fromNode || e.b === prop.fromNode) continue;
          const inter = segIntersect(startNode.x, startNode.z, extX, extZ, nodes[e.a].x, nodes[e.a].z, nodes[e.b].x, nodes[e.b].z);
          if (inter && inter.t < extBestT) {
            extBestT = inter.t;
            extHitIdx = i;
            ex = inter.x;
            ez = inter.z;
          }
        }
        if (extHitIdx >= 0 && (!isBridge ? !crossesWater(startNode.x, startNode.z, ex, ez) : true)) {
          endNodeId = splitEdgeAt(extHitIdx, ex, ez, prop.tier === 'highway');
          stopped = true;
        } else {
          // Brand new node
          endNodeId = addNode(tx, tz, prop.tier === 'highway');
        }
      }
    }

    if (endNodeId < 0 || endNodeId === prop.fromNode || hasEdgeBetween(prop.fromNode, endNodeId)) continue;

    // Final check: minimum segment length
    const endNode = nodes[endNodeId];
    if (Math.hypot(endNode.x - startNode.x, endNode.z - startNode.z) < 4.5) continue;

    const width = prop.tier === 'highway' ? hwWidth : stWidth;
    edges.push({
      id: edges.length,
      a: prop.fromNode,
      b: endNodeId,
      tier: prop.tier,
      width,
      isBridge,
    });

    if (isBridge) {
      bridges.push({
        id: `br_${bridges.length + 1}`,
        x0: startNode.x,
        z0: startNode.z,
        x1: endNode.x,
        z1: endNode.z,
        width: width + 1.8,
      });
    }

    if (!stopped) {
      const actualAng = Math.atan2(endNode.z - startNode.z, endNode.x - startNode.x);
      emitSuccessors(endNodeId, actualAng, prop.tier, prop.depth);
    }
  }

  // === 6. PRUNE NAKED DEAD-END LEAF STUBS (leaves clean closed blocks + organic outer boulevards) ===
  const degree = new Int32Array(nodes.length);
  for (const e of edges) {
    degree[e.a]++;
    degree[e.b]++;
  }
  const prunedEdges = edges.filter((e) => {
    if (e.isBridge) return true;
    const isLeaf = degree[e.a] <= 1 || degree[e.b] <= 1;
    if (!isLeaf) return true;
    // Keep only main highway exits out of town; trim short naked street fingers
    return e.tier === 'highway' && Math.hypot(nodes[e.b].x - nodes[e.a].x, nodes[e.b].z - nodes[e.a].z) > stSegLen * 0.75;
  });

  // === 7. PLANAR HALF-EDGE MINIMAL CYCLE EXTRACTION -> ORGANIC CITY BLOCKS ===
  const cycles = extractMinimalCycles(nodes, prunedEdges);

  return {
    nodes,
    edges: prunedEdges,
    bridges,
    cycles,
    peaks,
    center: [centerX, centerZ],
  };
}

function signedArea2D(poly: Pt2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    a += x0 * z1 - x1 * z0;
  }
  return a * 0.5;
}

/**
 * Extracts all minimal enclosed polygonal faces (city blocks) from the planar road graph
 * using standard half-edge angular sorting. Ignores bridges & dead-end filaments automatically.
 */
function extractMinimalCycles(nodes: RoadNode[], edges: RoadEdge[]): Pt2[][] {
  // Build adjacency of non-bridge edges
  const adj = new Map<number, { to: number; ang: number }[]>();
  const addHalf = (u: number, v: number) => {
    let list = adj.get(u);
    if (!list) {
      list = [];
      adj.set(u, list);
    }
    list.push({ to: v, ang: Math.atan2(nodes[v].z - nodes[u].z, nodes[v].x - nodes[u].x) });
  };

  for (const e of edges) {
    if (e.isBridge) continue;
    addHalf(e.a, e.b);
    addHalf(e.b, e.a);
  }

  for (const list of adj.values()) {
    list.sort((p, q) => p.ang - q.ang);
  }

  const visited = new Set<string>();
  const cycles: Pt2[][] = [];

  for (const [u, list] of adj.entries()) {
    for (const first of list) {
      const startKey = `${u}->${first.to}`;
      if (visited.has(startKey)) continue;

      const nodeIds: number[] = [];
      let curU = u;
      let curV = first.to;
      let guard = 0;
      let closed = false;

      while (guard++ < 40) {
        const key = `${curU}->${curV}`;
        if (visited.has(key)) break;
        visited.add(key);
        nodeIds.push(curU);

        const neighbors = adj.get(curV);
        if (!neighbors || neighbors.length === 0) break;

        // Find reverse half-edge (curV -> curU) in sorted neighbor list, then take previous entry (leftmost turn)
        const backIdx = neighbors.findIndex((nb) => nb.to === curU);
        if (backIdx < 0) break;
        const nextIdx = (backIdx - 1 + neighbors.length) % neighbors.length;
        const nextNode = neighbors[nextIdx].to;

        curU = curV;
        curV = nextNode;
        if (curU === u && curV === first.to) {
          closed = true;
          break;
        }
      }

      if (!closed || nodeIds.length < 3) continue;
      // Reject cycles that revisit a vertex (dead-end filaments)
      const uniqueCount = new Set(nodeIds).size;
      if (uniqueCount !== nodeIds.length) continue;

      const poly: Pt2[] = nodeIds.map((id) => [nodes[id].x, nodes[id].z]);
      const area = signedArea2D(poly);
      // Positive signed area = interior face (negative = outer unbounded face!)
      if (area > 180 && area < 9500) {
        cycles.push(poly);
      }
    }
  }

  return cycles;
}
