import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { base44 } from "@/api/base44Client";
import { ArrowRight, Camera, Hash, ChevronLeft, RotateCcw, Play, Minus, Plus } from "lucide-react";
import RepTracker, { releaseSharedCamera } from "@/components/workout/RepTracker";
import { todaysRoutine, LEVEL_LABEL } from "@/lib/quickWorkouts";
import { createQuickWorkout } from "@/lib/programDay";
import {
  GOALS, BURPEE_SECONDS, TEST_LABEL, placeAssessment, recommendedProgram,
  loadAssessment, saveAssessmentLocal, skipAssessment,
} from "@/lib/assessment";

/* Starting assessment (2026-12-09, JT). New users land here first (Home
   redirects once). Three moves — push-ups, air squats, burpees — either
   estimated ("I know my numbers") or done live: the AI camera counts
   push-ups and squats; burpees are self-counted on a 30 or 60 s clock until
   burpee tracking is proven on a real phone (doc 56). The result is a
   starting level and a next step, not a score — see lib/assessment.js. */

const CYAN = "#00e5ff";
const LEVEL_COLOR = { beginner: "#22c55e", intermediate: "#00a9ff", advanced: "#f97316" };

const TESTS = [
  { key: "pushups", tracker: "Push-Up", emoji: "💪",
    how: "As many good push-ups as you can, no time limit. Stop when your form breaks.",
    cam: "Phone on the floor or a tripod 1–2 ft in front of your head, front camera, head and shoulders in frame." },
  { key: "squats", tracker: "Squat", emoji: "🦵",
    how: "As many air squats as you can, no time limit. Hips to knee height or lower, stand all the way up.",
    cam: "Phone at waist height 6–8 ft away, side-on, your whole body in frame." },
];

function Shell({ children, onBack }) {
  return (
    <div className="min-h-screen pb-28" style={{ background: "#020817", color: "#f9fafb" }}>
      <div className="max-w-md mx-auto px-5 pt-6">
        {onBack && (
          <button onClick={onBack} className="flex items-center gap-1 text-sm text-gray-400 mb-3 min-h-[44px]">
            <ChevronLeft className="w-4 h-4" /> Back
          </button>
        )}
        {children}
      </div>
    </div>
  );
}

function BigButton({ children, onClick, disabled, color = CYAN, dark = "#0288d1", outline = false }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className="w-full py-4 rounded-xl font-black text-base tracking-wide flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50"
      style={outline
        ? { background: "transparent", border: `2px solid ${color}80`, color }
        : { background: `linear-gradient(135deg, ${color}, ${dark})`, color: "#020817", boxShadow: `0 4px 18px ${color}55` }}>
      {children}
    </button>
  );
}

function Stepper({ label, emoji, value, onChange, hint }) {
  const set = (v) => onChange(Math.max(0, Math.min(999, v)));
  return (
    <div className="rounded-2xl p-4 mb-3" style={{ background: "#0a0e1a", border: "1px solid #1f2937" }}>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-white font-black text-lg">{emoji} {label}</p>
          {hint && <p className="text-[12px] text-gray-400">{hint}</p>}
        </div>
        <div className="flex items-center gap-2">
          <button aria-label={`Less ${label}`} onClick={() => set(value - 1)} className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center"><Minus className="w-5 h-5" /></button>
          <input inputMode="numeric" value={value} aria-label={label}
            onChange={(e) => set(parseInt(e.target.value.replace(/\D/g, "") || "0", 10))}
            className="w-16 text-center text-2xl font-black bg-transparent text-white outline-none" />
          <button aria-label={`More ${label}`} onClick={() => set(value + 1)} className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center"><Plus className="w-5 h-5" /></button>
        </div>
      </div>
      <button onClick={() => set(0)} className="text-[12px] text-gray-400 underline mt-2">I can't do any yet</button>
    </div>
  );
}

/* Burpees: self-counted against a clock. Big tap target so a tired thumb
   can hit it; the count can be corrected after the buzzer. */
