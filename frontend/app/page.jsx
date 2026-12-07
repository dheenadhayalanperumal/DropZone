"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Header from "@/components/Header";
import BoxHero from "@/components/BoxHero";
import BoxStage from "@/components/BoxStage";
import Button from "@/components/Button";
import Lift from "@/components/Lift";
import SeasonalParticles from "@/components/SeasonalParticles";
import LeadForm from "@/components/screens/LeadForm";
import OtpStep from "@/components/screens/OtpStep";
import WonModal from "@/components/screens/WonModal";
import LoseModal from "@/components/screens/LoseModal";
import CouponWallet from "@/components/screens/CouponWallet";
import AllSet from "@/components/screens/AllSet";
import { api, assetUrl, brandToSettings, getUserToken, setUserToken } from "@/lib/client";
import { now, onTick } from "@/lib/clock";
import * as sound from "@/lib/sound";
import * as haptics from "@/lib/haptics";
import { onAccent } from "@/lib/color";
import { festivalStyle, liveFestival } from "@/lib/theme";
import styles from "./page.module.css";

// Box-open timeline (seconds after the tap): the box rattles while the server
// decides, the lid bursts at OPEN_AT, and the prize card opens REVEAL_GAP later.
const OPEN_AT = 0.85;
const REVEAL_GAP = 0.75;
const RATTLE = [0.08, 0.2, 0.32, 0.44, 0.56, 0.68];
const BOX_CFG = { windup: 0, settle: 0, dur: OPEN_AT, back: 0, overshoot: 0 };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// MySQL "YYYY-MM-DD HH:MM:SS" (UTC) → epoch ms.
const ts = (s) => (s ? new Date(String(s).replace(" ", "T") + (/[zZ+]/.test(s) ? "" : "Z")).getTime() : 0);

/** The drop the stage focuses on: today's window, else the next live/upcoming box. */
function focusDrop(drops) {
  const t = Date.now();
  return (
    drops.find((d) => ts(d.open_at) <= t && t <= ts(d.close_at)) ||
    drops.find((d) => d.status === "available") ||
    drops.find((d) => d.status !== "opened" && d.status !== "missed") ||
    drops[drops.length - 1] ||
    null
  );
}

/** Expiry text: with a time when it's soon (hour-based rewards like "by end of day"). */
function fmtExpiry(ms) {
  if (!ms) return null;
  const soon = ms - Date.now() < 2 * 86400000;
  return new Date(ms).toLocaleString("en-GB", soon
    ? { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }
    : { day: "2-digit", month: "short", year: "numeric" });
}

function toReward(r, drop) {
  if (!r) return null;
  return {
    isWin: true,
    isRare: Boolean(Number(r.is_rare)),
    label: r.title || "A reward",
    code: r.code || "",
    image: assetUrl(r.image),
    store: undefined,
    validUntil: fmtExpiry(r.expires_at ? ts(r.expires_at) : null),
    dropIndex: drop?.drop_index,
  };
}

// Low-end Android: skip the canvas fireworks and ambient particles so the box
// shake + open animation stays smooth (spec 7.5).
function isLowEnd() {
  if (typeof navigator === "undefined") return false;
  const mem = navigator.deviceMemory;
  const cores = navigator.hardwareConcurrency;
  return (mem && mem <= 2) || (cores && cores <= 4 && /Android/i.test(navigator.userAgent));
}

