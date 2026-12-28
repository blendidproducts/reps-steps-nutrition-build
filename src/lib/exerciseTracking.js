/**
 * Exercise Tracking Library for MediaPipe Pose
 * Full calisthenics exercise library with joint configs and rep-counting logic
 */

// ── MediaPipe Pose landmark indices ──────────────────────────────────────────
export const LM = {
  NOSE: 0,
  LEFT_EYE_INNER: 1, LEFT_EYE: 2, LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4, RIGHT_EYE: 5, RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7, RIGHT_EAR: 8,
  MOUTH_LEFT: 9, MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11, RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13, RIGHT_ELBOW: 14,
  LEFT_WRIST: 15, RIGHT_WRIST: 16,
  LEFT_PINKY: 17, RIGHT_PINKY: 18,
  LEFT_INDEX: 19, RIGHT_INDEX: 20,
  LEFT_THUMB: 21, RIGHT_THUMB: 22,
  LEFT_HIP: 23, RIGHT_HIP: 24,
  LEFT_KNEE: 25, RIGHT_KNEE: 26,
  LEFT_ANKLE: 27, RIGHT_ANKLE: 28,
  LEFT_HEEL: 29, RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31, RIGHT_FOOT_INDEX: 32,
};

// ── Geometry helpers ──────────────────────────────────────────────────────────

/**
 * Calculate angle at vertex B formed by points A→B→C
 * Returns degrees (0–180)
 */
export function getAngle(a, b, c) {
  if (!a || !b || !c) return 0;
  const radians =
    Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let angle = Math.abs(radians * 180 / Math.PI);
  if (angle > 180) angle = 360 - angle;
  return angle;
}

/** Return midpoint of two landmarks */
export function getMid(a, b) {
  if (!a || !b) return null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 };
}

