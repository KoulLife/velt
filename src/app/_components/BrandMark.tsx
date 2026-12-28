import styles from "./BrandMark.module.css";

export function BrandMark() {
  return (
    <span className={styles.brand}>
      <svg
        className={styles.mark}
        viewBox="0 0 48 48"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M24 39.78 36.77 7.33A21 21 0 1 1 11.23 7.33ZM24 21.22 17.27 4.11A21 21 0 0 1 30.73 4.11Z" />
      </svg>
      <span className={styles.wordmark}>Velt</span>
    </span>
  );
}
