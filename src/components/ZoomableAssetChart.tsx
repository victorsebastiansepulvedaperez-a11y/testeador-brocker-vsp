import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { Candle } from '../lib/types';
import { calculateEMA } from '../lib/indicators';
import { formatDateTime, formatPrice } from '../utils/format';

interface ZoomableAssetChartProps {
  symbol: string;
  candles: Candle[];
  decimals: number;
  currentPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  expanded?: boolean;
  onExpand?: () => void;
}

export const ZoomableAssetChart: React.FC<ZoomableAssetChartProps> = ({
  symbol,
  candles,
  decimals,
  currentPrice,
  stopLoss,
  takeProfit,
  expanded = false,
  onExpand,
}) => {
  const defaultCount = expanded ? 72 : 36;
  const [visibleCount, setVisibleCount] = useState<number>(defaultCount);
  const [panOffset, setPanOffset] = useState<number>(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const dragStartRef = useRef<{ x: number; startPan: number } | null>(null);

  const clampedCount = useMemo(() => {
    if (candles.length === 0) return defaultCount;
    return Math.max(10, Math.min(candles.length, visibleCount));
  }, [candles.length, visibleCount, defaultCount]);

  const maxPan = useMemo(() => Math.max(0, candles.length - clampedCount), [candles.length, clampedCount]);
  const safePan = Math.min(panOffset, maxPan);

  const { sliceStart, sliceEnd, visibleCandles, ema20Slice } = useMemo(() => {
    const end = Math.max(0, candles.length - safePan);
    const start = Math.max(0, end - clampedCount);
    const closes = candles.map((c) => c.close);
    const ema20All = calculateEMA(closes, 20);
    return {
      sliceStart: start,
      sliceEnd: end,
      visibleCandles: candles.slice(start, end),
      ema20Slice: ema20All.slice(start, end),
    };
  }, [candles, clampedCount, safePan]);

  const handleZoomIn = () => {
    setVisibleCount((prev) => Math.max(10, prev - 8));
  };

  const handleZoomOut = () => {
    const cap = Math.max(36, candles.length);
    setVisibleCount((prev) => Math.min(cap, prev + 12));
  };

  const handleReset = () => {
    setVisibleCount(defaultCount);
    setPanOffset(0);
    setHoverIndex(null);
  };

  const handlePanLeft = () => {
    setPanOffset((prev) => Math.min(maxPan, prev + Math.max(3, Math.round(clampedCount * 0.25))));
  };

  const handlePanRight = () => {
    setPanOffset((prev) => Math.max(0, prev - Math.max(3, Math.round(clampedCount * 0.25))));
  };

  if (visibleCandles.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090D14] text-xs text-slate-500">
        Cargando gráfico de {symbol}...
      </div>
    );
  }

  const width = expanded ? 860 : 420;
  const height = expanded ? 320 : 165;
  const padLeft = 8;
  const padRight = expanded ? 72 : 56;
  const padTop = 10;
  const padBottom = 8;
  const chartWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;

  let minPrice = Math.min(...visibleCandles.map((c) => c.low));
  let maxPrice = Math.max(...visibleCandles.map((c) => c.high));

  if (Number.isFinite(stopLoss) && (stopLoss as number) > 0) {
    const sl = stopLoss as number;
    if (Math.abs(sl - currentPrice) / Math.max(currentPrice, 1e-6) < 0.25) {
      minPrice = Math.min(minPrice, sl);
      maxPrice = Math.max(maxPrice, sl);
    }
  }
  if (Number.isFinite(takeProfit) && (takeProfit as number) > 0) {
    const tp = takeProfit as number;
    if (Math.abs(tp - currentPrice) / Math.max(currentPrice, 1e-6) < 0.25) {
      minPrice = Math.min(minPrice, tp);
      maxPrice = Math.max(maxPrice, tp);
    }
  }

  const span = Math.max(maxPrice - minPrice, maxPrice * 0.0015);
  const yMin = minPrice - span * 0.08;
  const yMax = maxPrice + span * 0.08;
  const toY = (val: number) =>
    padTop + ((yMax - val) / Math.max(yMax - yMin, 1e-9)) * plotHeight;

  const stepX = chartWidth / visibleCandles.length;
  const candleW = Math.max(2, Math.min(12, stepX * 0.62));
  const toX = (i: number) => padLeft + i * stepX + stepX / 2;

  const emaPath = (() => {
    let d = '';
    ema20Slice.forEach((v, i) => {
      if (v === null) return;
      const x = toX(i).toFixed(1);
      const y = toY(v).toFixed(1);
      d += d === '' ? `M ${x} ${y}` : ` L ${x} ${y}`;
    });
    return d;
  })();

  const ticks = Array.from({ length: expanded ? 5 : 4 }, (_, idx) => {
    const denom = expanded ? 4 : 3;
    const val = yMin + ((yMax - yMin) * idx) / denom;
    return { val, y: toY(val) };
  });

  const activeIdx =
    hoverIndex !== null ? Math.min(hoverIndex, visibleCandles.length - 1) : visibleCandles.length - 1;
  const activeCandle = visibleCandles[activeIdx];
  const isZoomedOrPanned = visibleCount !== defaultCount || safePan > 0;

  return (
    <div
      data-testid={`mini-chart-${symbol}`}
      className="space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090D14] p-2"
    >
      {/* Chart Toolbar: OHLC readout + Zoom & Pan controls */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
          {expanded && (
            <span className="text-slate-800 dark:text-slate-200 font-semibold">
              {formatDateTime(activeCandle.time)}
            </span>
          )}
          <span>
            M: <strong className="text-emerald-600 dark:text-emerald-400">{formatPrice(activeCandle.high, decimals)}</strong>
          </span>
          <span>
            m: <strong className="text-rose-600 dark:text-rose-400">{formatPrice(activeCandle.low, decimals)}</strong>
          </span>
          <span>
            C: <strong className="text-slate-900 dark:text-white">{formatPrice(activeCandle.close, decimals)}</strong>
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePanLeft}
            disabled={safePan >= maxPan}
            title="Desplazar atrás en el gráfico"
            aria-label={`Desplazar atrás gráfico de ${symbol}`}
            className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <ChevronLeft className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={handlePanRight}
            disabled={safePan === 0}
            title="Ir hacia velas recientes"
            aria-label={`Desplazar adelante gráfico de ${symbol}`}
            className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <ChevronRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={clampedCount >= candles.length}
            title="Alejar zoom (ver más velas)"
            aria-label={`Alejar zoom de ${symbol}`}
            className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={clampedCount <= 10}
            title="Acercar zoom (ampliar velas)"
            aria-label={`Acercar zoom de ${symbol}`}
            className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          {isZoomedOrPanned && (
            <button
              type="button"
              onClick={handleReset}
              title="Restablecer zoom"
              aria-label={`Restablecer zoom de ${symbol}`}
              className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              title="Ampliar gráfico"
              aria-label={`Ampliar gráfico de ${symbol}`}
              className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-emerald-600 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Zoomable & Draggable SVG Candlestick Chart */}
      <div
        className="relative w-full overflow-hidden rounded cursor-grab active:cursor-grabbing"
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            if (e.deltaY < 0) handleZoomIn();
            else handleZoomOut();
          }
        }}
        onPointerDown={(e) => {
          dragStartRef.current = { x: e.clientX, startPan: safePan };
        }}
        onPointerMove={(e) => {
          if (!dragStartRef.current) return;
          const dx = e.clientX - dragStartRef.current.x;
          const candleShift = Math.round(dx / Math.max(6, stepX));
          setPanOffset(Math.max(0, Math.min(maxPan, dragStartRef.current.startPan + candleShift)));
        }}
        onPointerUp={() => {
          dragStartRef.current = null;
        }}
        onPointerLeave={() => {
          dragStartRef.current = null;
          setHoverIndex(null);
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto select-none block"
        >
          {ticks.map((t, i) => (
            <g key={i}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={t.y}
                y2={t.y}
                className="stroke-slate-200 dark:stroke-slate-800/80"
                strokeDasharray="2 3"
              />
              <text
                x={width - padRight + 5}
                y={t.y + 3}
                className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
              >
                {formatPrice(t.val, decimals)}
              </text>
            </g>
          ))}

          {/* Stop Loss & Take Profit reference lines */}
          {Number.isFinite(takeProfit) && (takeProfit as number) >= yMin && (takeProfit as number) <= yMax && (
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={toY(takeProfit as number)}
              y2={toY(takeProfit as number)}
              stroke="#10B981"
              strokeWidth="1"
              strokeDasharray="4 3"
              opacity={0.75}
            />
          )}
          {Number.isFinite(stopLoss) && (stopLoss as number) >= yMin && (stopLoss as number) <= yMax && (
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={toY(stopLoss as number)}
              y2={toY(stopLoss as number)}
              stroke="#EF4444"
              strokeWidth="1"
              strokeDasharray="4 3"
              opacity={0.75}
            />
          )}

          {/* EMA 20 */}
          {emaPath && (
            <path d={emaPath} fill="none" stroke="#F59E0B" strokeWidth="1.2" opacity={0.85} />
          )}

          {/* Candlesticks */}
          {visibleCandles.map((c, i) => {
            const x = toX(i);
            const up = c.close >= c.open;
            const color = up ? '#10B981' : '#EF4444';
            const bodyTop = toY(Math.max(c.open, c.close));
            const bodyBot = toY(Math.min(c.open, c.close));
            const bodyH = Math.max(1.5, bodyBot - bodyTop);
            return (
              <g key={`${c.time}-${sliceStart + i}`}>
                <line x1={x} x2={x} y1={toY(c.high)} y2={toY(c.low)} stroke={color} strokeWidth="1.1" />
                <rect
                  x={x - candleW / 2}
                  y={bodyTop}
                  width={candleW}
                  height={bodyH}
                  fill={color}
                  rx={0.8}
                />
              </g>
            );
          })}

          {/* Current live price line + pill */}
          <line
            x1={padLeft}
            x2={width - padRight}
            y1={toY(currentPrice)}
            y2={toY(currentPrice)}
            stroke="#0EA5E9"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
          <rect
            x={width - padRight + 2}
            y={toY(currentPrice) - 7}
            width={padRight - 4}
            height={14}
            rx={3}
            fill="#0284C7"
          />
          <text
            x={width - padRight + 5}
            y={toY(currentPrice) + 3}
            className="fill-white text-[9px] font-mono font-semibold"
          >
            {formatPrice(currentPrice, decimals)}
          </text>

          {/* Hover crosshair */}
          {hoverIndex !== null && hoverIndex < visibleCandles.length && (
            <line
              x1={toX(hoverIndex)}
              x2={toX(hoverIndex)}
              y1={padTop}
              y2={height - padBottom}
              className="stroke-slate-400 dark:stroke-slate-500"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          )}

          {visibleCandles.map((c, i) => (
            <rect
              key={`hit-${sliceStart + i}-${c.time}`}
              x={padLeft + i * stepX}
              y={0}
              width={stepX}
              height={height}
              fill="transparent"
              onMouseEnter={() => setHoverIndex(i)}
            />
          ))}
        </svg>
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400">
        <span>
          Velas {sliceStart + 1}–{sliceEnd} de {candles.length}
        </span>
        <span>Arrastra para mover · Ctrl+Rueda zoom</span>
      </div>
    </div>
  );
};
