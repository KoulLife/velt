"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type PointerEvent } from "react";
import { formatWon } from "@/app/_components/budgetMessages";
import { ChartDataTable } from "@/app/_components/ChartDataTable";
import {
  computeZeroBasedAxis,
  formatAxisTick,
  handleSliderKeyDown,
  pickTickIndices,
  useContainerWidth,
} from "@/app/_components/lineChartUtils";
import type { BudgetMonth } from "@/shared/budget";
import type { SpendingTrend } from "@/shared/expense";
import styles from "./SpendingTrendCard.module.css";

export interface SpendingTrendCardProps {
  trend: SpendingTrend;
  period: { start: string; end: string };
  previousMonth: BudgetMonth;
  className?: string;
}

const SVG_HEIGHT = 200;
const PLOT_TOP = 16;
const PLOT_BOTTOM = 168;
const PLOT_RIGHT_PAD = 12;
const PLOT_H = PLOT_BOTTOM - PLOT_TOP;

function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1, d ?? 1));
}

function addDaysIso(startIso: string, offsetDays: number): string {
  const dt = parseIsoUtc(startIso);
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const ms = parseIsoUtc(endIso).getTime() - parseIsoUtc(startIso).getTime();
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

function formatMonthDay(iso: string): string {
  const parts = iso.split("-");
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!m || !d) return iso;
  return `${m}.${d}`;
}

function formatKoreanMonthDay(iso: string): string {
  const parts = iso.split("-");
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!m || !d) return iso;
  return `${m}월 ${d}일`;
}

