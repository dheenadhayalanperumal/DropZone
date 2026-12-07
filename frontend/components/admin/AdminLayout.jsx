"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { adminApi, assetUrl, brandToSettings, getAdminToken, setAdminToken, settingsToBrand } from "@/lib/client";
import styles from "./admin.module.css";
import BoxLoader from "./BoxLoader";
import AdminLogin from "./AdminLogin";
import Icon from "./Icon";
import ActivityTicker from "./ActivityTicker";
import { AdminContext, TABS } from "./adminContext";

const strip = (p) => {
  const s = String(p || "");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
};

const waFromRow = (r = {}) => ({
  waEnabled: r.enabled === undefined ? true : Boolean(Number(r.enabled)),
  waMode: r.mode || "simulation",
  waPhoneNumberId: r.phone_number_id || "",
  waTemplateName: r.reward_template_name || "dropzone_reward",
  waVerifyToken: r.verify_token || "",
  waBusinessId: r.business_acct_id || "",
  waHasToken: Boolean(r.has_access_token),
  waRewardNotify: r.reward_notify || "rare",
  waAccessToken: "",
});

/**
 * Admin shell ported from Spin-to-Win: OTP sign-in gate, Luma-style top pill
 * navigation, live activity ticker + headline stats, and one shared data
 * context so every menu page reads the same loaded state.
 */
