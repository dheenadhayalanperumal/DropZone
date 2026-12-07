"use client";

import BoxArt from "./BoxArt";
import styles from "./BoxStage.module.css";

/**
 * The drop stage: the cardboard box on a lit pedestal, in the Spin-to-Win
 * "casino room" look. States:
 *   idle     — gentle bob, accent halo pulses (tap invites an open)
 *   armed    — first tap of a double-tap: quick wiggle
 *   opening  — rattles while the server decides, lights race the ring
 *   open     — lid bursts open with light rays
 *   locked / missed — dimmed, no halo
 */
export default function BoxStage({ state = "idle", disabled, onTap, label, size = 232 }) {
  const open = state === "open";
  return (
    <div className={`${styles.stage} ${styles[state] || ""}`} style={{ "--box-size": `${size}px` }}>
      <span className={styles.halo} aria-hidden />
      <span className={styles.ring} aria-hidden>
        {Array.from({ length: 18 }, (_, i) => (
          <i key={i} style={{ transform: `rotate(${i * 20}deg) translateY(calc(var(--box-size) * -0.62))`, animationDelay: `${i * 0.06}s` }} />
        ))}
      </span>
      {open && (
        <span className={styles.rays} aria-hidden>
          {Array.from({ length: 12 }, (_, i) => (
            <i key={i} style={{ transform: `rotate(${i * 30}deg)` }} />
          ))}
        </span>
      )}
      <button
        type="button"
        className={styles.box}
        onClick={onTap}
        disabled={disabled}
        aria-label={label || (open ? "Opened box" : "Open today's box")}
      >
        <BoxArt open={open} />
      </button>
      <span className={styles.shadow} aria-hidden />
    </div>
  );
}
