"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { api, API_BASE } from "@/lib/api";
import { useAdmin } from "@/components/admin/adminContext";
import s from "./rewards.module.css";

/* ─────────────────────────────────────────────────────────────────────────────
   Rewards — spec 7.2 "DropZone Configuration" on one page:
   1 reward pool (chance per box) · 2 catalog · 3 rare drops & WhatsApp ·
   4 access · 5 live results. The draw itself always happens on the server.
   ──────────────────────────────────────────────────────────────────────────── */

// Spec reward types first, then the extras. "empty" is never a pool entry —
// "No reward" is the pinned remainder row instead.
const TYPES = [
  { id: "coupon", label: "Discount code", hint: "e.g. 20% off", emoji: "🏷️" },
  { id: "free_item", label: "Free item", hint: "e.g. Free meal", emoji: "🍔" },
  { id: "points", label: "Bonus points", hint: "e.g. 50 points", emoji: "⭐" },
  { id: "cashback", label: "Cashback", hint: "e.g. ₹50 back", emoji: "💸" },
  { id: "badge", label: "Badge", hint: "Collectible", emoji: "🏅" },
  { id: "custom", label: "Custom", hint: "Anything else", emoji: "🎁" },
];
const TYPE_LABEL = { ...Object.fromEntries(TYPES.map((t) => [t.id, t.label])), empty: "No reward" };
const typeLabel = (t) => TYPE_LABEL[t] || t || "—";
const typeEmoji = (t) => (TYPES.find((x) => x.id === t) || { emoji: "🎁" }).emoji;

const PALETTE = ["#0b0b0c", "#8fb53a", "#4f6bed", "#d4589b", "#2aa59a", "#7a5af8", "#64748b", "#0e7490"];
const RARE_COLORS = ["#f59e0b", "#ea580c", "#dc2626"];
const EMPTY_COLOR = "#d4d5dc";

const EXPIRY_PRESETS = [
  { h: 6, label: "6 h" },
  { h: 12, label: "12 h" },
  { h: 24, label: "24 h" },
  { h: 48, label: "48 h" },
  { h: 168, label: "7 days" },
];

