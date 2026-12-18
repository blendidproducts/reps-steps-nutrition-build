import { createClientFromRequest } from 'npm:@base44/sdk@0.8.44';

/**
 * Community post authoring — server-owned display name and like counters.
 *
 * The CommunityPost fields user_name / likes_count / liked_by are field-level
 * locked (write = admin only), so the client can never forge an author name or
 * inflate a like count by calling the entity API directly. This function derives
 * them from the authenticated identity instead.
 *
 * liked_by stores the OPAQUE user id, never the email address. CommunityPost is
 * world-readable while is_public is true, so an email there would hand every
 * user's address to the whole user base; a user id carries no contact details.
 *
 *   { action: "create", caption, photo_url, workout_session_id, workout_stats }
 *   { action: "toggle_like", post_id }
 */

// Strip HTML metacharacters from display names before storing.
const sanitizeName = (name) => {
  if (!name) return '';
  return String(name).replace(/[<>&"']/g, '').trim().slice(0, 50);
};

/**
 * Only accept a photo that lives in this app's own upload storage.
 *
 * The feed is world-readable and every viewer's browser loads photo_url, so an
 * arbitrary URL would let any poster fire a tracking pixel at every viewer or
 * make their browsers issue blind GETs into their own private network. The
 * server-side SSRF guard in parseMealPlanFromUrl can't help here: the request
 * originates on the viewer's device. Anything else is ignored.
 */
const STORAGE_HOST = 'qtrypzzcjebvfcihiynt.supabase.co';
const STORAGE_PATH_PREFIX = '/storage/v1/object/public/base44-prod/';

const sanitizePhotoUrl = (raw) => {
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname !== STORAGE_HOST) return null;
  if (!parsed.pathname.startsWith(STORAGE_PATH_PREFIX)) return null;
  return parsed.href;
};

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const action = body.action || 'create';

    // ── Create a post ───────────────────────────────────────────────────────
    if (action === 'create') {
      const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 1000) : '';
      const photoUrl = sanitizePhotoUrl(body.photo_url);
      if (body.photo_url && !photoUrl) {
        return Response.json({ error: 'That photo could not be accepted. Please re-upload it.' }, { status: 400 });
      }

      if (!caption && !photoUrl) {
        return Response.json({ error: 'Add a caption or photo' }, { status: 400 });
      }

      // Created with the user-scoped client so the platform stamps the real
      // author (created_by_id) on the record.
      const post = await base44.entities.CommunityPost.create({
        caption,
        workout_session_id: body.workout_session_id || null,
        workout_stats: body.workout_stats || null,
        is_public: true,
      });

      // Verified display name, the validated photo URL and zeroed counters are
      // written with the service role — these fields are not client-writable,
      // so the entity API can't be used to plant an arbitrary image URL either.
      await base44.asServiceRole.entities.CommunityPost.update(post.id, {
        user_name: sanitizeName(user.full_name) || 'Anonymous',
        photo_url: photoUrl,
        likes_count: 0,
        liked_by: [],
      });

      return Response.json({ success: true, id: post.id });
    }

    // ── Toggle a like ───────────────────────────────────────────────────────
    if (action === 'toggle_like') {
      const postId = body.post_id;
      if (!postId || typeof postId !== 'string') {
        return Response.json({ error: 'post_id is required' }, { status: 400 });
      }

      const posts = await base44.entities.CommunityPost.filter({ id: postId });
      if (posts.length === 0) {
        return Response.json({ error: 'Post not found' }, { status: 404 });
      }

      const post = posts[0];
      // Opaque user id — never the email. The record is world-readable, so
      // storing an address here would leak it to every app user.
      const userId = user.id;
      const likedBy = Array.isArray(post.liked_by) ? post.liked_by : [];
      const hasLiked = likedBy.includes(userId);
      const newLikedBy = hasLiked ? likedBy.filter((id) => id !== userId) : [...likedBy, userId];

      // Count is always recomputed from the verified list, never trusted.
      await base44.asServiceRole.entities.CommunityPost.update(postId, {
        liked_by: newLikedBy,
        likes_count: newLikedBy.length,
      });

      // Return only what the caller needs: the count and whether THIS user
      // liked it. The raw list stays server-side.
      return Response.json({ success: true, liked_by_me: !hasLiked, likes_count: newLikedBy.length });
    }

    return Response.json({ error: 'Invalid action. Use "create" or "toggle_like".' }, { status: 400 });
  } catch (error) {
    console.error('[communityPost]', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}