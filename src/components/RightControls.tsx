import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudFog,
  CloudRain,
  Layers,
  Moon,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sun,
  Sunrise,
} from 'lucide-react';
import { LightingKey, ProjectConfig, StyleKey, WeatherKey } from '../core/types';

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
  postFX: boolean;
  toggleA: boolean;
  toggleB: boolean;
  onStyleChange: (style: StyleKey) => void;
  onLightingChange: (lighting: LightingKey) => void;
  onWeatherChange: (weather: WeatherKey) => void;
  onTogglePostFX: () => void;
  onToggleA: () => void;
  onToggleB: () => void;
}

export const RightControls: React.FC<RightControlsProps> = ({
  config,
  style,
  lighting,
  weather,
  postFX,
  toggleA,
  toggleB,
  onStyleChange,
  onLightingChange,
  onWeatherChange,
  onTogglePostFX,
  onToggleA,
  onToggleB,
}) => {
  const [weatherOpen, setWeatherOpen] = useState(false);
  const weatherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!weatherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (weatherRef.current && !weatherRef.current.contains(e.target as Node)) {
        setWeatherOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [weatherOpen]);

  const renderIcon = (kind: 'sun' | 'sunrise' | 'moon') => {
    if (kind === 'sun') return <Sun size={13} />;
    if (kind === 'sunrise') return <Sunrise size={13} />;
    return <Moon size={13} />;
  };

  const renderWeatherIcon = (w: WeatherKey) => {
    if (w === 'overcast') return <Cloud size={13} />;
    if (w === 'fog') return <CloudFog size={13} />;
    if (w === 'rain') return <CloudRain size={13} />;
    if (w === 'snow') return <Snowflake size={13} />;
    return <Sun size={13} />;
  };

  const activeWeather = WEATHER_OPTIONS.find((w) => w.id === weather) ?? WEATHER_OPTIONS[0];

  return (
    <div className="bottom-dock" role="toolbar" aria-label="PBR Studio Controls">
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

      {config.lightingOptions.map((l) => (
        <button
          key={l.id}
          className={`dock-btn ${lighting === l.id ? l.activeClass : ''}`}
          onClick={() => onLightingChange(l.id)}
          title={l.title}
        >
          {renderIcon(l.icon)}
          <span>{l.label}</span>
        </button>
      ))}

      <div ref={weatherRef} style={{ position: 'relative', display: 'inline-flex' }}>
        <button
          className={`dock-btn ${weather !== 'clear' ? 'active' : ''}`}
          onClick={() => setWeatherOpen((v) => !v)}
          title={`Weather: ${activeWeather.label} — click to change`}
          aria-expanded={weatherOpen}
          aria-haspopup="menu"
        >
          {renderWeatherIcon(weather)}
          <span>{activeWeather.label}</span>
        </button>

        {weatherOpen && (
          <div
            role="menu"
            style={{
              position: 'absolute',
              bottom: 'calc(100% + 8px)',
              left: '50%',
              transform: 'translateX(-50%)',
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
              padding: 5,
              borderRadius: 12,
              background: 'rgba(255, 255, 255, 0.94)',
              backdropFilter: 'blur(14px)',
              border: '1px solid rgba(15, 23, 42, 0.12)',
              boxShadow: '0 10px 28px rgba(15, 23, 42, 0.18)',
              minWidth: 122,
              zIndex: 50,
            }}
          >
            {WEATHER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                role="menuitemradio"
                aria-checked={weather === opt.id}
                className={`dock-btn ${weather === opt.id ? 'active' : ''}`}
                style={{ width: '100%', justifyContent: 'flex-start', padding: '5px 9px' }}
                onClick={() => {
                  onWeatherChange(opt.id);
                  setWeatherOpen(false);
                }}
                title={opt.title}
              >
                {renderWeatherIcon(opt.id)}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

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
