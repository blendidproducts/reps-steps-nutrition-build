import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';
import { hasAirtpGenieAccess } from '../../shared/entitlements.ts';

/**
 * Server-side gate for the Pro workout features (AI Auto Mode / AiRTP).
 *
 * Both features build their records in the browser, so the Pro check there is
 * only cosmetic — a modified client could skip it. This function re-verifies
 * the entitlement before the record is written, the same way analyzeFoodPhoto
 * and generateWorkoutPlan do for their features.
 *
 *   { action: "workout", data }  → creates a Workout (AI Auto Mode)
 *   { action: "session", data }  → creates a WorkoutSession (AiRTP finish)
 */

// A workout definition is a small JSON payload, never a file store.
const MAX_PAYLOAD_BYTES = 100000;

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    // Server-side entitlement check — the paywall must not rely on the UI alone.
    if (!hasAirtpGenieAccess(user)) {
      return Response.json({ error: 'AI Auto Mode and AiRTP are Pro features.' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const data = body.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return Response.json({ error: 'data is required' }, { status: 400 });
    }
    if (JSON.stringify(data).length > MAX_PAYLOAD_BYTES) {
      return Response.json({ error: 'Payload too large' }, { status: 413 });
    }

    const action = body.action;
    if (action !== 'workout' && action !== 'session') {
      return Response.json({ error: 'Invalid action. Use "workout" or "session".' }, { status: 400 });
    }

    // Created with the user-scoped client so the platform stamps the real
    // author (created_by_id) on the record.
    const record =
      action === 'session'
        ? await base44.entities.WorkoutSession.create(data)
        : await base44.entities.Workout.create(data);

    return Response.json({ success: true, id: record?.id ?? null });
  } catch (error) {
    console.error('[createProWorkout]', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}