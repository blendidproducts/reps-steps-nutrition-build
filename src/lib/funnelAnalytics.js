// funnelAnalytics.js — GA4 for the guest Workout Genie → Starter Pack funnel
// (staging, 2026-12-10). Loaded only by pages/StarterPack.jsx; the rest of the
// app sends nothing to GA4.
// Same web stream as repsandsteps.com (G-1872R6SQ5C, property 559377511).
// Every event carries funnel_env=staging / traffic_type=rns_staging so a GA4
// data filter keeps staging out of production reports.
// No names, emails, account ids, photos or camera data are ever sent.

export const GA_ID = "G-1872R6SQ5C";
const CTX_KEY = "rns_starter_ctx_v1";
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

function decodeResult(s) {
  try {
    const json = decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
    const r = JSON.parse(json);
    return {
      level: String(r.level || "").slice(0, 20),
      exercise: String(r.exercise || "").slice(0, 40),
      display: String(r.display || r.exercise || "").slice(0, 40),
      reps: Math.max(0, Math.min(9999, parseInt(r.reps, 10) || 0)),
      mode: r.mode === "ai" ? "ai" : "manual",
      at: String(r.at || "").slice(0, 40),
    };
  } catch (_) { return null; }
}

/**
 * Read the hand-off from the guest page (?r=&intent=&utm_*&rcid=&rsid=),
 * keep it in localStorage so it survives the Stripe round trip and refreshes,
 * then strip it from the address bar.
 */
export function loadStarterContext() {
  const q = new URLSearchParams(window.location.search);
  let ctx = {};
  try { ctx = JSON.parse(localStorage.getItem(CTX_KEY) || "{}") || {}; } catch (_) {}
  if (q.get("r")) {
    const r = decodeResult(q.get("r"));
    ctx = { result: r, intent: q.get("intent") === "save" ? "save" : "buy", utm: {} };
    UTM.forEach((k) => { if (q.get(k)) ctx.utm[k] = q.get(k).slice(0, 100); });
    if (/^\d+\.\d+$/.test(q.get("rcid") || "")) ctx.cid = q.get("rcid");
    if (/^\d+$/.test(q.get("rsid") || "")) ctx.sid = q.get("rsid");
    try { localStorage.setItem(CTX_KEY, JSON.stringify(ctx)); } catch (_) {}
    ["r", "intent", "rcid", "rsid", ...UTM].forEach((k) => q.delete(k));
    const qs = q.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }
  return ctx;
}

let ctxRef = {};
let started = false;
export function initFunnelAnalytics(ctx) {
  ctxRef = ctx || {};
  if (started) return;
  started = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
  const utm = ctxRef.utm || {};
  window.gtag("js", new Date());
  window.gtag("config", GA_ID, {
    send_page_view: true,
    traffic_type: "rns_staging",
    linker: { domains: ["repsandsteps.com", "www.repsandsteps.com", window.location.hostname], accept_incoming: true },
    // Same visitor as on repsandsteps.com: login and email verification take
    // longer than the 2-minute _gl link window, so the id travels explicitly.
    ...(ctxRef.cid ? { client_id: ctxRef.cid } : {}),
    ...(utm.utm_source ? { campaign_source: utm.utm_source } : {}),
    ...(utm.utm_medium ? { campaign_medium: utm.utm_medium } : {}),
    ...(utm.utm_campaign ? { campaign_name: utm.utm_campaign } : {}),
    ...(utm.utm_content ? { campaign_content: utm.utm_content } : {}),
    ...(utm.utm_term ? { campaign_term: utm.utm_term } : {}),
  });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(s);
}

export function trackFunnel(name, params = {}) {
  const utm = ctxRef.utm || {};
  const payload = {
    ...params,
    cmp_source: utm.utm_source || "(direct)",
    cmp_medium: utm.utm_medium || "(none)",
    cmp_campaign: utm.utm_campaign || "(none)",
    cmp_content: utm.utm_content || "(none)",
    funnel: "guest_genie",
    funnel_env: "staging",
    traffic_type: "rns_staging",
  };
  try { window.gtag?.("event", name, payload); } catch (_) {}
  try {
    const trail = JSON.parse(sessionStorage.getItem("rns_starter_trail") || "[]");
    trail.push({ t: new Date().toISOString(), name, ...payload });
    sessionStorage.setItem("rns_starter_trail", JSON.stringify(trail.slice(-60)));
  } catch (_) {}
}

export function starterTrail() {
  try { return JSON.parse(sessionStorage.getItem("rns_starter_trail") || "[]"); } catch (_) { return []; }
}

/** Fire once per browser per key (sign_up, begin_checkout per order, …). */
export function onceFlag(key) {
  const k = `rns_once_${key}`;
  try { if (localStorage.getItem(k)) return false; localStorage.setItem(k, "1"); } catch (_) {}
  return true;
}

export function consentedIds() {
  if (!/(?:^|;\s*)_ga=/.test(document.cookie)) return Promise.resolve({ cid: null, sid: null });
  const get = (f) => new Promise((res) => {
    const t = setTimeout(() => res(null), 1500);
    try { window.gtag("get", GA_ID, f, (v) => { clearTimeout(t); res(v || null); }); } catch (_) { clearTimeout(t); res(null); }
  });
  return Promise.all([get("client_id"), get("session_id")]).then(([cid, sid]) => ({ cid, sid }));
}
