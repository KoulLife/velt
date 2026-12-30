"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ASSET_TYPE_LABELS,
  formatFullDotDate,
  formatSignedWon,
} from "@/app/_components/assetMessages";
import { formatWon } from "@/app/_components/budgetMessages";
import { Button } from "@/app/_components/Button";
import { NetWorthChart } from "@/app/_components/NetWorthChart";
import {
  ASSET_TYPES,
  hasPrincipal,
  MAX_ASSETS,
  type Asset,
  type AssetsView,
  type AssetType,
} from "@/shared/asset";
import { AddAssetDialog, AssetDetailDialog } from "./AssetDialogs";
import styles from "./AssetsClient.module.css";

function AssetRow({
  asset,
  onSelect,
}: {
  asset: Asset;
  onSelect: (a: Asset) => void;
}) {
  const latest = asset.records[0];
  if (!latest) return null;

  const showPrincipalBar = hasPrincipal(asset.type) && latest.principal !== null;
  const principal = latest.principal ?? 0;
  const diff = latest.value - principal;

  let principalPct = 0;
  let gainPct = 0;
  if (showPrincipalBar) {
    const scale = Math.max(latest.value, principal);
    if (scale > 0) {
      if (diff >= 0) {
        principalPct = (principal / scale) * 100;
        gainPct = (diff / scale) * 100;
      } else {
        principalPct = (latest.value / scale) * 100;
        gainPct = 0;
      }
    }
  }

  return (
    <li className={styles.assetItem}>
      <button type="button" className={styles.assetBtn} onClick={() => onSelect(asset)}>
        <div className={styles.assetTop}>
          <span className={styles.assetNameWrap}>
            <span className={styles.assetName}>{asset.name}</span>
            {asset.daysSinceUpdate > 30 && (
              <span className={styles.staleBadge}>{asset.daysSinceUpdate}일 전 기록</span>
            )}
          </span>
          <span className={styles.assetValue}>{formatWon(latest.value)}</span>
        </div>

        {showPrincipalBar && (
          <>
            {(latest.value > 0 || principal > 0) && (
              <div
                className={styles.barTrack}
                role="img"
                aria-label={
                  diff > 0
                    ? `원금 ${formatWon(principal)}, 불어난 돈 ${formatWon(diff)}`
                    : diff < 0
                      ? `원금 ${formatWon(principal)}, 줄어든 돈 ${formatWon(Math.abs(diff))}`
                      : `원금 ${formatWon(principal)}, 변동 없음`
                }
              >
                {principalPct > 0 && (
                  <span className={styles.barPrincipal} style={{ width: `${principalPct}%` }} />
                )}
                {gainPct > 0 && (
                  <span className={styles.barGain} style={{ width: `${gainPct}%` }} />
                )}
              </div>
            )}

            <div className={styles.assetMetaRow}>
              <span>원금 {formatWon(principal)}</span>
              <span className={diff > 0 ? styles.changePositive : undefined}>
                {diff > 0
                  ? `${formatSignedWon(diff)} 불어난 돈`
                  : diff < 0
                    ? `${formatSignedWon(diff)} 줄어든 돈`
                    : "원금과 같음"}
              </span>
            </div>
          </>
        )}

        <div className={styles.assetMetaRow}>
          <span>마지막 기록 {formatFullDotDate(latest.date)}</span>
        </div>
      </button>
    </li>
  );
}

