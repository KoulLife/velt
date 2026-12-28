import styles from "./BrandMark.module.css";

export function BrandMark() {
  return (
    <span className={styles.brand}>
      <span className={styles.badge} aria-hidden="true">
        V
      </span>
      <span>Velt</span>
    </span>
  );
}