function BurpeeClock({ seconds, onDone, onCancel }) {
  const [phase, setPhase] = useState("ready"); // ready | countdown | running | confirm
  const [count, setCount] = useState(0);
  const [left, setLeft] = useState(seconds);
  const [cd, setCd] = useState(3);
  const endRef = useRef(0);

  useEffect(() => {
    if (phase !== "countdown") return;
    if (cd === 0) { endRef.current = Date.now() + seconds * 1000; setPhase("running"); return; }
    const t = setTimeout(() => setCd((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, cd, seconds]);

  useEffect(() => {
    if (phase !== "running") return;
    const t = setInterval(() => {
      const ms = endRef.current - Date.now();
      setLeft(Math.max(0, Math.ceil(ms / 1000)));
      if (ms <= 0) {
        clearInterval(t);
        try { navigator.vibrate?.([300, 100, 300]); } catch (_) {}
        setPhase("confirm");
      }
    }, 200);
    return () => clearInterval(t);
  }, [phase]);

  if (phase === "ready") return (
    <>
      <p className="text-gray-300 text-sm mb-4">Prop the phone where you can reach it. Tap the big button once for every burpee: chest to the floor, back up, small jump. Step-back burpees count too.</p>
      <BigButton onClick={() => { setCd(3); setPhase("countdown"); }}><Play className="w-5 h-5" /> START {seconds}-SECOND CLOCK</BigButton>
      <button onClick={onCancel} className="w-full text-sm text-gray-400 mt-4 min-h-[44px]">Cancel</button>
    </>
  );

  if (phase === "countdown") return (
    <div className="text-center py-16"><p className="text-8xl font-black" style={{ color: CYAN }}>{cd || "GO"}</p></div>
  );

  if (phase === "running") return (
    <div className="text-center">
      <p className="text-5xl font-black tabular-nums mb-4" style={{ color: left <= 5 ? "#f97316" : CYAN }}>0:{String(left).padStart(2, "0")}</p>
      <button onClick={() => { setCount((c) => c + 1); try { navigator.vibrate?.(30); } catch (_) {} }}
        className="w-full rounded-3xl flex flex-col items-center justify-center active:scale-[0.97]"
        style={{ height: "45vh", background: "linear-gradient(135deg, #0b2742, #03101c)", border: `3px solid ${CYAN}` }}>
        <span className="text-8xl font-black text-white tabular-nums">{count}</span>
        <span className="text-sm font-bold tracking-widest text-gray-300 mt-2">TAP EVERY BURPEE</span>
      </button>
      <button onClick={() => setCount((c) => Math.max(0, c - 1))} className="text-sm text-gray-400 mt-3 min-h-[44px]">Undo one</button>
    </div>
  );

  return (
    <>
      <p className="text-white font-black text-xl mb-1">Time!</p>
      <p className="text-gray-400 text-sm mb-4">Fix the number if you missed a tap.</p>
      <Stepper label="Burpees" emoji="🔥" value={count} onChange={setCount} hint={`in ${seconds} seconds`} />
      <BigButton onClick={() => onDone(count)}>SEE MY RESULTS <ArrowRight className="w-5 h-5" /></BigButton>
    </>
  );
}

export default function Assessment() {
  const navigate = useNavigate();
  const previous = useRef(loadAssessment()).current;
  const [step, setStep] = useState("intro"); // intro | estimate | prep-0 | track-0 | prep-1 | track-1 | burpees | results
  const [goal, setGoal] = useState(previous?.goal || null);
  const [method, setMethod] = useState("live");
  const [vals, setVals] = useState({ pushups: 0, squats: 0, burpees: 0 });
  const [burpeeSeconds, setBurpeeSeconds] = useState(30);
  const [manualCount, setManualCount] = useState(false);
  const [record, setRecord] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => () => { try { releaseSharedCamera(); } catch (_) {} }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [step]);

  const finish = async (final) => {
    try { releaseSharedCamera(); } catch (_) {}
    const placed = placeAssessment({ ...final, burpeeSeconds, goal });
    const rec = { ...final, burpeeSeconds, goal, method, ...placed,
      program: recommendedProgram(placed.overall, goal), date: new Date().toISOString() };
    saveAssessmentLocal(rec);
    setRecord(rec);
    setStep("results");
    // Saved to the account too, so the coach / AI trainer can read it. It also
    // stands in for the old FitnessQuiz (same fields), so that won't pop up.
    try {
      await base44.auth.updateMe({
        fitness_level: placed.overall,
        fitness_goals: GOALS.find((g) => g.key === goal)?.quizGoal || "fitness_conditioning",
        quiz_completed: true,
        assessment: rec,
      });
    } catch (_) { /* not logged in — local copy is enough */ }
  };

  const startToday = async () => {
    if (busy || !record) return;
    setBusy(true); setErr(null);
    try {
      const kind = record.goal === "move_better" ? "stretch" : "workout";
      const id = await createQuickWorkout(todaysRoutine(kind, record.overall), record.overall, kind);
      navigate(`${createPageUrl("ActiveWorkout")}?workoutId=${id}`);
    } catch (e) {
      setErr(e?.message || "Couldn't start — try again."); setBusy(false);
    }
  };

  const skip = () => { skipAssessment(); navigate(createPageUrl("Home")); };

  /* ── Intro: goal + how ─────────────────────────────────────────── */
  if (step === "intro") return (
    <Shell>
      <p className="text-[11px] font-bold tracking-widest uppercase mb-1" style={{ color: CYAN }}>Start here · about 3 minutes</p>
      <h1 className="text-3xl font-black text-white leading-tight">Where are you starting from?</h1>
      <p className="text-gray-300 text-sm mt-2 mb-5">Three moves: push-ups, air squats and burpees. Your numbers set your starting level and your first workout.</p>

      <p className="text-white font-bold mb-2">What's your main goal?</p>
      <div className="grid grid-cols-2 gap-2 mb-6">
        {GOALS.map((g) => (
          <button key={g.key} onClick={() => setGoal(g.key)}
            className="rounded-xl px-3 py-3 text-left min-h-[56px]"
            style={{ background: goal === g.key ? `${CYAN}22` : "#0a0e1a", border: `2px solid ${goal === g.key ? CYAN : "#1f2937"}` }}>
            <span className="text-lg mr-1">{g.emoji}</span>
            <span className="text-sm font-bold text-white">{g.label}</span>
          </button>
        ))}
      </div>

      <div className="space-y-3">
        <BigButton disabled={!goal} onClick={() => { setMethod("live"); setStep("prep-0"); }}>
          <Camera className="w-5 h-5" /> TAKE THE ASSESSMENT NOW
        </BigButton>
        <p className="text-[12px] text-gray-400 text-center -mt-1">The AI camera counts your push-ups and squats.</p>
        <BigButton outline disabled={!goal} onClick={() => { setMethod("estimate"); setStep("estimate"); }}>
          <Hash className="w-5 h-5" /> I KNOW MY NUMBERS
        </BigButton>
      </div>
      {!goal && <p className="text-[12px] text-gray-500 text-center mt-3">Pick a goal first.</p>}
      <button onClick={skip} className="w-full text-sm text-gray-500 mt-6 min-h-[44px]">Skip for now</button>
      {previous && (
        <button onClick={() => { setRecord(previous); setStep("results"); }} className="w-full text-sm mt-1 min-h-[44px]" style={{ color: CYAN }}>
          See my last result ({new Date(previous.date).toLocaleDateString()})
        </button>
      )}
    </Shell>
  );

  /* ── Estimate path ─────────────────────────────────────────────── */
  if (step === "estimate") return (
    <Shell onBack={() => setStep("intro")}>
      <h1 className="text-2xl font-black text-white mb-1">How many can you do?</h1>
      <p className="text-gray-400 text-sm mb-4">Your best guess, in one go, with good form. You can test it for real any time.</p>
      <Stepper label="Push-ups" emoji="💪" value={vals.pushups} onChange={(v) => setVals((s) => ({ ...s, pushups: v }))} hint="non-stop" />
      <Stepper label="Air squats" emoji="🦵" value={vals.squats} onChange={(v) => setVals((s) => ({ ...s, squats: v }))} hint="non-stop" />
      <div className="flex gap-2 mb-2">
        {BURPEE_SECONDS.map((s) => (
          <button key={s} onClick={() => setBurpeeSeconds(s)} className="flex-1 rounded-lg py-2 text-sm font-bold"
            style={{ background: burpeeSeconds === s ? `${CYAN}22` : "#0a0e1a", border: `1px solid ${burpeeSeconds === s ? CYAN : "#1f2937"}`, color: "#fff" }}>
            Burpees in {s} s
          </button>
        ))}
      </div>
      <Stepper label="Burpees" emoji="🔥" value={vals.burpees} onChange={(v) => setVals((s) => ({ ...s, burpees: v }))} hint={`in ${burpeeSeconds} seconds`} />
      <BigButton onClick={() => finish(vals)}>SEE MY RESULTS <ArrowRight className="w-5 h-5" /></BigButton>
    </Shell>
  );

  /* ── Live: push-ups and squats (camera, or count yourself) ─────── */
  const liveIdx = step.startsWith("prep-") || step.startsWith("track-") ? Number(step.slice(-1)) : -1;
  if (liveIdx >= 0) {
    const t = TESTS[liveIdx];
    const next = (reps) => {
      setVals((s) => ({ ...s, [t.key]: reps }));
      setManualCount(false);
      setStep(liveIdx === 0 ? "prep-1" : "burpees");
    };
    if (step.startsWith("track-")) return (
      <RepTracker
        key={t.key}
        exerciseName={t.tracker}
        targetReps={0}
        defaultFacingMode="user"
        keepCameraAlive={true}
        setLabel={`Assessment · ${TEST_LABEL[t.key]}`}
        onComplete={(reps) => next(reps)}
        onClose={() => setStep(`prep-${liveIdx}`)}
      />
    );
    return (
      <Shell onBack={() => setStep(liveIdx === 0 ? "intro" : "prep-0")}>
        <p className="text-[11px] font-bold tracking-widest uppercase mb-1" style={{ color: CYAN }}>Move {liveIdx + 1} of 3</p>
        <h1 className="text-3xl font-black text-white">{t.emoji} {TEST_LABEL[t.key]}</h1>
        <p className="text-gray-300 text-sm mt-2">{t.how}</p>
        {!manualCount ? (
          <>
            <div className="rounded-xl p-3 mt-4 mb-5 text-[13px] text-gray-300" style={{ background: "#0a0e1a", border: "1px solid #1f2937" }}>
              <span className="font-bold text-white">📱 Camera: </span>{t.cam}
            </div>
            <BigButton onClick={() => setStep(`track-${liveIdx}`)}><Camera className="w-5 h-5" /> START — AI COUNTS FOR ME</BigButton>
            <button onClick={() => setManualCount(true)} className="w-full text-sm text-gray-400 mt-4 min-h-[44px]">I'll count them myself</button>
          </>
        ) : (
          <div className="mt-4">
            <Stepper label={TEST_LABEL[t.key]} emoji={t.emoji} value={vals[t.key]} onChange={(v) => setVals((s) => ({ ...s, [t.key]: v }))} hint="Do your set, then enter it" />
            <BigButton onClick={() => next(vals[t.key])}>NEXT <ArrowRight className="w-5 h-5" /></BigButton>
            <button onClick={() => setManualCount(false)} className="w-full text-sm text-gray-400 mt-4 min-h-[44px]">Use the AI camera instead</button>
          </div>
        )}
        <p className="text-[11px] text-gray-500 mt-6">Stop if you feel pain, dizziness or chest discomfort. Check with your doctor before starting a new program if you have a health condition.</p>
      </Shell>
    );
  }

  /* ── Burpees: self-counted on a clock ──────────────────────────── */
  if (step === "burpees") return (
    <Shell onBack={() => setStep("prep-1")}>
      <p className="text-[11px] font-bold tracking-widest uppercase mb-1" style={{ color: CYAN }}>Move 3 of 3</p>
      <h1 className="text-3xl font-black text-white mb-3">🔥 Burpees</h1>
      <div className="flex gap-2 mb-4">
        {BURPEE_SECONDS.map((s) => (
          <button key={s} onClick={() => setBurpeeSeconds(s)} className="flex-1 rounded-lg py-2.5 text-sm font-bold"
            style={{ background: burpeeSeconds === s ? `${CYAN}22` : "#0a0e1a", border: `1px solid ${burpeeSeconds === s ? CYAN : "#1f2937"}`, color: "#fff" }}>
            {s} seconds
          </button>
        ))}
      </div>
      <BurpeeClock key={burpeeSeconds} seconds={burpeeSeconds}
        onCancel={() => setStep("prep-1")}
        onDone={(n) => finish({ ...vals, burpees: n })} />
    </Shell>
  );

  /* ── Results ───────────────────────────────────────────────────── */
  const r = record;
  const color = LEVEL_COLOR[r.overall];
  const goalObj = GOALS.find((g) => g.key === r.goal);
  return (
    <Shell>
      <p className="text-[11px] font-bold tracking-widest uppercase mb-1" style={{ color: CYAN }}>Your starting level</p>
      <h1 className="text-4xl font-black leading-tight" style={{ color }}>{LEVEL_LABEL[r.overall]}</h1>
      {goalObj && <p className="text-gray-300 text-sm mt-1">Goal: {goalObj.emoji} {goalObj.label}</p>}

      <div className="grid grid-cols-3 gap-2 mt-5">
        {["pushups", "squats", "burpees"].map((k) => (
          <div key={k} className="rounded-xl p-3 text-center" style={{ background: "#0a0e1a", border: `1px solid ${LEVEL_COLOR[r.tiers[k]]}66` }}>
            <p className="text-3xl font-black text-white tabular-nums">{r[k]}</p>
            <p className="text-[11px] text-gray-400 leading-tight">{TEST_LABEL[k]}{k === "burpees" ? ` / ${r.burpeeSeconds}s` : ""}</p>
            <p className="text-[10px] font-bold mt-1" style={{ color: LEVEL_COLOR[r.tiers[k]] }}>{LEVEL_LABEL[r.tiers[k]].toUpperCase()}</p>
          </div>
        ))}
      </div>

      {(r.focus || r.regressions.length > 0) && (
        <div className="rounded-xl p-4 mt-4" style={{ background: "#0a0e1a", border: "1px solid #1f2937" }}>
          {r.focus && <p className="text-sm text-white"><span className="font-bold" style={{ color: CYAN }}>Focus first:</span> {TEST_LABEL[r.focus].toLowerCase()} — it's the one holding your level back.</p>}
          {r.regressions.map((g) => <p key={g.key} className="text-sm text-gray-300 mt-2">• {g.text}</p>)}
        </div>
      )}

      <div className="rounded-2xl p-4 mt-4" style={{ background: `linear-gradient(135deg, ${color}22, #020817)`, border: `2px solid ${color}88` }}>
        <p className="text-[11px] font-bold tracking-widest uppercase" style={{ color }}>Your next step</p>
        <p className="text-white font-black text-lg mt-1">{r.program}</p>
        <p className="text-gray-400 text-[13px] mt-1">Or start today's {LEVEL_LABEL[r.overall].toLowerCase()} {r.goal === "move_better" ? "stretch" : "workout"} right now.</p>
        <div className="mt-3 space-y-2">
          <BigButton onClick={startToday} disabled={busy} color={color} dark="#0288d1">
            <Play className="w-5 h-5" /> {busy ? "BUILDING YOUR WORKOUT…" : "START TODAY'S WORKOUT"}
          </BigButton>
          <BigButton outline color={color} onClick={() => navigate(createPageUrl("PresetPrograms"))}>SEE THE PROGRAM</BigButton>
        </div>
        {err && <p className="text-sm text-red-400 mt-2">{err}</p>}
      </div>

      {r.goal === "pass_test" && (
        <button onClick={() => navigate(createPageUrl("FitnessTest"))}
          className="w-full rounded-xl p-4 mt-3 text-left" style={{ background: "#0a0e1a", border: "1px solid #00a9ff66" }}>
          <p className="text-white font-bold">🎖️ Training for a specific test?</p>
          <p className="text-gray-400 text-[13px]">Take the official military or first-responder test to see your real score →</p>
        </button>
      )}

      <button onClick={() => window.open("https://repsandsteps.com/#coaching", "_blank")}
        className="w-full rounded-xl p-4 mt-3 text-left" style={{ background: "#0a0e1a", border: "1px solid #1f2937" }}>
        <p className="text-white font-bold">Want a coach to build it for you?</p>
        <p className="text-gray-400 text-[13px]">1-on-1 coaching with Jace — 30 years of training, Army and wrestling →</p>
      </button>

      <p className="text-[11px] text-gray-500 mt-4">This is a starting level for picking your workouts, not a graded test. Retake it every 4 weeks to see your progress.</p>
      <div className="flex gap-2 mt-4">
        <button onClick={() => { setVals({ pushups: 0, squats: 0, burpees: 0 }); setStep("intro"); }}
          className="flex-1 flex items-center justify-center gap-1 text-sm text-gray-300 min-h-[44px] rounded-lg bg-white/5"><RotateCcw className="w-4 h-4" /> Retake</button>
        <button onClick={() => navigate(createPageUrl("Home"))}
          className="flex-1 text-sm text-gray-300 min-h-[44px] rounded-lg bg-white/5">Go to Home</button>
      </div>
    </Shell>
  );
}
