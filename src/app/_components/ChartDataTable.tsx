import styles from "./ChartDataTable.module.css";

export interface ChartDataTableProps {
  headers: string[];
  rows: string[][];
  summaryLabel?: string;
}

export function ChartDataTable({
  headers,
  rows,
  summaryLabel = "표로 보기",
}: ChartDataTableProps) {
  return (
    <details className={styles.details}>
      <summary className={styles.summary}>{summaryLabel}</summary>
      <div className={styles.wrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              {headers.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, rIdx) => (
              <tr key={rIdx}>
                {cells.map((cell, cIdx) => (
                  <td key={cIdx}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