export function SpendingTrendCard({
  trend,
  period,
  previousMonth,
  className,
}: SpendingTrendCardProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const chartWidth = useContainerWidth(wrapRef, 320);

  const currentSpent = trend.current[trend.current.length - 1] ?? 0;
  const hasCurrent = currentSpent > 0;
  const prev = trend.previous;
  const hasAnyData = hasCurrent || prev !== null;

  const currentPeriodDays = useMemo(
    () => diffDaysInclusive(period.start, period.end),
    [period.start, period.end],
  );
  const chartDays = Math.max(currentPeriodDays, trend.current.length, 1);
  const plottedPrev = useMemo(
    () => (prev ? prev.cumulative.slice(0, chartDays) : []),
    [prev, chartDays],
  );

  const tableRowsCount = Math.max(chartDays, prev ? prev.cumulative.length : 0);
  const todayIndex = Math.max(0, Math.min(trend.current.length - 1, chartDays - 1));
  const maxSelectableIndex = Math.max(todayIndex, plottedPrev.length - 1, 0);

  const [selectedIndex, setSelectedIndex] = useState<number>(todayIndex);
  const activeIndex = Math.min(Math.max(0, selectedIndex), maxSelectableIndex);

  let maxVal = 0;
  for (const v of trend.current) if (v > maxVal) maxVal = v;
  for (const v of plottedPrev) if (v > maxVal) maxVal = v;
  const axis = computeZeroBasedAxis(maxVal);
  const tickLabels = axis.ticks.map((t) => formatAxisTick(t, axis.yMax));

  const maxTickChars = Math.max(...tickLabels.map((l) => l.length), 2);
  const plotLeft = Math.min(82, Math.max(42, maxTickChars * 8 + 14));
  const plotRight = Math.max(plotLeft + 40, chartWidth - PLOT_RIGHT_PAD);
  const plotW = plotRight - plotLeft;

  const xAt = (idx: number): number => {
    if (chartDays <= 1) return plotLeft;
    return plotLeft + (idx / (chartDays - 1)) * plotW;
  };

  const yAt = (val: number): number => {
    return PLOT_BOTTOM - (val / axis.yMax) * PLOT_H;
  };

  const currentPoints = trend.current
    .map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`)
    .join(" ");

  const prevPoints = plottedPrev
    .map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`)
    .join(" ");

  const maxXLabels = chartWidth < 340 ? 4 : 5;
  const xTickIndices = useMemo(
    () => pickTickIndices(chartDays, maxXLabels),
    [chartDays, maxXLabels],
  );

  function updateFromPointer(event: PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg || chartDays <= 1) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const localX = event.clientX - rect.left;
    const clamped = Math.min(plotRight, Math.max(plotLeft, localX));
    const ratio = (clamped - plotLeft) / plotW;
    const nearest = Math.round(ratio * (chartDays - 1));
    setSelectedIndex(Math.min(nearest, maxSelectableIndex));
  }

  function handlePointerLeave(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerType === "mouse") {
      setSelectedIndex(todayIndex);
    }
  }

  const selectedCurDate = addDaysIso(period.start, activeIndex);
  const selectedCurVal = activeIndex < trend.current.length ? trend.current[activeIndex] : undefined;
  const selectedPrevDate =
    prev && activeIndex < plottedPrev.length ? addDaysIso(prev.period.start, activeIndex) : null;
  const selectedPrevVal =
    prev && activeIndex < plottedPrev.length ? plottedPrev[activeIndex] : undefined;

  const sliderValueText = useMemo(() => {
    const parts: string[] = [];
    if (selectedCurVal !== undefined) {
      parts.push(`이번 달 ${formatKoreanMonthDay(selectedCurDate)} ${formatWon(selectedCurVal)}`);
    }
    if (selectedPrevVal !== undefined && selectedPrevDate) {
      parts.push(`지난달 ${formatKoreanMonthDay(selectedPrevDate)} ${formatWon(selectedPrevVal)}`);
    }
    return parts.join(", ");
  }, [selectedCurDate, selectedCurVal, selectedPrevDate, selectedPrevVal]);

  const comparisonHeadline = useMemo(() => {
    if (!prev) return null;
    if (prev.difference > 0) {
      return `지난달 이맘때보다 ${formatWon(prev.difference)} 더 썼어요`;
    }
    if (prev.difference < 0) {
      return `지난달 이맘때보다 ${formatWon(Math.abs(prev.difference))} 덜 썼어요`;
    }
    return "지난달 이맘때와 똑같이 썼어요";
  }, [prev]);

  const tableHeaders = prev ? ["날짜", "이번 달", "지난달 날짜", "지난달"] : ["날짜", "이번 달"];
  const tableRows = Array.from({ length: tableRowsCount }, (_, idx) => {
    const curDate = idx < chartDays ? formatMonthDay(addDaysIso(period.start, idx)) : "—";
    const curVal = idx < trend.current.length ? formatWon(trend.current[idx] ?? 0) : "—";
    if (!prev) return [curDate, curVal];
    const prevDate =
      idx < prev.cumulative.length ? formatMonthDay(addDaysIso(prev.period.start, idx)) : "—";
    const prevVal =
      idx < prev.cumulative.length ? formatWon(prev.cumulative[idx] ?? 0) : "—";
    return [curDate, curVal, prevDate, prevVal];
  });

  return (
    <section
      className={`${styles.card} ${className ?? ""}`}
      aria-labelledby="home-trend-title"
    >
      <div className={styles.header}>
        <h2 id="home-trend-title" className={styles.title}>
          쓴 돈의 흐름
        </h2>
      </div>

      {!hasAnyData ? (
        <div className={styles.noticeRow}>
          <span>아직 기록한 지출이 없어요. 지출을 적으면 흐름을 보여드려요.</span>
          <Link href={`/expenses?month=${previousMonth}`} className={styles.noticeLink}>
            지난달 내역 보기
          </Link>
        </div>
      ) : (
        <>
          {prev && comparisonHeadline && (
            <div className={styles.headlineWrap}>
              <p className={styles.headline}>{comparisonHeadline}</p>
              <p className={styles.subline}>
                이번 달 {formatWon(currentSpent)} · 지난달 같은 시점 {formatWon(prev.samePoint)}
              </p>
            </div>
          )}

          <div className={styles.legend} aria-label="그래프 범례">
            <span className={styles.legendItem}>
              <span className={styles.legendLineSolid} aria-hidden="true" />
              이번 달
            </span>
            {prev && (
              <span className={styles.legendItem}>
                <span className={styles.legendLineDashed} aria-hidden="true" />
                지난달
              </span>
            )}
          </div>

          <div className={styles.readout}>
            {selectedCurVal !== undefined && (
              <span className={styles.readoutItem}>
                <span className={styles.readoutLabel}>
                  이번 달 ({formatMonthDay(selectedCurDate)})
                </span>
                <span className={styles.readoutVal}>{formatWon(selectedCurVal)}</span>
              </span>
            )}
            {selectedPrevVal !== undefined && selectedPrevDate && (
              <span className={styles.readoutItem}>
                <span className={styles.readoutLabel}>
                  지난달 ({formatMonthDay(selectedPrevDate)})
                </span>
                <span className={styles.readoutVal}>{formatWon(selectedPrevVal)}</span>
              </span>
            )}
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
              aria-label="쓴 돈의 흐름 날짜 선택"
              aria-valuemin={1}
              aria-valuemax={maxSelectableIndex + 1}
              aria-valuenow={activeIndex + 1}
              aria-valuetext={sliderValueText}
              onPointerMove={updateFromPointer}
              onPointerDown={updateFromPointer}
              onPointerLeave={handlePointerLeave}
              onKeyDown={(e) => handleSliderKeyDown(e, 0, maxSelectableIndex, setSelectedIndex)}
            >
              {axis.ticks.map((tick, idx) => {
                const y = yAt(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={plotLeft}
                      y1={y}
                      x2={plotRight}
                      y2={y}
                      stroke="var(--chart-grid)"
                      strokeWidth="1"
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

              {xTickIndices.map((idx) => (
                <text
                  key={idx}
                  x={xAt(idx)}
                  y={PLOT_BOTTOM + 22}
                  textAnchor={
                    idx === 0 ? "start" : idx === chartDays - 1 ? "end" : "middle"
                  }
                  className={styles.axisText}
                >
                  {formatMonthDay(addDaysIso(period.start, idx))}
                </text>
              ))}

              <line
                x1={xAt(activeIndex)}
                y1={PLOT_TOP}
                x2={xAt(activeIndex)}
                y2={PLOT_BOTTOM}
                stroke="var(--border-strong)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />

              {plottedPrev.length >= 2 && (
                <polyline
                  fill="none"
                  stroke="var(--chart-principal)"
                  strokeWidth="2"
                  strokeDasharray="5 4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={prevPoints}
                />
              )}
              {plottedPrev.length === 1 && (
                <circle
                  cx={xAt(0)}
                  cy={yAt(plottedPrev[0] ?? 0)}
                  r="3.5"
                  fill="var(--chart-principal)"
                />
              )}

              {trend.current.length >= 2 && (
                <polyline
                  fill="none"
                  stroke="var(--chart-primary)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={currentPoints}
                />
              )}

              {selectedPrevVal !== undefined && (
                <circle
                  cx={xAt(activeIndex)}
                  cy={yAt(selectedPrevVal)}
                  r="4"
                  fill="var(--chart-principal)"
                  stroke="var(--bg-surface)"
                  strokeWidth="2"
                />
              )}

              <circle
                cx={xAt(todayIndex)}
                cy={yAt(currentSpent)}
                r="4.5"
                fill="var(--chart-primary)"
                stroke="var(--bg-surface)"
                strokeWidth="2"
              />

              {selectedCurVal !== undefined && activeIndex !== todayIndex && (
                <circle
                  cx={xAt(activeIndex)}
                  cy={yAt(selectedCurVal)}
                  r="4.5"
                  fill="var(--chart-primary)"
                  stroke="var(--bg-surface)"
                  strokeWidth="2"
                />
              )}
            </svg>
          </div>

          <p className={styles.kbdHint}>
            방향키, Home, End 키로 날짜별 금액을 확인할 수 있어요.
          </p>

          {!prev && (
            <div className={styles.noticeRow}>
              <span>지난달 지출을 적으면 비교해 드려요.</span>
              <Link href={`/expenses?month=${previousMonth}`} className={styles.noticeLink}>
                지난달 내역 보기
              </Link>
            </div>
          )}

          {prev && prev.categories.length > 0 && (
            <div className={styles.changesSection}>
              <h3 className={styles.changesTitle}>항목별로 달라진 점</h3>
              <ul className={styles.changesList}>
                {prev.categories.map((cat) => (
                  <li key={cat.id} className={styles.changeRow}>
                    <span className={styles.changeName}>{cat.name}</span>
                    <span className={styles.changeRight}>
                      <span className={styles.changeCurrent}>{formatWon(cat.current)}</span>
                      <span className={styles.changeDiff}>
                        {cat.difference > 0
                          ? `지난달보다 ${formatWon(cat.difference)} 많음`
                          : cat.difference < 0
                            ? `지난달보다 ${formatWon(Math.abs(cat.difference))} 적음`
                            : "지난달과 같음"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <ChartDataTable headers={tableHeaders} rows={tableRows} />
        </>
      )}
    </section>
  );
}
