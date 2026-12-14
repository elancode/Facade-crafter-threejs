import React, { useCallback, useEffect, useRef, useState } from 'react';

interface SplitPaneProps {
  left: React.ReactNode;
  right: React.ReactNode;
  initialRatio?: number;
  fixedLeftWidth?: number;
  leftCollapsed?: boolean;
  onToggleLeftCollapsed?: () => void;
  expandLabel?: string;
}

export const SplitPane: React.FC<SplitPaneProps> = ({
  left,
  right,
  initialRatio = 0.5,
  fixedLeftWidth,
  leftCollapsed = false,
  onToggleLeftCollapsed,
  expandLabel = 'Massing Studio',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [ratio, setRatio] = useState(initialRatio);
  const [dragging, setDragging] = useState(false);

  const onPointerMove = useCallback((e: PointerEvent) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = (e.clientX - rect.left) / Math.max(1, rect.width);
    setRatio(Math.max(0.24, Math.min(0.76, next)));
  }, []);

  const onPointerUp = useCallback(() => {
    setDragging(false);
  }, []);

  useEffect(() => {
    if (!dragging) return;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [dragging, onPointerMove, onPointerUp]);

  const isFixed = typeof fixedLeftWidth === 'number';
  const collapsed = !isFixed && leftCollapsed;

  useEffect(() => {
    // Notify WebGPU/Three.js viewports to resize cleanly whenever the left pane collapses or expands
    const id = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    return () => window.cancelAnimationFrame(id);
  }, [collapsed]);

  return (
    <div ref={containerRef} className="split-container">
      <div
        className="split-pane"
        style={
          isFixed
            ? { width: `${fixedLeftWidth}px`, flexShrink: 0 }
            : collapsed
              ? { width: '0px', flexShrink: 0, overflow: 'hidden', pointerEvents: 'none' }
              : { width: `${ratio * 100}%` }
        }
      >
        {left}
      </div>

      {!isFixed && !collapsed && (
        <div
          className={`split-divider ${dragging ? 'dragging' : ''}`}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDoubleClick={() => setRatio(0.5)}
          title="Drag to resize split view · Double-click to reset 50/50"
          style={{ position: 'relative' }}
        >
          <div className="split-divider-grip" />
          {onToggleLeftCollapsed && (
            <button
              type="button"
              onClick={onToggleLeftCollapsed}
              title={`Minimize ${expandLabel}`}
              aria-label={`Minimize ${expandLabel}`}
              style={{
                position: 'absolute',
                top: 14,
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 25,
                width: 24,
                height: 28,
                borderRadius: 999,
                border: '1px solid rgba(15, 23, 42, 0.14)',
                background: 'rgba(255, 255, 255, 0.92)',
                color: '#1e293b',
                boxShadow: '0 4px 12px rgba(15, 23, 42, 0.12)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 11,
                fontWeight: 700,
                padding: 0,
              }}
            >
              ‹
            </button>
          )}
        </div>
      )}

      <div className="split-pane" style={{ flex: 1, position: 'relative' }}>
        {collapsed && onToggleLeftCollapsed && (
          <button
            type="button"
            onClick={onToggleLeftCollapsed}
            title={`Show ${expandLabel}`}
            aria-label={`Show ${expandLabel}`}
            style={{
              position: 'absolute',
              top: 56,
              left: 14,
              zIndex: 25,
              height: 32,
              padding: '0 12px',
              borderRadius: 999,
              border: '1px solid rgba(15, 23, 42, 0.14)',
              background: 'rgba(255, 255, 255, 0.92)',
              backdropFilter: 'blur(10px)',
              color: '#0f172a',
              boxShadow: '0 4px 14px rgba(15, 23, 42, 0.12)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
            }}
          >
            <span style={{ fontSize: 13, lineHeight: 1 }}>›</span>
            <span>{expandLabel}</span>
          </button>
        )}
        {right}
      </div>
    </div>
  );
};