/** Euclidean distance between two landmarks (normalized coords) */
export function getDist(a, b) {
  if (!a || !b) return 0;
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

/** Median of a numeric array. Used wherever one bad frame must not move a
 *  reference value that everything else is measured against. */
export function median(arr) {
  if (!arr || !arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ── Shared joint-angle helpers (visibility-aware) ─────────────────────────────
// Round 14: several variations (Diamond/Wide/Incline push-ups, Tricep Dip)
// averaged BOTH arms with no visibility fallback — if one arm was occluded
// (common on phone/tripod at an angle) the average was corrupted and reps
// never crossed the thresholds. These helpers pick the better-visible side.

/** Elbow angle — averages both arms when visible, falls back to the clearer one */
function elbowAngle(lm) {
  const lVis = (lm[11]?.visibility ?? 0) + (lm[13]?.visibility ?? 0) + (lm[15]?.visibility ?? 0);
  const rVis = (lm[12]?.visibility ?? 0) + (lm[14]?.visibility ?? 0) + (lm[16]?.visibility ?? 0);
  const L = getAngle(lm[11], lm[13], lm[15]);
  const R = getAngle(lm[12], lm[14], lm[16]);
  if (lVis < 1.0) return R;
  if (rVis < 1.0) return L;
  return (L + R) / 2;
}

/** Knee angle — averages both legs when visible, falls back to the clearer one */
function kneeAngle(lm) {
  const lVis = (lm[23]?.visibility ?? 0) + (lm[25]?.visibility ?? 0) + (lm[27]?.visibility ?? 0);
  const rVis = (lm[24]?.visibility ?? 0) + (lm[26]?.visibility ?? 0) + (lm[28]?.visibility ?? 0);
  const L = getAngle(lm[23], lm[25], lm[27]);
  const R = getAngle(lm[24], lm[26], lm[28]);
  if (lVis < 1.0) return R;
  if (rVis < 1.0) return L;
  return (L + R) / 2;
}

/** Single working knee — uses whichever leg the camera sees best (lunges, split
 *  squats, step-ups, pistols). The old configs hard-coded the LEFT leg only, so
 *  right-leg-forward reps were invisible to the tracker. */
function workingKneeAngle(lm) {
  const lVis = (lm[23]?.visibility ?? 0) + (lm[25]?.visibility ?? 0) + (lm[27]?.visibility ?? 0);
  const rVis = (lm[24]?.visibility ?? 0) + (lm[26]?.visibility ?? 0) + (lm[28]?.visibility ?? 0);
  return lVis >= rVis ? getAngle(lm[23], lm[25], lm[27]) : getAngle(lm[24], lm[26], lm[28]);
}

/** Push-up depth — vertical shoulder displacement relative to hip, normalized
 *  by torso length (shoulder-to-hip distance). PRIMARY signal for the push-up
 *  family as of 2026-08-20 (Finding 1). From a head-on/tripod camera the upper
 *  arm points toward/away from the lens, so the 2D elbow angle measures
 *  foreshortening, not flexion, and can rise again at full depth (confirmed
 *  from field data: Elbow 138 -> 102 -> 131 -> 140, INCREASING at the bottom
 *  of the rep). Shoulders moving down toward hip height is monotonic
 *  regardless of camera angle. Normalizing by torso length keeps the metric
 *  comparable whether the tripod is 2 ft or 5 ft away.
 *
 *  Needs BOTH shoulders and BOTH hips visible with reasonable confidence to
 *  normalize honestly. If not, we do NOT guess — we hold the metric at a
 *  fixed "neutral/up" value so a rep may go uncounted, but the counter is
 *  never fed a fabricated number.
 *
 *  ⚠️ UNCALIBRATED: up/downThreshold on the entries using this metric are a
 *  reasoned first pass, not measured from real capture data (we only have
 *  elbow-angle field data, a different signal). Needs one live test — read
 *  the on-screen "Torso Depth" number at the top and bottom of a rep — before
 *  trusting the exact numbers. Also worth watching: in a near-pure head-on
 *  view the 2D shoulder-hip distance itself can compress (most of the torso's
 *  real length runs along the depth axis, not the image plane), which could
 *  make the normalization denominator small and noisy. The floor below
 *  guards divide-by-zero, not jitter. */
export function pushupDepthMetric(lm) {
  const lSh = lm[11], rSh = lm[12], lHip = lm[23], rHip = lm[24];
  const shVis  = ((lSh?.visibility ?? 0) + (rSh?.visibility ?? 0)) / 2;
  const hipVis = ((lHip?.visibility ?? 0) + (rHip?.visibility ?? 0)) / 2;
  // Round 29 BUGFIX. This used to `return 100`, described as "hold at up,
  // never fabricate a rep". 100 IS a fabricated reading, and it was the worst
  // possible value: upThreshold is 28, so every visibility dropout injected a
  // hard "UP" sample straight into the state machine.
  //
  // What that did on a real push-up (the reported symptom - skeleton drops out
  // near the floor on Diamond/Wide/Incline/Decline/regular push-ups):
  //   top      metric ~30  -> angle >= 28      -> stage = 'up'
  //   bottom   visibility dips -> metric 100   -> stage RE-ARMED to 'up'
  //   flicker  back to ~5 -> angle <= 6 & 'up' -> REP COUNTED
  //   flicker  out and back again              -> REP COUNTED AGAIN
  // Each flicker at the bottom re-armed 'up' and could count another rep,
  // gated only by minRepIntervalMs (450ms). Hold near the floor with unstable
  // tracking and you get phantom reps. If the dropout instead spanned the whole
  // bottom, no sample ever landed <= 6 and the rep was MISSED entirely.
  //
  // null means "no reading". RepCounter.update() now holds its state on null
  // instead of advancing it, so a dropout can only ever cost a rep - it can
  // never invent one. A missed rep is correctable by hand on the completion
  // report (Round 28); an invented one was silently wrong.
  if (shVis < 0.4 || hipVis < 0.4) return null;
  const shoulderMid = getMid(lSh, rSh);
  const hipMid = getMid(lHip, rHip);
  const torsoLen = Math.max(getDist(shoulderMid, hipMid), 0.08);
  return ((hipMid.y - shoulderMid.y) / torsoLen) * 100;
}

/** Squat depth — the hip's height relative to the knees, normalized by torso
 *  length. PRIMARY signal for the bilateral squat family as of 2026-09-30,
 *  replacing the 2D knee angle.
 *
 *  Why the knee angle had to go. It counted a rep at 100°, loosened from 85° in
 *  Round 14 because honest squats weren't counting — and both numbers were
 *  treating a symptom. What a phone measures is the hip-knee-ankle angle
 *  PROJECTED onto the image plane, and the thigh is the segment that rotates
 *  most toward the lens on the way down. From anything but a true side-on view
 *  the projected angle UNDER-reads the bend: at a 3/4 view a real
 *  below-parallel squat can read 110-120°, so 85° rejected good reps and 100°
 *  accepted quarter squats. No threshold fixes a signal whose error depends on
 *  where the phone happens to be standing.
 *
 *  What replaces it is what actually defines depth, and what a judge looks for:
 *  where the hip sits relative to the knee. That's a comparison of two heights
 *  in the frame, so a thigh rotating toward the camera can't corrupt it the way
 *  it corrupts an angle. It is also monotonic — it falls the whole way down and
 *  rises the whole way up, which is what the state machine needs.
 *
 *  Returns (kneeMidY - hipMidY) / torsoLen * 100, so like every other metric in
 *  this file it reads HIGH when extended and LOW when contracted:
 *      standing        ~ +70 to +85   hips a full thigh above the knees
 *      parallel              0        hip crease level with the top of the knee
 *      below parallel    negative     hip below the knee
 *
 *  ⚠️ CALIBRATION: a camera below or above hip height shifts the whole scale by
 *  a roughly constant offset — looking up at someone lifts the hip in the frame
 *  and flatters their depth. The thresholds on the entries using this metric are
 *  reasoned, not measured. The on-screen depth meter prints this number live:
 *  read it once standing and once at a real bottom position, and the thresholds
 *  can be set from data instead of from argument.
 *
 *  Returns null — never a fabricated number — when the landmarks it needs
 *  aren't confidently visible. RepCounter.update() holds its state on null, so
 *  a dropout can cost a rep but can never invent one (the Round 29 lesson). */
export function squatDepthMetric(lm) {
  const lHip = lm[23], rHip = lm[24], lKnee = lm[25], rKnee = lm[26];
  const hipVis  = ((lHip?.visibility ?? 0) + (rHip?.visibility ?? 0)) / 2;
  const kneeVis = ((lKnee?.visibility ?? 0) + (rKnee?.visibility ?? 0)) / 2;
  if (hipVis < 0.4 || kneeVis < 0.4) return null;

  const hipMid  = getMid(lHip, rHip);
  const kneeMid = getMid(lKnee, rKnee);

  // Torso length is the scale reference: long, mostly in the image plane, and
  // roughly rigid through a squat, so it keeps the number comparable whether
  // the phone is 2ft or 6ft away. If the shoulders aren't visible, fall back to
  // the hip-knee distance — shorter and noisier, but still measured.
  const shVis = ((lm[11]?.visibility ?? 0) + (lm[12]?.visibility ?? 0)) / 2;
  const ref = shVis >= 0.4
    ? getDist(getMid(lm[11], lm[12]), hipMid)
    : getDist(hipMid, kneeMid);

  return ((kneeMid.y - hipMid.y) / Math.max(ref, 0.08)) * 100;
}

/** Single-leg squat depth — the working leg's hip-to-knee height gap, normalized
 *  by torso length. Same idea as squatDepthMetric, same reason (see the note on
 *  RepCounter._trackTop): a 2D knee angle is corrupted by perspective, a
 *  comparison of two heights is not.
 *
 *  "Working leg" is the MORE FLEXED one, which is the smaller gap. In a lunge the
 *  rear thigh stays near vertical, so its gap stays near full thigh length, while
 *  the front thigh rotates toward horizontal and its gap closes toward zero.
 *  Taking the minimum therefore picks the front leg automatically, whichever leg
 *  is forward — which also removes the old left-leg-only bug without needing the
 *  visibility heuristics workingKneeAngle used.
 *
 *  ⚠️ Do NOT use this for the pistol squat. There the non-working leg is held
 *  out horizontally in FRONT of you, so its hip-to-knee gap is near zero from
 *  the moment you stand up — the minimum would read "at depth" permanently and
 *  every frame would count. Pistol stays on knee angle until it gets a metric
 *  that identifies the standing leg (ankle below hip) first.
 *
 *  Returns null rather than a guess when the landmarks aren't visible. */
export function singleLegDepthMetric(lm) {
  const shVis = ((lm[11]?.visibility ?? 0) + (lm[12]?.visibility ?? 0)) / 2;
  const hipVis = ((lm[23]?.visibility ?? 0) + (lm[24]?.visibility ?? 0)) / 2;
  if (hipVis < 0.4) return null;

  const hipMid = getMid(lm[23], lm[24]);
  const ref = shVis >= 0.4
    ? getDist(getMid(lm[11], lm[12]), hipMid)
    : getDist(hipMid, getMid(lm[25], lm[26]));
  const scale = Math.max(ref, 0.08);

  // Per-side gap, using that side's own hip so a rotated torso doesn't skew it.
  const sides = [];
  if ((lm[25]?.visibility ?? 0) >= 0.4) sides.push((lm[25].y - lm[23].y) / scale * 100);
  if ((lm[26]?.visibility ?? 0) >= 0.4) sides.push((lm[26].y - lm[24].y) / scale * 100);
  if (!sides.length) return null;

  return Math.min(...sides);
}

/** Body scale that survives BOTH camera placements. Torso length is stable from
 *  the side but collapses head-on when you lean toward the lens; shoulder width
 *  is stable head-on but collapses side-on. The larger of the two (shoulder
 *  width scaled to torso proportions) is stable from either. Returns null when
 *  neither can be measured. */
function bodyScale(lm) {
  const shOk = (lm[11]?.visibility ?? 0) >= 0.4 && (lm[12]?.visibility ?? 0) >= 0.4;
  const hipOk = (lm[23]?.visibility ?? 0) >= 0.4 && (lm[24]?.visibility ?? 0) >= 0.4;
  if (!shOk) return null;
  const shW = getDist(lm[11], lm[12]) * 1.35;
  const torso = hipOk ? getDist(getMid(lm[11], lm[12]), getMid(lm[23], lm[24])) : 0;
  const s = Math.max(shW, torso);
  return s > 0.03 ? s : null;
}

/** Hip drop — how far the hips have travelled DOWN from where this person
 *  stands, in units of their own body scale. PRIMARY signal for squats and
 *  lunges as of 2026-10-14. Reads 100 standing and falls as you descend:
 *      100   standing
 *       ~0   hips dropped one torso length (~a parallel squat)
 *
 *  WHY (JT field test 2026-10-14, phone low and in front, feet sometimes out
 *  of frame). Squats past parallel read 41/51/67 against depth lines of 40-55
 *  and never counted; lunges counted nothing. Measured in
 *  _scratch/probe-frontview2.cjs:
 *
 *   - From the front, the thighs point at the lens and hide the pelvis, and
 *     MediaPipe parks the hip landmarks at the waistband. With that drift the
 *     old hip-to-KNEE gap only closed to 39-78% of standing at FULL depth,
 *     which is exactly the field readout. No depth line can fix a signal that
 *     barely moves.
 *   - The old metric also divided by the live torso length, which shrinks as
 *     you lean toward a front camera — inflating the reading at the bottom.
 *   - The lunge frames have the feet out of frame, so anything anchored to the
 *     ankles reads nothing there.
 *
 *  A hip drop needs neither knees nor ankles, and a full squat drops the hips a
 *  whole torso length, so even a waistband-high landmark still travels most of
 *  the way. The scale is FROZEN while standing so a forward lean can't change
 *  the ruler mid-rep.
 *
 *  Stateful (the standing hip height is learned), so it's a factory: every
 *  RepCounter makes its own via config.makeMetric.
 *
 *  Standing reference:
 *   - seeded from the first frames (ARTP's 3-2-1 countdown = standing still)
 *   - moves UP immediately when you stand still taller than it thinks
 *   - creeps DOWN slowly, and only while still and already near the top, so a
 *     paused squat at the bottom can never redefine "standing"
 *   - jumps don't move it: a jump is never still
 */
export function makeHipDropMetric({ sizeTol = 0.12 } = {}) {
  // 2026-10-19 (JT: "the depth is too far down and not counting"). The
  // standing reference used to be the FIRST frame the camera saw. In real use
  // that's you next to the phone having just tapped Start. With the phone low,
  // walking back to your spot moves your hips DOWN the image, so at your spot
  // you already read as part-way into a squat, never get back above the arm
  // line, and the set counts 0-1 reps (_scratch/test-realstart.cjs). Now:
  //   1. SEED only once you've stood still for SEED_MS, not on frame one.
  //   2. While your apparent body size is more than MOVED off the size the
  //      reference was learned at, you're at a different distance from the
  //      phone: no reading (so walking can't fake a rep), and once you've
  //      stood still there for RESEED_MS, learn the reference fresh.
  //      Body size (bodyScale) moves <= ~10% through a full squat from every
  //      camera tested - shoulder width alone does not: side-on it falls 60%
  //      as you lean - while walking 1 m changes it 30-60%.
  //   3. Once you've done a rep (been down and back up), you're set up: only a
  //      big move (MOVED_MIDSET, held still RESEED_MIDSET_MS) re-learns, so a
  //      long pause at the bottom of a squat can never redefine standing.
  //   4. 2026-10-21 (JT: squats "did NOT calculate at all" on the phone).
  //      Real tracking shakes far more than the simulation did, and "still"
  //      was an endpoint speed over 400 ms that reset to zero on one noisy
  //      window - at real-phone noise it could stay "not still" forever, so the
  //      reference was never learned and there was never a reading. Now:
  //      speeds are least-squares SLOPES over ~600 ms, size is a 15-frame
  //      median, a noisy window only drains stillness instead of zeroing it,
  //      and if you're tracked for FALLBACK_MS without walking it seeds anyway
  //      from the last second's median. It can be late; it can't be never.
  const SEED_MS = 500, RESEED_MS = 800, MOVED = 0.17, FALLBACK_MS = 2500;
  const MOVED_MIDSET = 0.30, RESEED_MIDSET_MS = 1500, SIZE_TOL = sizeTol;
  let standY = null, standScale = null, lowSeen = false, cycled = false;
  let stillMs = 0, lastT = 0, waitMs = 0, sTop = null;
  const recent = [], recentS = [];
  const win = [];           // [t, y, size] over the last ~600 ms (slopes)
  const longY = [];         // [t, y] over the last ~1 s (fallback seed)
  const slope = (pts, k) => {           // least-squares d(value)/dt, per second
    const n = pts.length; if (n < 4) return 0;
    let st = 0, sv = 0; for (const p of pts) { st += p[0]; sv += p[k]; }
    const mt = st / n, mv = sv / n; let num = 0, den = 0;
    for (const p of pts) { const dt0 = p[0] - mt; num += dt0 * (p[k] - mv); den += dt0 * dt0; }
    return den > 0 ? (num / den) * 1000 : 0;
  };
  return (lm) => {
    const hipOk = (lm[23]?.visibility ?? 0) >= 0.4 && (lm[24]?.visibility ?? 0) >= 0.4;
    if (!hipOk) return null;
    const scaleNow = bodyScale(lm);
    if (scaleNow) { recentS.push(scaleNow); if (recentS.length > 15) recentS.shift(); }
    const sNow = recentS.length ? median(recentS) : null;    // steady size (seeding)
    // Quicker size for "have you moved?": a 15-frame median lags half a second,
    // long enough for walking away from a low phone to fake a rep first.
    const sFast = recentS.length ? median(recentS.slice(-5)) : null;
    const scale = standScale ?? sNow;
    if (!scale) return null;

    // Median of the last 3 hip heights: one-frame landmark spikes can't move it.
    const yRaw = getMid(lm[23], lm[24]).y;
    recent.push(yRaw);
    if (recent.length > 3) recent.shift();
    const y = median(recent);

    const t = performance.now();
    const dt = lastT ? Math.min(0.25, Math.max(0, (t - lastT) / 1000)) : 0;
    lastT = t;
    win.push([t, yRaw, sFast]);
    while (win.length > 2 && t - win[0][0] > 600) win.shift();
    longY.push([t, y]);
    while (longY.length > 2 && t - longY[0][0] > 1000) longY.shift();
    const speed = Math.abs(slope(win, 1)) / scale;                 // torso lengths / s
    // Walking toward or away from a low, far phone barely moves the hips in
    // the image, so "still" also needs your size to hold.
    const grow = sNow ? Math.abs(slope(win, 2)) / sNow : 0;        // fraction / s
    const walking = grow >= 0.35;   // a squat changes size <= ~0.11/s; walking far more
    const stillNow = speed < 0.3 && grow < 0.25;
    if (stillNow) stillMs += dt * 1000;
    else stillMs = Math.max(0, stillMs - dt * 2000);
    waitMs = walking ? 0 : waitMs + dt * 1000;
    const fallbackSeed = () => {
      standY = median(longY.map((p) => p[1])); standScale = sNow;
      lowSeen = false; cycled = false; stillMs = 0; waitMs = 0; sTop = sFast;
    };

    // Walking toward or away from the phone: never a reading. Hips seen from a
    // low phone slide down the image as you walk away, which looks like a squat.
    if (walking) return null;
    if (standY === null) {
      if (!sNow) return null;
      if (stillMs >= SEED_MS) { standY = y; standScale = sNow; waitMs = 0; sTop = sFast; }
      else if (waitMs >= FALLBACK_MS) fallbackSeed();
      else return null;                                  // not settled yet - no reading
    } else if (sFast && Math.abs(sFast / standScale - 1) > (cycled ? MOVED_MIDSET : MOVED)) {
      if (stillMs >= (cycled ? RESEED_MIDSET_MS : RESEED_MS)) {
        standY = y; standScale = sNow; lowSeen = false; cycled = false; waitMs = 0; sTop = sFast;   // settled somewhere new
      } else if (!cycled && waitMs >= FALLBACK_MS) {
        fallbackSeed();
      } else {
        return null;                                     // moving to / from your spot
      }
    } else {
      waitMs = 0;
      // Only while still RIGHT NOW: stillness drains slowly, and a jump's
      // takeoff must never read as "standing taller".
      // Compared on the last second's MEDIAN, not this frame: with real-phone
      // shake, "taller than we thought" on single frames was a one-way ratchet
      // that lifted standing until standing up no longer re-armed the counter.
      if (stillNow && stillMs >= 300 && longY.length >= 5) {
        const yMed = median(longY.map((p) => p[1]));
        if ((standY - yMed) / standScale > 0.03) {
          standY = standY * 0.5 + yMed * 0.5;           // standing taller than we thought
          if (sNow) standScale = standScale * 0.8 + sNow * 0.2;
        } else if (yMed > standY && (yMed - standY) / standScale < 0.15) {
          standY += Math.min(yMed - standY, 0.03 * standScale * dt);   // slow creep, near the top only
          if (sNow) standScale = standScale * 0.95 + sNow * 0.05;
        }
      }
    }
    let reading = 100 - ((y - standY) / standScale) * 100;
    // 2026-10-22: walking away from a phone on the FLOOR right after tapping
    // Start slid the hips down the image fast enough to fake one rep before
    // the walk was recognised. A squat changes your on-screen size <= ~10%
    // (every camera tested); more than SIZE_TOL since you were last at the top
    // means you are walking. Settle there and, before your first rep, it
    // re-learns standing; mid-set only a big move (MOVED_MIDSET) does.
    if (reading >= 90 && sFast) sTop = sFast;
    const s3 = recentS.length >= 3 ? median(recentS.slice(-3)) : sFast;   // quickest steady size
    if (sTop && s3 && Math.abs(s3 / sTop - 1) > SIZE_TOL) {
      if (!cycled && stillNow && stillMs >= RESEED_MS) {
        standY = y; standScale = sNow; sTop = sFast; reading = 100;
      } else {
        return null;
      }
    }
    if (reading < 80) lowSeen = true;
    else if (lowSeen && reading > 84) cycled = true;   // matches the squat arm line
    return reading;
  };
}

/** Shoulder height above the hands — PRIMARY signal for the push-up family as
 *  of 2026-10-14. (wristY - shoulderY) / bodyScale * 100: arm length at the
 *  top, closing toward zero as the chest nears the floor.
 *
 *  Replaces pushupDepthMetric's torso tilt. Head-on, that one went NEGATIVE
 *  (JT's "Torso Depth -83"), and a negative standing read silently switched the
 *  relative thresholds off (they need top > 1), dropping the counter back to
 *  the fixed 28/6 pair that doc 15 measured as broken. In
 *  _scratch/probe-frontview2.cjs this signal reads 59% / 26% / 18% of the top
 *  at half / 90-degree / chest-to-floor depth from EVERY camera position
 *  tested — the hands are planted, so it's the shoulders' own travel. */
export function shoulderHeightMetric(lm) {
  const scale = bodyScale(lm);
  if (!scale) return null;
  // 2026-10-19: no reading while UPRIGHT. The counter learns its top from the
  // first readings it gets, and in real use those are you standing in front of
  // the phone (arms hanging = shoulders a full arm above the wrists) before
  // you get down. That top can sit above your real plank, so the arm line is
  // never reached and nothing counts. Upright = hips well below the shoulders
  // in the image; in a plank they're level, from any camera.
  const hipOk = (lm[23]?.visibility ?? 0) >= 0.4 && (lm[24]?.visibility ?? 0) >= 0.4;
  if (hipOk && (getMid(lm[23], lm[24]).y - getMid(lm[11], lm[12]).y) / scale > 0.55) return null;
  const wr = [lm[15], lm[16]].filter((p) => (p?.visibility ?? 0) >= 0.4);
  if (!wr.length) return null;
  const wristY = wr.reduce((a, p) => a + p.y, 0) / wr.length;
  return ((wristY - getMid(lm[11], lm[12]).y) / scale) * 100;
}

/** Stateful push-up metric (2026-10-21, JT: push-ups "too strict with going
 *  all the way down"). Same reading as shoulderHeightMetric, made steady for a
 *  real phone, measured in _scratch/test-realstart.cjs at 3-4x the old noise:
 *   - SIZE is a 15-frame median of full-body bodyScale. A single frame's scale
 *     is noisy, and the reading divides by it, so every small-scale frame
 *     spiked the reading UP. The counter's top only ever rises on readings
 *     above it, so those spikes ratcheted the top up - and the rep line
 *     (half the top) down - until only chest-to-floor counted. Side-on it was
 *     worse: when the hips drop out, bodyScale falls back to shoulder width,
 *     which side-on is a few pixels, and one frame read 5-7x the top.
 *   - Without hips this frame, the remembered size is used.
 *   - The reading is a median of the last 3 frames: spikes die, the bottom of
 *     a rep (3+ frames) survives.
 *   - Upright is sticky across frames where the hips drop out, and standing
 *     clears the size memory so the plank's own size is learned. */
export function makeShoulderHeightMetric() {
  const sBuf = [], rBuf = [];
  // Unknown until the hips have been seen: setting the phone up with your face
  // close to it (no hips) produced readings - and a false rep - in JT's video.
  let upright = null, upRun = 0, downRun = 0, noHip = 0;
  return (lm) => {
    const shOk = (lm[11]?.visibility ?? 0) >= 0.4 && (lm[12]?.visibility ?? 0) >= 0.4;
    if (!shOk) return null;
    const hipOk = (lm[23]?.visibility ?? 0) >= 0.4 && (lm[24]?.visibility ?? 0) >= 0.4;
    const sNow = bodyScale(lm);
    if (hipOk && sNow) { sBuf.push(sNow); if (sBuf.length > 15) sBuf.shift(); }
    const scale = sBuf.length ? median(sBuf) : null;
    if (!scale) return null;
    const shY = getMid(lm[11], lm[12]).y;
    // Upright needs 3 frames in a row over 0.75 (standing reads ~0.9-1.0), and
    // plank 3 frames under 0.6. JT's head-on plank reads 0.0-0.5 but spiked over
    // the old single-frame 0.55 cut in 6% of frames, each one blanking the
    // counter and wiping its size memory mid-set.
    let oddFrame = false;
    // Hips out of view for ~10 frames: you've left the plank (JT's 10-22 clip
    // counted 2 extra reps while he stood up and walked to the phone).
    noHip = hipOk ? 0 : noHip + 1;
    if (noHip >= 10) { upright = null; upRun = downRun = 0; }
    if (hipOk) {
      const r = (getMid(lm[23], lm[24]).y - shY) / (sNow || scale);
      upRun = r > 0.75 ? upRun + 1 : 0;
      downRun = r < 0.55 ? downRun + 1 : 0;
      if (upRun >= 3) upright = true;
      else if (downRun >= 3 || (upright === null && r < 0.55)) upright = false;
      // A lone upright-looking frame mid-plank is a tracking misread: skip just
      // that frame (its reading is junk - 100+ in JT's video), keep the memory.
      oddFrame = upright === false && r > 0.55;
    }
    if (upright !== false) { if (upright) sBuf.length = 0; rBuf.length = 0; return null; }
    if (oddFrame) return null;
    const wr = [lm[15], lm[16]].filter((p) => (p?.visibility ?? 0) >= 0.4);
    if (!wr.length) return null;
    const wristY = wr.reduce((a, p) => a + p.y, 0) / wr.length;
    const raw = ((wristY - shY) / scale) * 100;
    // Physically a shoulder sits at most about an arm's length above the hand:
    // that reads ~105-120 at the very top in every simulated camera, 57-70 in
    // JT's real video. 175-185 appeared right after tracking re-found him and
    // poisoned the top for seconds. Out-of-range frames are dropped.
    if (raw > 150 || raw < -60) return null;
    rBuf.push(raw);
    if (rBuf.length > 3) rBuf.shift();
    return median(rBuf);
  };
}

// ── Dips and decline push-ups (2026-12-21, doc 69) ───────────────────────────
// JT field test 2026-12-21: "Tracking was not working on tricep dip. Literally,
// the legs were getting in the way." and decline push-up "not working very well
// at all". His rule for both: track the joints that matter and ignore the legs.
//   Tricep dip: the working joint is the ELBOW; a rep is the elbow bending to
//     90 degrees and locking back out.
//   Decline:    feet up above the shoulders; track the shoulders travelling
//     down toward the hands, and an elbow at 90 degrees is a full rep.
//
// What was wrong:
//   - elbowAngle() AVERAGED both arms whenever both looked "visible". From the
//     side only one arm is really seen; MediaPipe still guesses the far arm,
//     and it parks the guessed elbow/wrist on the legs. Half of every reading
//     came from a leg.
//   - The decline used the push-up metric, which gives no reading until it
//     has seen the HIPS. With the feet up and the phone low in front, the hips
//     hide behind the head and shoulders, so the counter could sit at "no
//     reading" for the whole set.
//   - Its rep line (65% of the top) sat deeper than a 90-degree elbow.

const LOWER_BODY = [23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
const LEG_POINTS = [25, 26, 27, 28, 29, 30, 31, 32]; // knees, ankles, feet

/** 90th percentile of a short rolling buffer (a robust "max"). */
function p90(buf) {
  const s = [...buf].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.9))];
}

/** Picks ONE arm and reads its elbow angle, never an average of two.
 *  An arm is rejected for the frame when:
 *   - any of shoulder/elbow/wrist is under 0.5 visibility;
 *   - a knee, ankle or foot point sits on its elbow or wrist (a leg in the way,
 *     or the far arm guessed onto a leg);
 *   - either segment is foreshortened under 60% of its usual length (the arm
 *     points at the lens, so the 2D angle is not the real bend);
 *   - the angle is under minAngle (no dip or push-up bends that far; the
 *     August decline readings of 38-48 degrees were this).
 *  The side that worked last is kept until it fails 5 frames running, so the
 *  reading doesn't flip between arms. Returns null when no arm is usable. */
export function makeArmPicker({ minAngle = 50 } = {}) {
  const seg = { L: { u: [], f: [] }, R: { u: [], f: [] } };
  let side = null, bad = 0;
  const read = (lm, s, tol) => {
    const [a, b, c] = s === 'L' ? [11, 13, 15] : [12, 14, 16];
    const S = lm[a], E = lm[b], W = lm[c];
    if (Math.min(S?.visibility ?? 0, E?.visibility ?? 0, W?.visibility ?? 0) < 0.5) return null;
    for (const i of LEG_POINTS) {
      const p = lm[i];
      if (!p || (p.visibility ?? 0) < 0.3) continue;
      if (getDist(p, W) < tol || getDist(p, E) < tol) return null;
    }
    const u = getDist(S, E), f = getDist(E, W);
    const m = seg[s];
    m.u.push(u); m.f.push(f);
    if (m.u.length > 45) { m.u.shift(); m.f.shift(); }
    if (m.u.length >= 5 && (u < p90(m.u) * 0.6 || f < p90(m.f) * 0.6)) return null;
    const angle = getAngle(S, E, W);
    if (angle < minAngle) return null;
    const vis = (S.visibility + E.visibility + W.visibility) / 3;
    return { angle, vis, z: ((S.z || 0) + (E.z || 0) + (W.z || 0)) / 3 };
  };
  return (lm, scale) => {
    const tol = Math.max(0.02, (scale || 0.2) * 0.2);
    const L = read(lm, 'L', tol), R = read(lm, 'R', tol);
    let pick = null;
    if (side && (side === 'L' ? L : R)) { pick = side === 'L' ? L : R; bad = 0; }
    else {
      if (side && ++bad < 5) return null;   // the locked arm blinked: hold
      const best = L && R ? ((L.vis - L.z) >= (R.vis - R.z) ? 'L' : 'R') : L ? 'L' : R ? 'R' : null;
      if (!best) return null;
      side = best; bad = 0; pick = best === 'L' ? L : R;
    }
    return pick.angle;
  };
}

/** Tricep dip / bar dip: the elbow angle of the one arm the camera really
 *  sees, legs ignored, median of 3 frames so one bad frame can't count or
 *  break a rep. Reads ~170 locked out, ~90 at a 90-degree elbow. */
export function makeDipElbowMetric() {
  const pick = makeArmPicker({ minAngle: 50 });
  const uBuf = [], aBuf = [];
  return (lm) => {
    // 2026-12-28 (doc 72): no hip landmark anywhere in this reading. The ruler
    // for the "leg on the arm" check is the arm's own upper-arm length (was
    // bodyScale, which uses the hips when it can see them).
    const u = [[11, 13], [12, 14]]
      .filter(([a, b]) => Math.min(lm[a]?.visibility ?? 0, lm[b]?.visibility ?? 0) >= 0.5)
      .map(([a, b]) => getDist(lm[a], lm[b]));
    if (u.length) { uBuf.push(Math.max(...u)); if (uBuf.length > 45) uBuf.shift(); }
    const a = pick(lm, uBuf.length ? p90(uBuf) * 1.6 : null);
    if (a == null) return null;
    aBuf.push(a);
    if (aBuf.length > 3) aBuf.shift();
    return median(aBuf);
  };
}

/** Decline push-up: shoulder height above the hands (the push-up signal), with
 *  a posture gate built from the WHOLE lower body instead of the hips alone,
 *  and the elbow as a second way to reach depth.
 *
 *  Posture. Any visible hip, knee, ankle or foot point at or above shoulder
 *  height = feet up, you're in position. Every lower-body point well below the
 *  shoulders for 3 frames = standing (no reading; the push-up lesson that a
 *  standing "top" poisons the set). Nothing of the lower body visible keeps the
 *  last answer for ~3 s, so hips hidden behind the head don't stop the count.
 *  Never seen in position = no reading (face at the phone while setting up).
 *
 *  Depth. Shoulder height above the hands, as on every push-up. If the clearer
 *  arm is seen side-on with the elbow at 95 degrees or less while the shoulders
 *  have already come down past the arm line, the reading is pulled to half of
 *  your recent top, which is past the rep line: elbows at 90 = a rep. */
export function makeDeclineMetric() {
  const pick = makeArmPicker({ minAngle: 55 });
  const sBuf = [], rBuf = [], tops = [];
  let mode = null, upRun = 0, noLower = 0, elbowRun = 0, ruler = null;
  return (lm) => {
    const shOk = (lm[11]?.visibility ?? 0) >= 0.4 && (lm[12]?.visibility ?? 0) >= 0.4;
    if (!shOk) return null;
    const hipOk = (lm[23]?.visibility ?? 0) >= 0.4 && (lm[24]?.visibility ?? 0) >= 0.4;
    const sNow = bodyScale(lm);
    if (hipOk && sNow) { sBuf.push(sNow); if (sBuf.length > 15) sBuf.shift(); }
    const shY = getMid(lm[11], lm[12]).y;
    const wr = [lm[15], lm[16]].filter((p) => (p?.visibility ?? 0) >= 0.4);
    // Ruler: body size when the hips have been seen, otherwise the first
    // straight-arm shoulder-to-hand height (frozen; the camera doesn't move).
    let scale = sBuf.length ? median(sBuf) : ruler;
    const lower = LOWER_BODY.map((i) => lm[i]).filter((p) => (p?.visibility ?? 0) >= 0.4);
    const unit = scale || sNow || 0.2;
    if (lower.length) {
      noLower = 0;
      const highest = Math.min(...lower.map((p) => p.y));
      const standing = (highest - shY) / unit > 0.6;
      upRun = standing ? upRun + 1 : 0;
      if (upRun >= 3) mode = 'up';
      else if ((highest - shY) / unit < 0.35) mode = 'decline';
    } else if (++noLower >= 45) { mode = null; }
    if (mode !== 'decline') {
      if (mode === 'up') { sBuf.length = 0; ruler = null; }
      rBuf.length = 0; tops.length = 0; elbowRun = 0;
      return null;
    }
    if (!wr.length) return null;
    const wristY = wr.reduce((a, p) => a + p.y, 0) / wr.length;
    if (!scale) {
      if (wristY - shY <= 0.02) return null;
      ruler = scale = (wristY - shY);
    }
    let raw = ((wristY - shY) / scale) * 100;
    if (raw > 150 || raw < -60) return null;
    tops.push(raw);
    if (tops.length > 45) tops.shift();
    const top = p90(tops);
    const elbow = pick(lm, scale);
    elbowRun = elbow != null && elbow <= 95 ? elbowRun + 1 : 0;
    if (elbowRun >= 2 && tops.length >= 10 && top > 1 && raw <= top * 0.85) {
      raw = Math.min(raw, top * 0.5);
    }
    rBuf.push(raw);
    if (rBuf.length > 3) rBuf.shift();
    return median(rBuf);
  };
}

/** Pike push-up (2026-12-28, JT: "didn't count at all"). Reads 100 with the arms
 *  locked out and ~60 at a 90-degree elbow, from the front or the side.
 *
 *  Why it needs its own signal. The hips are high, so the shoulders travel
 *  FORWARD over the hands as much as down: at a 90-degree elbow they are still
 *  at ~80% of their top height, and the push-up rep line is 65%. The old pike
 *  config averaged both elbow angles and wanted 80 degrees, so a 90-degree rep
 *  never counted, and one badly guessed far arm blocked the whole set.
 *
 *  Three cues, each measured against your own recent top:
 *    arm   - straight-line shoulder-to-hand distance (shortens as you bend)
 *    elbow - angle of the one arm the camera sees best
 *    head  - head height above the hands (the head goes to the floor)
 *  The reading averages the two that moved most, and both must have moved: a
 *  nod moves only the head, a guessed arm moves only the arm.
 *
 *  Posture: hips above the shoulders, or, when the hips are out of frame, the
 *  head hanging below them. Standing, kneeling or a flat plank gives no reading
 *  and forgets the tops. So do hands that are still moving: bending over to
 *  plant them is not a rep. x is scaled by the frame's aspect, because
 *  a portrait phone otherwise distorts every angle and distance. */
export function makePikeMetric(counter) {
  const WINDOW_MS = 3000;
  let tops = {}, sBuf = [], rBuf = [], hBuf = [], wBuf = [], ruler = null;
  let pike = false, offRun = 0, onRun = 0, noHip = 0, frames = 0, side = null, swap = 0, lastT = 0;
  const vis = (p) => p?.visibility ?? 0;
  const clear = () => { tops = {}; sBuf = []; rBuf = []; hBuf = []; wBuf = []; ruler = null; frames = 0; side = null; swap = 0; };
  // Recent high of one cue; falls at most 10%/s so a hold at the bottom keeps it.
  const topOf = (key, v, now, dt) => {
    const c = (tops[key] = tops[key] || { buf: [], top: null });
    c.buf.push([now, v]);
    while (c.buf.length > 3 && now - c.buf[0][0] > WINDOW_MS) c.buf.shift();
    const hi = p90(c.buf.map((q) => q[1]));
    c.top = c.top == null ? hi : Math.max(hi, c.top * Math.pow(0.9, dt));
    return c.top;
  };
  return (lm) => {
    if (Math.min(vis(lm[11]), vis(lm[12])) < 0.4) return null;
    const a = counter && counter.aspect > 0 ? counter.aspect : 1;
    const P = (i) => ({ x: lm[i].x * a, y: lm[i].y });
    const now = performance.now();
    const dt = lastT ? Math.min(0.5, (now - lastT) / 1000) : 0;
    lastT = now;

    const S = getMid(P(11), P(12));
    const hipOk = Math.min(vis(lm[23]), vis(lm[24])) >= 0.4;
    const shW = getDist(P(11), P(12)) * 1.35;
    const torso = hipOk ? getDist(S, getMid(P(23), P(24))) : 0;
    // Side-on without hips the shoulder width is a few pixels: no size this frame.
    const sNow = hipOk ? Math.max(shW, torso) : 0;

    const heads = [0, 7, 8].filter((i) => vis(lm[i]) >= 0.4).map((i) => lm[i].y);
    const headY = heads.length ? median(heads) : null;

    if (hipOk && sNow > 0.03) {
      noHip = 0;
      const up = (S.y - getMid(P(23), P(24)).y) / sNow;
      onRun = up > 0.25 ? onRun + 1 : 0;
      offRun = up < 0.1 ? offRun + 1 : 0;
      if (onRun >= 3) pike = true;
      else if (offRun >= 3) pike = false;
    } else {
      // Hips out of frame: an upside-down head says pike, a head above the
      // shoulders says not. Neither seen keeps the last answer for ~3 s.
      const reach = Math.max(lm[15].y, lm[16].y) - S.y;
      const hang = headY != null && reach > 0.05 ? (headY - S.y) / reach : null;
      onRun = hang != null && hang > 0.15 ? onRun + 1 : 0;
      offRun = hang != null && hang < 0 ? offRun + 1 : 0;
      noHip = hang == null ? noHip + 1 : 0;
      if (onRun >= 3) pike = true;
      else if (offRun >= 3 || noHip >= 45) pike = false;
    }
    if (!pike) { clear(); return null; }

    if (sNow > 0.03) { sBuf.push(sNow); if (sBuf.length > 5) sBuf.shift(); }
    // Short memory on purpose: from the front you move toward the lens as you
    // go down, and the size has to follow within the rep. Hips never seen: use
    // the first shoulder-to-hand distance as a fixed ruler.
    if (!sBuf.length && !ruler) ruler = Math.max(getDist(P(11), P(15)), getDist(P(12), P(16)));
    const scale = sBuf.length ? median(sBuf) : ruler;
    if (!(scale > 0.03)) return null;

    // One arm. Both hands are on the floor, so a wrist well above the other one
    // is a guess; otherwise take the clearer arm and stick with it.
    const ok = (s, e, w) => Math.min(vis(lm[s]), vis(lm[e]), vis(lm[w])) >= 0.4;
    const L = ok(11, 13, 15), R = ok(12, 14, 16);
    if (!L && !R) return null;
    const vL = vis(lm[13]) + vis(lm[15]), vR = vis(lm[14]) + vis(lm[16]);
    const dy = (lm[15].y - lm[16].y) / scale;
    const best = L && R ? (Math.abs(dy) > 0.3 ? (dy > 0 ? 'L' : 'R') : vL >= vR ? 'L' : 'R') : L ? 'L' : 'R';
    if (!side || (side === 'L' ? !L : !R)) { side = best; swap = 0; }
    else if (best !== side && Math.abs(best === 'L' ? vL - vR : vR - vL) > 0.3) {
      if (++swap >= 5) { side = best; swap = 0; }
    } else swap = 0;
    const [sh, el, wr] = side === 'L' ? [P(11), P(13), P(15)] : [P(12), P(14), P(16)];
    if (wr.y - S.y < 0.1 * scale) return null;   // hands not under you

    // Hands planted: the wrist has stayed put for the last ~10 frames (middle
    // 80%, so a glitch frame doesn't wipe a set).
    wBuf.push(wr);
    if (wBuf.length > 10) wBuf.shift();
    const spread = (k) => { const v = wBuf.map((q) => q[k]).sort((x, y) => x - y); return v[v.length - 2] - v[1]; };
    if (wBuf.length < 10) return null;
    if (Math.max(spread('x'), spread('y')) > 0.2 * scale) { tops = {}; rBuf = []; hBuf = []; frames = 0; return null; }

    if (headY != null) { hBuf.push((wr.y - headY) / scale); if (hBuf.length > 3) hBuf.shift(); }

    // Each cue as a dip: 0 at your top, 40 at a 90-degree elbow.
    const dips = [];
    const arm = getDist(sh, wr) / scale;
    dips.push((1 - arm / topOf('arm', arm, now, dt)) / 0.29 * 40);
    const ang = getAngle(sh, el, wr);
    dips.push((topOf('elbow', ang, now, dt) - ang) / 80 * 40);
    if (headY != null) {
      const h = median(hBuf), ht = topOf('head', h, now, dt);
      if (ht > 0.15) dips.push((1 - h / ht) / 0.45 * 40);
    }
    if (++frames < 8) return null;               // learn the top first
    dips.sort((x, y) => y - x);
    let dip = (Math.min(dips[0], 100) + dips[1]) / 2;
    if (dips[1] < 12) dip = Math.min(dip, 10);   // one cue alone is not a rep
    rBuf.push(100 - Math.max(0, Math.min(100, dip)));
    if (rBuf.length > 3) rBuf.shift();
    return median(rBuf);
  };
}

/** Apparent body width in normalized image units — the raw signal the distance
 *  tracker measures. Averages shoulder width and hip width when both are
 *  visible, falls back to whichever one is. Returns null when neither is.
 *
 *  Width rather than height because a bear crawl is horizontal: the torso is
 *  foreshortened along the travel axis, but shoulder-to-shoulder and hip-to-hip
 *  stay perpendicular to it, so they shrink with distance and nothing else. */
export function bodyWidthMetric(lm) {
  const shVis  = Math.min(lm[11]?.visibility ?? 0, lm[12]?.visibility ?? 0);
  const hipVis = Math.min(lm[23]?.visibility ?? 0, lm[24]?.visibility ?? 0);
  const parts = [];
  if (shVis  >= 0.4) parts.push(getDist(lm[11], lm[12]));
  if (hipVis >= 0.4) parts.push(getDist(lm[23], lm[24]));
  if (!parts.length) return null;
  const w = parts.reduce((a, b) => a + b, 0) / parts.length;
  // Below this the person is too small in frame for the landmarks to be worth
  // anything — roughly 25px of a 720px-wide feed.
  return w >= 0.035 ? w : null;
}

/** Torso rise for sit-ups and crunches (2026-12-14, rebuilt from doc 52).
 *  Reads 100 lying flat and falls as you sit up: 100 × (1 − rise), where rise =
 *  shoulders above hips on screen ÷ your own torso length (90th percentile of
 *  recent shoulder–hip spans). x is scaled by counter.aspect (frame w/h) so a
 *  portrait phone doesn't shrink a sitting-up torso.
 *  The old hip-angle thresholds assumed straight legs: with knees bent, lying
 *  flat already read ~130°, so sit-ups never re-armed and crunches never
 *  reached their line. 0 reps either way.
 *  Flat is learned from ~0.6 s lying still; nothing is read before that.
 *  Standing or kneeling (knees well below the hips) reads nothing and resets. */
export function makeTorsoRiseMetric(counter) {
  const spans = [];          // recent torso lengths (aspect-corrected)
  let flat = null;           // rise while lying flat (camera roll offset)
  let flatBuf = [];
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const pick = (lm, l, r) => {
    const vl = lm[l]?.visibility ?? 0, vr = lm[r]?.visibility ?? 0;
    if (vl >= 0.5 && vr >= 0.5) return mid(lm[l], lm[r]);
    if (Math.max(vl, vr) < 0.4) return null;
    return vl >= vr ? lm[l] : lm[r];
  };
  return (lm) => {
    if (!lm || lm.length < 33) return null;
    const a = counter && counter.aspect > 0 ? counter.aspect : 1;
    const S = pick(lm, 11, 12), H = pick(lm, 23, 24), K = pick(lm, 25, 26);
    if (!S || !H) return null;
    const span = Math.hypot((S.x - H.x) * a, S.y - H.y);
    if (span < 0.03) return null;
    spans.push(span);
    if (spans.length > 45) spans.shift();
    const L = [...spans].sort((p, q) => p - q)[Math.floor((spans.length - 1) * 0.9)];
    // Standing / kneeling: knees well below the hips. Not on the floor.
    if (K && (K.y - H.y) / L > 0.6) { flat = null; flatBuf = []; return null; }
    const rise = (H.y - S.y) / L;
    if (flat === null) {
      if (Math.abs(rise) < 0.3) {
        flatBuf.push(rise);
        if (flatBuf.length > 9) flatBuf.shift();
        const lo = Math.min(...flatBuf), hi = Math.max(...flatBuf);
        if (flatBuf.length >= 9 && hi - lo < 0.08) flat = median(flatBuf);
      } else flatBuf = [];
      return null;
    }
    const r = Math.max(-0.2, Math.min(1.2, rise - flat));
    return 100 * (1 - r);
  };
}

/** Body height for burpees (2026-12-14, rebuilt from doc 56).
 *  Vertical gap shoulders → ankles as a % of your own standing height: ~100
 *  standing or jumping, ~45 crouched with hands down, ~10–25 in the plank.
 *  y only, so the phone's aspect doesn't matter; works side-on and head-on.
 *  The old burpee metric (hips' place along the shoulder–ankle span) read only
 *  ~40–45 standing and needed ≥ 60 to count, so it could never count a rep.
 *  Standing height = 90th percentile of the last 2.5 s; it may fall ≤ 15%/s and
 *  only while you're up, so walking back from the phone settles and a long
 *  plank rest can't make a crouch count. */
export function makeBodyHeightMetric() {
  const hist = [];           // { t, h }
  let standH = null, lastT = 0;
  const side = (lm, sh, an, he) => {
    const vs = lm[sh]?.visibility ?? 0;
    const ankle = (lm[an]?.visibility ?? 0) >= (lm[he]?.visibility ?? 0) ? lm[an] : lm[he];
    const va = ankle?.visibility ?? 0;
    return vs >= 0.4 && va >= 0.4 ? { h: ankle.y - lm[sh].y, v: Math.min(vs, va) } : null;
  };
  return (lm) => {
    if (!lm || lm.length < 33) return null;
    const L = side(lm, 11, 27, 29), R = side(lm, 12, 28, 30);
    const best = L && R ? (L.v >= R.v ? L : R) : (L || R);
    if (!best || best.h <= 0.02) return null;
    const t = performance.now();
    const h = best.h;
    hist.push({ t, h });
    while (hist.length && t - hist[0].t > 2500) hist.shift();
    const hs = hist.map(o => o.h).sort((a, b) => a - b);
    const p90 = hs[Math.floor((hs.length - 1) * 0.9)];
    const dt = lastT ? Math.min(0.5, (t - lastT) / 1000) : 0;
    lastT = t;
    if (standH === null || p90 > standH) standH = p90;
    // "Up" = clearly off the floor (plank reads ≤ ~25%) and steady near the
    // recent high. A plank never qualifies, so resting there can't lower it.
    else if (h >= standH * 0.5 && h >= p90 * 0.9) standH = Math.max(p90, standH * (1 - 0.15 * dt));
    return Math.max(0, Math.min(130, (h / standH) * 100));
  };
}

/** Width signal for a crawl seen from BEHIND (2026-12-14, rebuilt from doc 51).
 *  Hips are on the line nearest the phone; shoulders are ~2 ft further away, so
 *  averaging the two read ~15% short. Use hip width when the hips are seen,
 *  else fall back to body width. */
export function crawlWidthMetric(lm) {
  const hipVis = Math.min(lm[23]?.visibility ?? 0, lm[24]?.visibility ?? 0);
  if (hipVis >= 0.4) {
    const w = getDist(lm[23], lm[24]);
    return w >= 0.03 ? w : null;
  }
  return bodyWidthMetric(lm);
}

/** Is the person down in the crawl (not standing / bent over the phone)?
 *  drop = how far the hips sit BELOW the shoulders on screen, ÷ width.
 *  Standing reads ~0.8 (portrait) to ~2.4 (landscape); in a crawl seen from
 *  behind the hips are level with or above the shoulders (≤ 0.4). */
function crawlPosture(lm) {
  const sh = Math.min(lm[11]?.visibility ?? 0, lm[12]?.visibility ?? 0);
  const hp = Math.min(lm[23]?.visibility ?? 0, lm[24]?.visibility ?? 0);
  if (sh < 0.4 || hp < 0.4) return null;
  const shY = (lm[11].y + lm[12].y) / 2;
  const hipY = (lm[23].y + lm[24].y) / 2;
  const w = Math.max(getDist(lm[23], lm[24]), getDist(lm[11], lm[12]), 1e-6);
  return (hipY - shY) / w;
}

/**
 * Distance travelled away from (or toward) a stationary camera.
 *
 * THE METHOD. A person's shoulders are a fixed real-world width, so their
 * apparent width in the frame is inversely proportional to how far away they
 * are: w ∝ 1/d. Measure the width once at a known distance and every later
 * width converts straight to feet — d = refFeet × refWidth / width. No camera
 * calibration, no intrinsics, no depth sensor. One known distance is the whole
 * setup, which is why calibration asks the person to stand on a mark.
 *
 * THE CEILING, stated plainly because it decides how this can be used.
 * Landmark jitter of a pixel or two is a small fraction of a wide, close
 * subject and a large fraction of a narrow, far one, so error grows with the
 * square of distance. In practice:
 *     out to ~15 ft   good — within a foot or so
 *     15-30 ft        usable — the reading drifts, the trend is right
 *     past ~30 ft     MediaPipe stops finding a pose at all and this returns
 *                     tracking: false rather than a number
 * A 20-foot crawl is inside that. **25 yards is not, and no amount of work on
 * this function will make it so** — at 75 feet a person is a dozen pixels tall.
 * Long crawls have to be counted in lengths (crawl out, crawl back, tap) or
 * timed; they cannot be measured by a phone sitting at the start line.
 *
 * SETUP this assumes: phone stationary, facing down the lane, person crawling
 * directly away from it or directly toward it. Crawling across the frame
 * doesn't change apparent width, so it reads as no distance at all.
 */
export class DistanceTracker {
  /** @param refFeet how far the person stands from the camera while calibrating */
  constructor({ refFeet = 6 } = {}) {
    this.refFeet = refFeet;
    this.refWidth = null;     // apparent width at refFeet
    this.samples = [];        // calibration samples
    this.distanceFt = 0;      // best distance travelled so far this effort
    this.lastFeet = null;     // last good absolute distance from camera
    this.lostSince = 0;
  }

  /** Feed frames while the person holds still on the mark. Returns
   *  { ready, progress } — ready once there are enough stable samples. */
  //
  // 2026-12-14 (doc 51, rebuilt): it used to take the first 20 frames with any
  // shoulders in view. In practice that was JT bent over the phone right after
  // tapping start, so it set the reference at ~1.5 ft instead of 6 and read
  // 17 ft before he moved. Now a frame only counts when the person is seen, not
  // too close, down in the crawl and holding still. `reason` drives the card:
  //   not_visible | too_close | standing | hold | ready
  calibrate(landmarks) {
    const ok = landmarks && landmarks.length >= 33;
    const w = ok ? crawlWidthMetric(landmarks) : null;
    const prog = () => this.samples.length / 20;
    if (w === null) { this.samples = []; return { ready: false, progress: 0, tracking: false, reason: 'not_visible' }; }
    if (w > DistanceTracker.CLOSE_W) { this.samples = []; return { ready: false, progress: 0, tracking: true, reason: 'too_close' }; }
    const drop = crawlPosture(landmarks);
    if (drop !== null && drop > 0.4) { this.samples = []; return { ready: false, progress: 0, tracking: true, reason: 'standing' }; }
    this.samples.push(w);
    if (this.samples.length > 20) this.samples.shift();
    // Still = the last 20 widths within 12% of each other. Moving restarts.
    const lo = Math.min(...this.samples), hi = Math.max(...this.samples);
    if (hi / lo > 1.12) { this.samples = [w]; return { ready: false, progress: prog(), tracking: true, reason: 'hold' }; }
    if (this.samples.length < 20) {
      return { ready: false, progress: prog(), tracking: true, reason: 'hold' };
    }
    // Median, not mean: one bad frame shouldn't set the reference for the whole
    // effort, and everything downstream is divided by this number.
    const sorted = [...this.samples].sort((a, b) => a - b);
    this.refWidth = sorted[Math.floor(sorted.length / 2)];
    return { ready: true, progress: 1, tracking: true, reason: 'ready' };
  }

  isCalibrated() { return this.refWidth !== null; }

  /**
   * @returns {{ feet:number|null, distanceFt:number, tracking:boolean, confidence:'good'|'fair'|'poor' }}
   *   feet        absolute distance from the camera right now
   *   distanceFt  furthest travelled from the mark this effort — monotonic, so a
   *               momentary bad frame can't walk the total backwards
   */
  update(landmarks) {
    if (!this.refWidth) {
      return { feet: null, distanceFt: this.distanceFt, tracking: false, confidence: 'poor' };
    }
    const w = landmarks && landmarks.length >= 33 ? crawlWidthMetric(landmarks) : null;
    if (w === null) {
      if (!this.lostSince) this.lostSince = performance.now();
      return { feet: this.lastFeet, distanceFt: this.distanceFt, tracking: false, confidence: 'poor' };
    }
    this.lostSince = 0;

    const feet = this.refFeet * (this.refWidth / w);
    // Light smoothing. The raw reading is noisy enough at range to jump a foot
    // between frames, which looks broken even when the trend is fine.
    this.lastFeet = this.lastFeet === null ? feet : this.lastFeet * 0.7 + feet * 0.3;

    // Away from the phone only. abs() used to count crawling TOWARD it too, and
    // made a bad reference jump, then stall while crossing the mark.
    const travelled = Math.max(0, this.lastFeet - this.refFeet);
    if (travelled > this.distanceFt) this.distanceFt = travelled;

    const confidence = this.lastFeet <= 15 ? 'good' : this.lastFeet <= 30 ? 'fair' : 'poor';
    return { feet: this.lastFeet, distanceFt: this.distanceFt, tracking: true, confidence };
  }

  static CLOSE_W = 0.30;   // wider than this = too close to the phone to be on the line

  reset() {
    this.refWidth = null;
    this.samples = [];
    this.distanceFt = 0;
    this.lastFeet = null;
    this.lostSince = 0;
  }
}

// ── Exercise Library ──────────────────────────────────────────────────────────
// Each entry:
//   id           – unique string
//   name         – display name
//   keywords     – substrings to match exercise names (lowercase)
//   mode         – 'reps' | 'time'
//   category     – display category
//   color        – accent hex color
//   getAngle     – fn(landmarks[]) → tracking angle (degrees)
//   upThreshold  – angle that marks the "up / extended" position
//   downThreshold– angle that marks the "down / contracted" position
//   partialThreshold – optional. A value the metric must pass to count as a real
//                  attempt. Dip past it but never reach downThreshold and the
//                  attempt is tallied as a PARTIAL instead of silently vanishing.
//   minRepDurationMs – optional. Minimum time from leaving the top to reaching
//                  depth. Anything faster is a landmark jump or a bounce, not a
//                  rep, and is recorded as a partial.
//   unit         – optional. Suffix for the on-screen readout; '°' when omitted.
//   depthMeter   – optional { top, target }. Draws the live depth bar, with
//                  `top` the standing reading and `target` the depth line.
//   direction    – 'down_then_up'  rep counted when below down THEN above up
//               OR 'up_then_down'  rep counted when above up  THEN below down
//   primaryJoint – label shown on screen
//   formCues     – array of coaching tips

export const EXERCISE_LIBRARY = [

  // ──────────────────────────────────────────────────────────────
  // PUSH (upper body push)
  // ──────────────────────────────────────────────────────────────
  {
    id: 'pushup',
    name: 'Push-Up',
    keywords: ['push up', 'push-up', 'pushup', 'push ups'],
    mode: 'reps',
    trackable: true,
    category: 'Push',
    color: '#ef4444',
    // Finding 1 (2026-08-20): elbow angle is non-monotonic from a head-on
    // camera (foreshortening, not flexion) — replaced with vertical shoulder
    // displacement normalized by torso length. See pushupDepthMetric() above.
    // Elbow angle is no longer read for counting; kept only as a form cue below.
    // 2026-10-14: shoulder height above the hands (shoulderHeightMetric).
    // Head-on, torso tilt went NEGATIVE (JT: "Torso Depth -83"), which switched
    // the relative thresholds off and left the broken 28/6 pair in charge.
    makeMetric: makeShoulderHeightMetric,   // 2026-10-21: steadied for real phones
    // 2026-10-21 from JT's real push-up video (20 done, 4 counted): top from
    // recent highs; the metric's median-of-3 already rejects one-frame
    // glitches, so a fast rep that skips straight to depth, or spends a single
    // frame there, still counts.
    topWindowMs: 3000,
    transitFramesRequired: 0,
    depthFramesRequired: 1,
    getAngle: (lm) => shoulderHeightMetric(lm),
    // ── 2026-10-07: absolute thresholds demoted to fallbacks ──────────────
    // The numbers below carried an UNCALIBRATED warning in this file for weeks,
    // and the field result was JT's: push-ups "off, missed a lot of counting".
    // Measured in _scratch/probe2.cjs against the metric's own geometry, where
    // p is how much of the body axis projects into the image plane:
    //
    //   p      top   bottom   verdict with up=28 / down=6
    //   1.00  24.3      5.0   NEVER ARMS    (top never reaches 28)  -> 0 reps
    //   0.85  28.2      5.9   counts
    //   0.70  33.6      7.1   NEVER BOTTOMS (bottom never reaches 6) -> 0 reps
    //   0.30  64.0     16.4   NEVER BOTTOMS -> 0 reps
    //
    // The fixed pair only works in a thin band around p=0.85 and fails in
    // OPPOSITE directions either side of it, and both failures look identical
    // from the outside: missed reps. Side-on is p~1, and the form cue tells you
    // to put the phone in FRONT, which is p<0.7 — so the two most likely
    // placements both score zero. No single pair of numbers fixes that, for the
    // same reason the squat's absolute depth line had to go (see
    // squatDepthMetric): the error depends on where the phone is standing.
    //
    // A line at 40% of this person's OWN top reading counts the rep at every p
    // in that table and still rejects a half-depth push-up at every p.
    relativeDepth: { arm: 0.78, rep: 0.65, partial: 0.73 },  // 2026-10-21 from JT's real push-up video: head-on reps bottom at 50-60% of top and his tops between reps drift; was 0.85/0.50. JT: "shouldn't have to touch the ground".
    upThreshold: 80,    // fallback only — used before the top read settles
    downThreshold: 3,    // also a FLOOR: this deep always counts
    partialThreshold: 70,
    minRepIntervalMs: 450,  // Round 20: fast sets (15+) were dropping reps at 600ms
    direction: 'down_then_up',
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 110, target: 55 },
    formCues: [
      'Camera can stay in front — keep hips to head in frame the whole rep',
      'Keep back straight — no sagging hips',
      'Lower until chest nearly touches floor',
      'Full lockout at the top counts the rep',
    ],
  },
  {
    id: 'diamond_pushup',
    name: 'Diamond Push-Up',
    keywords: ['diamond push', 'diamond push-up', 'tricep push'],
    mode: 'reps',
    trackable: true,
    category: 'Push',
    color: '#f97316',
    // Finding 1 (2026-08-20): Round 23's threshold tuning didn't fix the real
    // problem. Field data on this exact set showed elbow angle RISING again at
    // full depth (138 -> 102 -> 131 -> 140) from the head-on tripod — no
    // downThreshold value can work when the signal itself isn't monotonic.
    // Replaced with vertical shoulder displacement normalized by torso length
    // (see pushupDepthMetric() above); elbow angle kept only as a form cue.
    // 2026-10-14: shoulder height above the hands (shoulderHeightMetric).
    // Head-on, torso tilt went NEGATIVE (JT: "Torso Depth -83"), which switched
    // the relative thresholds off and left the broken 28/6 pair in charge.
    makeMetric: makeShoulderHeightMetric,   // 2026-10-21: steadied for real phones
    // 2026-10-21 from JT's real push-up video (20 done, 4 counted): top from
    // recent highs; the metric's median-of-3 already rejects one-frame
    // glitches, so a fast rep that skips straight to depth, or spends a single
    // frame there, still counts.
    topWindowMs: 3000,
    transitFramesRequired: 0,
    depthFramesRequired: 1,
    getAngle: (lm) => shoulderHeightMetric(lm),
    // Same relative treatment as the regular push-up — see the note there for
    // the measured reason the fixed pair below cannot work at every camera angle.
    relativeDepth: { arm: 0.78, rep: 0.65, partial: 0.73 },  // 2026-10-21 from JT's real push-up video: head-on reps bottom at 50-60% of top and his tops between reps drift; was 0.85/0.50. JT: "shouldn't have to touch the ground".
    upThreshold: 80,    // fallback only
    downThreshold: 3,    // also a FLOOR
    partialThreshold: 70,
    direction: 'down_then_up',
    minRepIntervalMs: 450,
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 110, target: 55 },
    formCues: ['Hands form a diamond', 'Elbows tight to body', 'Full tricep extension'],
  },
  {
    id: 'wide_pushup',
    name: 'Wide Push-Up',
    keywords: ['wide push', 'wide grip push'],
    mode: 'reps',
    trackable: true,
    category: 'Push',
    color: '#ef4444',
    // Finding 1 (2026-08-20): same head-on foreshortening problem as the base
    // Push-Up — see pushupDepthMetric() above.
    // 2026-10-14: shoulder height above the hands (shoulderHeightMetric).
    // Head-on, torso tilt went NEGATIVE (JT: "Torso Depth -83"), which switched
    // the relative thresholds off and left the broken 28/6 pair in charge.
    makeMetric: makeShoulderHeightMetric,   // 2026-10-21: steadied for real phones
    // 2026-10-21 from JT's real push-up video (20 done, 4 counted): top from
    // recent highs; the metric's median-of-3 already rejects one-frame
    // glitches, so a fast rep that skips straight to depth, or spends a single
    // frame there, still counts.
    topWindowMs: 3000,
    transitFramesRequired: 0,
    depthFramesRequired: 1,
    getAngle: (lm) => shoulderHeightMetric(lm),
    // Same relative treatment as the regular push-up — see the note there for
    // the measured reason the fixed pair below cannot work at every camera angle.
    relativeDepth: { arm: 0.78, rep: 0.65, partial: 0.73 },  // 2026-10-21 from JT's real push-up video: head-on reps bottom at 50-60% of top and his tops between reps drift; was 0.85/0.50. JT: "shouldn't have to touch the ground".
    upThreshold: 80,    // fallback only
    downThreshold: 3,    // also a FLOOR
    partialThreshold: 70,
    direction: 'down_then_up',
    minRepIntervalMs: 600,
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 110, target: 55 },
    formCues: ['Hands wider than shoulders', 'Chest to floor', 'Squeeze chest at top'],
  },
  {
    id: 'pike_pushup',
    name: 'Pike Push-Up',
    // "Pike Press" used to match the L-Sit / Pike HOLD (keyword 'pike') and
    // "Pike Press Push-Up" the regular push-up.
    keywords: ['pike push', 'pike push-up', 'pike press', 'pike press push-up', 'pike press push up'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Push',
    color: '#f97316',
    // 2026-12-28 (doc 71): own metric, see makePikeMetric. 100 = locked out,
    // ~60 = elbows at 90 degrees.
    makeMetric: makePikeMetric,
    fixedTop: 100,
    relativeDepth: { arm: 0.86, rep: 0.70, partial: 0.80 },
    transitFramesRequired: 0,
    depthFramesRequired: 1,
    getAngle: (lm) => shoulderHeightMetric(lm),
    upThreshold: 86,
    downThreshold: 3,
    partialThreshold: 80,
    minRepIntervalMs: 600,
    direction: 'down_then_up',
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 100, target: 70 },
    formCues: ['Phone to your side, hands to hips in frame', 'Hips high: an upside-down V', 'Head toward the floor, elbows to 90°', 'Lock out at the top'],
  },
  {
    id: 'decline_pushup',
    name: 'Decline Push-Up',
    keywords: ['decline push', 'feet elevated push'],
    mode: 'reps',
    // 2026-12-14 (doc 50, rebuilt): back in tracking as Beta. It was turned off
    // in Aug for impossible ELBOW readings; push-ups have counted on shoulder
    // height above the hands since Oct, which needs shoulders, hips and wrists
    // only. In a decline the hips read above the shoulders, so the posture
    // gate sees a plank, never "upright". Same settings as Push-Up.
    trackable: 'experimental',
    category: 'Push',
    color: '#ef4444',
    // 2026-12-21 (doc 69): own metric. The push-up one waited to see the hips
    // before it would read, and with the feet up the hips hide behind the
    // head. makeDeclineMetric gates on ANY lower-body point at or above the
    // shoulders ("legs in the air"), and an elbow seen at 90 degrees counts.
    makeMetric: makeDeclineMetric,
    topWindowMs: 3000,
    transitFramesRequired: 0,
    depthFramesRequired: 1,
    getAngle: (lm) => shoulderHeightMetric(lm),
    // 2026-12-21: rep line 0.72 (was 0.65). With the shoulders over the hands,
    // a 90-degree elbow leaves the shoulders at ~72% of their top height
    // (sqrt(U^2+F^2)/(U+F)), so 0.65 asked for deeper than 90 from a front
    // camera. Arm line raised to keep a real descent between the two.
    relativeDepth: { arm: 0.84, rep: 0.72, partial: 0.79 },
    upThreshold: 80,
    downThreshold: 3,
    partialThreshold: 70,
    minRepIntervalMs: 450,
    direction: 'down_then_up',
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 110, target: 55 },
    formCues: ['Phone low, in front of your hands', 'Hands, shoulders and hips in frame', 'Feet up · lower your chest · full lockout'],
  },
  {
    id: 'incline_pushup',
    name: 'Incline Push-Up',
    keywords: ['incline push', 'hands elevated push'],
    mode: 'reps',
    trackable: true,
    category: 'Push',
    color: '#ef4444',
    // Finding 1 (2026-08-20): same head-on foreshortening problem as the base
    // Push-Up — see pushupDepthMetric() above.
    // 2026-10-14: shoulder height above the hands (shoulderHeightMetric).
    // Head-on, torso tilt went NEGATIVE (JT: "Torso Depth -83"), which switched
    // the relative thresholds off and left the broken 28/6 pair in charge.
    makeMetric: makeShoulderHeightMetric,   // 2026-10-21: steadied for real phones
    // 2026-10-21 from JT's real push-up video (20 done, 4 counted): top from
    // recent highs; the metric's median-of-3 already rejects one-frame
    // glitches, so a fast rep that skips straight to depth, or spends a single
    // frame there, still counts.
    topWindowMs: 3000,
    transitFramesRequired: 0,
    depthFramesRequired: 1,
    getAngle: (lm) => shoulderHeightMetric(lm),
    // Same relative treatment as the regular push-up — see the note there for
    // the measured reason the fixed pair below cannot work at every camera angle.
    relativeDepth: { arm: 0.78, rep: 0.65, partial: 0.73 },  // 2026-10-21 from JT's real push-up video: head-on reps bottom at 50-60% of top and his tops between reps drift; was 0.85/0.50. JT: "shouldn't have to touch the ground".
    upThreshold: 80,    // fallback only
    downThreshold: 3,    // also a FLOOR
    partialThreshold: 70,
    direction: 'down_then_up',
    minRepIntervalMs: 600,
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 110, target: 55 },
    formCues: ['Hands on elevated surface', 'Great for beginners', 'Lower chest focus'],
  },
  {
    id: 'dip',
    name: 'Dip',
    keywords: ['dip', 'bar dip', 'parallel bar'],
    mode: 'reps',
    trackable: false,
    category: 'Push',
    color: '#f97316',
    getAngle: (lm) => elbowAngle(lm),
    upThreshold: 160,
    downThreshold: 90,
    direction: 'down_then_up',
    primaryJoint: 'Elbow',
    formCues: ['Elbows to 90°', 'Keep body close to bars', 'Full lockout at top'],
  },
  {
    id: 'tricep_dip',
    name: 'Tricep Dip',
    keywords: ['tricep dip', 'triceps dip', 'chair dip', 'bench dip'],  // 'triceps dip' added 2026-12-28: it matched the untracked bar Dip
    mode: 'reps',
    trackable: true,
    category: 'Push',
    color: '#f97316',
    // 2026-12-21 (doc 69, JT: "the legs were getting in the way"): one arm's
    // elbow, the one the camera really sees, with any arm that has a leg point
    // on it thrown out. elbowAngle() averaged in the far arm, which MediaPipe
    // guesses onto the legs. getAngle stays as the plain fallback for tests.
    makeMetric: makeDipElbowMetric,
    armOnlyPose: true,    // RepTracker: one clear arm is enough to track (doc 72)
    getAngle: (lm) => elbowAngle(lm),
    upThreshold: 150,     // locked out
    downThreshold: 100,   // elbow at ~90 (a side camera reads a true 90 as 90-100)
    partialThreshold: 130, // went down but not to 90: reported as a partial
    direction: 'down_then_up',
    minRepIntervalMs: 600,
    primaryJoint: 'Elbow',
    formCues: ['Phone at hip height, to your side', 'Lower until your elbow is at 90°', 'Lock out at the top'],
  },
  {
    id: 'tricep_extension',
    name: 'Tricep Extension',
    keywords: ['tricep extension', 'triceps extension', 'overhead tricep', 'skull crusher'],
    mode: 'reps',
    trackable: true,
    category: 'Push',
    color: '#f97316',
    getAngle: (lm) => {
      // Elbow flexion/extension — same joint chain as a push-up/dip.
      const lVis = (lm[11]?.visibility ?? 0) + (lm[13]?.visibility ?? 0) + (lm[15]?.visibility ?? 0);
      const rVis = (lm[12]?.visibility ?? 0) + (lm[14]?.visibility ?? 0) + (lm[16]?.visibility ?? 0);
      const L = getAngle(lm[11], lm[13], lm[15]);
      const R = getAngle(lm[12], lm[14], lm[16]);
      if (lVis < 1.0) return R;
      if (rVis < 1.0) return L;
      return (L + R) / 2;
    },
    upThreshold: 155,    // arms fully extended (locked out)
    downThreshold: 75,   // elbow bent — forearm lowered
    direction: 'down_then_up',
    minRepIntervalMs: 600,
    primaryJoint: 'Elbow',
    formCues: ['Keep upper arms still', 'Bend only at the elbow', 'Full lockout at the top counts the rep', 'Side view tracks best'],
  },
  {
    id: 'handstand_pushup',
    name: 'Handstand Push-Up',
    keywords: ['handstand push', 'hspu'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Push',
    color: '#ef4444',
    getAngle: (lm) => elbowAngle(lm),
    upThreshold: 160,
    downThreshold: 90,
    direction: 'down_then_up',
    primaryJoint: 'Elbow',
    formCues: ['Wall for support', 'Head toward floor', 'Full shoulder press range'],
  },

  // ──────────────────────────────────────────────────────────────
  // PULL (upper body pull)
  // ──────────────────────────────────────────────────────────────
  {
    id: 'pullup',
    name: 'Pull-Up',
    keywords: ['pull up', 'pull-up', 'pullup', 'pull ups'],
    mode: 'reps',
    trackable: false,
    category: 'Pull',
    color: '#8b5cf6',
    getAngle: (lm) => elbowAngle(lm),
    upThreshold: 75,
    downThreshold: 160,
    direction: 'up_then_down',
    primaryJoint: 'Elbow',
    formCues: ['Full extension at bottom', 'Chin over bar at top', 'Engage lats throughout'],
  },
  {
    id: 'chinup',
    name: 'Chin-Up',
    keywords: ['chin up', 'chin-up', 'chinup'],
    mode: 'reps',
    trackable: false,
    category: 'Pull',
    color: '#8b5cf6',
    getAngle: (lm) => elbowAngle(lm),
    upThreshold: 75,
    downThreshold: 160,
    direction: 'up_then_down',
    primaryJoint: 'Elbow',
    formCues: ['Supinated grip (palms toward you)', 'Chin above bar', 'Bicep emphasis'],
  },
  {
    id: 'australian_row',
    name: 'Australian Row',
    keywords: ['australian row', 'inverted row', 'body row', 'horizontal pull'],
    mode: 'reps',
    trackable: false,
    category: 'Pull',
    color: '#7c3aed',
    getAngle: (lm) => elbowAngle(lm),
    upThreshold: 80,
    downThreshold: 160,
    direction: 'up_then_down',
    primaryJoint: 'Elbow',
    formCues: ['Keep body rigid', 'Pull chest to bar', 'Squeeze shoulder blades'],
  },
  {
    id: 'muscle_up',
    name: 'Muscle-Up',
    keywords: ['muscle up', 'muscle-up'],
    mode: 'reps',
    trackable: false,
    category: 'Pull',
    color: '#8b5cf6',
    getAngle: (lm) => elbowAngle(lm),
    upThreshold: 160,
    downThreshold: 75,
    direction: 'up_then_down',
    primaryJoint: 'Elbow',
    formCues: ['Explosive pull', 'Transition above bar', 'Press out at top'],
  },

  // ──────────────────────────────────────────────────────────────
  // LEGS
  // ──────────────────────────────────────────────────────────────
  {
    id: 'squat',
    name: 'Squat',
    keywords: ['squat', 'air squat', 'bodyweight squat'],
    mode: 'reps',
    trackable: true,
    category: 'Legs',
    color: '#22c55e',
    // 2026-09-30: knee angle replaced with hip-vs-knee height. The old
    // downThreshold of 100° counted quarter squats — see squatDepthMetric()
    // above for why no knee-angle number could have fixed that.
    // 2026-10-14: hip-to-knee gap replaced with HIP DROP (see
    // makeHipDropMetric). From a front camera the old signal only closed to
    // 39-78% of standing at full depth, so JT's below-parallel reps logged as
    // "too shallow". getAngle is a stub; the counter builds its own metric.
    makeMetric: makeHipDropMetric,
    fixedTop: 100,          // the metric reads 100 standing by construction
    getAngle: () => null,
    // Reading is 100 standing, ~0 when the hips have dropped one torso length.
    //   rep 0.50  -> hips down 0.50 torso: thigh ~65-70 deg, just above
    //               parallel, and still reached at real depth when MediaPipe
    //               parks the hip landmark at the waistband (front camera).
    //   half squat (thigh 45 deg) drops ~0.32 torso and does NOT count.
    // Lines measured in _scratch/probe-hipdrop.cjs (deepest reading, % of standing):
    //                      half squat   parallel (thigh 90)
    //   phone on ground        64-82        1-33
    //   phone at hip           78-91       22-46
    //   phone at chest         85-94       35-55   <- hardest: looking down + drift
    //   side, hip height       76-88       13-39
    // rep 0.50 counts parallel everywhere but the chest-height worst case (which
    // still counts below parallel) and never counts a half squat (64+).
    relativeDepth: {
      // 2026-10-21 real video: between continuous reps JT's top read 87-90, so a
      // 0.90 arm line skipped the next squat entirely (no rep, no shallow).
      arm: 0.84,     // back at the top: within ~0.16 torso of standing
      // 2026-10-21 from JT's real video (phone in front, ~waist height): full-depth squats bottomed at Depth 49-56 against a line of 50, so 2 of 7 were called shallow. Real tracking sees about half the hip drop the simulation did.
      rep: 0.70,     // was 0.50, then 0.62; 2026-10-22 test clips (phone farther/lower) bottomed at 60-68
      partial: 0.80, // a real attempt: hips down 0.20 torso or more (below the arm line)
    },
    upThreshold: 90,      // fallback only (used before the standing read settles)
    downThreshold: -60,   // FLOOR: hips down 1.6 torso always counts
    partialThreshold: 86,
    minRepIntervalMs: 700,
    // Time from crossing the arm line to reaching depth — note that's a WINDOW
    // INSIDE the descent, not the whole descent, so it's much shorter than the
    // rep takes. Measured in simulation: a landmark teleport spans 50ms, an
    // honest fast squat 200ms, a brisk cadence 150ms. 450ms and then 250ms both
    // rejected honest reps; 130ms sits clear of all three. Glitch rejection is
    // handled by depthFramesRequired instead, which doesn't depend on timing.
    // 2026-10-07: 130 -> 80. This is measured over the arm-line -> depth-line
    // slice, about 40% of the travel, so 130ms implied a full descent of ~325ms
    // and rejected anything brisker — which is the bug JT hit. 80ms implies
    // ~200ms, faster than a real squat and slower than a glitch. It is now
    // paired with transitFramesRequired, which covers the low-frame-rate case
    // the clock cannot. See the gate in RepCounter.update().
    minRepDurationMs: 80,
    direction: 'down_then_up',
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 100, target: 70 },
    formCues: [
      'Phone in front or to the side — keep hips and shoulders in frame',
      'Hip crease below the top of the knee — that is the rep',
      'Shallow reps are counted separately, not thrown away',
      'Knees track over toes, drive through the heels',
    ],
  },
  {
    id: 'jump_squat',
    name: 'Jump Squat',
    keywords: ['jump squat', 'squat jump', 'explosive squat'],
    mode: 'reps',
    trackable: true,
    category: 'Legs',
    color: '#16a34a',
    // Depth metric, same as Squat. A jump squat's landing is quick, so the
    // depth line is shallower than a strict squat and there's no duration
    // guard — the whole point is that it's fast.
    // 2026-10-14: hip drop, same as Squat (JT logged 14 "too shallow" and 0
    // reps on a front camera). A jump never moves the standing reference -
    // it isn't still - so landing depth is still measured from standing.
    makeMetric: makeHipDropMetric,
    fixedTop: 100,          // the metric reads 100 standing by construction
    getAngle: () => null,
    // Shallower line than a strict squat: the point is the jump, not depth.
    relativeDepth: { arm: 0.90, rep: 0.78, partial: 0.86 },  // was 0.68; scaled with Squat 0.50 -> 0.62 (real-video calibration 2026-10-21)
    upThreshold: 90,       // fallback only
    downThreshold: -60,    // floor
    partialThreshold: 86,
    minRepIntervalMs: 500,
    minRepDurationMs: 80,
    direction: 'down_then_up',
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 100, target: 68 },
    formCues: ['Explode upward', 'Land softly with bent knees', 'Absorb impact through hips'],
  },
  {
    id: 'sumo_squat',
    name: 'Sumo Squat',
    keywords: ['sumo squat', 'wide squat', 'plie squat'],
    mode: 'reps',
    trackable: true,
    category: 'Legs',
    color: '#22c55e',
    // Depth metric, same as Squat. A wide stance shortens the standing
    // hip-to-knee gap, so the top reading sits lower than a narrow squat's —
    // hence the gentler upThreshold. The depth line is the same: parallel.
    // 2026-10-14: hip drop, same as Squat. JT's wide-stance reps read 41 and
    // 51 against a line of ~38 and never counted. The 130ms descent gate that
    // doc 15 fixed for Squat was also still live here; now 80 like Squat.
    makeMetric: makeHipDropMetric,
    fixedTop: 100,          // the metric reads 100 standing by construction
    getAngle: () => null,
    relativeDepth: { arm: 0.84, rep: 0.70, partial: 0.80 },  // same lines as Squat (0.70 since 2026-10-22 test clips)
    upThreshold: 90,     // fallback only
    downThreshold: -60,  // floor
    partialThreshold: 86,
    direction: 'down_then_up',
    minRepIntervalMs: 700,
    minRepDurationMs: 80,  // see the note on Squat
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 100, target: 70 },
    formCues: ['Wide stance', 'Toes pointed out 45°', 'Inner thigh emphasis'],
  },
  {
    id: 'lunge',
    name: 'Lunge',
    keywords: ['lunge', 'forward lunge', 'walking lunge'],
    mode: 'reps',
    trackable: true,
    category: 'Legs',
    color: '#22c55e',
    // 2026-10-06: knee angle replaced with the working leg's hip-vs-knee height,
    // for the same perspective reason as the squat. The min-of-both-sides rule
    // still gives the Round 20 property that either leg's lunge dips the metric,
    // so alternating lunges count 1 rep per leg.
    // 2026-10-14: hip drop (see makeHipDropMetric). JT's front-camera lunges
    // counted NOTHING: the front thigh points at the lens, and in his frames
    // the feet were out of shot, so neither the knee gap nor anything anchored
    // to the ankles could see the rep. The hips dropping is visible either way.
    // The 130ms descent gate doc 15 fixed for Squat was also still live; 80 now.
    // A lunge steps toward/away from the phone: size legitimately changes ~15%.
    makeMetric: () => makeHipDropMetric({ sizeTol: 0.30 }),
    fixedTop: 100,          // the metric reads 100 standing by construction
    getAngle: () => null,
    relativeDepth: { arm: 0.84, rep: 0.70, partial: 0.80 },  // was 0.50; follows Squat (0.70 since 2026-10-22 test clips)
    upThreshold: 90,   // fallback only
    downThreshold: -60,  // floor
    partialThreshold: 86,
    direction: 'down_then_up',
    minRepIntervalMs: 600,
    minRepDurationMs: 80,
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 100, target: 70 },
    formCues: ['Front knee behind toes', 'Back knee near floor', 'Left = 1 rep, right = 1 rep', 'Upright torso'],
  },
  {
    id: 'reverse_lunge',
    name: 'Reverse Lunge',
    keywords: ['reverse lunge', 'step back lunge'],
    mode: 'reps',
    trackable: true,
    category: 'Legs',
    color: '#22c55e',
    // Depth metric — see the Lunge note above.
    // 2026-10-14: hip drop (see makeHipDropMetric). JT's front-camera lunges
    // counted NOTHING: the front thigh points at the lens, and in his frames
    // the feet were out of shot, so neither the knee gap nor anything anchored
    // to the ankles could see the rep. The hips dropping is visible either way.
    // The 130ms descent gate doc 15 fixed for Squat was also still live; 80 now.
    // A lunge steps toward/away from the phone: size legitimately changes ~15%.
    makeMetric: () => makeHipDropMetric({ sizeTol: 0.30 }),
    fixedTop: 100,          // the metric reads 100 standing by construction
    getAngle: () => null,
    relativeDepth: { arm: 0.84, rep: 0.70, partial: 0.80 },  // was 0.50; follows Squat (0.70 since 2026-10-22 test clips)
    upThreshold: 90,
    downThreshold: -60,
    partialThreshold: 86,
    direction: 'down_then_up',
    minRepIntervalMs: 600,
    minRepDurationMs: 80,
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 100, target: 70 },
    formCues: ['Step backward', 'Control the descent', 'Left = 1 rep, right = 1 rep', 'Push through front heel'],
  },
  {
    id: 'bulgarian_split_squat',
    name: 'Bulgarian Split Squat',
    keywords: ['bulgarian', 'split squat', 'rear foot elevated'],
    mode: 'reps',
    trackable: true,
    category: 'Legs',
    color: '#15803d',
    // Depth metric — see the Lunge note. The elevated rear foot keeps that
    // thigh's gap wide, so the minimum picks the front leg as intended.
    // 2026-10-14: hip drop (see makeHipDropMetric). JT's front-camera lunges
    // counted NOTHING: the front thigh points at the lens, and in his frames
    // the feet were out of shot, so neither the knee gap nor anything anchored
    // to the ankles could see the rep. The hips dropping is visible either way.
    // The 130ms descent gate doc 15 fixed for Squat was also still live; 80 now.
    makeMetric: makeHipDropMetric,
    fixedTop: 100,          // the metric reads 100 standing by construction
    getAngle: () => null,
    relativeDepth: { arm: 0.84, rep: 0.72, partial: 0.80 },  // was 0.55; follows Squat (2026-10-22 test clips)
    upThreshold: 90,
    downThreshold: -60,
    partialThreshold: 86,
    direction: 'down_then_up',
    minRepIntervalMs: 700,
    minRepDurationMs: 80,
    primaryJoint: 'Depth',
    unit: '',
    depthMeter: { top: 100, target: 55 },
    formCues: ['Rear foot elevated on bench', 'Torso upright', 'Deep range of motion'],
  },
  {
    id: 'step_up',
    name: 'Step Up',
    keywords: ['step up', 'box step'],
    mode: 'reps',
    trackable: true,
    category: 'Legs',
    color: '#22c55e',
    // Deliberately still on knee angle (2026-10-06). The lunge family moved to
    // singleLegDepthMetric because the front thigh rotates to horizontal, which
    // makes the hip-knee gap close predictably. A step-up doesn't do that — the
    // working thigh is already flexed at the BOTTOM with the foot on the box, so
    // the depth signal has a different shape and would need its own thresholds.
    // Not changing it blind; it hasn't been reported as wrong.
    getAngle: (lm) => workingKneeAngle(lm),
    upThreshold: 155,
    downThreshold: 100,
    direction: 'down_then_up',
    minRepIntervalMs: 700,
    primaryJoint: 'Knee',
    formCues: ['Step onto elevation', 'Drive through heel', 'Full hip extension at top'],
  },
  {
    id: 'glute_bridge',
    name: 'Glute Bridge',
    keywords: ['glute bridge', 'hip thrust', 'bridge'],
    mode: 'reps',
    trackable: false,
    category: 'Legs',
    color: '#22c55e',
    getAngle: (lm) => {
      // Hip angle: shoulder → hip → knee
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 160,
    downThreshold: 100,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Squeeze glutes at top', 'Feet flat', 'Full hip extension'],
  },
  {
    id: 'donkey_kick',
    name: 'Donkey Kick',
    keywords: ['donkey kick'],
    mode: 'reps',
    trackable: false,
    category: 'Legs',
    color: '#22c55e',
    getAngle: (lm) => {
      // Hip extension: shoulder → hip → knee
      return getAngle(lm[11], lm[23], lm[25]);
    },
    upThreshold: 160,
    downThreshold: 90,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Keep knee at 90°', 'Kick heel toward ceiling', 'Squeeze glute at top'],
  },
  {
    id: 'calf_raise',
    name: 'Calf Raise',
    keywords: ['calf raise', 'calf raises'],
    mode: 'reps',
    trackable: false,
    category: 'Legs',
    color: '#4ade80',
    getAngle: (lm) => {
      const L = getAngle(lm[25], lm[27], lm[31]);
      const R = getAngle(lm[26], lm[28], lm[32]);
      return (L + R) / 2;
    },
    upThreshold: 130,
    downThreshold: 90,
    direction: 'up_then_down',
    primaryJoint: 'Ankle',
    formCues: ['Full range at top', 'Controlled descent', 'Hold at peak contraction'],
  },
  {
    id: 'wall_sit',
    name: 'Wall Sit',
    keywords: ['wall sit'],
    mode: 'time',
    trackable: false,
    category: 'Legs',
    color: '#22c55e',
    getAngle: (lm) => {
      const L = getAngle(lm[23], lm[25], lm[27]);
      const R = getAngle(lm[24], lm[26], lm[28]);
      return (L + R) / 2;
    },
    upThreshold: 110,
    downThreshold: 70,
    primaryJoint: 'Knee',
    formCues: ['Knees at 90°', 'Back flat on wall', 'Thighs parallel to floor'],
  },
  {
    id: 'pistol_squat',
    name: 'Pistol Squat',
    keywords: ['pistol squat', 'single leg squat'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Legs',
    color: '#16a34a',
    // Finding 2 (2026-08-20): workingKneeAngle() picks the more-VISIBLE leg,
    // which is right for Bulgarian Split Squat (rear leg occluded behind on a
    // bench) but wrong here — in a pistol squat BOTH legs are fully visible
    // (one straight forward, one bent under), so visibility scores are nearly
    // tied and the tie-break defaulted to the left/extended leg (confirmed by
    // field data: near-constant 180/173/174° = the straight leg, not the
    // working one). Use min(left, right) instead — the extended leg stays
    // ~155-180° throughout, so the smaller angle always isolates the bent,
    // weight-bearing leg regardless of which physical leg is forward.
    getAngle: (lm) => Math.min(getAngle(lm[23], lm[25], lm[27]), getAngle(lm[24], lm[26], lm[28])),
    upThreshold: 155,
    downThreshold: 90,
    direction: 'down_then_up',
    minRepIntervalMs: 900,
    primaryJoint: 'Working Knee',
    formCues: ['One leg extended forward', 'Full depth squat', 'Control the descent'],
  },

  // ──────────────────────────────────────────────────────────────
  // CORE
  // ──────────────────────────────────────────────────────────────
  {
    id: 'situp',
    name: 'Sit-Up',
    keywords: ['sit up', 'sit-up', 'situp'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Core',
    color: '#eab308',
    makeMetric: makeTorsoRiseMetric,
    getAngle: (lm) => null,       // replaced by the metric
    fixedTop: 100,
    // Counts at rise ≥ 0.75 (~70°+), re-arms at ≤ 0.15; 0.40–0.75 is a partial.
    relativeDepth: { arm: 0.85, rep: 0.25, partial: 0.60 },
    upThreshold: 85,
    downThreshold: 25,
    partialThreshold: 60,
    direction: 'down_then_up',
    minRepIntervalMs: 900,
    primaryJoint: 'Torso',
    unit: '',
    formCues: ['Phone on the floor at your side, a few feet away', 'Whole body in frame · lie still a second first', 'Sit all the way up, then back down'],
  },
  {
    id: 'crunch',
    name: 'Crunch',
    keywords: ['crunch'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Core',
    color: '#ca8a04',
    makeMetric: makeTorsoRiseMetric,
    getAngle: (lm) => null,
    fixedTop: 100,
    // Counts at rise ≥ 0.25 (~15°), re-arms near flat.
    relativeDepth: { arm: 0.92, rep: 0.75, partial: 0.88 },
    upThreshold: 92,
    downThreshold: 75,
    partialThreshold: 88,
    direction: 'down_then_up',
    minRepIntervalMs: 600,
    primaryJoint: 'Torso',
    unit: '',
    formCues: ['Phone on the floor at your side, a few feet away', 'Lie still a second first', 'Shoulder blades off the floor'],
  },
  {
    id: 'leg_raise',
    name: 'Leg Raise',
    keywords: ['leg raise', 'leg lift', 'hanging leg raise'],
    mode: 'reps',
    trackable: true,
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 75,      // legs raised (hip angle small)
    downThreshold: 155,   // legs fully lowered (hip angle large) — rep counted here
    direction: 'up_then_down',
    minRepIntervalMs: 1000,
    primaryJoint: 'Hip',
    formCues: ['Press lower back down', 'Keep legs straight', 'Rep counts when legs return to floor'],
  },
  // ── Bar-hanging abs (2026-11-15) ────────────────────────────────────────
  // JT field test: hanging knees-to-chest on a bar "was tracking my reps
  // perfectly" (it was falling through to Leg Raise via 'hanging leg raise').
  // Same signal — shoulder→hip→knee angle — so these reuse it with thresholds
  // for each range of motion. Hanging is upright, so MediaPipe stays reliable
  // (unlike the inverted Decline Push-Up). Side view, whole body in frame.
  {
    id: 'hanging_knee_raise',
    name: 'Hanging Knees to Chest',
    keywords: ['hanging knees to chest', 'hanging knee raise', 'hanging knee raises', 'hanging knee tuck', 'bar knee raise'],
    mode: 'reps',
    trackable: true,
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 95,      // knees pulled up past hip height
    downThreshold: 150,   // back to a dead hang — rep counted here
    direction: 'up_then_down',
    minRepIntervalMs: 900,
    primaryJoint: 'Hip',
    formCues: ['Side view · whole body in frame', 'Knees to chest, no swinging', 'Rep counts back at a full hang'],
  },
  {
    id: 'toes_to_bar',
    name: 'Toes to Bar',
    keywords: ['toes to bar', 'toes-to-bar', 't2b'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Core',
    color: '#ca8a04',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 60,      // legs pike all the way up
    downThreshold: 150,   // back to a dead hang
    direction: 'up_then_down',
    minRepIntervalMs: 1000,
    primaryJoint: 'Hip',
    formCues: ['Side view · step back so bar + feet are in frame', 'Lats tight, pike toes to the bar', 'Rep counts back at a full hang'],
  },
  {
    id: 'lying_knee_tuck',
    name: 'Lying Knees to Chest',
    keywords: ['lying knees to chest', 'knee tuck', 'knee tucks', 'lying knee raise', 'reverse crunch'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 80,      // knees tucked to chest
    downThreshold: 140,   // legs extended back out
    direction: 'up_then_down',
    minRepIntervalMs: 800,
    primaryJoint: 'Hip',
    formCues: ['Side view · phone on the floor beside you', 'Lower back pressed down', 'Extend legs out, then tuck knees in'],
  },
  {
    id: 'plank',
    name: 'Plank',
    keywords: ['plank'],
    mode: 'time',
    trackable: false,
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[27]);
      const R = getAngle(lm[12], lm[24], lm[28]);
      return (L + R) / 2;
    },
    primaryJoint: 'Body Alignment',
    formCues: ['Straight line head to heels', 'Squeeze core + glutes', "Don't sag hips"],
  },
  {
    id: 'side_plank',
    name: 'Side Plank',
    keywords: ['side plank'],
    mode: 'time',
    trackable: false,
    category: 'Core',
    color: '#d97706',
    getAngle: (lm) => getAngle(lm[11], lm[23], lm[27]),
    primaryJoint: 'Body Alignment',
    formCues: ['Stack feet', 'Hips elevated', 'Straight line head to feet'],
  },
  {
    id: 'bicycle_crunch',
    name: 'Bicycle Crunch',
    keywords: ['bicycle crunch', 'bicycle'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => getAngle(lm[23], lm[25], lm[27]),
    upThreshold: 70,
    downThreshold: 140,
    direction: 'down_then_up',
    primaryJoint: 'Knee',
    formCues: ['Opposite elbow to knee', 'Fully extend other leg', 'Control the rotation'],
  },
  {
    id: 'mountain_climber',
    name: 'Mountain Climber',
    keywords: ['mountain climber', 'mountain climbers'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Core',
    color: '#ca8a04',
    // ── Why the old angle-based approach failed ──────────────────────────────
    // Mountain climbers are done in a horizontal plank position. MediaPipe is
    // trained mostly on upright humans, so shoulder→hip→knee angles become
    // unreliable when the body is nearly horizontal to the camera.
    //
    // New approach: track how HIGH each knee is relative to its own hip.
    // In MediaPipe, Y=0 is the TOP of the frame and Y=1 is the BOTTOM.
    // • Knee at rest (extended back):  kneeY > hipY  → hip.y - knee.y is NEGATIVE
    // • Knee driven toward chest:      kneeY < hipY  → hip.y - knee.y is POSITIVE
    // We take the MAX of left/right so either leg driving counts.
    // ────────────────────────────────────────────────────────────────────────
    getAngle: (lm) => {
      const L = ((lm[23]?.y ?? 0) - (lm[25]?.y ?? 0)) * 300; // left hip.y − left knee.y
      const R = ((lm[24]?.y ?? 0) - (lm[26]?.y ?? 0)) * 300; // right hip.y − right knee.y
      return Math.max(L, R); // whichever knee is more driven up
    },
    // up_then_down logic:
    //   stage='up'  when metric ≤ -18  → both knees extended, nobody driven yet
    //   rep counted when metric ≥  10  → a knee has risen clearly above hip level
    upThreshold: -12,    // more forgiving rest (both knees extended)
    downThreshold: 8,    // slightly lower trigger for knee drive
    direction: 'up_then_down',
    minRepIntervalMs: 300,
    primaryJoint: 'Knee Drive',
    formCues: [
      'Drive each knee toward your chest alternately',
      'Keep hips level — no bouncing',
      'Front-facing camera works best for this exercise',
      'Fast pace is fine — each knee drive counts as one rep',
    ],
  },
  {
    id: 'flutter_kick',
    name: 'Flutter Kick',
    keywords: ['flutter kick', 'flutter kicks'],
    mode: 'reps',
    trackable: false,
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => getAngle(lm[23], lm[25], lm[27]),
    upThreshold: 155,
    downThreshold: 130,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Small rapid alternating kicks', 'Lower back pressed down', 'Core engaged'],
  },
  {
    id: 'dead_bug',
    name: 'Dead Bug',
    keywords: ['dead bug'],
    mode: 'reps',
    trackable: false,
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 75,
    downThreshold: 160,
    direction: 'up_then_down',
    primaryJoint: 'Hip',
    formCues: ['Lower back flat on floor', 'Opposite arm + leg extend', 'Slow and controlled'],
  },
  // Superman / back extension (2026-12-14). JT: "Superman was coming up as
  // push-ups." It had no entry, so matchExercise() fell back to Push-Up and the
  // camera counted push-ups. No verified tracker for it: tap to count.
  {
    id: 'superman',
    name: 'Superman',
    keywords: ['superman', 'supermans', 'back extension', 'prone extension'],
    mode: 'reps',
    trackable: false,
    category: 'Core',
    color: '#eab308',
    primaryJoint: 'Hip',
    formCues: ['Lie face down', 'Lift arms and legs together', 'Hold briefly, squeeze glutes'],
  },
  // Contains "push-up", so it used to match the Push-Up tracker. Not a push-up.
  {
    id: 'plank_to_pushup',
    name: 'Plank to Push-Up',
    keywords: ['plank to push', 'plank up-down', 'plank up down', 'up-down plank'],
    mode: 'reps',
    trackable: false,
    category: 'Core',
    color: '#eab308',
    primaryJoint: 'Shoulder',
    formCues: ['One arm at a time', 'Hips level', 'No torso rotation'],
  },
  {
    id: 'hollow_body_hold',
    name: 'Hollow Body Hold',
    keywords: ['hollow body', 'hollow hold'],
    mode: 'time',
    trackable: false,
    category: 'Core',
    color: '#ca8a04',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    primaryJoint: 'Hip',
    formCues: ['Lower back pressed to floor', 'Arms overhead', 'Feet elevated 6 inches'],
  },
  {
    id: 'v_up',
    name: 'V-Up',
    keywords: ['v up', 'v-up', 'jackknife'],
    mode: 'reps',
    trackable: false,
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 60,
    downThreshold: 150,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Lift arms and legs simultaneously', 'Touch feet at top', 'Lower with control'],
  },
  {
    id: 'russian_twist',
    name: 'Russian Twist',
    keywords: ['russian twist'],
    mode: 'reps',
    trackable: false,
    category: 'Core',
    color: '#eab308',
    getAngle: (lm) => getAngle(lm[11], lm[23], lm[25]),
    upThreshold: 55,
    downThreshold: 95,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Lean back 45°', 'Rotate side to side', 'Feet off floor for difficulty'],
  },

  // ──────────────────────────────────────────────────────────────
  // FULL BODY / CARDIO
  // ──────────────────────────────────────────────────────────────
  {
    id: 'burpee',
    name: 'Burpee',
    keywords: ['burpee', 'burpees'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Full Body',
    color: '#06b6d4',
    // 2026-12-14 (doc 56, rebuilt): body height as % of standing, see
    // makeBodyHeightMetric. Arm at the floor (≤ 35), count back up (≥ 80).
    // The jump can't double count: you must reach the floor again to re-arm.
    makeMetric: makeBodyHeightMetric,
    getAngle: (lm) => null,
    upThreshold: 35,
    downThreshold: 80,
    direction: 'up_then_down',
    minRepIntervalMs: 1000,
    primaryJoint: 'Body Height',
    unit: '%',
    formCues: [
      'Side view · phone on the floor or a chair 6–8 ft away',
      'Head to feet in frame the whole time',
      'Full rep = down to the floor → back up tall',
    ],
  },
  {
    id: 'jumping_jack',
    name: 'Jumping Jack',
    keywords: ['jumping jack', 'jumping jacks', 'star jump'],
    mode: 'reps',
    trackable: true,
    category: 'Full Body',
    color: '#0ea5e9',
    // Arm angle at shoulder: elbow → shoulder → hip
    //   • Arms at sides (closed): ~20–40°
    //   • Arms overhead (open):   ~150–170°
    // Use the better-visible arm so a partially-cropped frame still counts.
    // down_then_up: open arms first (stage='up' at 130°+) then close → rep counted.
    getAngle: (lm) => {
      const lVis = (lm[13]?.visibility ?? 0) + (lm[11]?.visibility ?? 0) + (lm[23]?.visibility ?? 0);
      const rVis = (lm[14]?.visibility ?? 0) + (lm[12]?.visibility ?? 0) + (lm[24]?.visibility ?? 0);
      const L = getAngle(lm[13], lm[11], lm[23]);
      const R = getAngle(lm[14], lm[12], lm[24]);
      if (lVis < 1.2) return R;
      if (rVis < 1.2) return L;
      return (L + R) / 2;
    },
    upThreshold: 120,   // Round 20: widened — fast jacks at reduced frame rates missed the extremes
    downThreshold: 55,
    direction: 'down_then_up',
    minRepIntervalMs: 250,
    primaryJoint: 'Shoulder',
    formCues: [
      'Front-facing camera is ideal for jumping jacks',
      'Raise arms until hands meet overhead for best detection',
      'Keep rhythm — each open+close = one rep',
      'Land with feet shoulder-width apart on the open',
    ],
  },
  {
    id: 'high_knee',
    name: 'High Knee',
    keywords: ['high knee', 'high knees'],
    mode: 'reps',
    trackable: true,
    category: 'Full Body',
    color: '#06b6d4',
    // Track BOTH knees — take the minimum (most-raised knee, smallest angle)
    // Standing: both angles ~160–170° → min ~160°
    // Left knee raised to 80°: L=80, R=160 → min=80 → count
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return Math.min(L, R);
    },
    upThreshold: 150,    // both knees down/extended (standing still)
    downThreshold: 90,   // one knee clearly driven to hip height
    direction: 'down_then_up',
    minRepIntervalMs: 400,
    primaryJoint: 'Hip',
    formCues: ['Drive knees to hip height', 'Pump arms', 'Stay on balls of feet', 'Front camera works best'],
  },
  {
    id: 'butt_kicker',
    name: 'Butt Kicker',
    keywords: ['butt kicker', 'butt kickers', 'heel kick'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Full Body',
    color: '#06b6d4',
    // Track BOTH knees — whichever heel is closest to glute (smallest angle)
    getAngle: (lm) => {
      const L = getAngle(lm[23], lm[25], lm[27]);
      const R = getAngle(lm[24], lm[26], lm[28]);
      return Math.min(L, R);
    },
    upThreshold: 70,     // heel near glute (knee bent sharply = small angle)
    downThreshold: 145,  // leg extended back down
    direction: 'up_then_down',
    minRepIntervalMs: 350,
    primaryJoint: 'Knee',
    formCues: ['Kick heels to glutes', 'Keep knees down', 'Light on feet', 'Side view works best'],
  },
  {
    id: 'inchworm',
    name: 'Inchworm',
    keywords: ['inchworm'],
    mode: 'reps',
    trackable: false,
    category: 'Full Body',
    color: '#0284c7',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 60,
    downThreshold: 145,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Walk hands out to plank', 'Keep legs as straight as possible', 'Walk feet back to hands'],
  },
  {
    id: 'bear_crawl',
    name: 'Bear Crawl',
    keywords: ['bear crawl'],
    // A bear crawl is a distance, not a count. Counting "reps" of it was always
    // a fudge — there is no rep, there is a lane and you cross it. Measured by
    // apparent body size shrinking as you crawl away from the phone; see
    // DistanceTracker above, including the honest range limit.
    mode: 'distance',
    trackable: 'experimental',
    category: 'Full Body',
    color: '#06b6d4',
    targetFeet: 20,        // the prescribed lane; overridable per workout later
    calibrateFeet: 6,      // where the person stands for the reference capture
    unit: 'ft',
    // Not used in distance mode — kept so anything that reads these fields
    // generically doesn't trip over undefined.
    getAngle: (lm) => bodyWidthMetric(lm),
    upThreshold: 0,
    downThreshold: 0,
    direction: 'down_then_up',
    primaryJoint: 'Distance',
    formCues: [
      'Phone upright on the floor, 6 ft BEHIND your start line, facing down the lane',
      'Get into the crawl on the line and hold still until "Go"',
      'Crawl straight away from the phone — across the frame does not measure',
      'Knees hover an inch off the floor, back flat',
      'Opposite hand and foot move together',
    ],
  },
  {
    id: 'box_jump',
    name: 'Box Jump',
    keywords: ['box jump'],
    mode: 'reps',
    trackable: false,
    category: 'Full Body',
    color: '#06b6d4',
    getAngle: (lm) => {
      const L = getAngle(lm[23], lm[25], lm[27]);
      const R = getAngle(lm[24], lm[26], lm[28]);
      return (L + R) / 2;
    },
    upThreshold: 160,
    downThreshold: 95,
    direction: 'down_then_up',
    primaryJoint: 'Knee',
    formCues: ['Load hips before jumping', 'Land softly with bent knees', 'Step down after each jump'],
  },

  // ──────────────────────────────────────────────────────────────
  // SHOULDER / UPPER BODY MOBILITY
  // ──────────────────────────────────────────────────────────────
  {
    id: 'shoulder_tap',
    name: 'Shoulder Tap',
    keywords: ['shoulder tap', 'shoulder taps'],
    mode: 'reps',
    trackable: false,
    category: 'Core',
    color: '#ec4899',
    getAngle: (lm) => {
      // Track wrist elevation relative to shoulder
      const wristY = lm[15]?.y ?? 0;
      const shdY = lm[11]?.y ?? 0;
      return Math.abs(wristY - shdY) * 250;
    },
    upThreshold: 30,
    downThreshold: 60,
    direction: 'up_then_down',
    primaryJoint: 'Wrist',
    formCues: ['Minimal hip rotation', 'Hold plank position', 'Controlled movement'],
  },
  {
    id: 'arm_circle',
    name: 'Arm Circle',
    keywords: ['arm circle', 'arm circles'],
    mode: 'reps',
    trackable: 'experimental',
    category: 'Mobility',
    color: '#ec4899',
    // ── Why the old elbow→shoulder→hip angle failed ──────────────────────────
    // The elbow→shoulder→hip angle only captures whether the arm is up or down.
    // For small wrist circles (forearm rotation) the angle barely moves at all.
    // Even for full shoulder circles the old thresholds (130/60) OVERLAPPED:
    // any angle between 60–130 satisfied both conditions every single frame →
    // hundreds of reps per second.
    //
    // New approach: track wrist POSITION relative to shoulder using simple Y-delta.
    // In MediaPipe Y=0 is the top of the frame, Y=1 is the bottom.
    // • Arm at rest/down: wrist is BELOW shoulder → shoulder.y − wrist.y is NEGATIVE
    // • Arm overhead:     wrist is ABOVE shoulder → shoulder.y − wrist.y is POSITIVE
    // We use whichever arm is more visible so one-arm circles also count.
    // ────────────────────────────────────────────────────────────────────────
    getAngle: (lm) => {
      const lVis = (lm[11]?.visibility ?? 0) + (lm[15]?.visibility ?? 0);
      const rVis = (lm[12]?.visibility ?? 0) + (lm[16]?.visibility ?? 0);
      const L = ((lm[11]?.y ?? 0) - (lm[15]?.y ?? 0)) * 200; // left:  shoulder.y − wrist.y
      const R = ((lm[12]?.y ?? 0) - (lm[16]?.y ?? 0)) * 200; // right: shoulder.y − wrist.y
      return lVis >= rVis ? L : R;
    },
    // up_then_down logic:
    //   stage='up'  when metric ≤ -15  → wrist well BELOW shoulder (arm at side/bottom)
    //   rep counted when metric ≥  18  → wrist clearly ABOVE shoulder (arm overhead = top of circle)
    // One rep counted per complete revolution through the top position.
    upThreshold: -15,
    downThreshold: 18,
    direction: 'up_then_down',
    minRepIntervalMs: 600,
    primaryJoint: 'Wrist vs Shoulder',
    formCues: [
      'Make large circles — raise arm fully overhead each revolution',
      'Front-facing camera works great for arm circles',
      'Wrist must pass ABOVE shoulder level to count a rep',
      'Do both directions — backward circles use the same count',
    ],
  },
  {
    id: 'pike_hold',
    name: 'L-Sit / Pike Hold',
    keywords: ['pike hold', 'l-sit', 'l sit', 'pike'],
    mode: 'time',
    trackable: false,
    category: 'Core',
    color: '#ec4899',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    primaryJoint: 'Hip',
    formCues: ['Legs parallel to ground', 'Arms fully straight', 'Compress hip flexors'],
  },

  // ──────────────────────────────────────────────────────────────
  // STRETCHES / WARMUP
  // ──────────────────────────────────────────────────────────────
  {
    id: 'hip_circle',
    name: 'Hip Circle',
    keywords: ['hip circle', 'hip circles', 'hip rotation'],
    mode: 'reps',
    trackable: false,
    category: 'Mobility',
    color: '#a855f7',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 130,
    downThreshold: 80,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Full circular motion', 'Keep feet planted', 'Rotate both directions'],
  },
  {
    id: 'cat_cow',
    name: 'Cat-Cow',
    keywords: ['cat cow', 'cat-cow'],
    mode: 'reps',
    trackable: false,
    category: 'Mobility',
    color: '#a855f7',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[27]);
      const R = getAngle(lm[12], lm[24], lm[28]);
      return (L + R) / 2;
    },
    upThreshold: 175,
    downThreshold: 155,
    direction: 'down_then_up',
    primaryJoint: 'Spine',
    formCues: ['Exhale arch (cat)', 'Inhale sag (cow)', 'Slow controlled movements'],
  },
  {
    id: 'quad_stretch',
    name: 'Quad Stretch',
    keywords: ['quad stretch', 'quadricep stretch'],
    mode: 'time',
    trackable: false,
    category: 'Mobility',
    color: '#a855f7',
    getAngle: (lm) => {
      const L = getAngle(lm[23], lm[25], lm[27]);
      const R = getAngle(lm[24], lm[26], lm[28]);
      return Math.min(L, R);
    },
    primaryJoint: 'Knee',
    formCues: ['Pull foot to glute', 'Keep knees together', 'Stand tall'],
  },
  {
    id: 'toe_touch',
    name: 'Toe Touch',
    keywords: ['toe touch', 'standing toe touch'],
    mode: 'reps',
    trackable: false,
    category: 'Mobility',
    color: '#a855f7',
    getAngle: (lm) => {
      const L = getAngle(lm[11], lm[23], lm[25]);
      const R = getAngle(lm[12], lm[24], lm[26]);
      return (L + R) / 2;
    },
    upThreshold: 160,
    downThreshold: 60,
    direction: 'down_then_up',
    primaryJoint: 'Hip',
    formCues: ['Straight legs', 'Reach for toes', 'Slow stretch'],
  },
];

// ── Lookup Helpers ────────────────────────────────────────────────────────────

/**
 * Match an exercise name string to the library config.
 * Falls back to Push-Up if no match found.
 */
export function matchExercise(exerciseName) {
  if (!exerciseName) return EXERCISE_LIBRARY[0];
  const lower = exerciseName.toLowerCase().trim();

  // Keyword match — pick the LONGEST matching keyword across the whole library
  // so more specific names (e.g. "jump squat") win over shorter substrings
  // that happen to be contained within them (e.g. "squat").
  let best = null;
  let bestLen = 0;
  for (const ex of EXERCISE_LIBRARY) {
    for (const kw of ex.keywords) {
      if (lower.includes(kw) && kw.length > bestLen) {
        best = ex;
        bestLen = kw.length;
      }
    }
  }
  // Stretches, poses and holds are never camera-counted, even when the name
  // contains a tracked move ("Hip Flexor Lunge Stretch" used to run the Lunge
  // tracker, "Overhead Tricep Stretch" the tricep tracker).
  if (/stretch|\bpose\b|\bhang\b|handstand hold|twist(?!.*russian)/.test(lower) && !/russian twist/.test(lower)) {
    return manualFallback(exerciseName);
  }
  if (best) return best;

  // Partial id match
  for (const ex of EXERCISE_LIBRARY) {
    if (lower.includes(ex.id.replace(/_/g, ' '))) return ex;
  }

  // 2026-12-14: an unknown name used to return Push-Up here, so Superman, Fire
  // Hydrant, Jump Rope, every stretch, etc. showed AI REP TRACKING and counted
  // push-ups. Unknown moves now get tap-to-count (manual) instead.
  return manualFallback(exerciseName);
}

const _manualFallbacks = new Map();
/** Tap-to-count config for a move the camera has no tracker for. Cached per name. */
function manualFallback(exerciseName) {
  const key = String(exerciseName).trim();
  if (!_manualFallbacks.has(key)) {
    _manualFallbacks.set(key, {
      id: 'manual',
      name: key,
      keywords: [],
      mode: 'reps',
      trackable: false,
      category: 'Other',
      color: '#00e5ff',
      primaryJoint: '',
      formCues: [],
      isFallback: true,
    });
  }
  return _manualFallbacks.get(key);
}

/** True when the camera has a real tracker for this name (not a manual fallback). */
export function isCameraTrackable(exerciseName) {
  if (!exerciseName) return false;
  const cfg = matchExercise(exerciseName);
  return !!cfg && cfg.trackable !== false;
}

/** Get all exercises grouped by category */
export function getExercisesByCategory() {
  const groups = {};
  for (const ex of EXERCISE_LIBRARY) {
    if (!groups[ex.category]) groups[ex.category] = [];
    groups[ex.category].push(ex);
  }
  return groups;
}

// ── Rep Counter ───────────────────────────────────────────────────────────────

/**
 * Stateful rep counter for a single exercise.
 *
 * direction: 'down_then_up'
 *   - stage resets to 'up'  when angle >= upThreshold
 *   - rep counted           when angle <= downThreshold AND stage was 'up'
 *
 * direction: 'up_then_down'
 *   - stage resets to 'up'  when angle <= upThreshold
 *   - rep counted           when angle >= downThreshold AND stage was 'up'
 */
export class RepCounter {
  constructor(exerciseConfig) {
    this.config = exerciseConfig;
    this.stage = null;   // 'up' | 'down' | null
    this.count = 0;
    this.lastRepTime = 0; // timestamp of last counted rep (ms) — prevents double-counting
    this.lastValidAngle = null; // Round 29: last real measurement (HUD + dropout logic)
    this.lastValidTime = 0;     // Round 29: when we last had a real measurement
    // Partial-rep tracking (2026-09-30). A shallow squat used to be invisible:
    // it didn't count and nothing said why, which reads as the tracker being
    // broken. Now the attempt is measured and reported separately.
    this.partials = 0;
    this.deepest = null;        // best (lowest) reading of the attempt in progress
    this.leftTopAt = 0;         // when the current descent began
    // Relative-depth state (squats). See the note on relativeDepth below.
    this.topEst = null;         // this person's standing reading, as this camera sees it
    this.topBuf = [];           // recent samples taken while standing at the top
    this.atDepthFrames = 0;     // consecutive frames at or below the depth line
    this.reachedDepthAt = 0;    // when depth was first reached this descent
    // Frames this descent spent STRICTLY BETWEEN the arm line and the depth
    // line. See the descent-continuity note in update() — this is what replaced
    // the wall-clock descent gate that was eating honest brisk reps.
    this.transitFrames = 0;
    this.lastTopAt = 0;         // last frame at the very top (>= 95% of it)
    this.descentFrames = 0;     // frames seen between the very top and the depth line, this descent
    // Stateful metrics (hip drop learns where you stand) get one instance per
    // counter, so two exercises never share a standing reference.
    this.metric = typeof exerciseConfig.makeMetric === "function" ? exerciseConfig.makeMetric(this) : null;
    this._baseGetAngle = exerciseConfig.getAngle;
    // ── Depth requirement (2026-10-14) ──────────────────────────────────────
    // JT: "these movements need ... a deviation for the amount of going down
    // ... an offset for people with a disability trying to get back into
    // shape." Two controls, both only on exercises that use relativeDepth:
    //   assist    - fraction of the standard descent required (1 = standard,
    //               0.5 = half as far). Scales the distance below standing,
    //               so it means the same thing on every exercise.
    //   customRep - "count at MY depth": a rep line learned from this person's
    //               own attempts (see suggestCustomRep). Overrides assist.
    // Neither touches exercises scored against a published standard - the
    // caller decides that (RepTracker's strictDepth).
    this.assist = 1;
    this.customRep = null;
    this.partialFracs = [];     // depth of each shallow attempt, as a fraction of standing
  }

  /** Effective relative-depth fractions after assist / custom range. */
  effectiveFractions() {
    const rel = this.config.relativeDepth;
    if (!rel) return null;
    const arm = rel.arm ?? 0.80;
    let rep = rel.rep ?? 0.40;
    if (typeof this.customRep === "number") rep = this.customRep;
    else rep = 1 - (1 - rep) * Math.min(1, Math.max(0.2, this.assist || 1));
    rep = Math.min(rep, arm - 0.05);          // there must always be a real descent
    let partial = rel.partial ?? 0.72;
    if (!(partial > rep + 0.02)) partial = (rep + arm) / 2;
    partial = Math.min(partial, arm - 0.02);
    return { arm, rep, partial };
  }

  /** A rep line that would have counted this person's recent shallow attempts:
   *  the median depth they actually reached, plus a little margin so the same
   *  depth counts next time. Null until there are two attempts to learn from. */
  suggestCustomRep() {
    const f = this.partialFracs.slice(-3);
    if (f.length < 2) return null;
    const rel = this.config.relativeDepth;
    if (!rel) return null;
    const arm = rel.arm ?? 0.80;
    return Math.min(median(f) + 0.04, arm - 0.05);
  }

  /**
   * Standing-reference tracking for relative depth.
   *
   * WHY THIS EXISTS — the 2026-10-01 field failure. The squat used an absolute
   * depth threshold of 3, meaning "hip within 3% of torso length of the knee".
   * Reported result: honest squats well past parallel were not counted at all.
   *
   * The reason is perspective, and it is not fixable with a different number.
   * The metric reads the vertical hip-to-knee gap in the IMAGE. With the phone
   * at hip height to your side, the knees travel forward toward the lens as you
   * descend, and because they sit below the optical axis, moving closer pushes
   * them further down the frame. The knee therefore appears lower than it is,
   * which inflates the measured gap by a roughly constant amount for a given
   * camera placement. Call that bias b. The gap reads L·cos(theta) + b, where L
   * is thigh length and theta the thigh angle from vertical. Demanding a reading
   * of ~0 demands cos(theta) = -b/L, i.e. a squat well BELOW parallel — more the
   * bigger b is. Exactly the reported symptom. Every camera position gives a
   * different b, so one absolute number cannot serve them all.
   *
   * What works is measuring each person's own standing reading and asking the
   * gap to CLOSE by a fraction of it. The standing reading is L + b, so the
   * closure fraction at parallel is L/(L+b): 100% with no bias, ~71% at b=0.4L,
   * ~63% at b=0.6L. A 60% closure line therefore means a deep squat on a
   * well-placed camera and roughly parallel on a badly-biased one, and it never
   * demands the impossible.
   *
   * Seeding is reliable because ARTP runs a 3-2-1 countdown into the working
   * phase: the first frames of a set are someone standing still.
   */
  _trackTop(d) {
    const BUF = 15;
    if (this.topEst === null) {
      // Seeding — the set has just started and they're standing.
      this.topBuf.push(d);
      if (this.topBuf.length >= BUF) {
        this.topEst = median(this.topBuf);
        this.topBuf = [];
      } else {
        // Provisional, so the very first rep still has something to work with.
        this.topEst = median(this.topBuf);
      }
      return;
    }
    // Refine whenever they're back near the top. Median of the dwell samples is
    // the standing value; a single bad frame can't move it.
    if (d >= this.topEst * 0.85) {
      this.topBuf.push(d);
      if (this.topBuf.length > BUF) this.topBuf.shift();
      if (this.topBuf.length >= 5) {
        const m = median(this.topBuf);
        this.topEst = this.topEst * 0.6 + m * 0.4;
      }
    } else if (d > this.topEst) {
      // A reading above the current estimate while NOT near the top shouldn't
      // happen; treat it as the estimate being too low and raise it gently.
      this.topEst = this.topEst * 0.9 + d * 0.1;
    }
  }

  /** Top from your RECENT HIGHS (2026-10-21, JT push-up video). The learned
   *  top settled while he was getting into position and sat at 51-55 while
   *  his real tops between reps were 57-66, so the line demanded more than he
   *  was doing. Now: the 90th percentile of the last topWindowMs of readings
   *  (a few reps' worth of tops), and it may fall no faster than 10%/s, so a
   *  long hold at the bottom can't drag it down to the bottom. */
  _trackTopWindow(d, now) {
    const W = this.config.topWindowMs;
    const buf = (this.topWin = this.topWin || []);
    // A reading far above the established top is a glitch, not a new top.
    if (this.topEst != null && this.topEst > 1 && d > this.topEst * 1.6) return;
    buf.push([now, d]);
    while (buf.length > 3 && now - buf[0][0] > W) buf.shift();
    const vals = buf.map((p) => p[1]).sort((a, b) => a - b);
    const p90 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.9))];
    const dt = this.topWinT ? Math.max(0, (now - this.topWinT) / 1000) : 0;
    this.topWinT = now;
    const floor = this.topEst == null ? -Infinity : this.topEst * Math.pow(0.9, dt);
    this.topEst = Math.max(p90, floor);
  }

  /**
   * Feed in current landmarks, get back { count, angle, stage, repCounted }
   */
  update(landmarks) {
    if (!landmarks || landmarks.length < 33) {
      return { count: this.count, angle: 0, stage: this.stage, repCounted: false, partials: this.partials, partialCounted: false, tracking: false };
    }

    // The stateful metric is used only while config.getAngle is still the
    // library's own - a caller (or a test harness) that supplies its own
    // getAngle gets exactly what it supplied.
    const ownMetric = this.metric && this.config.getAngle === this._baseGetAngle;
    const angle = ownMetric ? this.metric(landmarks) : this.config.getAngle(landmarks);
    const { direction } = this.config;

    // ── Round 29: "no reading" handling ──────────────────────────────────────
    // A getAngle() may return null/NaN when it cannot measure honestly (see
    // pushupDepthMetric). Never advance the state machine on a non-reading:
    // doing so is what produced phantom push-up reps. Hold count AND stage.
    if (angle === null || angle === undefined || Number.isNaN(angle)) {
      // A long dropout also invalidates the armed stage. Otherwise tracking
      // that returns mid-descent finds a stale 'up' from before the dropout
      // and fires a rep the user never completed from the top. After
      // STALE_STAGE_MS the next rep must re-establish 'up' from a real top.
      const STALE_STAGE_MS = 700;
      if (this.lastValidTime && performance.now() - this.lastValidTime > STALE_STAGE_MS) {
        this.stage = null;
      }
      return {
        count: this.count,
        angle: this.lastValidAngle ?? null, // don't flash a fake number on the HUD
        stage: this.stage,
        repCounted: false,
        partials: this.partials,
        partialCounted: false,
        tracking: false,                    // callers can show "can't see you"
      };
    }
    this.lastValidAngle = angle;
    this.lastValidTime = performance.now();
    // Minimum ms between reps: use per-exercise value or global default (350ms)
    const minInterval = this.config.minRepIntervalMs ?? 350;
    let repCounted = false;
    let partialCounted = false;

    const now = performance.now();

    // ── Relative depth ───────────────────────────────────────────────────────
    // When an exercise declares relativeDepth, the thresholds that matter are
    // fractions of this person's own standing reading rather than fixed numbers
    // (see _trackTop above for why fixed numbers cannot work here). The config's
    // absolute downThreshold stays live as a floor: anything that deep counts
    // whatever the estimate says, so a bad estimate can only ever be generous,
    // never blocking.
    const rel = this.config.relativeDepth;
    let upThreshold = this.config.upThreshold;
    let downThreshold = this.config.downThreshold;
    let partialThreshold = this.config.partialThreshold;
    if (rel) {
      // 2026-10-21: metrics that already read 100 at the top (hip drop) say so
      // with fixedTop. Learning a second top on top of the metric's own let one
      // bad first second pin it high for the whole set (seen at real-phone
      // noise: top 144, arm line 130, never re-armed, 2 of 8 squats).
      if (ownMetric && typeof this.config.fixedTop === "number") this.topEst = this.config.fixedTop;
      else if (ownMetric && this.config.topWindowMs) this._trackTopWindow(angle, now);
      else this._trackTop(angle);
      const top = this.topEst;
      if (top && top > 1) {
        const f = this.effectiveFractions();
        upThreshold = top * f.arm;
        downThreshold = Math.max(top * f.rep, this.config.downThreshold ?? -Infinity);
        partialThreshold = top * f.partial;
      }
    }

    // 2026-10-21: the descent clock starts when you LEAVE THE TOP, not when you
    // cross the arm line. With the squat lines recalibrated from JT's video
    // (arm 0.84, rep 0.62) the arm->rep window is narrow, and at 15 fps a brisk
    // squat put one frame in it: 67 ms, under the 80 ms teleport floor, so
    // every rep was rejected. A real teleport still jumps from the top to depth
    // in one frame and still fails.
    const topNow = this.topEst && this.topEst > 1 ? this.topEst * 0.95 : upThreshold;
    if (direction === 'down_then_up') {
      if (angle >= topNow) { this.lastTopAt = now; this.descentFrames = 0; }
      // 2026-10-21 (JT push-up video: 20 done, 4 counted). Proof that a descent
      // was OBSERVED used to need a frame strictly between the arm and depth
      // lines. Real push-ups at phone frame rates move ~15 points a frame and
      // that window is ~8 points wide, so honest reps skipped it and were
      // thrown out as teleports. Any frame between the very top and the depth
      // line now counts; a true teleport (top -> depth in one frame) has none.
      else if (angle > downThreshold) this.descentFrames++;
    }

    if (direction === 'down_then_up') {
      // partialThreshold / downThreshold / upThreshold are the EFFECTIVE values
      // computed above — relative to the standing reading when the exercise uses
      // relativeDepth, straight from the config otherwise.
      const { minRepDurationMs } = this.config;

      if (angle >= upThreshold) {
        // Back at the top, which closes out whatever just happened. If the
        // attempt dipped far enough to be a real try but never reached depth,
        // that's a partial — the shallow-squat case. `stage` is still 'up'
        // here precisely BECAUSE no rep was counted; a counted rep would have
        // moved it to 'down'.
        if (this.stage === 'up' && partialThreshold != null &&
            this.deepest !== null && this.deepest <= partialThreshold) {
          this.partials++;
          partialCounted = true;
          if (this.topEst > 1) {
            this.partialFracs.push(this.deepest / this.topEst);
            if (this.partialFracs.length > 6) this.partialFracs.shift();
          }
        }
        this.stage = 'up';
        this.deepest = null;
        this.leftTopAt = 0;
        this.transitFrames = 0;
      } else if (this.stage === 'up') {
        // Descending while still armed — remember the lowest point reached and
        // when the descent started, so depth and speed can both be judged.
        if (!this.leftTopAt) this.leftTopAt = now;
        this.deepest = this.deepest === null ? angle : Math.min(this.deepest, angle);
        // In transit: below the arm line but not yet at depth. A real body
        // passes through here; a landmark teleport jumps straight past it.
        if (angle > downThreshold) this.transitFrames++;
      }

      // Frames spent continuously at or below the depth line. A real bottom
      // position lasts several frames; a landmark glitch is one frame and then
      // gone, so requiring two in a row throws out glitches without needing to
      // guess at timing.
      if (angle <= downThreshold) {
        this.atDepthFrames++;
        // When depth was FIRST reached this descent. The duration guard has to
        // measure the descent, so it compares this against leftTopAt rather
        // than against `now` — otherwise simply holding still at the bottom
        // accumulated enough elapsed time to let a 100ms teleport qualify.
        if (!this.reachedDepthAt) this.reachedDepthAt = now;
      } else {
        this.atDepthFrames = 0;
        this.reachedDepthAt = 0;
      }

      // 2026-10-01 BUGFIX — the ascent re-fire. This test used to run on every
      // frame below the line, including the whole way back UP. A 100ms bounce
      // therefore scored a full rep the moment minRepDurationMs had elapsed,
      // while the person was already standing again. `atBottom` confines
      // counting to the bottom of the descent: `deepest` was updated from this
      // same frame above, so while descending angle === deepest, and while
      // rising angle is above it.
      const atBottom = this.deepest === null || angle <= this.deepest + 1;

      if (angle <= downThreshold && this.stage === 'up' && atBottom &&
          this.atDepthFrames >= (this.config.depthFramesRequired ?? 2)) {
        // ── 2026-10-07 BUGFIX: the brisk-rep gate ────────────────────────
        // This used to be a wall-clock test: the window from crossing the arm
        // line to reaching depth had to last at least minRepDurationMs (130ms).
        // It ate honest reps, and JT hit it in the field — a below-parallel
        // squat at a brisk cadence counted ZERO and was logged as shallow.
        //
        // Why the wall clock cannot work here. The window it measures is only
        // the middle slice of the descent (arm line 80% of standing, depth line
        // 40%), so its duration shrinks with BOTH cadence and frame rate. At
        // 20fps with a 300ms descent that slice is two frame steps = 100ms, so
        // it failed the 130ms test. Worse, `reachedDepthAt` is frozen once set,
        // so the comparison can never improve on a later frame: the rep is lost
        // for good and the partial check at the top mislabels it shallow.
        // Traced frame by frame in _scratch/probe2.cjs.
        //
        // What the gate is actually FOR is rejecting a landmark teleport — an
        // instantaneous jump from standing to depth that is tracking error, not
        // movement. The honest discriminator for that isn't elapsed time, it's
        // whether the descent was OBSERVED: a real body produces readings in
        // between the two lines, a teleport produces none. That test is immune
        // to both cadence and frame rate, which is exactly what the old one
        // wasn't. The bottom is still guarded by depthFramesRequired.
        //
        // BOTH tests are kept, because they guard DIFFERENT axes and each one
        // alone is defeatable:
        //
        //   - The clock alone fails on frame rate. At 8fps one frame step is
        //     125ms, so a teleport clears any threshold below that.
        //   - Frame continuity alone fails on a slow frame rate too, from the
        //     other side: at 20fps a 100ms bounce can still land one sample
        //     mid-range and look like an observed descent. (Caught by
        //     test-squat-counter's "bounce to depth in 100ms" — the first
        //     attempt at this fix dropped the clock and let bounces count.)
        //
        // Together: a real descent is both observed in transit AND takes more
        // than a reflex to perform. The threshold is 80ms on the arm-line ->
        // depth-line slice, which is ~40% of the travel, so it corresponds to a
        // full descent of ~200ms — faster than anyone actually squats, slower
        // than any glitch. The old 130ms implied a ~325ms descent and that is
        // what was rejecting JT's reps.
        //
        // `reachedDepthAt` stays the endpoint deliberately: measuring to `now`
        // would let simply holding still at the bottom accumulate enough time
        // for a teleport to qualify.
        const DESCENT_MS_FLOOR = this.config.minRepDurationMs ?? 0;
        const descentMs = (this.reachedDepthAt || now) - (this.leftTopAt || now);
        // Second clock (2026-10-21), from the last frame at the very top. Floor
        // 1.4x (112 ms): with the squat rep line at 0.70 a brisk 450 ms squat
        // covers top -> line in ~133 ms, while the 100 ms bounce in
        // test-squat-counter must still fail. A one-frame teleport fails both.
        const topDescentMs = this.lastTopAt ? (this.reachedDepthAt || now) - this.lastTopAt : 0;
        const observed = this.transitFrames >= (this.config.transitFramesRequired ?? 1) ||
                         this.descentFrames >= (this.config.transitFramesRequired ?? 1);
        const notATeleport = !this.leftTopAt ||
          (observed && (descentMs >= DESCENT_MS_FLOOR ||
                        (DESCENT_MS_FLOOR > 0 && topDescentMs >= DESCENT_MS_FLOOR * 1.4)));
        if (notATeleport) {
          this.stage = 'down';
          this.deepest = null;
          this.leftTopAt = 0;
          this.atDepthFrames = 0;
          this.reachedDepthAt = 0;
          this.transitFrames = 0;
          if (now - this.lastRepTime >= minInterval) {
            this.count++;
            repCounted = true;
            this.lastRepTime = now;
          }
        }
      }
    } else if (direction === 'up_then_down') {
      if (angle <= upThreshold) {
        this.stage = 'up';
      }
      if (angle >= downThreshold && this.stage === 'up') {
        this.stage = 'down';
        if (now - this.lastRepTime >= minInterval) {
          this.count++;
          repCounted = true;
          this.lastRepTime = now;
        }
      }
    }

    return {
      count: this.count,
      angle,
      stage: this.stage,
      repCounted,
      partials: this.partials,
      partialCounted,
      tracking: true,
      // The live thresholds, so the on-screen depth meter draws the line the
      // counter is actually using. Showing a fixed line while counting against
      // a moving one is how the last version looked broken.
      topEst: this.topEst,
      depthLine: downThreshold,
      armLine: upThreshold,
    };
  }

  setCount(n) {
    this.count = n;
  }

  reset() {
    this.stage = null;
    this.count = 0;
    this.lastRepTime = 0;
    this.lastValidAngle = null;
    this.lastValidTime = 0;
    this.partials = 0;
    this.deepest = null;
    this.leftTopAt = 0;
    this.topEst = null;
    this.topBuf = [];
    this.atDepthFrames = 0;
    this.reachedDepthAt = 0;
    this.transitFrames = 0;
    this.lastTopAt = 0;
    this.descentFrames = 0;
    this.topWin = []; this.topWinT = 0;
    this.partialFracs = [];
    // Re-learn where you stand - the phone or the person may have moved.
    // assist / customRep are the person's settings and survive a reset.
    this.metric = typeof this.config.makeMetric === "function" ? this.config.makeMetric(this) : null;
  }
}
