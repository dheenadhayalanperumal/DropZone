// Spin-to-Win style API client for DropZone: `api` (customer) and `adminApi`
// (admin panel). Shares the admin token with lib/api.ts so the older TS pages
// and the ported components stay signed in together.
import { API_BASE } from "./api";

const ADMIN_TOKEN_KEY = "dz_token";
const USER_TOKEN_KEY = "dz_user_token";

const read = (k) => {
  try { return localStorage.getItem(k); } catch { return null; }
};
const write = (k, v) => {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {}
};

export const getAdminToken = () => read(ADMIN_TOKEN_KEY);
export const setAdminToken = (t) => write(ADMIN_TOKEN_KEY, t);
export const getUserToken = () => read(USER_TOKEN_KEY);
export const setUserToken = (t) => write(USER_TOKEN_KEY, t);

async function request(path, options = {}) {
  const isAdminCall = path.startsWith("/api/admin");
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (isAdminCall) {
    const t = getAdminToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  } else {
    const t = getUserToken();
    if (t) headers["X-User-Token"] = t;
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A stale admin token anywhere bounces the panel back to sign-in.
    if (res.status === 401 && isAdminCall && !path.includes("/auth/")) {
      setAdminToken(null);
      try { window.dispatchEvent(new Event("admin-unauthorized")); } catch {}
    }
    if (res.status === 401 && !isAdminCall) setUserToken(null);
    const err = new Error(data.message || data.error || "Something went wrong. Please try again.");
    err.status = res.status;
    err.code = data.error;
    err.data = data;
    throw err;
  }
  return data;
}

const json = (method, body) => ({ method, body: JSON.stringify(body ?? {}) });

export const api = {
  getConfig: () => request("/api/campaigns/active"),
  checkMobile: (mobile) => request(`/api/lead/check?mobile=${encodeURIComponent(mobile)}`),
  submitLead: (payload) => request("/api/lead", json("POST", payload)),
  verify: (sessionId, code) => request("/api/verify", json("POST", { sessionId, code })),
  resend: (sessionId) => request("/api/resend", json("POST", { sessionId })),
  me: () => request("/api/me"),
  logout: () => request("/api/me/logout", json("POST")),
  calendar: (campaignId) => request(`/api/me/calendar?campaign=${campaignId}`),
  openBox: (dropId) =>
    request(`/api/boxes/${dropId}/open`, { ...json("POST"), headers: { "Idempotency-Key": `open-${dropId}` } }),
  myCoupons: () => request("/api/me/coupons"),
};

export const adminApi = {
  // OTP sign-in
  requestAdminOtp: (mobile) => request("/api/admin/auth/request", json("POST", { mobile })),
  verifyAdminOtp: (sessionId, code) => request("/api/admin/auth/verify", json("POST", { sessionId, code })),
  resendAdminOtp: (sessionId) => request("/api/admin/auth/resend", json("POST", { sessionId })),
  adminMe: () => request("/api/admin/auth/me"),
  logoutAdmin: () => request("/api/admin/auth/logout", json("POST")),

  getBrand: () => request("/api/admin/brand"),
  saveBrand: (patch) => request("/api/admin/brand", json("PUT", patch)),
  upload: (dataUrl, filename) => request("/api/admin/upload", json("POST", { data: dataUrl, filename })),

  getVouchers: () => request("/api/admin/vouchers").then((d) => d.vouchers || []),
  getUsers: () => request("/api/admin/users").then((d) => d.users || []),
  getRecords: () => request("/api/admin/records").then((d) => d.opens || []),
  updateIssueStatus: (issueId, status) => request(`/api/admin/reward-issues/${issueId}`, json("PATCH", { status })),

  lookupCoupon: (text) => request(`/api/admin/redeem/lookup?text=${encodeURIComponent(text)}`),
  claimCoupon: (issueId) => request("/api/admin/redeem/claim", json("POST", { issueId })),

  // WhatsApp
  getWhatsAppStatus: () => request("/api/admin/whatsapp/status"),
  getWaSettings: () => request("/api/admin/whatsapp/settings"),
  saveWaSettings: (patch) => request("/api/admin/whatsapp/settings", json("PUT", patch)),
  getOptOuts: () => request("/api/admin/whatsapp/optouts").then((d) => d.optouts || []),
  addOptOut: (mobile) => request("/api/admin/whatsapp/optouts", json("POST", { mobile })),
  removeOptOut: (mobile) => request(`/api/admin/whatsapp/optouts/${mobile}`, { method: "DELETE" }),
  sendWhatsAppTest: (mobile, name) => request("/api/admin/whatsapp/test", json("POST", { mobile, name })),
  getRecipients: (segment) => request(`/api/admin/whatsapp/recipients?segment=${encodeURIComponent(segment)}`),
  sendBroadcast: (segment, message, templateId) =>
    request("/api/admin/whatsapp/broadcast", json("POST", { segment, message, template_id: templateId || undefined })),
  getTemplates: () => request("/api/admin/whatsapp/templates").then((d) => d.templates || []),
  createTemplate: (data) => request("/api/admin/whatsapp/templates", json("POST", data)),
  updateTemplate: (id, patch) => request(`/api/admin/whatsapp/templates/${id}`, json("PUT", patch)),
  deleteTemplate: (id) => request(`/api/admin/whatsapp/templates/${id}`, { method: "DELETE" }),
};

/* ---------- brand_profile ⇄ Spin-style settings ---------- */

/** DB brand row → the camelCase settings shape the ported screens use. */
export function brandToSettings(b = {}) {
  return {
    brandName: b.name || "DropZone",
    tagline: b.tagline || "",
    logoImage: b.logo || null,
    logoText: b.logo_text || "",
    themeColor: b.primary_color || "#6d28d9",
    accentColor: b.accent_color || "#f5b544",
    backgroundColor: b.background_color || "#0b0b12",
    welcomeHeadline: b.welcome_headline || "",
    openedMessage: b.opened_message || "",
    missedMessage: b.missed_message || "",
    festivals: Array.isArray(b.festivals) ? b.festivals : [],
    activeFestivalId: b.active_festival_id || null,
  };
}

/** Settings → the DB brand columns (only the editable ones). */
export function settingsToBrand(s) {
  return {
    name: s.brandName,
    tagline: s.tagline,
    logo: s.logoImage || null,
    logo_text: s.logoText || null,
    primary_color: s.themeColor,
    accent_color: s.accentColor,
    background_color: s.backgroundColor,
    welcome_headline: s.welcomeHeadline,
    opened_message: s.openedMessage,
    missed_message: s.missedMessage,
    festivals: s.festivals || [],
    active_festival_id: s.activeFestivalId || null,
  };
}

/** Uploaded image paths come back relative to the API; make them absolute. */
export const assetUrl = (url) =>
  !url || /^(https?:|data:|blob:)/.test(url) ? url : `${API_BASE}${url}`;