export default function AdminLayout({ children }) {
  const pathname = usePathname();
  const [auth, setAuth] = useState("checking"); // checking | in | out
  const [adminMobile, setAdminMobile] = useState(null);

  const [settings, setSettings] = useState(null);
  const [records, setRecords] = useState([]);
  const [users, setUsers] = useState([]);
  const [vouchers, setVouchers] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [wa, setWa] = useState(waFromRow());
  const [error, setError] = useState("");

  const [savingBrand, setSavingBrand] = useState(false);
  const [savedBrand, setSavedBrand] = useState(false);
  const [savingWa, setSavingWa] = useState(false);
  const [savedWa, setSavedWa] = useState(false);

  const loadAll = useCallback(async () => {
    setError("");
    try {
      const [b, r, u, v, t, w] = await Promise.all([
        adminApi.getBrand(),
        adminApi.getRecords(),
        adminApi.getUsers(),
        adminApi.getVouchers(),
        adminApi.getTemplates(),
        adminApi.getWaSettings(),
      ]);
      setSettings(brandToSettings(b));
      setRecords(r);
      setUsers(u);
      setVouchers(v);
      setTemplates(t);
      setWa(waFromRow(w));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  // Sign-in check on first mount: a saved token is validated, then data loads.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!getAdminToken()) {
        if (!cancelled) setAuth("out");
        return;
      }
      try {
        const me = await adminApi.adminMe();
        if (cancelled) return;
        setAdminMobile(me.mobile);
        setAuth("in");
        loadAll();
      } catch {
        if (cancelled) return;
        setAdminToken(null);
        setAuth("out");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  // lib/client fires this when any admin call gets a 401.
  useEffect(() => {
    const bounce = () => {
      setAdminMobile(null);
      setSettings(null);
      setAuth("out");
    };
    window.addEventListener("admin-unauthorized", bounce);
    return () => window.removeEventListener("admin-unauthorized", bounce);
  }, []);

  const handleLogin = (mobile) => {
    setAdminMobile(mobile);
    setAuth("in");
    loadAll();
  };

  const handleLogout = async () => {
    try {
      await adminApi.logoutAdmin();
    } catch {}
    setAdminToken(null);
    setAdminMobile(null);
    setSettings(null);
    setAuth("out");
  };

  const flash = (setter) => {
    setter(true);
    setTimeout(() => setter(false), 2000);
  };

  const patchSettings = (patch) => setSettings((s) => ({ ...s, ...patch }));

  const saveBranding = async () => {
    setSavingBrand(true);
    try {
      const updated = await adminApi.saveBrand(settingsToBrand(settings));
      setSettings(brandToSettings(updated));
      flash(setSavedBrand);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setSavingBrand(false);
    }
  };

  /** Upload a data-URL image to the API and return its absolute URL. */
  const uploadImage = async (dataUrl, filename) => {
    const { url } = await adminApi.upload(dataUrl, filename);
    return assetUrl(url);
  };

  const patchWa = (patch) => setWa((w) => ({ ...w, ...patch }));
  const saveWhatsApp = async () => {
    setSavingWa(true);
    try {
      const body = {
        enabled: wa.waEnabled ? 1 : 0,
        mode: wa.waMode,
        phone_number_id: wa.waPhoneNumberId || null,
        reward_template_name: wa.waTemplateName || "dropzone_reward",
        verify_token: wa.waVerifyToken || null,
        business_acct_id: wa.waBusinessId || null,
        reward_notify: wa.waRewardNotify || "rare",
      };
      if (wa.waAccessToken) body.access_token = wa.waAccessToken;
      const row = await adminApi.saveWaSettings(body);
      setWa(waFromRow(row));
      flash(setSavedWa);
    } catch (e) {
      setError(e.message);
    } finally {
      setSavingWa(false);
    }
  };

  const refreshRecords = async () => {
    const [r, u] = await Promise.all([adminApi.getRecords(), adminApi.getUsers()]);
    setRecords(r);
    setUsers(u);
  };
  const refreshVouchers = async () => setVouchers(await adminApi.getVouchers());

  const updateIssueStatus = async (issueId, status) => {
    // The records UI speaks wallet statuses; the DB stores "issued" for active.
    await adminApi.updateIssueStatus(issueId, status === "active" ? "issued" : status);
    await refreshRecords();
  };

  const createTemplate = async (data) => {
    await adminApi.createTemplate(data);
    setTemplates(await adminApi.getTemplates());
  };
  const updateTemplate = async (id, patch) => {
    await adminApi.updateTemplate(id, patch);
    setTemplates(await adminApi.getTemplates());
  };
  const deleteTemplate = async (id) => {
    await adminApi.deleteTemplate(id);
    setTemplates(await adminApi.getTemplates());
  };

  if (auth === "checking") {
    return (
      <div className={`${styles.shell} ${styles.shellBoot}`}>
        <BoxLoader fullscreen label="Checking sign-in" caption="One moment" />
      </div>
    );
  }

  if (auth === "out") {
    return (
      <div className={styles.shell}>
        <AdminLogin onLogin={handleLogin} />
      </div>
    );
  }

  if (!settings) {
    return (
      <div className={`${styles.shell} ${styles.shellBoot}`}>
        {error ? (
          <div className={styles.bootPane}>
            <div className={styles.bootError} role="alert">
              <p className={styles.bootErrorTitle}>
                <span aria-hidden="true">⚠</span> Couldn’t load the admin
              </p>
              <p className={styles.bootErrorBody}>{error}</p>
              <button className={styles.btn} onClick={loadAll} autoFocus>
                <span aria-hidden="true">↻</span> Try again
              </button>
            </div>
          </div>
        ) : (
          <BoxLoader fullscreen label="Loading admin" caption="Unpacking today’s drops" />
        )}
      </div>
    );
  }

  const path = strip(pathname);
  const active = TABS.find((t) => path === t.path || path.startsWith(`${t.path}/`)) || TABS[0];

  const wins = records.filter((r) => r.isWin);
  const stats = {
    users: users.length,
    opens: records.length,
    wins: wins.length,
    redeemed: wins.filter((r) => r.status === "redeemed").length,
  };

  const value = {
    settings, setSettings, patchSettings, saveBranding, savingBrand, savedBrand, uploadImage,
    records, users, vouchers, templates, stats, error, setError,
    refreshRecords, refreshVouchers, updateIssueStatus, reload: loadAll,
    wa, patchWa, saveWhatsApp, savingWa, savedWa,
    createTemplate, updateTemplate, deleteTemplate,
  };

  const initials = (settings.brandName || "?")
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className={styles.shell}>
      <header className={styles.topnav}>
        <div className={styles.brand}>
          <div className={styles.brandMark}>
            {settings.logoImage ? <img src={assetUrl(settings.logoImage)} alt="" /> : (settings.logoText || settings.brandName || "?").slice(0, 1)}
          </div>
          <div className={styles.brandName}>{settings.brandName}</div>
        </div>

        <nav className={styles.pills} aria-label="Admin sections">
          {TABS.map((t) => (
            <Link
              key={t.id}
              href={t.path}
              aria-current={active.id === t.id ? "page" : undefined}
              className={`${styles.pill} ${active.id === t.id ? styles.pillActive : ""}`}
            >
              {t.label}
            </Link>
          ))}
        </nav>

        <div className={styles.navActions}>
          <Link className={`${styles.iconBtn} ${styles.redeemQuick}`} href="/redeem" aria-label="Redeem a coupon (scan QR)" title="Redeem a coupon — scan QR">
            <Icon name="scan" size={18} />
          </Link>
          <a className={styles.iconBtn} href="/" target="_blank" rel="noreferrer" aria-label="View live page" title="View live page">
            <Icon name="external" size={17} />
          </a>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnGhost}`}
            style={{ padding: "8px 12px", minHeight: 38, whiteSpace: "nowrap" }}
            onClick={handleLogout}
            title={adminMobile ? `Signed in as +91 ${adminMobile} — sign out` : "Sign out"}
          >
            Sign out
          </button>
          <div className={styles.avatar} aria-hidden="true">{initials}</div>
        </div>
      </header>

      <main className={styles.main}>
        <div className={styles.pageHead}>
          <div>
            <h1 className={styles.title}>{active.label}</h1>
            <ActivityTicker spins={records} />
          </div>
          <div className={styles.stats}>
            <Stat n={stats.users} label="users" />
            <Stat n={stats.opens} label="boxes opened" />
            <Stat n={stats.wins} label="wins" />
            <Stat n={stats.redeemed} label="redeemed" />
          </div>
        </div>

        <div className={`${styles.content} dz-admin`}>
          {error && <p className={styles.error}>⚠ {error}</p>}
          <AdminContext.Provider value={value}>{children}</AdminContext.Provider>
        </div>
      </main>
    </div>
  );
}

function Stat({ n, label }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statNum}>{n}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  );
}
