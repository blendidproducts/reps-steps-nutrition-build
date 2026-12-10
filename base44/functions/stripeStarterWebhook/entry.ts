import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';

/**
 * stripeStarterWebhook — Pro first-month offer ($1.99, then $9.99/mo),
 * STAGING / Stripe TEST MODE only.
 * Added 2026-12-10. Separate from stripeWebhook (live Pro), which is unchanged.
 *
 * Stripe (test mode) → Developers → Webhooks → endpoint:
 *   https://<app host>/api/functions/stripeStarterWebhook
 *   events: checkout.session.completed, checkout.session.async_payment_succeeded,
 *           customer.subscription.deleted
 *
 * Grants access only when ALL hold:
 *   - signature valid (STRIPE_TEST_WEBHOOK_SECRET), event is test mode
 *   - payment_status is "paid"
 *   - the session is the one recorded on the order (metadata.order_ref)
 *   - client_reference_id is the order's account
 *   - mode subscription, amount 199 USD (9.99 − 8.00 coupon) and the only
 *     line item is STARTER_PACK_PRICE_ID × 1
 * Repeat deliveries: an order already "paid" returns 200 and does nothing,
 * so access is granted once and exactly one GA4 purchase is sent per order.
 *
 * Secrets: STRIPE_TEST_WEBHOOK_SECRET (whsec_…), STRIPE_TEST_SECRET_KEY,
 * STARTER_PACK_PRICE_ID, GA4_MEASUREMENT_ID (G-1872R6SQ5C), GA4_API_SECRET,
 * optional GA4_MP_DEBUG=1 (validation endpoint, nothing recorded).
 */

const WEBHOOK_SECRET = Deno.env.get('STRIPE_TEST_WEBHOOK_SECRET') || '';
const STRIPE_KEY = Deno.env.get('STRIPE_TEST_SECRET_KEY') || '';
const PRICE_ID = Deno.env.get('STARTER_PACK_PRICE_ID') || '';
const GA_ID = Deno.env.get('GA4_MEASUREMENT_ID') || 'G-1872R6SQ5C';
const GA_SECRET = Deno.env.get('GA4_API_SECRET') || '';
const GA_DEBUG = Deno.env.get('GA4_MP_DEBUG') === '1';
const TOLERANCE = 300;

async function verifySignature(signature: string | null, body: string): Promise<boolean> {
  if (!signature || !WEBHOOK_SECRET) return false;
  const parts: Record<string, string[]> = {};
  for (const kv of signature.split(',')) {
    const [k, v] = kv.split('=').map((s) => s.trim());
    (parts[k] ||= []).push(v);
  }
  const t = parts['t']?.[0];
  const sigs = parts['v1'] || [];
  if (!t || !sigs.length) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(t));
  if (!Number.isFinite(age) || age > TOLERANCE) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const buf = await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${body}`));
  const expected = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return sigs.some((s) => s.length === expected.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
}

async function lineItems(sessionId: string) {
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}/line_items?limit=5`, {
    headers: { Authorization: `Bearer ${STRIPE_KEY}` },
  });
  if (!res.ok) throw new Error(`line_items ${res.status}`);
  return (await res.json()).data || [];
}

async function sendGaPurchase(order: any) {
  if (!GA_SECRET) { console.warn('GA4_API_SECRET not set; purchase not sent to GA4'); return false; }
  // Consented client id from the visitor's browser when we have it. Without
  // it the revenue is still recorded, but it can't be tied to the campaign.
  const client_id = order.ga_client_id || `${Math.floor(Math.random() * 1e9)}.${Math.floor(Date.now() / 1000)}`;
  const params: Record<string, unknown> = {
    transaction_id: order.order_ref,
    value: 1.99,
    currency: 'USD',
    items: [{ item_id: 'pro_first_month', item_name: 'Pro first month', price: 1.99, quantity: 1 }],
    engagement_time_msec: 1,
    funnel: 'guest_genie',
    funnel_env: 'staging',
    traffic_type: 'rns_staging',
    cmp_source: order.utm_source || '(direct)',
    cmp_medium: order.utm_medium || '(none)',
    cmp_campaign: order.utm_campaign || '(none)',
    cmp_content: order.utm_content || '(none)',
    client_id_source: order.ga_client_id ? 'browser' : 'server_generated',
  };
  if (order.ga_session_id) params.session_id = order.ga_session_id;
  const url = `https://www.google-analytics.com/${GA_DEBUG ? 'debug/' : ''}mp/collect?measurement_id=${GA_ID}&api_secret=${GA_SECRET}`;
  const res = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ client_id, user_id: undefined, events: [{ name: 'purchase', params }] }),
  });
  if (GA_DEBUG) console.log('GA4 MP debug:', await res.text());
  return res.ok;
}

