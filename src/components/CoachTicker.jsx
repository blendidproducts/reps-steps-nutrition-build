import React from "react";
import { useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { createPageUrl } from "@/utils";
import { getStreakStatus, getTodayDate } from "@/components/services/streakManager";
import { tipsForToday } from "@/lib/dailyTips";

/**
 * CoachTicker — slim scrolling bar above the bottom nav for logged-in users.
 * Doc 67, 2026-12-18 (JT: "things that could run across the bar saying,
 * congratulations, you're doing good, please remember to update your
 * nutrition today").
 *
 * Messages, in order:
 *   1. Personal: streak congrats / streak at risk / "start a streak today".
 *   2. Nutrition nudge if no MealLog today.
 *   3. Three daily tips from lib/dailyTips.js (cited sources only).
 *
 * - Renders nothing when signed out or while loading.
 * - X hides it until tomorrow (localStorage rns_tickerHiddenDay).
 * - Sets --ticker-h so Layout's #main-content reserves the space.
 * - prefers-reduced-motion: no scrolling, one message at a time instead.
 * - Other parts of the app can push a one-off message (e.g. after a workout):
 *     window.dispatchEvent(new CustomEvent("rns:ticker", { detail: { text, to } }))
 *   The Anam trainer can later read the same messages aloud.
 */

const TICKER_H = 30; // px
const HIDE_KEY = "rns_tickerHiddenDay";

function firstName(user) {
  const n = (user?.full_name || "").trim().split(/\s+/)[0];
  return n && n.length < 20 ? n : "";
}

export function buildPersonalMessages(user, mealsToday) {
  const msgs = [];
  const name = firstName(user);
  const s = getStreakStatus(user);

  if (s.isActiveToday && s.current >= 2) {
    msgs.push({ text: `🔥 ${s.current}-day streak${name ? `, ${name}` : ""}! You're doing great. Keep it rolling.`, kind: "win" });
  } else if (s.isActiveToday) {
    msgs.push({ text: `✅ Workout done today${name ? `, ${name}` : ""}. Nice work.`, kind: "win" });
  } else if (s.willBreakTonight && s.current >= 1) {
    msgs.push({ text: `⏳ Keep your ${s.current}-day streak alive. One workout today does it.`, to: "ARTPWorkout", kind: "nudge" });
  } else {
    msgs.push({ text: `💪 ${name ? `${name}, s` : "S"}tart a streak today. Even a short session counts.`, to: "ARTPWorkout", kind: "nudge" });
  }

  if (mealsToday === 0) {
    msgs.push({ text: "🍎 Remember to log your nutrition today.", to: "Nutrition", kind: "nudge" });
  } else if (mealsToday > 0) {
    msgs.push({ text: `🍎 ${mealsToday} food ${mealsToday === 1 ? "entry" : "entries"} logged today. Keep it up.`, to: "Nutrition", kind: "win" });
  }
  return msgs;
}

export default function CoachTicker({ hidden = false }) {
  const navigate = useNavigate();
  const [messages, setMessages] = React.useState(null);
  const [dismissed, setDismissed] = React.useState(() => {
    try { return localStorage.getItem(HIDE_KEY) === getTodayDate(); } catch { return false; }
  });
  const [reducedMotion] = React.useState(
    () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
  const [idx, setIdx] = React.useState(0);

  const load = React.useCallback(async () => {
    let user;
    try {
      user = await base44.auth.me();
    } catch {
      setMessages(null); // signed out
      return;
    }
    if (!user) { setMessages(null); return; }

    let mealsToday = null; // null = unknown, skip the nutrition line
    try {
      const meals = await base44.entities.MealLog.filter({ date: getTodayDate(), created_by: user.email });
      mealsToday = Array.isArray(meals) ? meals.length : null;
    } catch { /* not fatal */ }

    const tips = tipsForToday(3).map((t) => ({ text: `💡 ${t.text}`, to: t.to, kind: "tip" }));
    setMessages([...buildPersonalMessages(user, mealsToday), ...tips]);
  }, []);

  // Load on mount, and refresh when the app comes back to the foreground
  // (so finishing a workout or logging a meal updates the bar).
  React.useEffect(() => {
    load();
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    const onRefresh = () => load();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("rns:ticker-refresh", onRefresh);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("rns:ticker-refresh", onRefresh);
    };
  }, [load]);

  // One-off messages from elsewhere in the app go to the front.
  React.useEffect(() => {
    const onPush = (e) => {
      const d = e.detail || {};
      if (!d.text) return;
      setMessages((m) => [{ text: d.text, to: d.to, kind: "win" }, ...(m || [])]);
      setIdx(0);
    };
    window.addEventListener("rns:ticker", onPush);
    return () => window.removeEventListener("rns:ticker", onPush);
  }, []);

  // Reduced motion: rotate one message every 6 s.
  React.useEffect(() => {
    if (!reducedMotion || !messages?.length) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % messages.length), 6000);
    return () => clearInterval(t);
  }, [reducedMotion, messages]);

  const visible = !hidden && !dismissed && messages && messages.length > 0;

  // Tell Layout how much room to reserve above the nav.
  React.useEffect(() => {
    document.documentElement.style.setProperty("--ticker-h", visible ? `${TICKER_H}px` : "0px");
    return () => document.documentElement.style.setProperty("--ticker-h", "0px");
  }, [visible]);

  if (!visible) return null;

  const go = (to) => { if (to) navigate(createPageUrl(to)); };
  const dismiss = () => {
    try { localStorage.setItem(HIDE_KEY, getTodayDate()); } catch { /* not fatal */ }
    setDismissed(true);
  };

  // Seconds for one full loop: roughly constant reading speed.
  const totalChars = messages.reduce((n, m) => n + m.text.length + 6, 0);
  const duration = Math.max(20, Math.round(totalChars / 7));

  const item = (m, i, keyPrefix) => (
    <button
      key={`${keyPrefix}-${i}`}
      type="button"
      onClick={() => go(m.to)}
      tabIndex={keyPrefix === "b" ? -1 : 0}
      className={`no-min-height no-press-feedback shrink-0 px-4 text-[12px] font-medium whitespace-nowrap ${
        m.kind === "win" ? "text-[#00e5ff]" : m.kind === "nudge" ? "text-white" : "text-gray-300"
      } ${m.to ? "underline-offset-2 hover:underline" : "cursor-default"}`}
      style={{ minHeight: "unset", height: TICKER_H }}
    >
      {m.text}
      <span className="pl-6 text-[#00e5ff]/50" aria-hidden="true">•</span>
    </button>
  );

  return (
    <div
      role="region"
      aria-label="Coaching tips"
      className="fixed left-0 right-0 z-40 flex items-center bg-[#06101f]/95 backdrop-blur-md border-t border-[#00e5ff]/25 select-none md:left-[var(--sidebar-width-icon,3rem)]"
      style={{
        height: TICKER_H,
        bottom: "calc(var(--nav-h, 68px) + env(safe-area-inset-bottom, 0px))",
      }}
    >
      <style>{`
        @keyframes rns-ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        .rns-ticker-track { animation: rns-ticker ${duration}s linear infinite; }
        .rns-ticker-wrap:hover .rns-ticker-track,
        .rns-ticker-wrap:focus-within .rns-ticker-track { animation-play-state: paused; }
      `}</style>

      <div className="rns-ticker-wrap flex-1 overflow-hidden h-full" aria-live="off">
        {reducedMotion ? (
          <div className="flex items-center h-full">{item(messages[idx % messages.length], idx, "a")}</div>
        ) : (
          // Two copies side by side; sliding by -50% loops seamlessly.
          <div className="rns-ticker-track flex items-center h-full w-max">
            {messages.map((m, i) => item(m, i, "a"))}
            <span aria-hidden="true" className="flex items-center">{messages.map((m, i) => item(m, i, "b"))}</span>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={dismiss}
        aria-label="Hide tips for today"
        className="no-min-height shrink-0 flex items-center justify-center w-8 h-full text-gray-400 hover:text-white bg-[#06101f]"
        style={{ minHeight: "unset" }}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
