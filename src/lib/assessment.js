/* Starting assessment (2026-12-09, JT): "How many push-ups, air squats and
 * burpees can you do?" — the first thing a new user sees. It places them in
 * a starting level and points at the next step.
 *
 * ⚠ THIS IS A COACHING PLACEMENT, NOT A SCORED FITNESS TEST.
 * The project rule is "never invent standards". These cut-offs are JT's coach
 * calls for which program level to start someone in. They are never shown as
 * a pass/fail, a percentile or a norm, and the UI says "starting level", not
 * "score". JT: change the numbers in PLACEMENT freely — nothing else depends
 * on them.
 */

export const ASSESSMENT_KEY = "rns_assessment_v1";
export const ASSESSMENT_SKIP_KEY = "rns_assessment_skipped";

export const GOALS = [
  { key: "lose_weight", label: "Lose weight", emoji: "🔥", quizGoal: "weight_loss" },
  { key: "get_stronger", label: "Get stronger", emoji: "💪", quizGoal: "muscle_gain" },
  { key: "back_in_shape", label: "Get back in shape", emoji: "⚡", quizGoal: "fitness_conditioning" },
  { key: "pass_test", label: "Pass a fitness test", emoji: "🎖️", quizGoal: "fitness_conditioning" },
  { key: "move_better", label: "Move & feel better", emoji: "🧘", quizGoal: "fitness_conditioning" },
];

export const BURPEE_SECONDS = [30, 60];

/* Lower bound of each level. Below `intermediate` = beginner. Burpees are per
 * the window the user chose. */
export const PLACEMENT = {
  pushups: { intermediate: 10, advanced: 25 },
  squats: { intermediate: 20, advanced: 40 },
  burpees: {
    30: { intermediate: 6, advanced: 12 },
    60: { intermediate: 10, advanced: 20 },
  },
};

export const LEVEL_ORDER = ["beginner", "intermediate", "advanced"];

function tierFor(n, cut) {
  if (n >= cut.advanced) return "advanced";
  if (n >= cut.intermediate) return "intermediate";
  return "beginner";
}

/* Easier starting variation when someone can't do the move yet. */
const REGRESSION = {
  pushups: { max: 0, text: "Start with incline push-ups — hands on a counter or wall — and lower the hands a little each week." },
  squats: { max: 4, text: "Start with chair squats — sit down to a chair and stand back up. Use your hands if you need to." },
  burpees: { max: 1, text: "Start with step-back burpees — no jump, step the feet back and in one at a time." },
};

export const TEST_LABEL = { pushups: "Push-ups", squats: "Air squats", burpees: "Burpees" };

/**
 * results: { pushups, squats, burpees, burpeeSeconds, goal, method }
 * Returns per-test tiers, an overall level (the middle of the three, capped
 * at one level above the weakest), the weakest test to focus on and
 * any regressions to start with.
 */
export function placeAssessment(results) {
  const secs = BURPEE_SECONDS.includes(results.burpeeSeconds) ? results.burpeeSeconds : 30;
  const n = (v) => Math.max(0, Math.round(Number(v) || 0));
  const tiers = {
    pushups: tierFor(n(results.pushups), PLACEMENT.pushups),
    squats: tierFor(n(results.squats), PLACEMENT.squats),
    burpees: tierFor(n(results.burpees), PLACEMENT.burpees[secs]),
  };
  const idx = Object.values(tiers).map((t) => LEVEL_ORDER.indexOf(t)).sort((a, b) => a - b);
  // Middle of the three, but never more than one level above the weakest
  // (0 push-ups shouldn't start anyone in Advanced Calisthenics).
  const overall = LEVEL_ORDER[Math.min(idx[1], idx[0] + 1)];

  // Focus = the test furthest below the overall level (ties: push-ups first,
  // since upper-body strength is the most common gap at 35+).
  let focus = null;
  for (const k of ["pushups", "squats", "burpees"]) {
    const gap = LEVEL_ORDER.indexOf(overall) - LEVEL_ORDER.indexOf(tiers[k]);
    if (gap > 0 && (!focus || gap > focus.gap)) focus = { key: k, gap };
  }

  const regressions = Object.entries(REGRESSION)
    .filter(([k, r]) => n(results[k]) <= r.max)
    .map(([k, r]) => ({ key: k, text: r.text }));

  return { tiers, overall, focus: focus?.key || null, regressions, burpeeSeconds: secs };
}

/* Program names from lib/quickWorkouts.js NEW_PROGRAMS, picked by goal. */
const PROGRAM_BY_GOAL = {
  beginner: { lose_weight: "Beginner Fat Burn — 4 Weeks", default: "Beginner Bodyweight — 4 Weeks", move_better: "Beginner Stretch — 14 Days" },
  intermediate: { lose_weight: "Intermediate Conditioning — 4 Weeks", pass_test: "Intermediate Conditioning — 4 Weeks", default: "Intermediate Bodyweight Strength — 4 Weeks", move_better: "Intermediate Mobility — 21 Days" },
  advanced: { lose_weight: "Advanced HIIT Engine — 4 Weeks", pass_test: "Advanced HIIT Engine — 4 Weeks", default: "Advanced Calisthenics — 4 Weeks", move_better: "Advanced Flexibility — 28 Days" },
};

export function recommendedProgram(level, goal) {
  const m = PROGRAM_BY_GOAL[level] || PROGRAM_BY_GOAL.beginner;
  return m[goal] || m.default;
}

export function loadAssessment() {
  try { return JSON.parse(localStorage.getItem(ASSESSMENT_KEY) || "null"); } catch (_) { return null; }
}
export function saveAssessmentLocal(rec) {
  try { localStorage.setItem(ASSESSMENT_KEY, JSON.stringify(rec)); } catch (_) {}
}
export function skipAssessment() {
  try { localStorage.setItem(ASSESSMENT_SKIP_KEY, "1"); } catch (_) {}
}
export function assessmentSkipped() {
  try { return localStorage.getItem(ASSESSMENT_SKIP_KEY) === "1"; } catch (_) { return false; }
}
