"use client";

import { useMemo, useRef, useState, type PointerEvent } from "react";
import {
  formatFullDotDate,
  formatShortPointDate,
} from "@/app/_components/assetMessages";
import { formatWon } from "@/app/_components/budgetMessages";
import { ChartDataTable } from "@/app/_components/ChartDataTable";
import {
  computeSignedRangeAxis,
  formatAxisTick,
  handleSliderKeyDown,
  pickTickIndices,
  useContainerWidth,
} from "@/app/_components/lineChartUtils";
import type { CompareUnit, NetWorthPoint } from "@/shared/asset";
import styles from "./SpendingTrendCard.module.css";

export interface NetWorthChartProps {
  points: NetWorthPoint[];
  unit: CompareUnit;
}

const SVG_HEIGHT = 200;
const PLOT_TOP = 16;
const PLOT_BOTTOM = 168;
const PLOT_RIGHT_PAD = 12;
const PLOT_H = PLOT_BOTTOM - PLOT_TOP;

export function NetWorthChart({ points, unit }: NetWorthChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const chartWidth = useContainerWidth(wrapRef, 320);

  const nonNullIndices = useMemo(
    () =>
      points
        .map((p, idx) => (p.value !== null ? idx : -1))
        .filter((idx) => idx >= 0),
    [points],
  );

  const latestIdx = nonNullIndices[nonNullIndices.length - 1] ?? 0;
  const [selectedPos, setSelectedPos] = useState<number>(Math.max(0, nonNullIndices.length - 1));
  const clampedPos = Math.min(Math.max(0, selectedPos), Math.max(0, nonNullIndices.length - 1));
  const activeIdx = nonNullIndices[clampedPos] ?? latestIdx;

  if (nonNullIndices.length < 2) {
    return (
      <section className={styles.card} aria-labelledby="networth-chart-title">
        <div className={styles.header}>
          <h2 id="networth-chart-title" className={styles.title}>
            순자산 추이
          </h2>
        </div>
        <div className={styles.noticeRow}>
          <span>기록이 두 기간 이상 쌓이면 순자산 추이를 그래프로 보여드려요.</span>
        </div>
      </section>
    );
  }

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const idx of nonNullIndices) {
    const v = points[idx]?.value;
    if (v !== null && v !== undefined) {
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }
  const axis = computeSignedRangeAxis(minVal, maxVal);
  const maxAbs = Math.max(Math.abs(axis.yMin), Math.abs(axis.yMax));
  const tickLabels = axis.ticks.map((t) => formatAxisTick(t, maxAbs));

  const maxTickChars = Math.max(...tickLabels.map((l) => l.length), 2);
  const plotLeft = Math.min(88, Math.max(46, maxTickChars * 8 + 14));
  const plotRight = Math.max(plotLeft + 40, chartWidth - PLOT_RIGHT_PAD);
  const plotW = plotRight - plotLeft;

  const totalCount = points.length;
  const xAt = (idx: number): number => {
    if (totalCount <= 1) return plotLeft;
    return plotLeft + (idx / (totalCount - 1)) * plotW;
  };

  const yAt = (val: number): number => {
    return PLOT_BOTTOM - ((val - axis.yMin) / (axis.yMax - axis.yMin)) * PLOT_H;
  };

  // Split into contiguous non-null segments so null periods have no line
  const segments: Array<Array<{ idx: number; value: number }>> = [];
  let curSeg: Array<{ idx: number; value: number }> = [];
  for (let i = 0; i < points.length; i++) {
    const val = points[i]?.value;
    if (val !== null && val !== undefined) {
      curSeg.push({ idx: i, value: val });
    } else if (curSeg.length > 0) {
      segments.push(curSeg);
      curSeg = [];
    }
  }
  if (curSeg.length > 0) segments.push(curSeg);

  const maxXLabels = chartWidth < 360 ? 4 : 6;
  const xTickIndices = pickTickIndices(totalCount, maxXLabels);

  function updateFromPointer(event: PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg || nonNullIndices.length === 0) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const localX = event.clientX - rect.left;
    let bestPos = clampedPos;
    let bestDist = Infinity;
    for (let p = 0; p < nonNullIndices.length; p++) {
      const ptIdx = nonNullIndices[p] ?? 0;
      const d = Math.abs(xAt(ptIdx) - localX);
      if (d < bestDist) {
        bestDist = d;
        bestPos = p;
      }
    }
    setSelectedPos(bestPos);
  }

  function handlePointerLeave(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerType === "mouse") {
      setSelectedPos(nonNullIndices.length - 1);
    }
  }

  const activePoint = points[activeIdx];
  const activeDate = activePoint ? formatFullDotDate(activePoint.date) : "";
  const activeVal = activePoint?.value ?? 0;
  const sliderValueText = `${activeDate} 순자산 ${formatWon(activeVal)}`;

  const tableRows = points.map((pt) => [
    formatFullDotDate(pt.date),
    pt.value !== null ? formatWon(pt.value) : "기록 없음",
  ]);

  return (
    <section className={styles.card} aria-labelledby="networth-chart-title">
      <div className={styles.header}>
        <h2 id="networth-chart-title" className={styles.title}>
          순자산 추이
        </h2>
      </div>

      <div className={styles.readout}>
        <span className={styles.readoutItem}>
          <span className={styles.readoutLabel}>{activeDate}</span>
          <span className={styles.readoutVal}>{formatWon(activeVal)}</span>
        </span>
      </div>

      <div ref={wrapRef} className={styles.chartWrap} style={{ height: `${SVG_HEIGHT}px` }}>
        <svg
          ref={svgRef}
          className={styles.svg}
          width={chartWidth}
          height={SVG_HEIGHT}
          viewBox={`0 0 ${chartWidth} ${SVG_HEIGHT}`}
          tabIndex={0}
          role="slider"
          aria-label="순자산 추이 기간 선택"
          aria-valuemin={1}
          aria-valuemax={nonNullIndices.length}
          aria-valuenow={clampedPos + 1}
          aria-valuetext={sliderValueText}
          onPointerMove={updateFromPointer}
          onPointerDown={updateFromPointer}
          onPointerLeave={handlePointerLeave}
          onKeyDown={(e) =>
            handleSliderKeyDown(e, 0, nonNullIndices.length - 1, setSelectedPos)
          }
        >
          {axis.ticks.map((tick, idx) => {
            const y = yAt(tick);
            const isZeroLine = tick === 0 && axis.yMin < 0 && axis.yMax > 0;
            return (
              <g key={tick}>
                <line
                  x1={plotLeft}
                  y1={y}
                  x2={plotRight}
                  y2={y}
                  stroke={isZeroLine ? "var(--border-strong)" : "var(--chart-grid)"}
                  strokeWidth={isZeroLine ? "1.5" : "1"}
                />
                <text
                  x={plotLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className={styles.axisText}
                >
                  {tickLabels[idx]}
                </text>
              </g>
            );
          })}

          {xTickIndices.map((idx) => {
            const pt = points[idx];
            if (!pt) return null;
            return (
              <text
                key={idx}
                x={xAt(idx)}
                y={PLOT_BOTTOM + 22}
                textAnchor={idx === 0 ? "start" : idx === totalCount - 1 ? "end" : "middle"}
                className={styles.axisText}
              >
                {formatShortPointDate(pt.date, unit)}
              </text>
            );
          })}

          <line
            x1={xAt(activeIdx)}
            y1={PLOT_TOP}
            x2={xAt(activeIdx)}
            y2={PLOT_BOTTOM}
            stroke="var(--border-strong)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {segments.map((seg, sIdx) =>
            seg.length >= 2 ? (
              <polyline
                key={sIdx}
                fill="none"
                stroke="var(--chart-primary)"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={seg.map((pt) => `${xAt(pt.idx).toFixed(1)},${yAt(pt.value).toFixed(1)}`).join(" ")}
              />
            ) : seg[0] ? (
              <circle
                key={sIdx}
                cx={xAt(seg[0].idx)}
                cy={yAt(seg[0].value)}
                r="4"
                fill="var(--chart-primary)"
              />
            ) : null,
          )}

          {nonNullIndices.map((idx) => {
            const v = points[idx]?.value;
            if (v === null || v === undefined) return null;
            const isActive = idx === activeIdx;
            return (
              <circle
                key={idx}
                cx={xAt(idx)}
                cy={yAt(v)}
                r={isActive ? "5" : "3.5"}
                fill={isActive ? "var(--chart-primary)" : "var(--bg-surface)"}
                stroke={isActive ? "var(--bg-surface)" : "var(--chart-primary)"}
                strokeWidth="2"
              />
            );
          })}
        </svg>
      </div>

      <p className={styles.kbdHint}>
        방향키, Home, End 키로 기간별 순자산을 확인할 수 있어요.
      </p>

      <ChartDataTable headers={["날짜", "순자산"]} rows={tableRows} />
    </section>
  );
}
