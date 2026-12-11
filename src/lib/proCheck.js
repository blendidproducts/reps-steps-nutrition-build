/**
 * proCheck.js — centralized isPro check
 *
 * Add any developer / owner email to DEV_EMAILS to grant full pro access
 * without needing a subscription. Remove this list before public launch.
 */

// Dev bypass removed for launch — Pro access is now real (is_pro / subscription_status / admin).
const DEV_EMAILS = [];

export function checkIsPro(user) {
  if (!user) return false;
  if (DEV_EMAILS.includes((user.email || "").toLowerCase())) return true;
  return (
    user.is_pro === true ||
    user.subscription_status === "pro" ||
    user.role === "admin"
  );
}

/**
 * AiRTP + Workout Genie access. Pro, OR the $1.99 Starter Pack
 * (starter_pack_access, granted only by stripeStarterWebhook). 2026-12-10.
 * Use this ONLY on the AiRTP and Genie gates; everything else stays checkIsPro.
 */
export function hasAirtpGenieAccess(user) {
  if (!user) return false;
  return checkIsPro(user) || user.starter_pack_access === true;
}