const round1 = (n) => Math.round(n * 10) / 10;
const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
const fmtPct = (n) => `${round1(n).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
const oneIn = (pct) => {
  if (!(pct > 0)) return "never";
  const n = 100 / pct;
  if (n <= 1.05) return "every box";
  return `≈1 in ${n < 10 ? round1(n) : Math.round(n)}`;
};
const isRare = (v) => Boolean(Number(v?.is_rare));
const expiryText = (v) => {
  const h = Number(v.validity_hours);
  if (h > 0) {
    if (h % 24 === 0 && h >= 48) return `Redeem within ${h / 24} days`;
    return `Redeem within ${h} h`;
  }
  const d = Number(v.validity_days);
  if (d > 0) return `Redeem within ${d} day${d === 1 ? "" : "s"}`;
  return "No expiry";
};
const imgSrc = (u) => (!u ? "" : /^(https?:|data:|blob:)/.test(u) ? u : `${API_BASE}${u}`);

let rowKey = 0;
const newKey = () => `r${++rowKey}`;

/** Convert a server pool (any weights) to display percentages.
 *  Largest-remainder rounding to 0.1 % so all entries (incl. "No reward") add up
 *  to exactly 100 % — naive rounding could give e.g. 6 × 16.7 = 100.2 % and lock Save. */
function poolToRows(pool) {
  const w = pool.map((r) => Math.max(0, Number(r.weight) || 0));
  const total = w.reduce((a, x) => a + x, 0);
  const exact = w.map((x) => (total > 0 ? (x / total) * 1000 : 0)); // tenths of a percent
  const tenths = exact.map(Math.floor);
  let left = total > 0 ? 1000 - tenths.reduce((a, x) => a + x, 0) : 0;
  exact
    .map((x, i) => [x - Math.floor(x), i])
    .sort((p, q) => q[0] - p[0])
    .forEach(([, i]) => {
      if (left > 0) {
        tenths[i]++;
        left--;
      }
    });
  return pool
    .map((r, i) => ({ r, pct: tenths[i] / 10 }))
    .filter(({ r }) => r.reward_id !== null && r.reward_id !== undefined)
    .map(({ r, pct }) => ({ key: newKey(), reward_id: Number(r.reward_id), pct: String(pct) }));
}
const rowsSig = (rows) => JSON.stringify(rows.map((r) => [r.reward_id, num(r.pct)]));

export default function RewardsPage() {
  const { vouchers, refreshVouchers, wa, patchWa, saveWhatsApp, savingWa, savedWa } = useAdmin();

  const [campaigns, setCampaigns] = useState([]);
  const [campaignId, setCampaignId] = useState(null);
  const [loadErr, setLoadErr] = useState("");

  const [rows, setRows] = useState([]);
  const [loadedSig, setLoadedSig] = useState("[]");
  const [poolLoading, setPoolLoading] = useState(false);
  const [savingPool, setSavingPool] = useState(false);
  const [poolMsg, setPoolMsg] = useState("");
  const [poolErr, setPoolErr] = useState("");

  const [rareBusy, setRareBusy] = useState(null);
  const [rareMsg, setRareMsg] = useState("");
  const [editing, setEditing] = useState(null); // null | "new" | voucher

  const [stats, setStats] = useState(null);
  const [statsErr, setStatsErr] = useState("");
  const [sim, setSim] = useState(null);

  // ── Loading ──
  useEffect(() => {
    (async () => {
      try {
        const r = await api("/api/admin/campaigns", { admin: true });
        const list = r.campaigns || [];
        setCampaigns(list);
        // Default to the campaign customers actually see: active, started, not
        // ended, newest start first (same order as GET /api/campaigns/active).
        const today = new Date().toISOString().slice(0, 10);
        const live = list
          .filter((c) => Number(c.active) && (!c.start_date || c.start_date <= today) && (!c.end_date || c.end_date >= today))
          .sort((a, b) => String(b.start_date || "").localeCompare(String(a.start_date || "")));
        const first = live[0] || list.find((c) => Number(c.active)) || list[0];
        if (first) setCampaignId(first.id);
      } catch (e) {
        setLoadErr(e.message);
      }
    })();
  }, []);

  const loadPool = useCallback(async (id) => {
    setPoolLoading(true);
    setPoolErr("");
    setPoolMsg("");
    try {
      const r = await api(`/api/admin/campaigns/${id}/pool`, { admin: true });
      const next = poolToRows(r.pool || []);
      setRows(next);
      setLoadedSig(rowsSig(next));
    } catch (e) {
      setRows([]);
      setLoadedSig("[]");
      setPoolErr(e.message);
    } finally {
      setPoolLoading(false);
    }
  }, []);

  const loadStats = useCallback(async (id) => {
    setStatsErr("");
    try {
      const r = await api(`/api/admin/campaigns/${id}/reward-stats`, { admin: true });
      setStats(r && typeof r === "object" ? r : null);
    } catch (e) {
      setStats(null);
      setStatsErr(e?.message || "unavailable");
    }
  }, []);

  useEffect(() => {
    if (!campaignId) return;
    setSim(null);
    loadPool(campaignId);
    loadStats(campaignId);
  }, [campaignId, loadPool, loadStats]);

  // ── Derived pool numbers ──
  const catalog = useMemo(() => (vouchers || []).filter((v) => v.type !== "empty"), [vouchers]);
  const byId = useMemo(() => new Map((vouchers || []).map((v) => [Number(v.id), v])), [vouchers]);
  const campaign = campaigns.find((c) => c.id === campaignId) || null;

  // Sum of the values exactly as they will be saved (each rounded to 0.1 %).
  const rewardSum = round1(rows.reduce((a, r) => a + round1(num(r.pct)), 0));
  const overflow = rewardSum > 100.0001;
  const negative = rows.some((r) => num(r.pct) < 0);
  const remainder = overflow ? 0 : round1(100 - rewardSum);
  const dirty = rowsSig(rows) !== loadedSig;
  const usedIds = new Set(rows.map((r) => r.reward_id));

  // Colour per row: rare rewards in amber/fire, the rest from the palette.
  const entries = useMemo(() => {
    let p = 0;
    let rr = 0;
    const list = rows.map((r) => {
      const v = byId.get(r.reward_id);
      const rare = isRare(v);
      const color = rare ? RARE_COLORS[rr++ % RARE_COLORS.length] : PALETTE[p++ % PALETTE.length];
      return { key: r.key, reward_id: r.reward_id, label: v ? v.title : `Reward #${r.reward_id}`, pct: num(r.pct), rare, color };
    });
    list.push({ key: "none", reward_id: null, label: "No reward", pct: remainder, rare: false, color: EMPTY_COLOR });
    return list;
  }, [rows, byId, remainder]);

  const setRow = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const removeRow = (key) => setRows((rs) => rs.filter((r) => r.key !== key));
  const addRow = () => {
    const next = catalog.find((v) => !usedIds.has(Number(v.id)));
    if (!next) return;
    const room = Math.max(0, round1(100 - rewardSum));
    setRows((rs) => [...rs, { key: newKey(), reward_id: Number(next.id), pct: String(Math.min(10, room)) }]);
    setPoolMsg("");
  };
  const useExample = () => {
    // Spec example: a rare jackpot at 2 %, then 15 % and 30 %; the rest is "No reward".
    const sorted = [...catalog].filter((v) => Number(v.active) !== 0).sort((a, b) => Number(isRare(b)) - Number(isRare(a)));
    const pick = sorted.slice(0, 3);
    const weights = [2, 15, 30];
    setRows(pick.map((v, i) => ({ key: newKey(), reward_id: Number(v.id), pct: String(weights[i]) })));
    setPoolMsg("");
  };

  const savePool = async () => {
    if (overflow || negative || !campaignId) return;
    setSavingPool(true);
    setPoolErr("");
    setPoolMsg("");
    try {
      const body = {
        pool: [
          ...rows.map((r) => ({ reward_id: r.reward_id, weight: round1(num(r.pct)) })),
          { reward_id: null, weight: remainder },
        ],
      };
      const r = await api(`/api/admin/campaigns/${campaignId}/pool`, { method: "PUT", admin: true, body: JSON.stringify(body) });
      const next = poolToRows(r.pool || body.pool);
      setRows(next);
      setLoadedSig(rowsSig(next));
      setPoolMsg("Saved — every box opened from now on uses these chances.");
      loadStats(campaignId);
    } catch (e) {
      setPoolErr(e.message);
    } finally {
      setSavingPool(false);
    }
  };

  // Rare flag lives on the reward itself → saved immediately.
  const toggleRare = async (v) => {
    if (!v) return;
    setRareBusy(v.id);
    setRareMsg("");
    try {
      const nextRare = isRare(v) ? 0 : 1;
      await api(`/api/admin/vouchers/${v.id}`, { method: "PUT", admin: true, body: JSON.stringify({ is_rare: nextRare }) });
      await refreshVouchers();
      setRareMsg(`${nextRare ? "🔥 Marked" : "Unmarked"} “${v.title}” ${nextRare ? "as a Rare Drop" : "as rare"} — saved.`);
    } catch (e) {
      setPoolErr(e.message);
    } finally {
      setRareBusy(null);
    }
  };

  const toggleActive = async (v) => {
    try {
      await api(`/api/admin/vouchers/${v.id}`, { method: "PUT", admin: true, body: JSON.stringify({ active: Number(v.active) ? 0 : 1 }) });
      await refreshVouchers();
    } catch (e) {
      setPoolErr(e.message);
    }
  };

  const simulate = () => {
    const N = 1000;
    const counts = entries.map(() => 0);
    const total = entries.reduce((a, e) => a + Math.max(0, e.pct), 0);
    for (let i = 0; i < N; i++) {
      let pick = Math.random() * total;
      let k = 0;
      for (; k < entries.length - 1; k++) {
        pick -= Math.max(0, entries[k].pct);
        if (pick < 0) break;
      }
      counts[k]++;
    }
    setSim({ n: N, rows: entries.map((e, i) => ({ ...e, count: counts[i] })) });
  };

  const tz = campaign?.timezone || "UTC";
  const notify = wa?.waRewardNotify || "rare";
  const rareInPool = entries.filter((e) => e.rare && e.pct > 0);

  return (
    <div className={s.page}>
      {/* ── Campaign bar ── */}
      <section className={s.card} aria-label="Campaign">
        <div className={s.campaignBar}>
          <label className={s.campaignPick}>
            <span className={s.miniLabel}>Campaign</span>
            <select value={campaignId ?? ""} onChange={(e) => setCampaignId(Number(e.target.value))} disabled={!campaigns.length}>
              {!campaigns.length && <option value="">No campaigns yet</option>}
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {Number(c.active) ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </label>
          {campaign && (
            <div className={s.chips}>
              <span className={s.infoChip} title="Fixed in V1 — not configurable">
                🕛 Resets daily at <b>00:00</b> · {tz} <span className={s.lock}>🔒 fixed in V1</span>
              </span>
              <span className={s.infoChip} style={{ textTransform: "capitalize" }}>
                🔁 <b>{campaign.type}</b> boxes
              </span>
              <span className={s.infoChip}>
                📅 {campaign.start_date || "—"} → {campaign.end_date || "open-ended"}
              </span>
              <span className={s.infoChip}>{Number(campaign.active) ? "🟢 Active" : "⚪ Inactive"}</span>
            </div>
          )}
        </div>
        <p className={s.intro}>
          <span aria-hidden="true">🎲</span>
          <span>
            Every box a customer opens draws <b>ONE</b> reward from this pool on our server — customers can’t influence it.
            You decide the chances below; anything you don’t give away becomes <b>“No reward — better luck tomorrow”</b>.
          </span>
        </p>
        {loadErr && <div className={s.errMsg}>⚠ {loadErr}</div>}
        {!loadErr && !campaigns.length && (
          <div className={s.warnMsg} style={{ marginTop: 14, marginBottom: 0 }}>
            No campaign yet — create one in <Link href="/campaigns">Campaigns</Link> first.
          </div>
        )}
      </section>

      {/* ── 1 · Pool ── */}
      <section className={s.card} aria-labelledby="pool-title">
        <div className={s.cardHead}>
          <div className={s.cardHeadText}>
            <h3 className={s.title} id="pool-title">
              <span className={s.step}>1</span>Reward pool — chance per box
            </h3>
            <p className={s.desc}>
              Set how likely each reward is, in percent. Example: 2% means roughly 1 in every 50 boxes. Tap 🔥 to make a reward a
              Rare Drop (saved instantly).
            </p>
          </div>
          <button className="btn ghost sm" onClick={useExample} disabled={!catalog.length}>
            Use example (2% / 15% / 30% …)
          </button>
        </div>

        {/* Stacked bar */}
        <div className={s.stack} role="img" aria-label={entries.map((e) => `${e.label} ${fmtPct(e.pct)}`).join(", ")}>
          {entries
            .filter((e) => e.pct > 0)
            .map((e) => (
              <div
                key={e.key}
                className={`${s.stackSeg} ${e.reward_id === null ? s.stackSegLight : ""}`}
                style={{ width: `${Math.min(100, (e.pct / Math.max(100, rewardSum)) * 100)}%`, background: e.color }}
                title={`${e.label}: ${fmtPct(e.pct)}`}
              >
                {e.pct >= 6 ? `${e.rare ? "🔥 " : ""}${fmtPct(e.pct)}` : ""}
              </div>
            ))}
        </div>
        <div className={s.legend}>
          {entries.map((e) => (
            <span key={e.key} className={s.legendItem}>
              <span className={s.legendDot} style={{ background: e.color }} />
              {e.rare ? "🔥 " : ""}
              {e.label} <b>{fmtPct(e.pct)}</b>
            </span>
          ))}
        </div>

        <div className={s.poolList}>
          <div className={s.poolHeadRow} aria-hidden="true">
            <span />
            <span>Reward</span>
            <span>Type</span>
            <span>Rare drop</span>
            <span>Chance per box</span>
            <span />
          </div>

          {poolLoading && <div className={s.unavailable}>Loading pool…</div>}

          {!poolLoading &&
            rows.map((r, i) => {
              const v = byId.get(r.reward_id);
              const e = entries[i];
              const rare = isRare(v);
              return (
                <div key={r.key} className={`${s.poolRow} ${rare ? s.poolRowRare : ""}`}>
                  <span className={s.swatch} style={{ background: e.color }} />
                  <div style={{ minWidth: 0 }}>
                    <select
                      aria-label="Reward"
                      value={r.reward_id}
                      onChange={(ev) => setRow(r.key, { reward_id: Number(ev.target.value) })}
                      style={{ fontWeight: 600 }}
                    >
                      {!v && <option value={r.reward_id}>Reward #{r.reward_id} (missing)</option>}
                      {catalog.map((c) => (
                        <option key={c.id} value={c.id} disabled={usedIds.has(Number(c.id)) && Number(c.id) !== r.reward_id}>
                          {isRare(c) ? "🔥 " : ""}
                          {c.title}
                          {Number(c.active) ? "" : " (off)"}
                        </option>
                      ))}
                    </select>
                    <div className={s.rowSub}>
                      {v?.value || "—"}
                      {v && Number(v.active) === 0 ? " · ⚠ reward is switched off" : ""}
                    </div>
                  </div>
                  <span className={s.typeTag}>{typeLabel(v?.type)}</span>
                  <button
                    type="button"
                    className={`${s.rareBtn} ${rare ? s.rareBtnOn : ""}`}
                    onClick={() => toggleRare(v)}
                    disabled={!v || rareBusy === v?.id}
                    aria-pressed={rare}
                    title={rare ? "Rare Drop — click to unmark (saves instantly)" : "Mark as Rare Drop (saves instantly)"}
                  >
                    🔥 {rare ? "Rare" : "Mark rare"}
                  </button>
                  <div className={s.pctCell}>
                    <div className={s.pctInput}>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={100}
                        step="0.1"
                        aria-label={`Chance for ${v?.title || "reward"} in percent`}
                        value={r.pct}
                        onChange={(ev) => {
                          setRow(r.key, { pct: ev.target.value });
                          setPoolMsg("");
                        }}
                      />
                      <span>%</span>
                    </div>
                    <span className={s.oneIn}>{oneIn(num(r.pct))}</span>
                  </div>
                  <button type="button" className={s.removeBtn} aria-label={`Remove ${v?.title || "reward"} from pool`} onClick={() => removeRow(r.key)}>
                    ✕
                  </button>
                </div>
              );
            })}

          {!poolLoading && (
            <div className={`${s.poolRow} ${s.poolRowEmpty}`}>
              <span className={s.swatch} style={{ background: EMPTY_COLOR }} />
              <div>
                <div className={s.rowTitle}>📦 No reward — “Better luck tomorrow”</div>
                <div className={s.rowSub}>Automatic: whatever is left after the rewards above</div>
              </div>
              <span className={s.typeTag}>Empty box</span>
              <span />
              <div className={s.pctCell}>
                <div className={s.pctStatic}>{fmtPct(remainder)}</div>
                <span className={s.oneIn}>{oneIn(remainder)}</span>
              </div>
              <span />
            </div>
          )}
        </div>

        <div className={s.totalBar}>
          <button className="btn ghost" onClick={addRow} disabled={!catalog.some((v) => !usedIds.has(Number(v.id)))}>
            + Add reward to pool
          </button>
          <span className={`${s.total} ${overflow || negative ? s.totalBad : ""}`}>
            {overflow ? "⚠" : "✓"} Total {fmtPct(overflow ? rewardSum : 100)}
            <span style={{ fontWeight: 400, opacity: 0.8 }}>
              {overflow ? "" : ` · rewards ${fmtPct(rewardSum)} + no reward ${fmtPct(remainder)}`}
            </span>
          </span>
          <span className={s.spacer} />
          {poolMsg && !dirty && <span className={s.okMsg}>✓ {poolMsg}</span>}
          {dirty && !overflow && <span className="muted" style={{ fontSize: 13 }}>Unsaved changes</span>}
          <button className="btn" onClick={savePool} disabled={savingPool || overflow || negative || !dirty || !campaignId}>
            {savingPool ? "Saving…" : "Save pool"}
          </button>
        </div>
        {overflow && (
          <div className={s.errMsg}>
            ⚠ Your rewards add up to {fmtPct(rewardSum)} — more than 100%. Lower some chances so the total is 100% or less, then save.
          </div>
        )}
        {negative && <div className={s.errMsg}>⚠ Chances can’t be negative.</div>}
        {rareMsg && <p className="muted" style={{ fontSize: 13, margin: "10px 0 0" }}>{rareMsg}</p>}
        {poolErr && <div className={s.errMsg}>⚠ {poolErr}</div>}
        {!catalog.length && (
          <div className={s.warnMsg} style={{ marginTop: 14, marginBottom: 0 }}>
            You have no rewards yet — create one in the catalog below, then add it to the pool.
          </div>
        )}
      </section>

      {/* ── 2 · Catalog ── */}
      <section className={s.card} aria-labelledby="catalog-title">
        <div className={s.cardHead}>
          <div className={s.cardHeadText}>
            <h3 className={s.title} id="catalog-title">
              <span className={s.step}>2</span>Reward catalog
            </h3>
            <p className={s.desc}>
              Everything that can be inside a box: discount codes, free items, bonus points or cashback. Set how long a customer has
              to redeem it after winning.
            </p>
          </div>
          <button className="btn" onClick={() => setEditing("new")}>
            + New reward
          </button>
        </div>
        <div className={s.catalog}>
          {catalog.map((v) => {
            const rare = isRare(v);
            const inPool = entries.find((e) => e.reward_id === Number(v.id));
            const active = Number(v.active) !== 0;
            return (
              <article key={v.id} className={`${s.rcard} ${rare ? s.rcardRare : ""} ${active ? "" : s.rcardOff}`}>
                <div className={s.rcardTop}>
                  <div className={s.thumb}>{v.image ? <img src={imgSrc(v.image)} alt="" /> : typeEmoji(v.type)}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className={s.rcardTitle}>{v.title}</div>
                    <div className={s.rcardValue}>{v.value || v.description || "—"}</div>
                  </div>
                </div>
                <div className={s.tags}>
                  <span className={`${s.tag} ${s.tagDark}`}>{typeLabel(v.type)}</span>
                  {rare && <span className={`${s.tag} ${s.tagRare}`}>🔥 Rare Drop</span>}
                  {inPool ? (
                    <span className={`${s.tag} ${s.tagPool}`}>In pool · {fmtPct(inPool.pct)}</span>
                  ) : (
                    <span className={s.tag}>Not in pool</span>
                  )}
                </div>
                <dl className={s.facts}>
                  <dt>Code</dt>
                  <dd>{v.code_mode === "unique" ? "Unique code per winner" : v.shared_code ? <code>{v.shared_code}</code> : "—"}</dd>
                  <dt>Expiry</dt>
                  <dd>{expiryText(v)}</dd>
                  <dt>Stock</dt>
                  <dd>{v.stock === null || v.stock === undefined || v.stock === "" ? "Unlimited" : `${v.stock} left`}</dd>
                  <dt>Won / redeemed</dt>
                  <dd>
                    {Number(v.issued) || 0} / {Number(v.redeemed) || 0}
                  </dd>
                </dl>
                <div className={s.rcardFoot}>
                  <button
                    type="button"
                    className={`${s.switch} ${active ? s.switchOn : ""}`}
                    onClick={() => toggleActive(v)}
                    role="switch"
                    aria-checked={active}
                    aria-label={`${v.title} active`}
                  >
                    <span className={s.switchTrack} />
                    {active ? "Active" : "Off"}
                  </button>
                  <span className={s.spacer} />
                  <button className="btn ghost sm" onClick={() => setEditing(v)}>
                    Edit
                  </button>
                </div>
              </article>
            );
          })}
          <button type="button" className={s.newCard} onClick={() => setEditing("new")}>
            <span>
              <span className={s.newCardPlus}>＋</span>
              <br />
              New reward
            </span>
          </button>
        </div>
      </section>

      {/* ── 3 · Rare & WhatsApp ── */}
      <section className={s.card} aria-labelledby="rare-title">
        <div className={s.cardHead}>
          <div className={s.cardHeadText}>
            <h3 className={s.title} id="rare-title">
              <span className={s.step}>3</span>Rare drops &amp; WhatsApp
            </h3>
            <p className={s.desc}>
              A reward only shows the “Rare Drop 🔥” badge if you flag it. Rare drops in this pool:{" "}
              <b>{rareInPool.length ? rareInPool.map((e) => `${e.label} (${fmtPct(e.pct)})`).join(", ") : "none yet"}</b>.
            </p>
          </div>
        </div>
        <div className={s.split}>
          <div className={s.rarePreview}>
            <span className={s.rareBadgeBig}>🔥 RARE DROP</span>
            <div style={{ fontWeight: 600, fontSize: 16 }}>What the customer sees</div>
            <ul className={s.rareList}>
              <li>A “Rare Drop 🔥” badge on the reward card</li>
              <li>Fireworks celebration when the box opens</li>
              <li>A 🔥 next to the reward in their wallet</li>
              <li>Optionally, a WhatsApp message (right)</li>
            </ul>
          </div>
          <div>
            {!wa?.waEnabled && (
              <div className={s.warnMsg}>
                ⚠ WhatsApp delivery is turned off, so no messages will be sent. Turn it on in <Link href="/whatsapp">WhatsApp</Link>.
              </div>
            )}
            <span className={s.fieldLabel}>Send a WhatsApp to the winner when they win…</span>
            <div className={s.choiceGrid} role="radiogroup" aria-label="WhatsApp reward notification">
              {[
                { id: "rare", label: "Rare drops only 🔥", desc: "Jackpots only — recommended" },
                { id: "all", label: "Every reward", desc: "Any win, not empty boxes" },
                { id: "off", label: "Off", desc: "Never message winners" },
              ].map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={notify === o.id}
                  className={`${s.choice} ${notify === o.id ? s.choiceOn : ""}`}
                  onClick={() => patchWa({ waRewardNotify: o.id })}
                >
                  <span className={s.choiceLabel}>{o.label}</span>
                  <span className={s.choiceDesc}>{o.desc}</span>
                </button>
              ))}
            </div>
            {notify !== "off" && (
              <div className={s.bubble}>
                🎉 Congrats! You just won <b>{rareInPool[0]?.label || "a Rare Drop"}</b>
                {notify === "rare" ? " 🔥" : ""}. Show this code at the counter before it expires.
                <div style={{ fontSize: 11.5, opacity: 0.7, marginTop: 6 }}>
                  Example only — sent with your template “{wa?.waTemplateName || "dropzone_reward"}”.
                </div>
              </div>
            )}
            <div className="row">
              <button className="btn" onClick={saveWhatsApp} disabled={savingWa}>
                {savingWa ? "Saving…" : "Save WhatsApp setting"}
              </button>
              {savedWa && <span className={s.okMsg}>✓ Saved</span>}
            </div>
          </div>
        </div>
      </section>

      {/* ── 4 · Access ── */}
      <section className={s.card} aria-labelledby="access-title">
        <div className={s.cardHead}>
          <div className={s.cardHeadText}>
            <h3 className={s.title} id="access-title">
              <span className={s.step}>4</span>Who can open the box
            </h3>
            <p className={s.desc}>Read-only in V1.</p>
          </div>
        </div>
        <div className={s.accessGrid}>
          <div className={s.access}>
            <div className={s.accessTop}>
              <span className={s.accessTitle}>🔗 Anyone with the link</span>
              <span className="chip green" style={{ textTransform: "none" }}>Active · V1</span>
            </div>
            <p className={s.accessDesc}>
              Anyone you share the link with can open one box per day. We verify their phone number with a one-time code (OTP) first,
              so you capture each customer’s name and phone and nobody can open twice with a new browser.
            </p>
          </div>
          <div className={`${s.access} ${s.accessOff}`} aria-disabled="true">
            <div className={s.accessTop}>
              <span className={s.accessTitle}>💬 Opted-in WhatsApp list only</span>
              <span className="chip" style={{ textTransform: "none" }}>Coming in V2</span>
            </div>
            <p className={s.accessDesc}>Only customers who opted in to your WhatsApp list will be able to open the box.</p>
          </div>
        </div>
      </section>

      {/* ── 5 · Live results ── */}
      <section className={s.card} aria-labelledby="live-title">
        <div className={s.cardHead}>
          <div className={s.cardHeadText}>
            <h3 className={s.title} id="live-title">
              <span className={s.step}>5</span>Live results
            </h3>
            <p className={s.desc}>
              What customers actually won, compared with the chances you set. Small numbers wobble — it evens out over many boxes.
            </p>
          </div>
          {campaignId && (
            <button className="btn ghost sm" onClick={() => loadStats(campaignId)}>
              ↻ Refresh
            </button>
          )}
        </div>
        <LiveResults stats={stats} statsErr={statsErr} tz={tz} />

        <div className={s.simBox}>
          <div className={s.simHead}>
            <strong>Try it: simulate 1,000 boxes</strong>
            <span className={s.previewTag}>Preview only</span>
            <span className={s.spacer} />
            <button className="btn secondary sm" onClick={simulate} disabled={overflow || negative}>
              🎲 Simulate 1,000 boxes
            </button>
          </div>
          <p className="muted" style={{ fontSize: 13, margin: "0 0 10px" }}>
            Runs in your browser on the chances above (even unsaved ones). The real draw happens on our server.
          </p>
          {sim && (
            <div className="tableWrapLocal" style={{ overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>
                    <th>Reward</th>
                    <th>Chance</th>
                    <th>Expected</th>
                    <th>Simulated</th>
                  </tr>
                </thead>
                <tbody>
                  {sim.rows.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <span className={s.legendItem}>
                          <span className={s.legendDot} style={{ background: r.color }} />
                          {r.rare ? "🔥 " : ""}
                          {r.label}
                        </span>
                      </td>
                      <td className={s.num}>{fmtPct(r.pct)}</td>
                      <td className={s.num}>{Math.round((r.pct / 100) * sim.n)}</td>
                      <td className={s.num}>
                        <b>{r.count}</b> boxes
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {editing && (
        <RewardForm
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refreshVouchers();
            if (campaignId) loadStats(campaignId);
          }}
        />
      )}
    </div>
  );
}

/* ── Live results (defensive: reward-stats may be missing) ── */
function LiveResults({ stats, statsErr, tz }) {
  if (statsErr || !stats) {
    return (
      <div className={s.unavailable}>
        {statsErr ? "Live results unavailable right now." : "Loading live results…"}
      </div>
    );
  }
  const today = stats.today || {};
  const rows = Array.isArray(stats.rows) ? stats.rows : [];
  const total = Number(stats.total_opens) || 0;
  return (
    <>
      <div className={s.tiles}>
        <div className={`${s.tile} ${s.tileDark}`}>
          <div className={s.tileNum}>{Number(today.opens) || 0}</div>
          <div className={s.tileLabel}>Boxes opened today</div>
        </div>
        <div className={s.tile}>
          <div className={s.tileNum}>{Number(today.rewards) || 0}</div>
          <div className={s.tileLabel}>Rewards won today</div>
        </div>
        <div className={s.tile}>
          <div className={s.tileNum}>{Number(today.empty) || 0}</div>
          <div className={s.tileLabel}>Empty boxes today</div>
        </div>
        <div className={`${s.tile} ${s.tileRare}`}>
          <div className={s.tileNum}>🔥 {Number(today.rare) || 0}</div>
          <div className={s.tileLabel}>Rare drops today</div>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className={s.unavailable}>No boxes opened in this campaign yet.</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className={s.cmpTable}>
            <thead>
              <tr>
                <th>Reward</th>
                <th>You set vs. actual</th>
                <th>Set</th>
                <th>Actual</th>
                <th>Won</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const empty = r.reward_id === null || r.reward_id === undefined;
                const rare = isRare(r);
                const conf = Number(r.configured_pct) || 0;
                const act = Number(r.actual_pct) || 0;
                return (
                  <tr key={`${r.reward_id ?? "none"}-${i}`}>
                    <td>
                      <strong>
                        {rare ? "🔥 " : ""}
                        {empty ? "No reward" : r.title || `Reward #${r.reward_id}`}
                      </strong>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {empty ? "Empty box" : typeLabel(r.type)}
                      </div>
                    </td>
                    <td>
                      <div className={s.cmpBars}>
                        <div className={s.cmpBar} title={`Set ${fmtPct(conf)}`}>
                          <div style={{ width: `${Math.min(100, conf)}%`, background: "#c9cbd3" }} />
                        </div>
                        <div className={s.cmpBar} title={`Actual ${fmtPct(act)}`}>
                          <div style={{ width: `${Math.min(100, act)}%`, background: rare ? "#f59e0b" : empty ? "#8b8e98" : "#0b0b0c" }} />
                        </div>
                      </div>
                    </td>
                    <td className={s.num}>{fmtPct(conf)}</td>
                    <td className={s.num}>
                      <b>{fmtPct(act)}</b>
                    </td>
                    <td className={s.num}>{Number(r.actual_count) || 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted" style={{ fontSize: 12.5, margin: "12px 0 0" }}>
        {total.toLocaleString()} boxes opened in total · grey bar = chance you set, dark bar = what actually happened · “today”
        counts from 00:00 {tz}.
      </p>
    </>
  );
}

/* ── Create / edit a reward ── */
function blankForm() {
  return {
    title: "",
    description: "",
    image: "",
    type: "coupon",
    value: "",
    code_mode: "shared",
    shared_code: "",
    codes: "",
    stock: "",
    validity_hours: "24",
    active: 1,
    is_rare: 0,
  };
}
function toForm(v) {
  const hours = Number(v.validity_hours) > 0 ? String(v.validity_hours) : Number(v.validity_days) > 0 ? String(Number(v.validity_days) * 24) : "";
  return {
    title: v.title || "",
    description: v.description || "",
    image: v.image || "",
    type: v.type === "empty" ? "coupon" : v.type || "coupon",
    value: v.value || "",
    code_mode: v.code_mode || "shared",
    shared_code: v.shared_code || "",
    codes: "",
    stock: v.stock === null || v.stock === undefined ? "" : String(v.stock),
    validity_hours: hours,
    active: Number(v.active) ? 1 : 0,
    is_rare: isRare(v) ? 1 : 0,
  };
}

function RewardForm({ initial, onClose, onSaved }) {
  const isEdit = Boolean(initial);
  const [f, setF] = useState(() => (initial ? toForm(initial) : blankForm()));
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const typeMeta = TYPES.find((t) => t.id === f.type) || TYPES[0];

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onImageFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErr("");
    try {
      const dataUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = () => rej(new Error("Could not read file"));
        r.readAsDataURL(file);
      });
      const { url } = await api("/api/admin/upload", {
        method: "POST",
        admin: true,
        body: JSON.stringify({ data: dataUrl, filename: file.name }),
      });
      set("image", url.startsWith("data:") || /^https?:/.test(url) ? url : API_BASE + url);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const save = async () => {
    setErr("");
    if (!f.title.trim()) return setErr("Give the reward a name.");
    const hours = f.validity_hours === "" ? null : Math.round(Number(f.validity_hours));
    if (hours !== null && !(hours > 0)) return setErr("Expiry must be a positive number of hours, or choose “No expiry”.");
    const payload = {
      title: f.title.trim(),
      description: f.description.trim(),
      image: f.image || null,
      type: f.type,
      value: f.value.trim(),
      code_mode: f.code_mode,
      shared_code: f.code_mode === "shared" ? f.shared_code.trim() : "",
      stock: f.stock === "" ? null : Number(f.stock),
      validity_hours: hours,
      validity_days: null,
      active: f.active,
      is_rare: f.is_rare,
    };
    if (f.code_mode === "unique" && f.codes.trim()) payload.codes = f.codes.split(/[\s,]+/).filter(Boolean);
    setSaving(true);
    try {
      if (isEdit) await api(`/api/admin/vouchers/${initial.id}`, { method: "PUT", admin: true, body: JSON.stringify(payload) });
      else await api("/api/admin/vouchers", { method: "POST", admin: true, body: JSON.stringify(payload) });
      await onSaved();
    } catch (e) {
      setErr(e.message);
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!isEdit) return;
    if (!window.confirm(`Delete “${initial.title}”? It is also removed from every reward pool.`)) return;
    setSaving(true);
    try {
      await api(`/api/admin/vouchers/${initial.id}`, { method: "DELETE", admin: true });
      await onSaved();
    } catch (e) {
      setErr(e.message);
      setSaving(false);
    }
  };

  const hoursNum = Number(f.validity_hours);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`card modal ${s.modal}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reward-form-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className={s.modalTitle} id="reward-form-title">
          {isEdit ? `Edit “${initial.title}”` : "New reward"}
        </h2>
        <p className="muted" style={{ fontSize: 13, margin: "0 0 18px" }}>
          This is what a lucky customer finds inside the box.
        </p>

        <div className={s.formRow}>
          <span className={s.fieldLabel}>What kind of reward?</span>
          <div className={s.typeGrid}>
            {TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`${s.typeBtn} ${f.type === t.id ? s.typeBtnOn : ""}`}
                onClick={() => set("type", t.id)}
                aria-pressed={f.type === t.id}
              >
                {t.emoji} {t.label}
                <small>{t.hint}</small>
              </button>
            ))}
          </div>
        </div>

        <div className={s.grid2}>
          <label className={s.formRow}>
            <span className={s.fieldLabel}>Name</span>
            <input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Free Meal" autoFocus />
          </label>
          <label className={s.formRow}>
            <span className={s.fieldLabel}>Value shown to customer</span>
            <input value={f.value} onChange={(e) => set("value", e.target.value)} placeholder={typeMeta.hint} />
          </label>
        </div>
        <label className={s.formRow} style={{ display: "block" }}>
          <span className={s.fieldLabel}>Description (optional)</span>
          <input value={f.description} onChange={(e) => set("description", e.target.value)} placeholder="e.g. Any main course, dine-in only" />
        </label>

        <div className={s.formRow}>
          <span className={s.fieldLabel}>Image (optional)</span>
          <div className={s.imgRow}>
            <div className={s.thumb}>{f.image ? <img src={imgSrc(f.image)} alt="" /> : typeMeta.emoji}</div>
            <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? "Uploading…" : "Upload image"}
            </button>
            {f.image && (
              <button type="button" className="btn ghost sm" onClick={() => set("image", "")}>
                Remove
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" onChange={onImageFile} style={{ display: "none" }} />
          </div>
        </div>

        <div className={s.formRow}>
          <span className={s.fieldLabel}>Redemption code</span>
          <div className={s.presetRow}>
            <button type="button" className={`${s.preset} ${f.code_mode === "shared" ? s.presetOn : ""}`} onClick={() => set("code_mode", "shared")}>
              Same code for everyone
            </button>
            <button type="button" className={`${s.preset} ${f.code_mode === "unique" ? s.presetOn : ""}`} onClick={() => set("code_mode", "unique")}>
              Unique code per winner
            </button>
          </div>
          {f.code_mode === "shared" ? (
            <input value={f.shared_code} onChange={(e) => set("shared_code", e.target.value)} placeholder="e.g. FREEMEAL (optional)" aria-label="Shared code" />
          ) : (
            <>
              <textarea
                value={f.codes}
                onChange={(e) => set("codes", e.target.value)}
                placeholder={"One code per line, e.g.\nMEAL-001\nMEAL-002"}
                aria-label="Unique codes"
              />
              <div className={s.hint}>{isEdit ? "Codes you paste here are added to the existing list." : "Each winner gets the next unused code."}</div>
            </>
          )}
        </div>

        <div className={s.grid2}>
          <div className={s.formRow}>
            <span className={s.fieldLabel}>Expires after (hours)</span>
            <div className={s.presetRow}>
              {EXPIRY_PRESETS.map((p) => (
                <button
                  key={p.h}
                  type="button"
                  className={`${s.preset} ${hoursNum === p.h ? s.presetOn : ""}`}
                  onClick={() => set("validity_hours", String(p.h))}
                >
                  {p.label}
                </button>
              ))}
              <button type="button" className={`${s.preset} ${f.validity_hours === "" ? s.presetOn : ""}`} onClick={() => set("validity_hours", "")}>
                No expiry
              </button>
            </div>
            <input
              type="number"
              min={1}
              value={f.validity_hours}
              onChange={(e) => set("validity_hours", e.target.value)}
              placeholder="Never expires"
              aria-label="Expiry in hours"
            />
            <div className={s.hint}>
              {f.validity_hours === "" ? "The customer can redeem any time." : `Customer must redeem within ${f.validity_hours} hours of winning.`}
            </div>
          </div>
          <label className={s.formRow}>
            <span className={s.fieldLabel}>How many to give away</span>
            <input type="number" min={0} value={f.stock} onChange={(e) => set("stock", e.target.value)} placeholder="Unlimited" />
            <div className={s.hint}>Leave blank for unlimited. When it runs out, that box comes up empty.</div>
          </label>
        </div>

        <label className={`${s.checkRow} ${s.checkRowRare}`}>
          <input type="checkbox" checked={Boolean(f.is_rare)} onChange={(e) => set("is_rare", e.target.checked ? 1 : 0)} />
          <span>
            <span className={s.checkTitle}>🔥 Rare Drop</span>
            <span className={s.checkDesc} style={{ display: "block" }}>
              Shown with a special “Rare Drop 🔥” badge and fireworks, and can trigger a WhatsApp to the winner. Use it for your jackpot.
            </span>
          </span>
        </label>
        <label className={s.checkRow}>
          <input type="checkbox" checked={Boolean(f.active)} onChange={(e) => set("active", e.target.checked ? 1 : 0)} />
          <span>
            <span className={s.checkTitle}>Active</span>
            <span className={s.checkDesc} style={{ display: "block" }}>
              Switched-off rewards are never drawn, even if they’re in the pool.
            </span>
          </span>
        </label>

        {err && <div className={s.errMsg}>⚠ {err}</div>}
        <div className={s.modalFoot}>
          {isEdit && (
            <button type="button" className="btn btn-danger" style={{ marginLeft: 0 }} onClick={remove} disabled={saving}>
              Delete
            </button>
          )}
          <span className={s.spacer} />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={save} disabled={saving || uploading}>
            {saving ? "Saving…" : isEdit ? "Save reward" : "Create reward"}
          </button>
        </div>
      </div>
    </div>
  );
}
