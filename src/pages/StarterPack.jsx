// StarterPack.jsx — landing page in the member app for the guest Workout Genie
// funnel (staging, Stripe TEST mode). Added 2026-12-10.
//
// The guest page on repsandsteps.com sends the visitor here with their first-set
// result. The app is private, so Base44 shows sign-in / sign-up first and then
// returns to this route. Here we: restore the result, record sign_up for new
// accounts, show the $1.99 offer, start a server-side Checkout Session, and on
// return from Stripe poll the order status. Nothing on this page grants access;
// only the signed webhook does, so refreshing the return URL changes nothing.

import React, { useEffect, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import {
  loadStarterContext, initFunnelAnalytics, trackFunnel, onceFlag, consentedIds, starterTrail,
} from "@/lib/funnelAnalytics";

const ITEM = { item_id: "pro_first_month", item_name: "Pro first month", price: 1.99, quantity: 1 };
const NEW_ACCOUNT_WINDOW_MS = 30 * 60 * 1000;

export default function StarterPack() {
  const navigate = useNavigate();
  const ctxRef = useRef(null);
  if (!ctxRef.current) ctxRef.current = loadStarterContext();
  const ctx = ctxRef.current;
  const result = ctx.result || null;

  const q = new URLSearchParams(window.location.search);
  const returnState = q.get("checkout"); // success | canceled | null
  const orderRef = q.get("order");

  const [user, setUser] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [orderStatus, setOrderStatus] = useState(returnState === "success" ? "checking" : null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    initFunnelAnalytics(ctx);
    (async () => {
      let me = null;
      try { me = await base44.auth.me(); } catch (_) { return; }
      setUser(me);

      // sign_up = this account was created moments ago; otherwise it's a login.
      const created = Date.parse(me.created_date || "");
      const isNew = Number.isFinite(created) && Date.now() - created < NEW_ACCOUNT_WINDOW_MS;
      if (isNew && onceFlag(`signup_${me.id}`)) trackFunnel("sign_up", { method: "base44", intent: ctx.intent || "unknown" });
      else if (!isNew && onceFlag(`login_${me.id}_${new Date().toDateString()}`)) trackFunnel("login", { method: "base44" });

      // Keep the guest result on the account (both intents).
      if (result && !me.guest_first_set) {
        try { await base44.auth.updateMe({ guest_first_set: result }); setSaved(true); } catch (_) {}
      } else if (me.guest_first_set) setSaved(true);

      if (!returnState) {
        trackFunnel("starter_offer_view", { value: 1.99, currency: "USD", items: [ITEM], placement: "app_after_auth" });
      }
    })();
  }, []); // eslint-disable-line

  // Return from Stripe
  useEffect(() => {
    if (!orderRef || !returnState) return;
    if (returnState === "canceled") {
      base44.functions.invoke("starterCheckout", { action: "cancel", order_ref: orderRef }).catch(() => {});
      if (onceFlag(`cancel_${orderRef}`)) trackFunnel("checkout_canceled", { transaction_ref: orderRef });
      return;
    }
    let stop = false, tries = 0;
    const poll = async () => {
      tries += 1;
      try {
        const res = await base44.functions.invoke("starterCheckout", { action: "status", order_ref: orderRef });
        const s = res?.data?.status;
        if (s === "paid" && res?.data?.has_access) { setOrderStatus("paid"); return; }
        if (s === "rejected" || s === "canceled") { setOrderStatus(s); return; }
      } catch (_) {}
      if (!stop && tries < 20) setTimeout(poll, 2000);
      else if (!stop) setOrderStatus("slow");
    };
    poll();
    return () => { stop = true; };
  }, [orderRef, returnState]);

  const hasAccess = user?.starter_pack_access === true || orderStatus === "paid";

  const checkout = async () => {
    setBusy(true); setError(null);
    trackFunnel("begin_checkout", { value: 1.99, currency: "USD", items: [ITEM] });
    try {
      const ids = ctx.cid ? { cid: ctx.cid, sid: ctx.sid } : await consentedIds();
      const res = await base44.functions.invoke("starterCheckout", {
        action: "create",
        guest_result: result,
        utm: ctx.utm || {},
        ga_client_id: ids.cid || undefined,
        ga_session_id: ids.sid || undefined,
      });
      if (res?.data?.already) { setOrderStatus("paid"); setBusy(false); return; }
      if (!res?.data?.url) throw new Error(res?.data?.error || "No checkout URL");
      window.location.href = res.data.url;
    } catch (e) {
      setError("Checkout isn't available right now. Please try again in a minute.");
      setBusy(false);
    }
  };

  return (
    <div className="min-h-full bg-[#020817] text-white px-5 pt-6 pb-32 max-w-md mx-auto">
      <div className="flex justify-end mb-4">
        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">Staging · Stripe test mode</span>
      </div>

      {result && (
        <div className="rounded-3xl bg-white/5 border border-white/10 p-5 text-center mb-5">
          <p className="text-[#00e5ff] font-bold uppercase tracking-widest text-xs mb-1">Your first set</p>
          <div className="text-6xl font-black tabular-nums">{result.reps}</div>
          <div className="text-lg font-bold">{result.display}</div>
          <div className="text-xs text-white/60 mt-1">{result.mode === "ai" ? "Counted by AI rep tracking" : "Counted by you"}</div>
          {saved && <div className="text-xs text-[#00e5ff] mt-2">Saved to your account</div>}
        </div>
      )}

      {orderStatus === "checking" && (
        <div className="rounded-2xl border border-white/15 p-5 text-center mb-5" aria-live="polite">
          <div className="w-8 h-8 mx-auto mb-3 border-4 border-[#00e5ff]/30 border-t-[#00e5ff] rounded-full animate-spin" />
          <p className="font-bold">Confirming your payment…</p>
          <p className="text-white/60 text-sm">This takes a few seconds.</p>
        </div>
      )}
      {orderStatus === "slow" && (
        <div className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4 mb-5 text-sm">
          Payment received by Stripe is still being confirmed. Refresh this page in a minute. You won't be charged twice.
        </div>
      )}
      {orderStatus === "rejected" && (
        <div className="rounded-2xl border border-red-400/40 bg-red-400/10 p-4 mb-5 text-sm">
          We couldn't confirm this order. Email support@repsandsteps.com and we'll sort it out.
        </div>
      )}
      {returnState === "canceled" && !hasAccess && (
        <div className="rounded-2xl border border-white/15 p-4 mb-5 text-sm text-white/75">Checkout canceled. Nothing was charged.</div>
      )}

      {hasAccess ? (
        <div className="rounded-3xl border-2 border-[#00e5ff] bg-[#00e5ff]/5 p-5">
          <h2 className="text-2xl font-black mb-2">You're in. Pro is unlocked.</h2>
          <p className="text-white/70 text-sm mb-5">AiRTP rep tracking and Workout Genie are ready. Your first month is $1.99, then $9.99/month. Cancel anytime.</p>
          <button type="button" onClick={() => navigate(createPageUrl("Home"))}
            className="w-full min-h-[56px] rounded-2xl bg-[#00e5ff] text-[#020817] font-black text-lg">Go to my workouts</button>
        </div>
      ) : orderStatus !== "checking" && (
        <div className="rounded-3xl border-2 border-[#00e5ff] bg-[#00e5ff]/5 p-5">
          <div className="flex items-baseline justify-between mb-1">
            <h2 className="text-2xl font-black">Reps &amp; Steps Pro</h2>
            <span className="text-2xl font-black">$1.99</span>
          </div>
          <p className="text-white/60 text-xs mb-3">First month $1.99, then $9.99/month · cancel anytime · test mode</p>
          <ul className="space-y-2 text-white/85 mb-5 text-sm">
            <li>✓ AiRTP: AI rep tracking on every set</li>
            <li>✓ Workout Genie builds your next workouts</li>
            <li>✓ Picks up from your first result</li>
          </ul>
          <button type="button" onClick={checkout} disabled={busy}
            className="w-full min-h-[56px] rounded-2xl bg-[#00e5ff] text-[#020817] font-black text-lg disabled:opacity-50">
            {busy ? "Opening checkout…" : "Start Pro for $1.99"}
          </button>
          {error && <p className="text-red-300 text-sm mt-3">{error}</p>}
          <button type="button" onClick={() => navigate(createPageUrl("Home"))}
            className="w-full mt-3 text-white/60 text-sm underline">Not now, take me to the app</button>
        </div>
      )}

      {q.get("debug") === "1" && (
        <details className="mt-8 text-xs text-white/60">
          <summary>Event trail (debug)</summary>
          <pre className="whitespace-pre-wrap break-all">{JSON.stringify(starterTrail(), null, 1)}</pre>
        </details>
      )}
    </div>
  );
}
