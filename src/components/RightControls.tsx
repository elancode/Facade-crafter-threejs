import React from 'react';
import { Layers, Sparkles, SlidersHorizontal } from 'lucide-react';
import { LightingKey, WeatherKey, ProjectConfig, StyleKey } from '../core/types';

interface RightControlsProps {
  config: ProjectConfig;
  style: StyleKey;
  lighting: LightingKey;
  weather: WeatherKey;
  onWeatherChange: (weather: WeatherKey) => void;
  postFX: boolean;
  toggleA: boolean;
  toggleB: boolean;
  onStyleChange: (style: StyleKey) => void;
  onLightingChange: (lighting: LightingKey) => void;
  onTogglePostFX: () => void;
  onToggleA: () => void;
  onToggleB: () => void;
}

export const RightControls: React.FC<RightControlsProps> = ({
  config,
  style,
  lighting, weather, onWeatherChange,
  postFX,
  toggleA,
  toggleB,
  onStyleChange,
  onLightingChange,
  onTogglePostFX,
  onToggleA,
  onToggleB,
}) => {
  return (
    <div className="bottom-dock" role="toolbar" aria-label="PBR Studio Controls">
      <label className="dock-menu">Weather
        <select value={weather} onChange={e=>onWeatherChange(e.target.value as WeatherKey)}>
          {['Clear','Overcast','Foggy'].map(w=><option key={w}>{w}</option>)}
        </select>
      </label>
      <label className="dock-menu">Time of day
        <select value={lighting} onChange={e=>onLightingChange(e.target.value as LightingKey)}>
          {config.lightingOptions.map(l=><option key={l.id} value={l.id}>{l.id==='mood-b'?'Golden hour':l.label}</option>)}
        </select>
      </label>
      <div className="dock-sep" />

      {config.styles.map((s) => (
        <button
          key={s.id}
          className={`dock-btn ${style === s.id ? 'active' : ''}`}
          onClick={() => onStyleChange(s.id)}
        >
          <span>{s.label}</span>
        </button>
      ))}

      <div className="dock-sep" />

      <button
        className={`dock-btn ${postFX ? 'active' : ''}`}
        onClick={onTogglePostFX}
        title="Toggle WebGPU GTAO + Film Grade"
      >
        <Sparkles size={13} />
        <span>GTAO</span>
      </button>

      <button
        className={`dock-btn ${toggleA ? 'active' : ''}`}
        onClick={onToggleA}
        title={config.toggleA.title}
      >
        <Layers size={13} />
        <span>{config.toggleA.label}</span>
      </button>

      <button
        className={`dock-btn ${toggleB ? 'active' : ''}`}
        onClick={onToggleB}
        title={config.toggleB.title}
      >
        <SlidersHorizontal size={13} />
        <span>{config.toggleB.label}</span>
      </button>
    </div>
  );
};
