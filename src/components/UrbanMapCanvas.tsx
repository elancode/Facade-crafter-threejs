import React, { useEffect, useRef, useState } from 'react';
import {
  SettlementParcel,
  SettlementSpec,
  sampleRiverCenterZ,
} from '../settlement/types';

interface Props {
  settlement: SettlementSpec;
  selectedParcelId: string | null;
  onSelectParcel: (parcel: SettlementParcel) => void;
}

const ZONE_COLORS: Record<SettlementParcel['zone'], string> = {
  core: '#c86d44',
  commercial: '#d49448',
  riverside: '#5d8aa8',
  residential: '#98a6b3',
  civic: '#b8860b',
};

export const UrbanMapCanvas: React.FC<Props> = ({
  settlement,
  selectedParcelId,
  onSelectParcel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<SettlementParcel | null>(null);

  const getTransform = (w: number, h: number) => {
    const pad = 28;
    const spanX = settlement.bounds.maxX - settlement.bounds.minX + 24;
    const spanZ = settlement.bounds.maxZ - settlement.bounds.minZ + 24;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const cx = (settlement.bounds.minX + settlement.bounds.maxX) * 0.5;
    const cz = (settlement.bounds.minZ + settlement.bounds.maxZ) * 0.5;
    const toScreen = (wx: number, wz: number): [number, number] => [
      w * 0.5 + (wx - cx) * scale,
      h * 0.5 + (wz - cz) * scale,
    ];
    const toWorld = (sx: number, sy: number): [number, number] => [
      (sx - w * 0.5) / scale + cx,
      (sy - h * 0.5) / scale + cz,
    ];
    return { scale, toScreen, toWorld };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;

    const draw = () => {
      const rect = host.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(100, Math.floor(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Architectural map paper background
      ctx.fillStyle = '#f2efe9';
      ctx.fillRect(0, 0, w, h);

      const { scale, toScreen } = getTransform(w, h);

      const tracePoly = (poly: [number, number][]) => {
        if (poly.length < 3) return;
        ctx.beginPath();
        poly.forEach(([px, pz], idx) => {
          const [sx, sy] = toScreen(px, pz);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
      };

      // Subtle coordinate grid
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.10)';
      ctx.lineWidth = 1;
      for (let gx = Math.floor(settlement.bounds.minX / 20) * 20; gx <= settlement.bounds.maxX + 20; gx += 20) {
        const [sx] = toScreen(gx, 0);
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
        ctx.stroke();
      }
      for (let gz = Math.floor(settlement.bounds.minZ / 20) * 20; gz <= settlement.bounds.maxZ + 20; gz += 20) {
        const [, sy] = toScreen(0, gz);
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
        ctx.stroke();
      }

      // River
      if (settlement.riverDef.enabled) {
        const r = settlement.riverDef;
        const xStart = settlement.bounds.minX - 60;
        const xEnd = settlement.bounds.maxX + 60;
        const steps = 64;
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const x = xStart + (i / steps) * (xEnd - xStart);
          const z = sampleRiverCenterZ(r, x) - r.halfWidth;
          const [sx, sy] = toScreen(x, z);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        for (let i = steps; i >= 0; i--) {
          const x = xStart + (i / steps) * (xEnd - xStart);
          const z = sampleRiverCenterZ(r, x) + r.halfWidth;
          const [sx, sy] = toScreen(x, z);
          ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fillStyle = '#7bb4c8';
        ctx.fill();
        ctx.strokeStyle = '#5a8fa3';
        ctx.lineWidth = Math.max(1.2, 1.8 * scale * 0.25);
        ctx.stroke();
      }

      // L-System Road Graph (casing pass then fill pass so all radial & T-junctions join seamlessly!)
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const e of settlement.edges) {
        if (e.isBridge) continue;
        const na = settlement.nodes[e.a];
        const nb = settlement.nodes[e.b];
        const [sx0, sy0] = toScreen(na.x, na.z);
        const [sx1, sy1] = toScreen(nb.x, nb.z);
        ctx.strokeStyle = '#c5bfb4';
        ctx.lineWidth = (e.width + 2.2) * scale;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();
      }
      for (const e of settlement.edges) {
        if (e.isBridge) continue;
        const na = settlement.nodes[e.a];
        const nb = settlement.nodes[e.b];
        const [sx0, sy0] = toScreen(na.x, na.z);
        const [sx1, sy1] = toScreen(nb.x, nb.z);
        ctx.strokeStyle = e.tier === 'highway' ? '#ffffff' : '#faf8f5';
        ctx.lineWidth = e.width * scale;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();
      }

      // Extracted Organic City Blocks, Square, Park, Stadium & Tennis Club
      for (const blk of settlement.blocks) {
        tracePoly(blk.poly);
        ctx.fillStyle =
          blk.kind === 'park'
            ? '#b7cfa0'
            : blk.kind === 'stadium'
              ? '#98c48d'
              : blk.kind === 'tennis'
                ? '#d49a7a'
                : blk.kind === 'square'
                  ? '#ebe3d5'
                  : '#e2dcd2';
        ctx.fill();
        ctx.strokeStyle =
          blk.kind === 'park' || blk.kind === 'stadium'
            ? '#6c8f59'
            : blk.kind === 'tennis'
              ? '#a8694a'
              : '#b8afa2';
        ctx.lineWidth = 1.0;
        ctx.stroke();

        if (blk.kind === 'stadium') {
          const [sx, sy] = toScreen(blk.cx, blk.cz);
          const r = Math.max(5, Math.sqrt(blk.area) * 0.24 * scale);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.1;
          ctx.strokeRect(sx - r * 0.85, sy - r * 0.55, r * 1.7, r * 1.1);
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(2, r * 0.24), 0, Math.PI * 2);
          ctx.stroke();
        } else if (blk.kind === 'tennis') {
          const [tx, ty] = toScreen(blk.cx, blk.cz);
          const cw = Math.max(4, 4.8 * scale);
          const ch = Math.max(6, 9.2 * scale);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 0.9;
          ctx.strokeRect(tx - cw - 1.5, ty - ch * 0.5, cw, ch);
          ctx.strokeRect(tx + 1.5, ty - ch * 0.5, cw, ch);
        }

        if (blk.hasFountain) {
          const [fx, fy] = toScreen(blk.cx, blk.cz + 4.0);
          ctx.beginPath();
          ctx.arc(fx, fy, Math.max(3, 2.4 * scale), 0, Math.PI * 2);
          ctx.fillStyle = '#6ba9bf';
          ctx.fill();
          ctx.strokeStyle = '#475569';
          ctx.stroke();
        }
      }

      // Super Bowl Mega-Stadium (City scale)
      if (settlement.superStadium) {
        const st = settlement.superStadium;
        const [sx, sy] = toScreen(st.x, st.z);
        const rx = Math.max(10, st.rx * scale);
        const rz = Math.max(8, st.rz * scale);
        ctx.save();
        ctx.translate(sx, sy);
        // Outer oval bowl shell
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, rz, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#cbd5e1';
        ctx.fill();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // Inner green turf field
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.58, rz * 0.44, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#5f9e52';
        ctx.fill();
        // White midfield & yard stripes
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(0, -rz * 0.34);
        ctx.lineTo(0, rz * 0.34);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2, rz * 0.14), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Connected Angled Bridges
      for (const br of settlement.bridges) {
        const [sx0, sy0] = toScreen(br.x0, br.z0);
        const [sx1, sy1] = toScreen(br.x1, br.z1);
        ctx.strokeStyle = '#5c5346';
        ctx.lineWidth = (br.width + 1.2) * scale;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = (br.width - 0.8) * scale;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();
      }

      // Landmarks
      for (const lm of settlement.landmarks) {
        const [cx, cy] = toScreen(lm.x, lm.z);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-lm.rotY);
        const rw = lm.width * scale;
        const rd = lm.depth * scale;
        ctx.fillStyle = '#c89b3c';
        ctx.strokeStyle = '#5c420c';
        ctx.lineWidth = 1.6;
        ctx.fillRect(-rw * 0.5, -rd * 0.5, rw, rd);
        ctx.strokeRect(-rw * 0.5, -rd * 0.5, rw, rd);
        ctx.restore();
      }

      // Dense Building Footprints
      for (const p of settlement.parcels) {
        const [cx, cy] = toScreen(p.x, p.z);
        const isSelected = p.id === selectedParcelId;
        const isHovered = hovered?.id === p.id;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-p.rotY);
        const rw = p.width * scale;
        const rd = p.depth * scale;
        ctx.fillStyle = isSelected ? '#245e50' : ZONE_COLORS[p.zone];
        ctx.strokeStyle = isSelected || isHovered ? '#111827' : 'rgba(15, 23, 42, 0.35)';
        ctx.lineWidth = isSelected || isHovered ? 2 : 0.85;
        ctx.fillRect(-rw * 0.5, -rd * 0.5, rw, rd);
        ctx.strokeRect(-rw * 0.5, -rd * 0.5, rw, rd);
        ctx.restore();
      }

      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(host);
    return () => ro.disconnect();
  }, [settlement, selectedParcelId, hovered]);

  const hitTest = (e: React.MouseEvent<HTMLCanvasElement>): SettlementParcel | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const { toWorld } = getTransform(rect.width, rect.height);
    const [wx, wz] = toWorld(sx, sy);

    for (const p of settlement.parcels) {
      const dx = wx - p.x;
      const dz = wz - p.z;
      const c = Math.cos(p.rotY);
      const s = Math.sin(p.rotY);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      if (Math.abs(lx) <= p.width * 0.55 && Math.abs(lz) <= p.depth * 0.55) {
        return p;
      }
    }
    return null;
  };

  return (
    <div ref={hostRef} className="canvas-host" style={{ position: 'relative', cursor: hovered ? 'pointer' : 'default' }}>
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block' }}
        onMouseMove={(e) => setHovered(hitTest(e))}
        onMouseLeave={() => setHovered(null)}
        onClick={(e) => {
          const hit = hitTest(e);
          if (hit) onSelectParcel(hit);
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          padding: '6px 10px',
          borderRadius: 8,
          background: 'rgba(255,255,255,0.9)',
          border: '1px solid #d5dce4',
          fontSize: 10,
          fontWeight: 600,
          color: '#334155',
          pointerEvents: 'none',
        }}
      >
        <span><span style={{ display: 'inline-block', width: 8, height: 8, background: '#c86d44', borderRadius: 2, marginRight: 4 }} />Core</span>
        <span><span style={{ display: 'inline-block', width: 8, height: 8, background: '#d49448', borderRadius: 2, marginRight: 4 }} />Commercial</span>
        <span><span style={{ display: 'inline-block', width: 8, height: 8, background: '#98a6b3', borderRadius: 2, marginRight: 4 }} />Residential</span>
        <span><span style={{ display: 'inline-block', width: 8, height: 8, background: '#c89b3c', borderRadius: 2, marginRight: 4 }} />Landmark</span>
        {settlement.riverDef.enabled && (
          <span><span style={{ display: 'inline-block', width: 8, height: 8, background: '#7bb4c8', borderRadius: 2, marginRight: 4 }} />River</span>
        )}
      </div>
      {hovered && (
        <div
          style={{
            position: 'absolute',
            right: 12,
            bottom: 12,
            padding: '6px 10px',
            borderRadius: 8,
            background: 'rgba(23, 35, 49, 0.92)',
            color: '#fff',
            fontSize: 11,
            fontWeight: 600,
            pointerEvents: 'none',
          }}
        >
          {hovered.spec.business !== 'None' ? hovered.spec.business : hovered.spec.type} · {hovered.spec.floors}F · Click to focus
        </div>
      )}
    </div>
  );
};
