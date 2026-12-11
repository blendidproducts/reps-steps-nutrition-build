import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';

/**
 * starterCheckout — Pro first-month offer ($1.99 first month, then $9.99/mo),
 * STAGING / Stripe TEST MODE. (Was a one-time $1.99 Starter Pack until 2026-12-10.)
 * Added 2026-12-10 for the guest Workout Genie funnel. Does not touch Pro checkout.
 *
 * POST { action: "create", guest_result?, utm?, ga_client_id?, ga_session_id? }
 *   → creates a StarterOrder (pending) + a Stripe Checkout Session, returns { url, order_ref }
 * POST { action: "status", order_ref }
 *   → { status, has_access } for the caller's own order only
 * POST { action: "cancel", order_ref }
 *   → marks the caller's pending order canceled (return from Stripe's cancel URL)
 *
 * Access is NEVER granted here. Only stripeStarterWebhook grants, after a
 * signed Stripe event, so refreshing the return page can't grant anything.
 *
 * Secrets (Base44 → Settings → Secrets):
 *   STRIPE_TEST_SECRET_KEY   sk_test_…  (a live key is refused)
 *   STARTER_PACK_PRICE_ID    price_…    (test-mode Price: $9.99 USD / month)
 *   STARTER_PACK_COUPON_ID   coupon id  (test-mode coupon: $8.00 off, duration once)
 *   APP_BASE_URL             https://repsandstepsartp.base44.app
 */

const STRIPE_KEY = Deno.env.get('STRIPE_TEST_SECRET_KEY') || '';
const PRICE_ID = Deno.env.get('STARTER_PACK_PRICE_ID') || '';
const APP_BASE_URL = (Deno.env.get('APP_BASE_URL') || 'https://repsandstepsartp.base44.app').replace(/\/$/, '');
const COUPON_ID = Deno.env.get('STARTER_PACK_COUPON_ID') || '';
const EXPECTED_AMOUNT = 999;        // $9.99 / month
const EXPECTED_COUPON_OFF = 800;    // $8.00 off the first invoice → $1.99
const EXPECTED_CURRENCY = 'usd';

const clip = (v: unknown, n = 100) => (typeof v === 'string' ? v.slice(0, n) : undefined);

async function stripe(path: string, init: { method?: string; form?: Record<string, string> } = {}) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: init.method || 'GET',
    headers: {
      Authorization: `Bearer ${STRIPE_KEY}`,
      ...(init.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: init.form ? new URLSearchParams(init.form).toString() : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Stripe ${path}: ${json?.error?.message || res.status}`);
  return json;
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Sign in first' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    const orders = base44.asServiceRole.entities.StarterOrder;

    if (action === 'status' || action === 'cancel') {
      const ref = clip(body.order_ref, 64);
      if (!ref) return Response.json({ error: 'order_ref required' }, { status: 400 });
      const [order] = await orders.filter({ order_ref: ref, user_id: user.id });
      if (!order) return Response.json({ error: 'Not found' }, { status: 404 });
      if (action === 'cancel' && order.status === 'pending') {
        await orders.update(order.id, { status: 'canceled' });
        order.status = 'canceled';
      }
      return Response.json({ status: order.status, has_access: user.starter_pack_access === true });
    }

    if (action !== 'create') return Response.json({ error: 'Unknown action' }, { status: 400 });

    if (!STRIPE_KEY.startsWith('sk_test_')) {
      return Response.json({ error: 'Starter Pack checkout is staging-only: set a Stripe TEST secret key.' }, { status: 503 });
    }
    if (!PRICE_ID) return Response.json({ error: 'STARTER_PACK_PRICE_ID is not set' }, { status: 503 });
    if (!COUPON_ID) return Response.json({ error: 'STARTER_PACK_COUPON_ID is not set' }, { status: 503 });
    if (user.starter_pack_access === true || ['pro', 'pro_lifetime'].includes(user.subscription_status) || user.role === 'admin') {
      return Response.json({ already: true });
    }

    // Check the Price before sending anyone to pay for it.
    const price = await stripe(`prices/${encodeURIComponent(PRICE_ID)}`);
    if (price.livemode || price.type !== 'recurring' || price.recurring?.interval !== 'month' || price.recurring?.interval_count !== 1
        || price.unit_amount !== EXPECTED_AMOUNT || price.currency !== EXPECTED_CURRENCY || !price.active) {
      console.error('Offer price mismatch', { id: price.id, livemode: price.livemode, type: price.type, recurring: price.recurring, amount: price.unit_amount, currency: price.currency, active: price.active });
      return Response.json({ error: 'Offer price is misconfigured' }, { status: 503 });
    }
    const coupon = await stripe(`coupons/${encodeURIComponent(COUPON_ID)}`);
    if (coupon.livemode || !coupon.valid || coupon.amount_off !== EXPECTED_COUPON_OFF || coupon.currency !== EXPECTED_CURRENCY || coupon.duration !== 'once') {
      console.error('Offer coupon mismatch', { id: coupon.id, livemode: coupon.livemode, valid: coupon.valid, amount_off: coupon.amount_off, duration: coupon.duration });
      return Response.json({ error: 'Offer coupon is misconfigured' }, { status: 503 });
    }

    const utm = body.utm && typeof body.utm === 'object' ? body.utm : {};
    const gr = body.guest_result && typeof body.guest_result === 'object' ? body.guest_result : null;
    const order_ref = `sp_${crypto.randomUUID()}`;
    const order = await orders.create({
      order_ref,
      user_id: user.id,
      status: 'pending',
      stripe_mode: 'test',
      price_id: PRICE_ID,
      ga_client_id: /^\d+\.\d+$/.test(body.ga_client_id || '') ? body.ga_client_id : undefined,
      ga_session_id: /^\d+$/.test(String(body.ga_session_id || '')) ? String(body.ga_session_id) : undefined,
      utm_source: clip(utm.utm_source), utm_medium: clip(utm.utm_medium), utm_campaign: clip(utm.utm_campaign),
      utm_content: clip(utm.utm_content), utm_term: clip(utm.utm_term),
      guest_result: gr ? {
        level: clip(gr.level, 20), exercise: clip(gr.exercise, 40),
        reps: Number.isFinite(Number(gr.reps)) ? Math.max(0, Math.min(9999, Number(gr.reps))) : null,
        mode: gr.mode === 'ai' ? 'ai' : 'manual',
      } : undefined,
    });

    const back = `${APP_BASE_URL}/StarterPack?order=${encodeURIComponent(order_ref)}`;
    const session = await stripe('checkout/sessions', {
      method: 'POST',
      form: {
        mode: 'subscription',
        'discounts[0][coupon]': COUPON_ID,
        'line_items[0][price]': PRICE_ID,
        'line_items[0][quantity]': '1',
        client_reference_id: user.id,
        customer_email: user.email,
        'metadata[order_ref]': order_ref,
        'metadata[product_key]': 'starter_pack',
        'subscription_data[metadata][order_ref]': order_ref,
        'subscription_data[metadata][product_key]': 'pro_monthly',
        success_url: `${back}&checkout=success`,
        cancel_url: `${back}&checkout=canceled`,
      },
    });
    await orders.update(order.id, { stripe_session_id: session.id });
    return Response.json({ url: session.url, order_ref });
  } catch (e) {
    console.error('starterCheckout error', e);
    return Response.json({ error: 'Checkout is unavailable right now' }, { status: 500 });
  }
});
