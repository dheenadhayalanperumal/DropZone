"use client";

import { useReducedMotion, useTime } from "@/lib/clock";
import { easeOutBack, easeOutCubic, progress } from "@/lib/motion";
import styles from "./BoxHero.module.css";

const REEL_PERIOD = 2.6;
const REEL_ROLL = 0.45;

// Shrink long prize names so the reel line never wraps at phone width.
const fit = (label) => `${Math.min(38, Math.max(22, 330 / (String(label).length * 0.62)))}px`;

/**
 * Centre-aligned headline whose second line is a slot reel that rolls
 * through the prizes that can drop in this campaign every 2.6s (ported from
 * the Spin-to-Win hero). `locked` pins the reel on the prize just won.
 */
export default function BoxHero({ badge, title = "Open today’s box", prizes, locked, sceneAt = 0 }) {
  const t = useTime();
  const reduced = useReducedMotion();
  const reel = prizes?.length ? prizes : ["a surprise reward", "every single day"];

  let current;
  let previous = null;
  let roll = 1;
  if (locked) {
    current = locked;
  } else {
    const n = Math.floor(t / REEL_PERIOD);
    current = reel[n % reel.length];
    if (!reduced && n > 0 && reel.length > 1) {
      previous = reel[(n - 1) % reel.length];
      roll = easeOutBack(progress(t - n * REEL_PERIOD, 0, REEL_ROLL), 1.2);
    }
  }

  // Entrance: each line wipes up out of its own mask, staggered.
  const wipe = (start) => (reduced ? 0 : 1 - easeOutCubic(progress(t, sceneAt + start, 0.6)));

  return (
    <div className={styles.hero}>
      {badge && (
        <p className={styles.kicker} style={{ transform: `translateX(${-110 * wipe(0.45)}%)` }}>
          {badge}
        </p>
      )}
      <h1 className={styles.title} aria-label={`${title} — win ${reel.join(", ")}`}>
        <span className={styles.line} aria-hidden>
          <span style={{ transform: `translateY(${105 * wipe(0.1)}%)` }}>{title}</span>
        </span>
        <span className={`${styles.line} ${styles.reel}`} aria-hidden>
          <span style={{ transform: `translateY(${105 * wipe(0.25)}%)` }}>
            {previous && roll < 1 && (
              <span className={styles.slot} style={{ fontSize: fit(previous), transform: `translateY(${-100 * roll}%)` }}>
                {previous}
              </span>
            )}
            <span
              className={`${styles.slot} ${locked ? styles.locked : ""}`}
              style={{ fontSize: fit(current), transform: `translateY(${100 * (1 - roll)}%)` }}
            >
              {current}
            </span>
          </span>
        </span>
      </h1>
    </div>
  );
}
