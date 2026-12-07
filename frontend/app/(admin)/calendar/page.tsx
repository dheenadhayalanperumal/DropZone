'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import DatePicker from '@/components/DatePicker';

type Campaign = {
  id: number; name: string; description?: string; type: string; duration_days: number;
  custom_duration_days?: number | null; grace_hours: number; timezone: string;
  start_date: string; end_date?: string; active: number; drop_count?: number; enrolled?: number;
};
type Drop = {
  id: number; drop_index: number; period_index: number; reward_id: number | null;
  title: string; open_at: string; close_at: string;
  reward_title?: string | null; reward_type?: string | null; reward_value?: string | null;
};
type Voucher = { id: number; title: string; type: string; value?: string | null; image?: string | null; is_rare?: number | boolean; active?: number };
type PoolRow = { reward_id: number | null; weight: number };

export default function CalendarPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [drops, setDrops] = useState<Drop[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [editDrop, setEditDrop] = useState<Drop | null>(null);
  const [pool, setPool] = useState<PoolRow[]>([]);
  const [err, setErr] = useState('');

  async function loadCampaigns() {
    const res = await api<{ campaigns: Campaign[] }>('/api/admin/campaigns', { admin: true });
    setCampaigns(res.campaigns);
    if (!selected && res.campaigns.length) setSelected(res.campaigns[0].id);
  }
  async function loadDrops(id: number) {
    const res = await api<{ drops: Drop[] }>(`/api/admin/campaigns/${id}/drops`, { admin: true });
    setDrops(res.drops);
  }
  async function loadVouchers() {
    const v = await api<{ vouchers: Voucher[] }>('/api/admin/vouchers', { admin: true });
    setVouchers(v.vouchers);
  }
  useEffect(() => {
    (async () => {
      try {
        await loadCampaigns();
        await loadVouchers();
      } catch (e: any) { setErr(e.message); }
    })();
  }, []);
  async function loadPool(id: number) {
    const r = await api<{ pool: PoolRow[] }>(`/api/admin/campaigns/${id}/pool`, { admin: true });
    setPool(r.pool.map((x) => ({ reward_id: x.reward_id, weight: Number(x.weight) })));
  }
  useEffect(() => { if (selected) { loadDrops(selected); loadPool(selected).catch(() => setPool([])); } }, [selected]);
  const hasPool = pool.some((p) => p.weight > 0);

  const now = Date.now();
  const campaign = campaigns.find((c) => c.id === selected);

  return (
    <>
      <div className="toolbar">
        <div>
          <h1 className="page-title">Drop Calendar</h1>
          <p className="page-sub" style={{ margin: 0 }}>Schedule campaigns and place a reward on each drop.</p>
        </div>
        <div className="spacer" />
        <select value={selected ?? ''} onChange={(e) => setSelected(Number(e.target.value))} style={{ width: 'auto' }}>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="btn" onClick={() => setShowNew(true)}>+ New campaign</button>
      </div>
      {err && <div className="err">{err}</div>}
      <div className="card" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: '#f4f9e4' }}>
        <span style={{ fontSize: 14 }}>🎲 Chances, rare drops and reward expiry now live in one place.</span>
        <div className="spacer" />
        <Link className="btn sm" href="/rewards">Manage the reward pool in Rewards →</Link>
      </div>

      {campaign && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 24 }}>
            <Meta label="Cadence" value={campaign.type} />
            <Meta label="Duration" value={`${campaign.duration_days || campaign.custom_duration_days} days`} />
            <Meta label="Drops" value={String(drops.length)} />
            <Meta label="Grace" value={`${campaign.grace_hours}h`} />
            <Meta label="Starts" value={campaign.start_date} />
            <Meta label="Ends" value={campaign.end_date || '—'} />
            <Meta label="Enrolled" value={String(campaign.enrolled ?? 0)} />
            <div className="spacer" />
            <span className={`chip ${campaign.active ? 'green' : ''}`}>{campaign.active ? 'active' : 'inactive'}</span>
            <Link className="btn secondary sm" href={`/campaigns/detail?id=${campaign.id}`}>Edit campaign</Link>
          </div>
          {campaign.description && <p className="muted" style={{ margin: '12px 0 0', fontSize: 13 }}>{campaign.description}</p>}
        </div>
      )}

      {campaign && (
        <PoolEditor
          campaignId={campaign.id}
          pool={pool}
          vouchers={vouchers}
          onSaved={setPool}
        />
      )}

      {campaign && drops.length > 0 && (
        <BulkFill
          hasPool={hasPool}
          campaignId={campaign.id}
          max={drops.length}
          vouchers={vouchers}
          onDone={async () => { await loadDrops(campaign.id); }}
        />
      )}

      <div className="card">
        <div className="section-title">Calendar</div>
        <p className="muted" style={{ fontSize: 13, margin: '-6px 0 14px' }}>
          {hasPool
            ? 'Days showing 🎲 draw a random reward from the pool when opened. Click a day to fix a specific reward on it instead (e.g. a festival jackpot), or to change its value/price.'
            : 'Click any day to change the reward inside its box, or its value/price. Add a reward pool above to randomise unassigned days.'}
        </p>
        <div className="cal-grid">
          {drops.map((d) => {
            const open = new Date(d.open_at).getTime();
            const close = new Date(d.close_at).getTime();
            const isToday = now >= open && now <= close;
            const isPast = now > close;
            return (
              <div
                key={d.id}
                className={`cell ${d.reward_id ? 'filled' : ''} ${isToday ? 'today' : ''} ${isPast ? 'past' : ''}`}
                onClick={() => setEditDrop(d)}
                title={`${d.title} — ${new Date(d.open_at).toLocaleDateString()}`}
              >
                <span className="box-emoji">{d.reward_id ? (d.reward_type === 'empty' ? '📦' : '🎁') : hasPool ? '🎲' : '📦'}</span>
                <span className="idx">{d.title} · {new Date(d.open_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                {d.reward_title
                  ? <span className="reward">{(d as any).reward_is_rare ? '🔥 ' : ''}{d.reward_title}</span>
                  : <span className="reward">{hasPool ? 'Pool draw' : 'Empty'}</span>}
                {d.reward_value && <span className="idx">{d.reward_value}</span>}
              </div>
            );
          })}
          {!drops.length && <div className="muted">No drops. Create a campaign first.</div>}
        </div>
      </div>

      {showNew && <CampaignForm onClose={() => setShowNew(false)} onSaved={async (id) => { setShowNew(false); await loadCampaigns(); setSelected(id); }} />}
      {editDrop && (
        <DropForm
          drop={editDrop}
          vouchers={vouchers}
          hasPool={hasPool}
          onClose={() => setEditDrop(null)}
          onSaved={async () => { setEditDrop(null); await loadVouchers(); if (selected) await loadDrops(selected); }}
        />
      )}
    </>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="muted" style={{ fontSize: 12 }}>{label}</div>
      <div style={{ fontWeight: 600, textTransform: 'capitalize' }}>{value}</div>
    </div>
  );
}

function CampaignForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState<any>({ name: '', type: 'daily', duration_days: 30, grace_hours: 0, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', start_date: new Date().toISOString().slice(0, 10), active: true });
  const [err, setErr] = useState('');
  const set = (k: string, v: any) => setF((s: any) => ({ ...s, [k]: v }));
  async function save() {
    setErr('');
    try {
      const body: any = { ...f, duration_days: Number(f.duration_days) };
      if (f.duration_days === 'custom') { body.duration_days = 0; body.custom_duration_days = Number(f.custom_duration_days || 0); }
      const res = await api<{ id: number }>('/api/admin/campaigns', { method: 'POST', admin: true, body: JSON.stringify(body) });
      onSaved(res.id);
    } catch (e: any) { setErr(e.message); }
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal" onClick={(e) => e.stopPropagation()}>
        <div className="section-title">New campaign</div>
        <label className="field"><span>Name</span><input value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
        <label className="field"><span>Description</span><input value={f.description || ''} onChange={(e) => set('description', e.target.value)} /></label>
        <div className="grid-2">
          <label className="field"><span>Cadence</span>
            <select value={f.type} onChange={(e) => set('type', e.target.value)}>
              <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select>
          </label>
          <label className="field"><span>Duration (days)</span>
            <select value={f.duration_days} onChange={(e) => set('duration_days', e.target.value)}>
              {[7, 14, 30, 90, 365].map((d) => <option key={d} value={d}>{d}</option>)}
              <option value="custom">Custom…</option>
            </select>
          </label>
        </div>
        {f.duration_days === 'custom' && (
          <label className="field"><span>Custom days</span><input type="number" value={f.custom_duration_days || ''} onChange={(e) => set('custom_duration_days', e.target.value)} /></label>
        )}
        <div className="grid-2">
          <label className="field"><span>Start date</span><DatePicker value={f.start_date} onChange={(v) => set('start_date', v)} /></label>
          <label className="field"><span>Grace hours</span><input type="number" value={f.grace_hours} onChange={(e) => set('grace_hours', e.target.value)} /></label>
        </div>
        <label className="field"><span>Timezone (boxes reset at midnight here)</span><input value={f.timezone} onChange={(e) => set('timezone', e.target.value)} /></label>
        {err && <div className="err">{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={save}>Create &amp; generate drops</button>
        </div>
      </div>
    </div>
  );
}

function DropForm({ drop, vouchers, hasPool, onClose, onSaved }: { drop: Drop; vouchers: Voucher[]; hasPool: boolean; onClose: () => void; onSaved: () => void }) {
  const [rewardId, setRewardId] = useState<string>(drop.reward_id ? String(drop.reward_id) : '');
  const [title, setTitle] = useState(drop.title);
  const voucher = vouchers.find((v) => String(v.id) === rewardId) || null;
  const [value, setValue] = useState<string>(voucher?.value || '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  // Picking a different reward shows that reward's current value/price.
  useEffect(() => { setValue(voucher?.value || ''); }, [rewardId]); // eslint-disable-line react-hooks/exhaustive-deps

  const valueChanged = !!voucher && value.trim() !== (voucher.value || '');
  const sharedDays = voucher ? `every day that holds “${voucher.title}”` : '';

  async function save() {
    setErr('');
    setSaving(true);
    try {
      if (valueChanged) {
        await api(`/api/admin/vouchers/${voucher!.id}`, {
          method: 'PUT', admin: true, body: JSON.stringify({ value: value.trim() || null }),
        });
      }
      await api(`/api/admin/drops/${drop.id}`, {
        method: 'PUT', admin: true,
        body: JSON.stringify({ reward_id: rewardId === '' ? null : Number(rewardId), title }),
      });
      onSaved();
    } catch (e: any) { setErr(e.message); setSaving(false); }
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal" onClick={(e) => e.stopPropagation()}>
        <div className="section-title">{drop.title}</div>
        <p className="muted" style={{ fontSize: 13, marginTop: -6 }}>
          Opens {new Date(drop.open_at).toLocaleString()} → closes {new Date(drop.close_at).toLocaleString()}
        </p>
        <label className="field"><span>Box title</span><input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field"><span>Reward inside</span>
          <select value={rewardId} onChange={(e) => setRewardId(e.target.value)}>
            <option value="">{hasPool ? '🎲 Random draw from the reward pool' : '— empty (no reward) —'}</option>
            {vouchers.map((v) => <option key={v.id} value={v.id}>{v.is_rare ? '🔥 ' : ''}{v.title}{v.value ? ` — ${v.value}` : ''} ({v.type === 'empty' ? 'no reward' : v.type})</option>)}
          </select>
        </label>
        {voucher && voucher.type !== 'empty' && (
          <label className="field"><span>Value / price shown to customers</span>
            <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. ₹100 off, 10% off, Free coffee" />
            {valueChanged && (
              <small className="muted" style={{ display: 'block', marginTop: 6, fontSize: 12 }}>
                This updates the voucher, so the new value applies to {sharedDays}.
              </small>
            )}
          </label>
        )}
        {err && <div className="err">{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save drop'}</button>
        </div>
      </div>
    </div>
  );
}

/** Put one reward on a whole range of days (e.g. all 30) in one go. */
function BulkFill({ campaignId, max, vouchers, hasPool, onDone }: { campaignId: number; max: number; vouchers: Voucher[]; hasPool: boolean; onDone: () => Promise<void> }) {
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState(String(max));
  const [rewardId, setRewardId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { setFrom('1'); setTo(String(max)); }, [campaignId, max]);

  async function apply() {
    const a = Math.max(1, Math.min(max, Number(from) || 1));
    const b = Math.max(a, Math.min(max, Number(to) || max));
    setBusy(true); setMsg('');
    try {
      await api(`/api/admin/campaigns/${campaignId}/drops/bulk`, {
        method: 'POST', admin: true,
        body: JSON.stringify(rewardId === '' ? { action: 'clear', from: a, to: b } : { action: 'fill', from: a, to: b, reward_id: Number(rewardId) }),
      });
      await onDone();
      setMsg(`Updated days ${a}–${b}.`);
    } catch (e: any) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="section-title">Fix a reward on many days</div>
      <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="field" style={{ width: 110, margin: 0 }}><span>From day</span>
          <input type="number" min={1} max={max} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field" style={{ width: 110, margin: 0 }}><span>To day</span>
          <input type="number" min={1} max={max} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="field" style={{ flex: 1, minWidth: 220, margin: 0 }}><span>Reward</span>
          <select value={rewardId} onChange={(e) => setRewardId(e.target.value)}>
            <option value="">{hasPool ? '🎲 Random draw from the reward pool' : '— empty (no reward) —'}</option>
            {vouchers.map((v) => <option key={v.id} value={v.id}>{v.is_rare ? '🔥 ' : ''}{v.title}{v.value ? ` — ${v.value}` : ''}</option>)}
          </select>
        </label>
        <button className="btn" onClick={apply} disabled={busy}>{busy ? 'Applying…' : 'Apply to days'}</button>
      </div>
      {msg && <p className="muted" style={{ fontSize: 13, margin: '10px 0 0' }}>{msg}</p>}
    </div>
  );
}

/**
 * Daily reward pool (spec 7.2): rewards with probability weights, drawn
 * server-side each time a box opens. Shows each row's live % chance, like the
 * Spin-to-Win segment editor.
 */
function PoolEditor({ campaignId, pool, vouchers, onSaved }: { campaignId: number; pool: PoolRow[]; vouchers: Voucher[]; onSaved: (p: PoolRow[]) => void }) {
  const [rows, setRows] = useState<PoolRow[]>(pool);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { setRows(pool); setMsg(''); }, [pool, campaignId]);

  const total = rows.reduce((a, r) => a + (Number(r.weight) || 0), 0);
  const used = new Set(rows.map((r) => (r.reward_id === null ? 'none' : String(r.reward_id))));
  const options = vouchers.filter((v) => v.type !== 'empty');
  const dirty = JSON.stringify(rows) !== JSON.stringify(pool);
  const name = (id: number | null) => {
    if (id === null) return 'No reward';
    const v = vouchers.find((x) => x.id === id);
    return v ? `${v.is_rare ? '🔥 ' : ''}${v.title}${v.value ? ` — ${v.value}` : ''}` : `Voucher #${id}`;
  };

  function setRow(i: number, patch: Partial<PoolRow>) {
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  }
  function addRow(rewardId: number | null) {
    setRows((rs) => [...rs, { reward_id: rewardId, weight: rewardId === null ? 30 : 10 }]);
  }
  function applyExample() {
    // The spec's example split, using whatever vouchers exist.
    const pick = options.slice(0, 3);
    const weights = [2, 15, 30];
    setRows([...pick.map((v, i) => ({ reward_id: v.id, weight: weights[i] })), { reward_id: null, weight: 30 }]);
  }
  async function save() {
    setSaving(true); setMsg('');
    try {
      const r = await api<{ pool: PoolRow[] }>(`/api/admin/campaigns/${campaignId}/pool`, {
        method: 'PUT', admin: true,
        body: JSON.stringify({ pool: rows.map((x) => ({ reward_id: x.reward_id, weight: Number(x.weight) || 0 })) }),
      });
      onSaved(r.pool.map((x) => ({ reward_id: x.reward_id, weight: Number(x.weight) })));
      setMsg('Pool saved — new opens will draw from it.');
    } catch (e: any) { setMsg(e.message); }
    finally { setSaving(false); }
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <div className="section-title" style={{ marginBottom: 4 }}>Daily reward pool</div>
          <p className="muted" style={{ fontSize: 13, margin: '0 0 14px' }}>
            Each time a customer opens a box, the server draws one reward using these weights (customers can’t influence it).
            Include “No reward” so some days come up empty. Mark vouchers as Rare Drop 🔥 in Vouchers.
          </p>
        </div>
        {rows.length === 0 && options.length > 0 && (
          <button className="btn ghost sm" onClick={applyExample}>Use example split</button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="muted" style={{ fontSize: 13 }}>No pool yet — unassigned days are empty boxes. Add rewards below.</p>
      ) : (
        <table>
          <thead><tr><th>Reward</th><th style={{ width: 140 }}>Weight</th><th style={{ width: 220 }}>Chance</th><th style={{ width: 60 }}></th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const pct = total > 0 ? ((Number(r.weight) || 0) / total) * 100 : 0;
              return (
                <tr key={`${r.reward_id ?? 'none'}-${i}`}>
                  <td>
                    <select
                      value={r.reward_id === null ? '' : String(r.reward_id)}
                      onChange={(e) => setRow(i, { reward_id: e.target.value === '' ? null : Number(e.target.value) })}
                    >
                      <option value="" disabled={used.has('none') && r.reward_id !== null}>No reward (empty box)</option>
                      {options.map((v) => (
                        <option key={v.id} value={v.id} disabled={used.has(String(v.id)) && r.reward_id !== v.id}>{name(v.id)}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input type="number" min={0} step="0.1" value={r.weight} onChange={(e) => setRow(i, { weight: e.target.value === '' ? 0 : Number(e.target.value) })} />
                  </td>
                  <td>
                    <div className="row" style={{ gap: 10 }}>
                      <div style={{ flex: 1, height: 8, borderRadius: 99, background: 'var(--field)', overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: r.reward_id === null ? 'var(--text-dim)' : 'var(--ink)' }} />
                      </div>
                      <strong style={{ width: 54, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{pct.toFixed(pct < 10 ? 1 : 0)}%</strong>
                    </div>
                  </td>
                  <td><button className="btn ghost sm" aria-label={`Remove ${name(r.reward_id)}`} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <div className="row" style={{ marginTop: 14, flexWrap: 'wrap' }}>
        <select style={{ width: 'auto', minWidth: 220 }} value="" onChange={(e) => { if (e.target.value) addRow(e.target.value === 'none' ? null : Number(e.target.value)); }}>
          <option value="">+ Add a reward to the pool…</option>
          {!used.has('none') && <option value="none">No reward (empty box)</option>}
          {options.filter((v) => !used.has(String(v.id))).map((v) => <option key={v.id} value={v.id}>{name(v.id)}</option>)}
        </select>
        <div className="spacer" />
        {total > 0 && <span className="muted" style={{ fontSize: 13 }}>Total weight {Number(total.toFixed(2))}</span>}
        <button className="btn" onClick={save} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save pool'}</button>
      </div>
      {msg && <p className="muted" style={{ fontSize: 13, margin: '10px 0 0' }}>{msg}</p>}
    </div>
  );
}