Deno.serve(async (req) => {
  try {
    const body = await req.text();
    if (!(await verifySignature(req.headers.get('stripe-signature'), body))) {
      return Response.json({ error: 'Invalid or missing signature' }, { status: 401 });
    }
    const event = JSON.parse(body);
    if (event.livemode) return Response.json({ ignored: 'live event sent to staging endpoint' });
    // Test-mode cancellation of an offer subscription → back to free.
    if (event.type === 'customer.subscription.deleted') {
      const sub = event.data?.object || {};
      const ref = sub.metadata?.order_ref;
      if (!ref) return Response.json({ ignored: 'not an offer subscription' });
      const base44c = createClientFromRequest(req);
      const [o] = await base44c.asServiceRole.entities.StarterOrder.filter({ order_ref: ref });
      if (!o) return Response.json({ ignored: 'unknown order' });
      const [u] = await base44c.asServiceRole.entities.User.filter({ id: o.user_id });
      const products = (Array.isArray(u?.active_products) ? u.active_products : []).filter((p: string) => p !== 'pro_monthly');
      await base44c.asServiceRole.entities.User.update(o.user_id, {
        starter_pack_access: false,
        active_products: products,
        ...(products.length ? {} : { subscription_status: 'free' }),
      });
      return Response.json({ cancelled: ref });
    }
    if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
      return Response.json({ ignored: event.type });
    }

    const session = event.data?.object || {};
    if (session.metadata?.product_key !== 'starter_pack') return Response.json({ ignored: 'not starter_pack' });

    const base44 = createClientFromRequest(req);
    const orders = base44.asServiceRole.entities.StarterOrder;
    const ref = session.metadata?.order_ref;
    const [order] = ref ? await orders.filter({ order_ref: ref }) : [];
    if (!order) { console.error('No StarterOrder for', ref, session.id); return Response.json({ ignored: 'unknown order' }); }

    if (order.status === 'paid') return Response.json({ duplicate: true, order_ref: ref });
    if (session.payment_status !== 'paid') return Response.json({ pending: session.payment_status });

    const reject = async (reason: string) => {
      console.error(`Starter order ${ref} rejected: ${reason}`);
      await orders.update(order.id, { status: 'rejected', reject_reason: reason, stripe_event_id: event.id });
      return Response.json({ rejected: reason });
    };
    if (session.id !== order.stripe_session_id) return reject('session_mismatch');
    if (!session.client_reference_id || session.client_reference_id !== order.user_id) return reject('account_mismatch');
    if (session.mode !== 'subscription') return reject('mode_mismatch');
    if (session.amount_total !== 199 || (session.currency || '').toLowerCase() !== 'usd') return reject('amount_mismatch');
    const items = await lineItems(session.id);
    if (items.length !== 1 || items[0]?.price?.id !== PRICE_ID || items[0]?.quantity !== 1) return reject('price_mismatch');

    await orders.update(order.id, {
      status: 'paid', stripe_event_id: event.id, paid_at: new Date().toISOString(),
      amount_total: session.amount_total, currency: session.currency,
    });
    // Two deliveries can race. Re-read: only the event that is recorded on the
    // order goes on to grant and report.
    const [fresh] = await orders.filter({ order_ref: ref });
    if (fresh?.stripe_event_id !== event.id) return Response.json({ duplicate: true, order_ref: ref });

    // Entitlement: Pro (decided pending Jace's card answer 2026-12-10), recorded
    // the same way the live stripeWebhook records pro_monthly so the live
    // cancellation path also recognises it.
    const [buyer] = await base44.asServiceRole.entities.User.filter({ id: order.user_id });
    const products = [...new Set([...(Array.isArray(buyer?.active_products) ? buyer.active_products : []), 'pro_monthly'])];
    await base44.asServiceRole.entities.User.update(order.user_id, {
      subscription_status: 'pro',
      active_products: products,
      stripe_customer_id: session.customer,
      subscription_start_date: buyer?.subscription_start_date || new Date().toISOString(),
      starter_pack_access: true,
      starter_pack_order_ref: ref,
    });

    if (!fresh.ga_purchase_sent) {
      const ok = await sendGaPurchase(fresh).catch((e) => { console.error('GA4 MP failed', e); return false; });
      if (ok) await orders.update(order.id, { ga_purchase_sent: true });
    }
    return Response.json({ granted: true, order_ref: ref });
  } catch (e) {
    console.error('stripeStarterWebhook error', e);
    // 500 makes Stripe retry, which is safe: a paid order short-circuits above.
    return Response.json({ error: 'internal' }, { status: 500 });
  }
});
