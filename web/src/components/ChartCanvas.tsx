import type { ChartConfiguration, ChartType, DefaultDataPoint } from 'chart.js';
import { type CSSProperties, useEffect, useRef } from 'react';
import { createSafeChart } from '../lib/chartBuilders';

export interface ChartCanvasProps<TType extends ChartType, TData = DefaultDataPoint<TType>> {
  config: ChartConfiguration<TType, TData>;
  ariaLabel: string;
  className?: string;
  style?: CSSProperties;
}

export function ChartCanvas<TType extends ChartType, TData = DefaultDataPoint<TType>>({
  config,
  ariaLabel,
  className,
  style,
}: ChartCanvasProps<TType, TData>) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const chart = createSafeChart(canvasRef.current, config);
    return () => {
      chart?.destroy();
    };
  }, [config]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel}
      className={className}
      style={style}
    />
  );
}
