import React, { useMemo, useState } from 'react';
import type { Candle, TechnicalSnapshot } from '../lib/types';
import {
  calculateBollingerBands,
  calculateEMA,
  calculateMACD,
  calculateRSI,
} from '../lib/indicators';
import { formatDateTime, formatPrice } from '../utils/format';

interface CandlestickChartProps {
  candles: Candle[];
  decimals: number;
  snapshot: TechnicalSnapshot;
  showEMA: boolean;
  showBollinger: boolean;
  showRSI: boolean;
  showMACD: boolean;
  showTargets: boolean;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  decimals,
  snapshot,
  showEMA,
  showBollinger,
  showRSI,
  showMACD,
  showTargets,
}) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const visibleCandles = useMemo(() => candles.slice(-72), [candles]);

  const series = useMemo(() => {
    const closes = candles.map((c) => c.close);
    const ema20All = calculateEMA(closes, 20);
    const ema50All = calculateEMA(closes, 50);
    const bbAll = calculateBollingerBands(closes, 20, 2);
    const rsiAll = calculateRSI(closes, 14);
    const macdAll = calculateMACD(closes, 12, 26, 9);

    const offset = Math.max(0, candles.length - visibleCandles.length);
    return {
      ema20: ema20All.slice(offset),
      ema50: ema50All.slice(offset),
      bb: bbAll.slice(offset),
      rsi: rsiAll.slice(offset),
      macd: {
        macd: macdAll.macd.slice(offset),
        signal: macdAll.signal.slice(offset),
        histogram: macdAll.histogram.slice(offset),
      },
    };
  }, [candles, visibleCandles.length]);

  if (visibleCandles.length === 0) {
    return (
      <div className="flex h-80 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-sm text-slate-500">
        Cargando velas históricas...
      </div>
    );
  }

  const width = 920;
  const priceHeight = 320;
  const volumeHeight = 52;
  const rsiHeight = showRSI ? 78 : 0;
  const macdHeight = showMACD ? 82 : 0;
  const padLeft = 12;
  const padRight = 84;
  const padTop = 16;
  const chartWidth = width - padLeft - padRight;

  // Price bounds including overlays and target lines
  let minPrice = Math.min(...visibleCandles.map((c) => c.low));
  let maxPrice = Math.max(...visibleCandles.map((c) => c.high));

  if (showBollinger) {
    series.bb.forEach((b) => {
      if (b.lower !== null) minPrice = Math.min(minPrice, b.lower);
      if (b.upper !== null) maxPrice = Math.max(maxPrice, b.upper);
    });
  }
  if (showTargets && snapshot.suggestedEntry > 0) {
    minPrice = Math.min(minPrice, snapshot.suggestedStopLoss);
    maxPrice = Math.max(maxPrice, snapshot.suggestedTakeProfit);
  }

  const priceSpan = Math.max(maxPrice - minPrice, maxPrice * 0.002);
  const yMin = minPrice - priceSpan * 0.08;
  const yMax = maxPrice + priceSpan * 0.08;
  const toPriceY = (val: number) =>
    padTop + ((yMax - val) / Math.max(yMax - yMin, 1e-9)) * (priceHeight - padTop - 8);

  const maxVol = Math.max(...visibleCandles.map((c) => c.volume), 1);
  const stepX = chartWidth / visibleCandles.length;
  const candleBodyW = Math.max(3, Math.min(9, stepX * 0.62));
  const toX = (i: number) => padLeft + i * stepX + stepX / 2;

  const buildPath = (vals: (number | null)[], yMapper: (v: number) => number) => {
    let d = '';
    vals.forEach((v, i) => {
      if (v === null) return;
      const x = toX(i).toFixed(1);
      const y = yMapper(v).toFixed(1);
      d += d === '' ? `M ${x} ${y}` : ` L ${x} ${y}`;
    });
    return d;
  };

  const priceTicks = Array.from({ length: 5 }, (_, idx) => {
    const val = yMin + ((yMax - yMin) * idx) / 4;
    return { val, y: toPriceY(val) };
  });

  const activeIdx = hoverIndex !== null ? hoverIndex : visibleCandles.length - 1;
  const activeCandle = visibleCandles[activeIdx];
  const activeRsi = series.rsi[activeIdx];
  const activeMacdHist = series.macd.histogram[activeIdx];

  const volumeTop = priceHeight + 4;
  const rsiTop = volumeTop + volumeHeight + (showRSI ? 12 : 0);
  const macdTop = rsiTop + rsiHeight + (showMACD ? 12 : 0);
  const totalHeight = macdTop + macdHeight + 18;

  // MACD range
  const macdVals: number[] = [];
  series.macd.macd.forEach((v) => v !== null && macdVals.push(v));
  series.macd.signal.forEach((v) => v !== null && macdVals.push(v));
  series.macd.histogram.forEach((v) => v !== null && macdVals.push(v));
  const macdAbsMax = Math.max(0.0001, ...macdVals.map((v) => Math.abs(v)));
  const toMacdY = (v: number) => macdTop + macdHeight / 2 - (v / macdAbsMax) * (macdHeight * 0.42);
  const toRsiY = (v: number) => rsiTop + ((100 - v) / 100) * (rsiHeight - 10) + 5;

  return (
    <div className="space-y-2">
      {/* Live OHLCV Crosshair Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-slate-800 dark:text-slate-200 font-medium">
            {formatDateTime(activeCandle.time)}
          </span>
          <span>
            A: <strong className="text-slate-900 dark:text-slate-100">{formatPrice(activeCandle.open, decimals)}</strong>
          </span>
          <span>
            Máx: <strong className="text-emerald-600 dark:text-emerald-400">{formatPrice(activeCandle.high, decimals)}</strong>
          </span>
          <span>
            Mín: <strong className="text-rose-600 dark:text-rose-400">{formatPrice(activeCandle.low, decimals)}</strong>
          </span>
          <span>
            C: <strong className="text-slate-900 dark:text-slate-100">{formatPrice(activeCandle.close, decimals)}</strong>
          </span>
          <span>
            Vol: <strong className="text-slate-800 dark:text-slate-200">{activeCandle.volume.toLocaleString('es-MX')}</strong>
          </span>
        </div>
        <div className="flex items-center gap-3">
          {showRSI && activeRsi !== null && (
            <span>
              RSI(14): <strong className="text-amber-600 dark:text-amber-400">{activeRsi.toFixed(1)}</strong>
            </span>
          )}
          {showMACD && activeMacdHist !== null && (
            <span>
              MACD Hist:{' '}
              <strong className={activeMacdHist >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                {activeMacdHist.toFixed(3)}
              </strong>
            </span>
          )}
        </div>
      </div>

      <div className="relative w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090D14]">
        <svg
          data-testid="candlestick-chart"
          viewBox={`0 0 ${width} ${totalHeight}`}
          className="w-full h-auto select-none block"
          onMouseLeave={() => setHoverIndex(null)}
        >
          {/* Price Grid & Y Axis */}
          {priceTicks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={t.y}
                y2={t.y}
                className="stroke-slate-200 dark:stroke-slate-800/80"
                strokeDasharray="3 3"
              />
              <text
                x={width - padRight + 8}
                y={t.y + 4}
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
              >
                {formatPrice(t.val, decimals)}
              </text>
            </g>
          ))}

          {/* Target Lines: Take Profit, Stop Loss, Current Price */}
          {showTargets && snapshot.suggestedEntry > 0 && (
            <g>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={toPriceY(snapshot.suggestedTakeProfit)}
                y2={toPriceY(snapshot.suggestedTakeProfit)}
                stroke="#10B981"
                strokeWidth="1.2"
                strokeDasharray="5 4"
              />
              <text
                x={padLeft + 6}
                y={toPriceY(snapshot.suggestedTakeProfit) - 4}
                className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-mono font-semibold"
              >
                TP {formatPrice(snapshot.suggestedTakeProfit, decimals)}
              </text>

              <line
                x1={padLeft}
                x2={width - padRight}
                y1={toPriceY(snapshot.suggestedStopLoss)}
                y2={toPriceY(snapshot.suggestedStopLoss)}
                stroke="#EF4444"
                strokeWidth="1.2"
                strokeDasharray="5 4"
              />
              <text
                x={padLeft + 6}
                y={toPriceY(snapshot.suggestedStopLoss) - 4}
                className="fill-rose-600 dark:fill-rose-400 text-[10px] font-mono font-semibold"
              >
                SL {formatPrice(snapshot.suggestedStopLoss, decimals)}
              </text>
            </g>
          )}

          {/* Bollinger Bands */}
          {showBollinger && (
            <g opacity={0.85}>
              <path
                d={buildPath(
                  series.bb.map((b) => b.upper),
                  toPriceY,
                )}
                fill="none"
                stroke="#6366F1"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
              <path
                d={buildPath(
                  series.bb.map((b) => b.lower),
                  toPriceY,
                )}
                fill="none"
                stroke="#6366F1"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            </g>
          )}

          {/* EMA 20 & EMA 50 */}
          {showEMA && (
            <g>
              <path
                d={buildPath(series.ema20, toPriceY)}
                fill="none"
                stroke="#F59E0B"
                strokeWidth="1.6"
              />
              <path
                d={buildPath(series.ema50, toPriceY)}
                fill="none"
                stroke="#38BDF8"
                strokeWidth="1.6"
              />
            </g>
          )}

          {/* Candlesticks & Volume Bars */}
          {visibleCandles.map((c, i) => {
            const x = toX(i);
            const isUp = c.close >= c.open;
            const color = isUp ? '#10B981' : '#EF4444';
            const bodyTop = toPriceY(Math.max(c.open, c.close));
            const bodyBot = toPriceY(Math.min(c.open, c.close));
            const bodyH = Math.max(1.5, bodyBot - bodyTop);
            const wickTop = toPriceY(c.high);
            const wickBot = toPriceY(c.low);
            const volH = (c.volume / maxVol) * (volumeHeight - 6);

            return (
              <g key={c.time}>
                <line x1={x} x2={x} y1={wickTop} y2={wickBot} stroke={color} strokeWidth="1.2" />
                <rect
                  x={x - candleBodyW / 2}
                  y={bodyTop}
                  width={candleBodyW}
                  height={bodyH}
                  fill={color}
                  rx={1}
                />
                <rect
                  x={x - candleBodyW / 2}
                  y={volumeTop + volumeHeight - volH}
                  width={candleBodyW}
                  height={volH}
                  fill={color}
                  opacity={0.35}
                />
              </g>
            );
          })}

          {/* Current Price Line */}
          <line
            x1={padLeft}
            x2={width - padRight}
            y1={toPriceY(snapshot.price)}
            y2={toPriceY(snapshot.price)}
            stroke="#0EA5E9"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
          <rect
            x={width - padRight + 2}
            y={toPriceY(snapshot.price) - 9}
            width={72}
            height={18}
            rx={4}
            fill="#0284C7"
          />
          <text
            x={width - padRight + 8}
            y={toPriceY(snapshot.price) + 4}
            className="fill-white text-[10px] font-mono font-semibold"
          >
            {formatPrice(snapshot.price, decimals)}
          </text>

          {/* RSI Subpanel */}
          {showRSI && (
            <g>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={rsiTop}
                y2={rsiTop}
                className="stroke-slate-200 dark:stroke-slate-800"
              />
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={toRsiY(70)}
                y2={toRsiY(70)}
                stroke="#EF4444"
                strokeOpacity={0.4}
                strokeDasharray="3 3"
              />
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={toRsiY(30)}
                y2={toRsiY(30)}
                stroke="#10B981"
                strokeOpacity={0.4}
                strokeDasharray="3 3"
              />
              <path d={buildPath(series.rsi, toRsiY)} fill="none" stroke="#F59E0B" strokeWidth="1.5" />
              <text
                x={width - padRight + 8}
                y={rsiTop + 14}
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
              >
                RSI 70
              </text>
              <text
                x={width - padRight + 8}
                y={rsiTop + rsiHeight - 8}
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
              >
                RSI 30
              </text>
            </g>
          )}

          {/* MACD Subpanel */}
          {showMACD && (
            <g>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={macdTop}
                y2={macdTop}
                className="stroke-slate-200 dark:stroke-slate-800"
              />
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={toMacdY(0)}
                y2={toMacdY(0)}
                className="stroke-slate-300 dark:stroke-slate-700"
              />
              {series.macd.histogram.map((h, i) => {
                if (h === null) return null;
                const x = toX(i);
                const zeroY = toMacdY(0);
                const valY = toMacdY(h);
                const top = Math.min(zeroY, valY);
                const height = Math.max(1, Math.abs(valY - zeroY));
                return (
                  <rect
                    key={i}
                    x={x - candleBodyW / 2}
                    y={top}
                    width={candleBodyW}
                    height={height}
                    fill={h >= 0 ? '#10B981' : '#EF4444'}
                    opacity={0.55}
                  />
                );
              })}
              <path
                d={buildPath(series.macd.macd, toMacdY)}
                fill="none"
                stroke="#38BDF8"
                strokeWidth="1.3"
              />
              <path
                d={buildPath(series.macd.signal, toMacdY)}
                fill="none"
                stroke="#F97316"
                strokeWidth="1.3"
              />
              <text
                x={width - padRight + 8}
                y={macdTop + 16}
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
              >
                MACD
              </text>
            </g>
          )}

          {/* Interactive Crosshair Hover Hit Zones */}
          {hoverIndex !== null && (
            <line
              x1={toX(hoverIndex)}
              x2={toX(hoverIndex)}
              y1={padTop}
              y2={totalHeight - 10}
              className="stroke-slate-400 dark:stroke-slate-500"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

          {visibleCandles.map((c, i) => (
            <rect
              key={`hit-${c.time}`}
              x={padLeft + i * stepX}
              y={0}
              width={stepX}
              height={totalHeight}
              fill="transparent"
              onMouseEnter={() => setHoverIndex(i)}
            />
          ))}
        </svg>
      </div>
    </div>
  );
};
