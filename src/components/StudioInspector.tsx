import React, { useState } from 'react';
import { Sliders, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { BalconyMode, DEFAULT_STUDIO_OPTIONS, StudioOptions } from '../core/types';

interface StudioInspectorProps {
  options: StudioOptions;
  onChange: (next: StudioOptions) => void;
}

export const StudioInspector: React.FC<StudioInspectorProps> = ({ options, onChange }) => {
  const [open, setOpen] = useState(false);

  const patch = <K extends keyof StudioOptions>(key: K, value: StudioOptions[K]) =>
    onChange({ ...options, [key]: value });

  return (
    <div
      style={{
        position: 'absolute',
        top: 52,
        right: 12,
        zIndex: 18,
        width: open ? 236 : 'auto',
        background: 'rgba(255, 255, 255, 0.92)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        border: '1px solid rgba(17, 17, 17, 0.09)',
        borderRadius: 11,
        boxShadow: '0 4px 18px rgba(0, 0, 0, 0.08)',
        fontSize: 11,
        color: '#172331',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 7,
          padding: '6.5px 10px',
          background: 'transparent',
          border: 'none',
          cursor: 'pointer',
          font: 'inherit',
          fontWeight: 600,
          color: '#172331',
        }}
        title="Toggle parametric facade & environment inspector"
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Sliders size={12.5} />
          <span>Inspector</span>
        </span>
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>

      {open && (
        <div
          style={{
            padding: '6px 10px 10px',
            borderTop: '1px solid rgba(17, 17, 17, 0.07)',
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            maxHeight: 'calc(100vh - 230px)',
            overflowY: 'auto',
          }}
        >
          <div style={{ fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#64748b' }}>
            Proportions
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Bay Width</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{options.bayWidth.toFixed(2)}m</span>
            </span>
            <input
              type="range"
              min={1.8}
              max={3.8}
              step={0.05}
              value={options.bayWidth}
              onChange={(e) => patch('bayWidth', Number(e.target.value))}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Ground Floor H</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{options.groundFloorHeight.toFixed(1)}m</span>
            </span>
            <input
              type="range"
              min={3.4}
              max={5.2}
              step={0.1}
              value={options.groundFloorHeight}
              onChange={(e) => patch('groundFloorHeight', Number(e.target.value))}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Floor Height</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{options.floorHeight.toFixed(1)}m</span>
            </span>
            <input
              type="range"
              min={2.8}
              max={4.0}
              step={0.1}
              value={options.floorHeight}
              onChange={(e) => patch('floorHeight', Number(e.target.value))}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Wall Depth</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{options.wallThickness.toFixed(2)}m</span>
            </span>
            <input
              type="range"
              min={0.22}
              max={0.50}
              step={0.02}
              value={options.wallThickness}
              onChange={(e) => patch('wallThickness', Number(e.target.value))}
            />
          </label>

          <div style={{ fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#64748b', marginTop: 2 }}>
            Facade &amp; Residents
          </div>

          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <span>Balconies</span>
            <select
              value={options.balconyMode}
              onChange={(e) => patch('balconyMode', e.target.value as BalconyMode)}
              style={{
                font: 'inherit',
                fontSize: 10.5,
                padding: '2.5px 5px',
                borderRadius: 5,
                border: '1px solid #cbd5e1',
                background: '#fff',
              }}
            >
              <option value="regional">Regional</option>
              <option value="continuous">Continuous</option>
              <option value="juliette">Juliette</option>
              <option value="mixed">Mixed (Lived-in)</option>
              <option value="none">None</option>
            </select>
          </label>

          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Mansard Dormers</span>
            <input
              type="checkbox"
              checked={options.dormers}
              onChange={(e) => patch('dormers', e.target.checked)}
            />
          </label>

          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>NYC Fire Escapes</span>
            <input
              type="checkbox"
              checked={options.fireEscapes}
              onChange={(e) => patch('fireEscapes', e.target.checked)}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Residents&apos; Additions</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{Math.round(options.residentsDensity * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={options.residentsDensity}
              onChange={(e) => patch('residentsDensity', Number(e.target.value))}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Imperfection</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{Math.round(options.imperfection * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={options.imperfection}
              onChange={(e) => patch('imperfection', Number(e.target.value))}
            />
          </label>

          <div style={{ fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#64748b', marginTop: 2 }}>
            Environment &amp; Light
          </div>

          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>City Context</span>
            <input
              type="checkbox"
              checked={options.cityContext}
              onChange={(e) => patch('cityContext', e.target.checked)}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Sun Angle</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{options.sunAzimuthOffset > 0 ? `+${options.sunAzimuthOffset}°` : `${options.sunAzimuthOffset}°`}</span>
            </span>
            <input
              type="range"
              min={-90}
              max={90}
              step={5}
              value={options.sunAzimuthOffset}
              onChange={(e) => patch('sunAzimuthOffset', Number(e.target.value))}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Exposure</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
                {options.exposure === null ? 'Auto' : options.exposure.toFixed(2)}
              </span>
            </span>
            <input
              type="range"
              min={0.65}
              max={1.45}
              step={0.02}
              value={options.exposure ?? 1.0}
              onChange={(e) => patch('exposure', Number(e.target.value))}
            />
          </label>

          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_STUDIO_OPTIONS })}
            style={{
              marginTop: 2,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              padding: '4.5px 8px',
              borderRadius: 6,
              border: '1px solid #d5dce4',
              background: '#f8fafc',
              color: '#334155',
              font: 'inherit',
              fontSize: 10.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <RotateCcw size={11} />
            Reset defaults
          </button>
        </div>
      )}
    </div>
  );
};
