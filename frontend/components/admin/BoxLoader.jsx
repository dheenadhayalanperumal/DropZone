"use client";

import BoxArt from "../BoxArt";
import styles from "./BoxLoader.module.css";

/** Bouncing-box loader for the admin (stands in for Spin-to-Win's wheel loader). */
export default function BoxLoader({ label = "Loading", caption, fullscreen = false }) {
  return (
    <div className={fullscreen ? styles.fullscreen : styles.inline} role="status" aria-live="polite">
      <div className={styles.box} aria-hidden="true">
        <BoxArt />
      </div>
      <span className={styles.shadow} aria-hidden="true" />
      {caption !== null && (
        <p className={styles.caption} aria-hidden="true">
          {caption ?? label}
          <span className={styles.track}><span className={styles.fill} /></span>
        </p>
      )}
      <span className="srOnly">{label}</span>
    </div>
  );
}
