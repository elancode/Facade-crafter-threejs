import React from 'react';
import { Layers, Sparkles, SlidersHorizontal } from 'lucide-react';
import { LightingKey, WeatherKey, ProjectConfig, StyleKey } from '../core/types';

const WEATHER_OPTIONS: { id: WeatherKey; label: string; title: string }[] = [
  { id: 'clear', label: 'Clear', title: 'Clear sky and crisp direct light' },
  { id: 'overcast', label: 'Overcast', title: 'Thick cloud deck and soft diffused shadows' },
  { id: 'fog', label: 'Fog', title: 'Dense atmospheric mist and low visibility' },
  { id: 'rain', label: 'Rain', title: 'Stormy overcast sky with falling rain' },
  { id: 'snow', label: 'Snow', title: 'Winter overcast sky with drifting snow' },
];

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
          {WEATHER_OPTIONS.map(w=><option key={w.id} value={w.id} title={w.title}>{w.label}</option>)}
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
