// Exercise swaps when the gear isn't there (2026-12-16).
//
// Jace: "We need the ability to swap out exercises that don't have a pull-up
// bar, hanging bar, or a place to do tricep dip." These lists are the floor
// moves offered first when the current move needs a bar, a dip spot or a
// bench. They are coaching substitutions for the same muscles, not scored
// test standards. Only names that exist in the list the screen passes in are
// offered, so nothing here can add a move the app doesn't know.

const KINDS = [
  { kind: "hang", label: "No bar to hang from",
    test: /hanging|toes[\s-]*to[\s-]*bar|knees[\s-]*to[\s-]*elbow|bar hang|dead hang/i,
    subs: ["Lying Knees to Chest", "Leg Raise", "Reverse Crunch", "V-Up", "Flutter Kick", "Dead Bug", "Mountain Climber", "Hollow Hold", "Bicycle Crunch"] },
  { kind: "pull", label: "No pull-up bar",
    test: /pull[\s-]*up|chin[\s-]*up|muscle[\s-]*up|inverted row|australian|bar row|lat pull/i,
    subs: ["Superman", "Prone Y Raise", "Reverse Snow Angel", "Bird Dog", "Plank"] },
  { kind: "dip", label: "No place to dip",
    test: /\bdips?\b/i,
    subs: ["Diamond Push-Up", "Close-Grip Push-Up", "Pike Push-Up", "Plank to Push-Up", "Push-Up"] },
  { kind: "bench_legs", label: "No bench or step",
    test: /step[\s-]*up|bulgarian|box jump|rear[\s-]*foot[\s-]*elevated/i,
    subs: ["Reverse Lunge", "Lunge", "Split Squat", "Jump Squat", "Squat", "Sumo Squat"] },
  { kind: "bench_push", label: "No bench or step",
    test: /incline push|decline push/i,
    subs: ["Push-Up", "Wide Push-Up", "Diamond Push-Up", "Plank to Push-Up"] },
];

/** What gear the move needs, or null for a floor move. */
export function gearNeed(name) {
  const n = String(name || "");
  const hit = KINDS.find(k => k.test.test(n));
  return hit ? { kind: hit.kind, label: hit.label } : null;
}

/**
 * Floor substitutes for `name`, picked from `available` (array of names),
 * in coaching order. Empty when the move needs no gear or none are available.
 */
export function noGearSubs(name, available = []) {
  const n = String(name || "");
  const hit = KINDS.find(k => k.test.test(n));
  if (!hit) return [];
  const byLower = new Map(available.map(a => [String(a).toLowerCase(), a]));
  const out = [];
  for (const s of hit.subs) {
    const m = byLower.get(s.toLowerCase());
    if (m && m.toLowerCase() !== n.toLowerCase() && !out.includes(m)) out.push(m);
  }
  return out;
}