/** "Next box in 05:12:33" until `target` (ms), then a refresh link. */
function Countdown({ target, onReady }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (left === 0) {
    return (
      <button type="button" className={styles.refresh} onClick={onReady}>
        The next box is ready — tap to refresh
      </button>
    );
  }
  const hh = String(Math.floor(left / 3600)).padStart(2, "0");
  const mm = String(Math.floor((left % 3600) / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  return (
    <p className={styles.countdown}>
      Next box in <strong>{hh}:{mm}:{ss}</strong>
    </p>
  );
}

const TILE_ICON = { opened: "✅", available: "📦", missed: "✕", locked: "🔒", past: "·" };

/**
 * 7-day calendar (spec 7.1): past days ✅ opened, today 📦, future 🔒 —
 * labelled with real weekday/date, counted from the activation date.
 */
function WeekStrip({ days, todayIndex }) {
  if (!days?.length) return null;
  const first = new Date(ts(days[0].open_at));
  const opened = days.filter((d) => d.status === "opened").length;
  return (
    <section className={styles.week} aria-label="This week's boxes">
      <div className={styles.weekHead}>
        <h3 className={styles.weekTitle}>{MONTHS[first.getMonth()]} {first.getFullYear()}</h3>
        <p className={styles.weekSub}>{days.some((d) => d.status !== "past") ? `${opened} of ${days.length} opened` : "Resets at midnight"}</p>
      </div>
      <div className={styles.days}>
        {days.map((d) => {
          const date = new Date(ts(d.open_at));
          const isToday = d.drop_index === todayIndex;
          return (
            <div key={d.drop_index} className={`${styles.day} ${isToday ? styles.isToday : ""}`}>
              <span className={styles.dayLabel}>{isToday ? "Today" : date.toLocaleDateString("en-GB", { weekday: "short" })}</span>
              <div className={`${styles.tile} ${styles[`tile_${d.status}`] || ""}`} title={`${d.title} · ${d.status}`}>
                {TILE_ICON[d.status] || "🔒"}
              </div>
              <span className={styles.dayDate}>{date.getDate()}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function Page() {
  const [config, setConfig] = useState(null); // { brand, campaigns, prizes }
  const [configError, setConfigError] = useState(false);
  const [user, setUser] = useState(null);
  const [checkingUser, setCheckingUser] = useState(true);
  const [drops, setDrops] = useState([]);
  const [sheet, setSheet] = useState(null); // null | form | otp
  const [session, setSession] = useState(null); // { sessionId, mobile, devOtp, name }
  const [phase, setPhase] = useState("idle"); // idle | opening | open | won | lost | allset
  const [reward, setReward] = useState(null);
  const [timeline, setTimeline] = useState(null); // { openAt, revealAt }
  const [armed, setArmed] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [soundOn, setSoundOn] = useState(true);
  const [sceneAt, setSceneAt] = useState(0);
  const tapRef = useRef({ n: 0, timer: null });
  const [lowEnd, setLowEnd] = useState(false);
  useEffect(() => setLowEnd(Boolean(isLowEnd())), []);

  const settings = useMemo(() => (config ? brandToSettings(config.brand) : null), [config]);
  const campaign = config?.campaigns?.[0] || null;

  const loadConfig = useCallback(() => {
    setConfigError(false);
    api
      .getConfig()
      .then((d) => {
        setConfig(d);
        setSceneAt(now());
      })
      .catch(() => setConfigError(true));
  }, []);
  useEffect(loadConfig, [loadConfig]);
  useEffect(() => setSoundOn(!sound.isMuted()), []);

  // Returning customer: resume from the saved device token — no form, no OTP.
  useEffect(() => {
    if (!getUserToken()) {
      setCheckingUser(false);
      return;
    }
    api
      .me()
      .then(setUser)
      .catch(() => setUserToken(null))
      .finally(() => setCheckingUser(false));
  }, []);

  useEffect(() => {
    if (settings?.brandName) document.title = `${settings.brandName} — Daily Drop`;
  }, [settings?.brandName]);

  const loadCalendar = useCallback(async () => {
    if (!campaign) return [];
    try {
      const r = await api.calendar(campaign.id);
      setDrops(r.drops || []);
      return r.drops || [];
    } catch (e) {
      if (e.status === 401) setUser(null);
      else setError(e.message);
      return [];
    }
  }, [campaign]);
  useEffect(() => {
    if (user && campaign) loadCalendar();
  }, [user, campaign, loadCalendar]);

  // Festival skin (live by date window, or manually activated in Branding).
  const seasonal = festivalStyle(liveFestival(settings));
  const themeVars = settings
    ? {
        "--brand": seasonal?.themeColor || settings.themeColor,
        "--accent": seasonal?.accentColor || settings.accentColor,
        "--on-accent": onAccent(seasonal?.accentColor || settings.accentColor),
        "--device-bg":
          seasonal?.background ||
          `radial-gradient(circle at 50% -10%, color-mix(in srgb, ${settings.themeColor} 42%, ${settings.backgroundColor}) 0%, ${settings.backgroundColor} 72%)`,
      }
    : undefined;

  const focus = focusDrop(drops);
  const canOpen = Boolean(user && focus?.status === "available" && phase === "idle");

  /* ---------- reveal timeline, painted from the shared clock ---------- */
  useEffect(() => {
    if (!timeline) return;
    return onTick((t) => {
      if (t >= timeline.revealAt) {
        setPhase((p) => (p === "open" || p === "opening" ? (timeline.win ? "won" : "lost") : p));
      } else if (t >= timeline.openAt) {
        setPhase((p) => (p === "opening" ? "open" : p));
      }
    });
  }, [timeline]);

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    sound.setMuted(!next);
    if (!next) haptics.cancel();
    if (next) sound.unlock();
  };

  /** Open `drop` (defaults to today's focus). Must be called from a tap for iOS sound/haptics. */
  const openBox = async (drop = focus) => {
    if (!drop || drop.status !== "available") return;
    if (soundOn) {
      sound.unlock();
      haptics.tap();
    }
    setError("");
    setPhase("opening");
    const t0 = now();
    try {
      const resp = await api.openBox(drop.drop_id);
      const tResp = now();
      const openAt = Math.max(t0 + OPEN_AT, tResp + 0.2);
      const revealAt = openAt + REVEAL_GAP;
      const win = Boolean(resp.reward);
      if (soundOn) {
        const elapsed = tResp - t0;
        const rest = openAt - t0;
        sound.scheduleSpin({ crossings: RATTLE, elapsed, restAt: rest, revealAt: revealAt - t0, win });
        haptics.scheduleSpin({
          crossings: RATTLE.map((c) => c - elapsed).filter((c) => c > 0),
          from: 0,
          to: 0,
          cfg: BOX_CFG,
          restAt: rest - elapsed,
          revealAt: revealAt - t0 - elapsed,
          win,
        });
      }
      setReward(win ? toReward(resp.reward, drop) : { isWin: false, dropIndex: drop.drop_index });
      setTimeline({ openAt, revealAt, win });
    } catch (e) {
      setPhase("idle");
      setError(e.message || "Could not open the box.");
      loadCalendar();
    }
  };

  // Double-tap the box itself to open (single tap wiggles it); the button opens directly.
  const onBoxTap = () => {
    if (!user) {
      setSheet("form");
      return;
    }
    if (!canOpen) return;
    const tap = tapRef.current;
    tap.n += 1;
    if (tap.n === 1) {
      setArmed(true);
      tap.timer = setTimeout(() => {
        tap.n = 0;
        setArmed(false);
      }, 650);
    } else {
      clearTimeout(tap.timer);
      tap.n = 0;
      setArmed(false);
      openBox();
    }
  };

  /* ---------- sign-in ---------- */
  const submitLead = async (payload) => {
    setError("");
    setLoading(true);
    try {
      const d = await api.submitLead({ ...payload, campaign_id: campaign?.id });
      setSession(d);
      setSheet("otp");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    try {
      const d = await api.resend(session.sessionId);
      setSession((s) => ({ ...s, devOtp: d.devOtp }));
    } catch (e) {
      setError(e.message);
    }
  };

  const verify = async (code) => {
    // Inside the tap: unlock audio now so the open that follows can play.
    if (soundOn) {
      sound.unlock();
      haptics.tap();
    }
    setError("");
    setLoading(true);
    try {
      const d = await api.verify(session.sessionId, code);
      setUserToken(d.token);
      setUser(d.user);
      setSheet(null);
      const list = campaign ? (await api.calendar(campaign.id)).drops || [] : [];
      setDrops(list);
      const today = focusDrop(list);
      if (today?.status === "available") openBox(today);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const reset = async () => {
    setPhase("idle");
    setReward(null);
    setTimeline(null);
    setError("");
    haptics.cancel();
    setSceneAt(now());
    await loadCalendar();
  };

  const logout = async () => {
    try {
      await api.logout();
    } catch {}
    setUserToken(null);
    setUser(null);
    setDrops([]);
    setWalletOpen(false);
    setPhase("idle");
  };

  /* ---------- render ---------- */
  const header = (
    <Header
      brandName={settings?.brandName}
      logoText={settings?.logoText}
      logoImage={assetUrl(settings?.logoImage)}
      soundOn={soundOn}
      onToggleSound={toggleSound}
      onOpenCoupons={user && phase === "idle" ? () => setWalletOpen(true) : undefined}
    />
  );
  const wallet = walletOpen && (
    <CouponWallet
      brand={{ ...settings, logoImage: assetUrl(settings?.logoImage) }}
      onClose={() => setWalletOpen(false)}
      onLogout={logout}
    />
  );

  if (phase === "allset" && reward?.isWin) {
    return (
      <main className="stage">
        <div className="device" style={themeVars}>
          <SeasonalParticles effect={lowEnd && seasonal?.particles === "fireworks" ? "none" : seasonal?.particles} />
          <div className="screen">
            {header}
            <AllSet name={user?.name} reward={{ ...reward, store: settings?.brandName }} image={reward.image} onDone={reset} />
            {wallet}
          </div>
        </div>
      </main>
    );
  }

  const sheetOpen = Boolean(sheet);
  const stageState =
    phase === "opening" ? "opening"
    : phase === "open" || phase === "won" || phase === "lost" || focus?.status === "opened" ? "open"
    : armed ? "armed"
    : !user || focus?.status === "available" ? "idle"
    : focus?.status === "missed" ? "missed"
    : "locked";

  const weekOf = focus ? Math.floor((focus.drop_index - 1) / 7) : 0;
  const weekDrops = drops.filter((d) => Math.floor((d.drop_index - 1) / 7) === weekOf);
  const refDate = focus ? new Date(ts(focus.open_at)) : new Date();

  // Before sign-in the calendar comes from the public config (dates only).
  const nowMs = Date.now();
  const publicWeek = (config?.week || []).map((d) => ({
    ...d,
    status: ts(d.close_at) < nowMs ? "past" : ts(d.open_at) <= nowMs ? "available" : "locked",
  }));
  const calendarDays = user ? weekDrops : publicWeek;
  const todayIndex = (calendarDays.find((d) => ts(d.open_at) <= nowMs && nowMs <= ts(d.close_at)) || {}).drop_index;

  // Box locked for the rest of the day → count down to the next drop (midnight reset).
  const nextDrop = drops.find((d) => ts(d.open_at) > nowMs);
  const countdownTarget = (focus?.status === "opened" || focus?.status === "missed") && nextDrop ? ts(nextDrop.open_at) : null;
  const celebration = lowEnd ? "confetti" : reward?.isRare ? "fireworks" : seasonal?.particles || "confetti";
    const rareSet = new Set(config?.rare || []);
  const reelPrizes = (config?.prizes || []).map((p) => (rareSet.has(p) ? `🔥 ${p}` : p));

  return (
    <main className="stage">
      <div className="device" style={themeVars}>
        <SeasonalParticles effect={lowEnd && seasonal?.particles === "fireworks" ? "none" : seasonal?.particles} />
        <div className="screen">
          {header}

          {!config && !configError ? (
            <div className={styles.loading}><span className={styles.spinner} aria-label="Loading" /></div>
          ) : (
            <>
              <div className={`${styles.top} ${sheetOpen ? styles.dimmed : ""}`}>
                <BoxHero
                  badge={settings?.tagline || campaign?.name}
                  title={user ? "Up for grabs" : "Open a box, win"}
                  prizes={reelPrizes}
                  locked={phase === "won" || phase === "allset" ? reward?.label : null}
                  sceneAt={sceneAt}
                />
              </div>

              <div className={`${styles.stageArea} ${sheetOpen ? styles.stagePushed : ""}`}>
                {user && focus && (
                  <div className={styles.statusRow}>
                    {focus.status === "available" && phase === "idle" ? (
                      <span className={styles.live}><span className={styles.dot} /> Today’s drop is live</span>
                    ) : (
                      <span className={`${styles.live} ${styles.liveMuted}`}>
                        {focus.status === "opened" || phase !== "idle" ? "Opened for today" : focus.status === "missed" ? "Missed" : "Next drop"}
                      </span>
                    )}
                    <span className={styles.dayTag}>Day · {focus.drop_index}</span>
                  </div>
                )}

                <BoxStage
                  state={stageState}
                  disabled={sheetOpen || phase !== "idle" || (user && !canOpen)}
                  onTap={onBoxTap}
                />

                {user && focus && phase === "idle" && (
                  <>
                    <h2 className={styles.stateTitle}>
                      {focus.status === "available" ? "Double tap to open"
                        : focus.status === "opened" ? "Box opened 🎉"
                        : focus.status === "missed" ? "Missed this one"
                        : "Locked"}
                    </h2>
                    <p className={styles.stateSub}>
                      {focus.status === "available" ? "One box. One day. Don’t miss it."
                        : focus.status === "opened" ? "Locked for the rest of the day — your reward is in My coupons."
                        : focus.status === "missed" ? (settings?.missedMessage || "This drop has closed. Catch the next one!")
                        : `Opens ${refDate.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}.`}
                    </p>
                    {countdownTarget && <Countdown target={countdownTarget} onReady={loadCalendar} />}
                  </>
                )}
                {user && campaign && !focus && phase === "idle" && !error && (
                  <p className={styles.stateSub}>Loading your boxes…</p>
                )}
                {config && !campaign && <p className={styles.stateSub}>No campaign is live right now — check back soon.</p>}
              </div>

              {phase === "idle" && !sheetOpen && (
                <Lift at={sceneAt + 0.55} className={styles.footer}>
                  {!user && !checkingUser && (
                    <p className={styles.tagline}>
                      {settings?.welcomeHeadline || "A new box drops every day. Verify your number and open today’s reward."}
                    </p>
                  )}
                  {error && <p className={styles.error} role="alert">{error}</p>}
                  {configError && <p className={styles.error}>Couldn’t load today’s drop. Check your connection and try again.</p>}
                  {configError ? (
                    <Button onClick={loadConfig}>Try again</Button>
                  ) : !user ? (
                    <Button onClick={() => { setError(""); setSheet("form"); }} disabled={!campaign || checkingUser} loading={checkingUser}>
                      Open Today’s Box
                    </Button>
                  ) : canOpen ? (
                    <Button icon="🎁" onClick={() => openBox()}>Open Today’s Box</Button>
                  ) : focus?.status === "opened" ? (
                    <Button onClick={() => setWalletOpen(true)}>View my coupons</Button>
                  ) : null}

                  <WeekStrip days={calendarDays} todayIndex={todayIndex} />

                  {!user && !checkingUser && (
                    <div className={styles.howItWorks} aria-label="How it works">
                      <div className={styles.step}><b>📱</b>Verify your number</div>
                      <div className={styles.step}><b>📦</b>Open today’s box</div>
                      <div className={styles.step}><b>🎟️</b>Redeem at the counter</div>
                    </div>
                  )}
                </Lift>
              )}
            </>
          )}

          {sheet === "form" && (
            <LeadForm
              loading={loading}
              error={error}
              onSubmit={submitLead}
              brandName={settings?.brandName}
              onClose={() => { setSheet(null); setError(""); }}
            />
          )}
          {sheet === "otp" && (
            <OtpStep
              mobile={session?.mobile}
              devOtp={session?.devOtp}
              loading={loading}
              error={error}
              onVerify={verify}
              onResend={resend}
              onEdit={() => { setSheet("form"); setError(""); }}
            />
          )}

          {phase === "won" && reward?.isWin && (
            <WonModal
              reward={reward}
              image={reward.image}
              startAt={timeline?.revealAt ?? 0}
              onDone={() => setPhase("allset")}
              particleEffect={celebration}
            />
          )}
          {phase === "lost" && (
            <LoseModal startAt={timeline?.revealAt ?? 0} cadence={campaign?.type} onDone={reset} message="No reward in today’s box." />
          )}
          {wallet}
        </div>
      </div>
    </main>
  );
}