export function AssetsClient({ data }: { data: AssetsView }) {
  const [addOpen, setAddOpen] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);

  const selectedAsset = useMemo(
    () => (selectedAssetId ? data.assets.find((a) => a.id === selectedAssetId) ?? null : null),
    [data.assets, selectedAssetId],
  );

  const { groupedActive, zeroAssets } = useMemo(() => {
    const activeByType = new Map<AssetType, Asset[]>();
    const zeros: Asset[] = [];
    for (const asset of data.assets) {
      const latestVal = asset.records[0]?.value ?? 0;
      if (latestVal === 0) {
        zeros.push(asset);
      } else {
        const list = activeByType.get(asset.type) ?? [];
        list.push(asset);
        activeByType.set(asset.type, list);
      }
    }
    const groups = ASSET_TYPES.map((type) => ({
      type,
      items: activeByType.get(type) ?? [],
    })).filter((g) => g.items.length > 0);
    return { groupedActive: groups, zeroAssets: zeros };
  }, [data.assets]);

  const changeReasons = useMemo(() => {
    if (!data.change) return [];
    const items: Array<{ label: string; value: number; positiveStyle: boolean }> = [
      { label: "넣은 돈", value: data.change.contributed, positiveStyle: false },
      {
        label: data.change.grown >= 0 ? "불어난 돈" : "줄어든 돈",
        value: data.change.grown,
        positiveStyle: data.change.grown > 0,
      },
      { label: "새로 적은 자산", value: data.change.added, positiveStyle: false },
      { label: "그 밖의 변화", value: data.change.rest, positiveStyle: false },
    ];
    return items.filter((i) => i.value !== 0);
  }, [data.change]);

  const comparePrefix = data.unit === "week" ? "지난주 말보다" : "지난달 말보다";

  return (
    <div className={styles.wrapper}>
      <div className={styles.headerRow}>
        <h1 className={styles.title}>자산</h1>

        <div className={styles.headerActions}>
          {data.netWorth !== null && (
            <div className={styles.segmented} role="group" aria-label="비교 단위">
              <Link
                href="/assets?unit=month"
                className={`${styles.segLink} ${
                  data.unit === "month" ? styles.segLinkActive : ""
                }`}
                aria-current={data.unit === "month" ? "page" : undefined}
              >
                월
              </Link>
              <Link
                href="/assets?unit=week"
                className={`${styles.segLink} ${
                  data.unit === "week" ? styles.segLinkActive : ""
                }`}
                aria-current={data.unit === "week" ? "page" : undefined}
              >
                주
              </Link>
            </div>
          )}

          <Button
            variant="primary"
            size="md"
            onClick={() => setAddOpen(true)}
            disabled={data.assets.length >= MAX_ASSETS}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            자산 추가
          </Button>
        </div>
      </div>

      {data.netWorth === null ? (
        <section className={styles.emptyCard} aria-labelledby="assets-empty-title">
          <h2 id="assets-empty-title" className={styles.emptyTitle}>
            아직 적은 자산이 없어요
          </h2>
          <p className={styles.emptyDesc}>
            주식, 예적금, 현금, 빚을 적어 두면 전체 순자산과 넣은 돈·불어난 돈을 한눈에 볼 수
            있어요.
          </p>
          <Button variant="primary" size="md" onClick={() => setAddOpen(true)}>
            자산 적기
          </Button>
        </section>
      ) : (
        <div className={styles.grid}>
          {/* 왼쪽 열: 순자산 히어로 + 추이 그래프 + 달라진 이유 */}
          <div className={styles.col}>
            <section className={styles.heroCard} aria-labelledby="assets-networth-label">
              <div>
                <span id="assets-networth-label" className={styles.heroLabel}>
                  순자산
                </span>
                <p className={styles.heroAmount}>{formatWon(data.netWorth)}</p>
                {data.change && (
                  <p
                    className={`${styles.changeLine} ${
                      data.change.total > 0 ? styles.changePositive : ""
                    }`}
                  >
                    {data.change.total > 0
                      ? `${comparePrefix} ${formatSignedWon(data.change.total)} 늘었어요`
                      : data.change.total < 0
                        ? `${comparePrefix} ${formatSignedWon(data.change.total)} 줄었어요`
                        : `${comparePrefix} 변화가 없어요`}
                  </p>
                )}
              </div>

              <div className={styles.totalsGrid}>
                <div className={styles.totalCell}>
                  <span className={styles.totalLabel}>총 자산</span>
                  <strong className={styles.totalValue}>{formatWon(data.assetTotal)}</strong>
                </div>
                <div className={styles.totalCell}>
                  <span className={styles.totalLabel}>총 빚</span>
                  <strong className={styles.totalValue}>{formatWon(data.debtTotal)}</strong>
                </div>
              </div>
            </section>

            <NetWorthChart points={data.points} unit={data.unit} />

            {data.change && changeReasons.length > 0 && (
              <section className={styles.card} aria-labelledby="assets-reasons-title">
                <div className={styles.cardHeader}>
                  <h2 id="assets-reasons-title" className={styles.cardTitle}>
                    달라진 이유
                  </h2>
                  <span className={styles.cardMeta}>
                    {formatFullDotDate(data.change.since)} 대비
                  </span>
                </div>
                <ul className={styles.reasonList}>
                  {changeReasons.map((r) => (
                    <li key={r.label} className={styles.reasonRow}>
                      <span className={styles.reasonLabel}>{r.label}</span>
                      <span
                        className={`${styles.reasonValue} ${
                          r.positiveStyle ? styles.changePositive : ""
                        }`}
                      >
                        {formatSignedWon(r.value)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          {/* 오른쪽 열: 종류별 자산 목록 + 0원 자산 */}
          <div className={styles.col}>
            {groupedActive.map((group) => {
              const groupSum = group.items.reduce(
                (acc, a) => acc + (a.records[0]?.value ?? 0),
                0,
              );
              return (
                <section
                  key={group.type}
                  className={styles.card}
                  aria-labelledby={`group-${group.type}`}
                >
                  <div className={styles.cardHeader}>
                    <h2 id={`group-${group.type}`} className={styles.cardTitle}>
                      {ASSET_TYPE_LABELS[group.type]}
                    </h2>
                    <span className={styles.cardMeta}>{formatWon(groupSum)}</span>
                  </div>
                  <ul className={styles.assetList}>
                    {group.items.map((asset) => (
                      <AssetRow
                        key={asset.id}
                        asset={asset}
                        onSelect={(a) => setSelectedAssetId(a.id)}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}

            {zeroAssets.length > 0 && (
              <details className={styles.zeroDetails}>
                <summary className={styles.zeroSummary}>
                  0원 자산 ({zeroAssets.length}개)
                </summary>
                <ul className={styles.assetList}>
                  {zeroAssets.map((asset) => (
                    <AssetRow
                      key={asset.id}
                      asset={asset}
                      onSelect={(a) => setSelectedAssetId(a.id)}
                    />
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      )}

      <AddAssetDialog open={addOpen} onClose={() => setAddOpen(false)} today={data.today} />
      <AssetDetailDialog
        asset={selectedAsset}
        onClose={() => setSelectedAssetId(null)}
        today={data.today}
      />
    </div>
  );
}
