/**
 * ARTPWorkout.jsx — AI Rep Tracking Program
 *
 * Guided AI workout with:
 *  - Exercise selection, save/edit, superset, "Choose for Me"
 *  - Sets configuration (1–5 sets, repeats full circuit each set)
 *  - AMRAP or Timed mode
 *  - Per-exercise preview card (emoji + cue + camera tip) before each exercise
 *  - Full guided rest: Walk / Jog / Sprint + step counter + adjustable timer
 *  - Elapsed workout timer always visible
 *  - End Workout button (in-UI confirm sheet — no window.confirm)
 *  - Rep count + step count tracked throughout
 *  - Full report on completion with per-exercise & per-set breakdown
 */

import React, { useState, useEffect, useRef, useCallback, Component } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { base44 } from "@/api/base44Client";
import { User } from "@/entities/User";
import { hasAirtpGenieAccess } from "@/lib/proCheck";
import { motion, AnimatePresence } from "framer-motion";
import RepTracker, { releaseSharedCamera } from "@/components/workout/RepTracker";
// Auto Track (2026-10-29): live camera on the get-ready card, hands-free start.
import { AutoTrackCamera, ClipTray, getAutoTrack, setAutoTrack as saveAutoTrack } from "@/components/workout/AutoTrack";
import { matchExercise } from "@/lib/exerciseTracking";
// Mid-workout swap when there is no bar / dip spot (2026-12-16)
import { gearNeed, noGearSubs } from "@/lib/exerciseSwaps";
import StepTracker from "@/components/StepTracker";
import BuildStamp from "@/components/BuildStamp";
import { thumbImg, mediumImg } from "@/lib/imgOpt";
// Live burn meter (2026-11-18)
import BurnMeter, { BurnChip, HeartRateMini, useBurnTracker, useBodyStats } from "@/components/workout/BurnMeter";
import { MET, metForExercise, metForCardio } from "@/lib/burnEstimate";
// Bike / swim cardio (2026-11-19)
import MoreCardio from "@/components/workout/MoreCardio";
import { cardioVerb } from "@/lib/cardioTypes";
// Weights + volume (2026-10-27): per-set added weight, volume = weight x counted reps.
import WeightInput, { weightLabel } from "@/components/workout/WeightInput";
// Saved workouts (2026-10-29): Base44 SavedWorkout, shown in My Workouts / My Programs.
import SaveWorkoutPanel from "@/components/workout/SaveWorkoutPanel";
import { saveWorkoutTemplate } from "@/lib/savedWorkouts";
import { findAbProgram } from "@/lib/absPrograms";
import { getWeightUnit, setWeightUnit, getLastWeight, rememberWeight, buildExercisesWithSets, setVolume, toLbs, convert, fmtNum, parseWeight } from "@/lib/weights";
import {
  Brain, Timer, Zap, ChevronRight, ChevronLeft,
  Trophy, RotateCcw, X, Play, Clock, Shuffle,
  Save, Edit2, CheckCircle, Link as LinkIcon,
  Footprints, Route, Square, Plus, Minus, SkipForward,
  AlertTriangle, Activity, Repeat, BarChart2, Camera,
  Pause, Target, Flame, Share2, Copy, ArrowLeftRight, Search,
} from "lucide-react";
import { toast } from "sonner";
// Round 27: workout share card (Canvas-rendered PNG + full detail text).
import {
  buildShareData, shareWorkoutCard, copyDetails,
  SHARE_VARIANTS, getShareVariant, setShareVariant,
} from "@/lib/shareCard";

// ── Body-trackable exercises (AI pose detection verified) ────────────────────
// Mountain Climber, Burpee, Sit-Up, Crunch, Bicycle Crunch: the pose model
// can't reliably count these, so they're back as `manual: true` moves (see the
// end of this list) — tap-to-count or type the number, no camera tracking.
const ALL_EXERCISES = [
  { name: "Push-Up",       cue: "Side view · lower chest to floor · full lockout",     emoji: "💪", cameraTip: "Place phone on floor beside you" },
  { name: "Squat",         cue: "Side view · break parallel · drive through heels",     emoji: "🦵", cameraTip: "Place phone at hip height to side" },
  { name: "Jumping Jack",  cue: "Front camera · arms meet overhead · stay rhythmic",    emoji: "⭐", cameraTip: "Front-facing camera works best" },
  { name: "High Knee",     cue: "Front camera · drive knees to hip height · pump arms", emoji: "🏃", cameraTip: "Front-facing camera works best" },
  { name: "Lunge",         cue: "Side view · front knee behind toes · upright torso",   emoji: "🦶", cameraTip: "Place phone at hip height to side" },
  { name: "Reverse Lunge", cue: "Side view · step back · push through front heel",      emoji: "🦶", cameraTip: "Place phone at hip height to side" },
  { name: "Jump Squat",    cue: "Side view · explode up · land softly bent knees",      emoji: "⚡", cameraTip: "Place phone at hip height to side" },
  { name: "Sumo Squat",    cue: "Side view · wide stance · toes at 45°",               emoji: "🏋️", cameraTip: "Place phone at hip height to side" },
  { name: "Leg Raise",     cue: "Leg lifts · side view · lower back down · legs straight", emoji: "📐", cameraTip: "Place phone to your side on the floor", group: "abs" },
  { name: "Butt Kicker",   cue: "Side view · kick heels to glutes · light on feet",     emoji: "👟", cameraTip: "Place phone at hip height to side" },
  // ── Push-up variations (elbow tracking) ──
  { name: "Wide Push-Up",    cue: "Side view · hands wider than shoulders · chest to floor",  emoji: "💪", cameraTip: "Place phone on floor beside you" },
  { name: "Diamond Push-Up", cue: "Side view · hands form a diamond · elbows tight",          emoji: "🔺", cameraTip: "Place phone on floor beside you" },
  { name: "Incline Push-Up", cue: "Side view · hands on elevated surface · lower chest",       emoji: "📈", cameraTip: "Place phone on floor beside you" },
  { name: "Decline Push-Up", cue: "Feet elevated · lower chest · full lockout",       emoji: "📉", cameraTip: "Phone low in front of your hands, or to your side to judge the elbow · hands and shoulders in frame", beta: true },
  { name: "Pike Push-Up",    cue: "Hips high, upside-down V · head toward the floor · elbows to 90° · lock out", emoji: "🔻", cameraTip: "Phone on the floor to your side, 6–8 ft away · hands to hips in frame", beta: true },
  { name: "Tricep Dip",      cue: "Side view · lower until 90° elbow · full extension up",      emoji: "🪑", cameraTip: "Place phone at hip height to side" },
  // "Tricep Extension" removed (Round 14) — duplicated Tricep Dip in the builder
  // and isn't one of the 83 canonical DB exercises (no image, same elbow tracking).
  // ── Squat variations (knee tracking) ──
  { name: "Bulgarian Split Squat", cue: "Side view · rear foot elevated · deep range",         emoji: "🦵", cameraTip: "Place phone at hip height to side" },
  { name: "Step Up",         cue: "Side view · drive through heel · full hip extension",        emoji: "🪜", cameraTip: "Place phone at hip height to side" },
  { name: "Pistol Squat",    cue: "Side view · one leg forward · control the descent",          emoji: "🦩", cameraTip: "Place phone at hip height to side", beta: true },
  // Scored in FEET, not reps — the tracker measures how far you crawl away from
  // the phone. See DistanceTracker in exerciseTracking.js for the range limit.
  { name: "Bear Crawl",      cue: "20 ft · crawl straight away from the phone · knees hover",    emoji: "🐻", cameraTip: "Phone upright (portrait) on the floor, 6 ft BEHIND your start line · get in the crawl on the line and hold still for Go", beta: true },
  // ── Manual-count moves (2026-11-04) ──
  // JT: "Burpees are not being tracked at all... I need to be able to input the
  // number manually." These run RepTracker in manual mode (no camera, no
  // MediaPipe): tap anywhere to count, −1 to undo, TYPE # to enter the total.
  { name: "Burpee",           cue: "Squat · kick back to plank · chest down · jump up",  emoji: "🔥", cameraTip: "Side view · phone on the floor or a chair 6–8 ft away · head to feet in frame", beta: true },
  { name: "Mountain Climber", cue: "Plank · drive knees to chest · hips level",            emoji: "⛰️", cameraTip: "No tracking — tap to count, or type your number", manual: true, group: "abs" },
  { name: "Sit-Up",           cue: "Knees bent · chest to knees · control the descent",    emoji: "🧘", cameraTip: "Phone on the floor at your side, a few feet away. Whole body in frame.", beta: true, group: "abs" },
  { name: "Crunch",           cue: "Knees bent · shoulder blades off the floor",           emoji: "🎯", cameraTip: "Phone on the floor at your side, a few feet away. Whole body in frame.", beta: true, group: "abs" },
  { name: "Bicycle Crunch",   cue: "Elbow to opposite knee · extend the other leg",        emoji: "🚲", cameraTip: "No tracking — tap to count, or type your number", manual: true, group: "abs" },
  // ── Abs section (2026-11-15) ──
  // Bar-hanging moves are camera-tracked (hip angle, side view). JT: hanging
  // knees-to-chest "was tracking my reps perfectly".
  { name: "Hanging Knees to Chest", cue: "Hang from a bar · pull knees to chest · no swinging", emoji: "🧗", cameraTip: "Side view · step back so your whole body and the bar are in frame", group: "abs" },
  { name: "Hanging Leg Raise",      cue: "Hang from a bar · straight legs to hip height",      emoji: "🧗", cameraTip: "Side view · step back so your whole body and the bar are in frame", group: "abs" },
  { name: "Toes to Bar",            cue: "Hang · lats tight · pike your toes up to the bar",   emoji: "🦶", cameraTip: "Side view · step back so the bar and your feet are in frame", group: "abs", beta: true },
  { name: "Lying Knees to Chest",   cue: "On your back · extend legs, then tuck knees to chest", emoji: "🌀", cameraTip: "Place phone to your side on the floor", group: "abs", beta: true },
  { name: "Flutter Kick",     cue: "On your back · small fast kicks · lower back down",    emoji: "🦵", cameraTip: "No tracking — tap to count, or type your number", manual: true, group: "abs" },
  { name: "V-Up",             cue: "Arms and legs up together · touch your toes",          emoji: "✌️", cameraTip: "No tracking — tap to count, or type your number", manual: true, group: "abs" },
  { name: "Russian Twist",    cue: "Lean back 45° · rotate side to side · feet up = harder", emoji: "🔄", cameraTip: "No tracking — tap to count, or type your number", manual: true, group: "abs" },
  // In the Beginner/Advanced ab levels (lib/quickWorkouts.js ABS), so AiRTP can run the whole session.
  { name: "Dead Bug",         cue: "On your back · lower back down · opposite arm + leg reach out", emoji: "🐞", cameraTip: "No tracking — tap to count, or type your number", manual: true, group: "abs" },
  { name: "Plank to Push-Up", cue: "Forearm plank to high plank, one arm at a time · hips still", emoji: "🧱", cameraTip: "No tracking — tap to count, or type your number", manual: true, group: "abs" },
];
const ABS_EXERCISES = ALL_EXERCISES.filter(e => e.group === "abs");

// ── Your own exercises (2026-12-14) ──────────────────────────────────────────
// JT: AiRTP was "missing the ability to add in manual workouts". Any move can
// now be added by name. It runs like Burpee: tap to count or type the number,
// and the entry screen waits for the real count at the end of each set. Kept
// on this phone (localStorage); saved workouts carry the names, and loading a
// saved workout with a move AiRTP doesn't know adds it here instead of
// dropping it.
const CUSTOM_KEY = "artp_custom_exercises";
// "Pike Press" typed in by hand before Pike Push-Up was on the list: camera too.
const customEntry = (name) => /\bpike[\s-]*(press|push)/i.test(name) ? {
  ...ALL_EXERCISES.find(e => e.name === "Pike Push-Up"), name, custom: true,
} : ({
  name, custom: true, manual: true, emoji: "✍️",
  cue: "Your exercise · tap to count, or type your number",
  cameraTip: "No tracking — tap to count, or type your number",
});
function readCustomNames() {
  try {
    const v = JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]");
    return Array.isArray(v) ? v.filter(n => typeof n === "string" && n.trim()) : [];
  } catch (_) { return []; }
}
let CUSTOM_EXERCISES = readCustomNames().map(customEntry);
const allExercises = () => [...ALL_EXERCISES, ...CUSTOM_EXERCISES];
const findEx = (name) => allExercises().find(e => e.name === name);
// One stable object per (original → swapped) pair, so effects keyed on the
// current exercise don't re-run on every render after a swap.
const _swapCache = new Map();
function swappedEntry(orig, ex) {
  const k = `${orig}\u2192${ex.name}`;
  const hit = _swapCache.get(k);
  if (hit && hit.name === ex.name && hit.cue === ex.cue) return hit;
  const v = { ...ex, swappedFrom: orig };
  _swapCache.set(k, v);
  return v;
}
// Returns the names that were new.
function addCustomExercises(names) {
  const known = new Set(allExercises().map(e => e.name.toLowerCase()));
  const added = [];
  for (const raw of names) {
    const n = String(raw || "").trim().slice(0, 40);
    if (!n || known.has(n.toLowerCase())) continue;
    known.add(n.toLowerCase());
    added.push(n);
  }
  if (added.length) {
    CUSTOM_EXERCISES = [...CUSTOM_EXERCISES, ...added.map(customEntry)];
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(CUSTOM_EXERCISES.map(e => e.name))); } catch (_) {}
  }
  return added;
}
function removeCustomExercise(name) {
  CUSTOM_EXERCISES = CUSTOM_EXERCISES.filter(e => e.name !== name);
  try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(CUSTOM_EXERCISES.map(e => e.name))); } catch (_) {}
}
// Match a saved name to a built-in move ignoring case, else keep it as-is.
const canonicalName = (n) => {
  const t = String(n || "").trim();
  const hit = allExercises().find(e => e.name.toLowerCase() === t.toLowerCase());
  return hit ? hit.name : t;
};

// Stable per-name config that forces RepTracker into manual tap mode. Cached so
// RepTracker gets the same object on every render.
const _manualCfgCache = new Map();
function manualConfigFor(name) {
  if (!name) return null;
  if (!allExercises().some(e => e.name === name && e.manual)) return null;
  if (!_manualCfgCache.has(name)) {
    let base = null;
    try { base = matchExercise(name); } catch (_) {}
    _manualCfgCache.set(name, { ...(base || {}), name, mode: "reps", trackable: false });
  }
  return _manualCfgCache.get(name);
}

const TIME_OPTIONS  = [{ label: "30s", seconds: 30 }, { label: "45s", seconds: 45 }, { label: "60s", seconds: 60 }, { label: "90s", seconds: 90 }];
const SETS_OPTIONS  = [1, 2, 3, 4, 5];
const REP_OPTIONS   = [8, 10, 12, 15, 20];
const REST_DEFAULT  = 30;
const SAVE_KEY      = "artp_saved_program";

// Conditioning preset: cardio/explosive movements
// Burpee (2026-12-14): camera-counted Beta, but tap-to-count stays as a backup
// and the set ends on the number-entry screen to correct the count.
const CONDITIONING_EXERCISES = new Set(["Jumping Jack", "High Knee", "Jump Squat", "Butt Kicker", "Burpee"]);

// ── Warm-up routine — optional guided mobility sequence before the ARTP circuit ──
// Light, no-equipment moves to raise heart rate and loosen joints. Each runs on a
// timer and auto-advances; the user can skip any move or the whole warm-up.
const WARMUP_ROUTINE = [
  { name: "Walk in Place",      seconds: 60, emoji: "🚶", cue: "Easy walking march — get the blood moving. Your steps count live", imgKeys: ["running in place", "walk in place", "walking", "march"], showSteps: true },
  { name: "Arm Circles",        seconds: 30, emoji: "🔄", cue: "Big forward then backward circles — loosen the shoulders", imgKeys: ["arm circles", "arm circle"] },
  { name: "Hip Circles",        seconds: 30, emoji: "🌀", cue: "Hands on hips — slow circles each direction", imgKeys: ["hip circles", "hip circle", "hip rotation"] },
  { name: "Bodyweight Squats",  seconds: 30, emoji: "🦵", cue: "Slow and controlled — warm up the knees and hips", imgKeys: ["squat", "air squat", "bodyweight squat"] },
  { name: "Toe Touches",        seconds: 30, emoji: "🙆", cue: "Reach for your toes — gentle hamstring stretch. Tap to count each rep", imgKeys: ["toe touch", "toe touches", "standing toe touch"], countReps: true },
  { name: "Marching High Knees",seconds: 30, emoji: "🏃", cue: "March in place — drive knees up, pump the arms", imgKeys: ["high knee", "high knees", "marching high knees"], showSteps: true },
];
const WARMUP_TOTAL_SECS = WARMUP_ROUTINE.reduce((t, m) => t + m.seconds, 0);

/** Speak a phrase via TTS — safe no-op if speech not available */
function speak(text, rate = 1.05, pitch = 1.05) {
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = rate; u.pitch = pitch; u.volume = 0.9;
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function formatTime(s) {
  const m = Math.floor(s / 60), sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

// ── Exercise Preview Card — shown before each exercise starts ─────────────────
function ExercisePreviewCard({ exercise, setNum, totalSets, onStart, imageUrl, onActiveRecovery, weight = 0, weightUnit = "lb", onWeightChange, autoTrack = false, onToggleAutoTrack, autoArmed = true, onSwap }) {
  // Auto Track only applies to moves the camera can count.
  const camTrackable = !exercise?.manual && (() => { try { return matchExercise(exercise?.name)?.trackable !== false; } catch (_) { return false; } })();
  const showAutoCam = autoTrack && camTrackable;
  // Countdown only runs AFTER user presses START NOW — never auto-launches
  const [started, setStarted] = useState(false);
  const [count,   setCount]   = useState(3);

  useEffect(() => {
    const phrase = totalSets > 1
      ? `Set ${setNum}. Get ready for ${exercise.name}!`
      : `Get ready for ${exercise.name}!`;
    speak(phrase, 1.05, 1.1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Countdown ticks only after button press, then calls onStart at 0
  useEffect(() => {
    if (!started) return;
    if (count <= 0) { onStart(); return; }
    if (count === 1) speak("Go!", 1.1, 1.2);
    const t = setTimeout(() => setCount(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [count, started, onStart]);

  const handleStart = () => {
    setStarted(true);
  };

  // Safe-area: use 56px minimum so notch/punch-hole phones don't clip the header
  return (
    <div className="fixed inset-0 bg-[#020817] overflow-y-auto"
      style={{ zIndex: 99998, paddingTop: "max(env(safe-area-inset-top, 0px), 56px)", paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px + var(--artp-cb-h, 0px))" }}>

      {/* Ghost emoji background */}
      {!imageUrl && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none" style={{ opacity: 0.05 }}>
          <div className="text-[260px] leading-none">{exercise.emoji}</div>
        </div>
      )}

      <div className="flex flex-col items-center min-h-full px-5 gap-3 py-4">

        {/* Exercise name + set badge — always visible at top */}
        <div className="text-center z-10 w-full">
          {!imageUrl && <div className="text-4xl leading-none mb-1">{exercise.emoji}</div>}
          <h2 className="text-3xl font-black text-white">{exercise.name}</h2>
          {totalSets > 1 && (
            <div className="inline-flex items-center gap-2 bg-blue-500/20 border border-blue-500/30 rounded-full px-4 py-1.5 mt-2">
              <Repeat className="w-3.5 h-3.5 text-blue-400" />
              <span className="text-blue-300 text-sm font-bold">Set {setNum} of {totalSets}</span>
            </div>
          )}
        </div>

        {/* START button OR live countdown */}
        {!started ? (
          <motion.button
            onClick={handleStart}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-xs py-5 rounded-2xl font-black text-xl text-white active:scale-95 transition-transform z-10 shadow-lg shadow-green-900/40 flex items-center justify-center gap-2"
            style={{ background: "linear-gradient(135deg, #00c853, #00a9ff)" }}
          >
            <Play className="w-6 h-6 fill-white" />
            START NOW
          </motion.button>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div key={count}
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 1.3, opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="text-[100px] font-black text-white tabular-nums leading-none z-10 drop-shadow-lg">
              {count > 0 ? count : "GO!"}
            </motion.div>
          </AnimatePresence>
        )}

        {/* Swap (2026-12-16): no bar, no dip spot, no bench → pick another move */}
        {onSwap && !started && (
          <div className="z-10 w-full max-w-xs">
            {exercise.swappedFrom && (
              <p className="text-[11px] text-[#00e5ff] text-center mb-1">Swapped in for {exercise.swappedFrom}</p>
            )}
            {gearNeed(exercise.name) && (
              <p className="text-[11px] text-amber-300 text-center mb-1">Needs gear · {gearNeed(exercise.name).label.toLowerCase()}? Swap it.</p>
            )}
            <button onClick={onSwap}
              className="w-full py-3 rounded-2xl border-2 border-[#00e5ff] bg-[#00e5ff]/10 text-[#00e5ff] font-black text-sm flex items-center justify-center gap-2 active:scale-95 transition-transform"
              style={{ minHeight: 48 }}>
              <ArrowLeftRight className="w-5 h-5" /> SWAP EXERCISE
            </button>
          </div>
        )}

        {/* Auto Track switch — right under START so it can be flipped mid-workout */}
        {onToggleAutoTrack && camTrackable && !started && (
          <button onClick={onToggleAutoTrack}
            className={`z-10 w-full max-w-xs flex items-center justify-between rounded-xl border px-3 py-2 ${autoTrack ? "border-green-500/50 bg-green-500/10" : "border-gray-700 bg-[#111]/95"}`}
            style={{ minHeight: 44 }}>
            <span className="flex items-center gap-2 text-xs font-bold text-white">
              <Camera className={`w-4 h-4 ${autoTrack ? "text-green-400" : "text-gray-500"}`} />
              Auto Track <span className="text-gray-400 font-medium">{autoTrack ? "· starts when you're in frame" : "· off"}</span>
            </span>
            <span className={`w-10 h-6 rounded-full p-0.5 transition-colors ${autoTrack ? "bg-green-500" : "bg-gray-700"}`}>
              <span className={`block w-5 h-5 rounded-full bg-white transition-transform ${autoTrack ? "translate-x-4" : ""}`} />
            </span>
          </button>
        )}

        {/* Live camera: get into position; the countdown starts on its own. */}
        {showAutoCam && !started && <AutoTrackCamera onReady={handleStart} armed={autoArmed} />}

        {/* Added weight for this set. Prefilled with the last weight used for
            this exercise; blank = bodyweight. Hidden once the countdown runs. */}
        {onWeightChange && !started && (
          <div className="w-full max-w-xs z-10 bg-[#111]/95 border border-amber-500/30 rounded-2xl p-3">
            <WeightInput value={weight} unit={weightUnit} onChange={onWeightChange} />
          </div>
        )}
        {onWeightChange && started && weight > 0 && (
          <div className="z-10 text-amber-300 text-sm font-bold">{weightLabel(weight, weightUnit)}</div>
        )}

        {/* Exercise image (the live camera takes its place under Auto Track) */}
        {imageUrl && !(showAutoCam && !started) && (
          <div className="w-full max-w-xs rounded-2xl overflow-hidden border border-gray-700 z-10"
            style={{ maxHeight: 180 }}>
            <img src={mediumImg(imageUrl)} alt={exercise.name} decoding="async" className="w-full h-full object-cover" />
          </div>
        )}

        {/* How-to guide card */}
        <div className="bg-[#111]/95 border border-gray-700 rounded-2xl p-4 space-y-2.5 w-full max-w-xs z-10">
          <p className="text-white text-sm font-bold text-center mb-1">How To Perform</p>
          <p className="text-gray-300 text-sm text-center leading-relaxed">{exercise.cue}</p>
          <div className="flex items-center gap-2 bg-yellow-500/10 border border-yellow-500/20 rounded-xl px-3 py-2">
            <Camera className="w-4 h-4 text-yellow-400 flex-shrink-0" />
            <p className="text-yellow-300 text-xs font-medium">{exercise.cameraTip}</p>
          </div>
          {!started && (
            <div className="flex items-center gap-2 bg-green-500/10 border border-green-500/20 rounded-xl px-3 py-2">
              <Target className="w-4 h-4 text-green-400 flex-shrink-0" />
              <p className="text-green-300 text-xs font-medium">{showAutoCam ? "Get into position — it starts by itself, or press START NOW" : "Get into position, then press START NOW"}</p>
            </div>
          )}
        </div>

        {/* Active recovery — available between every exercise (Round 15) */}
        {onActiveRecovery && !started && (
          <button onClick={onActiveRecovery}
            className="z-10 w-full max-w-xs py-3 rounded-2xl border-2 border-[#00a9ff]/50 bg-[#00a9ff]/10 text-[#00a9ff] font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-transform">
            <Footprints className="w-4 h-4" /> ACTIVE RECOVERY — walk · jog · sprint
          </button>
        )}

        {/* Recordings from earlier sets, kept until saved */}
        {!started && <ClipTray />}
      </div>
    </div>
  );
}

// ── Guided Rest Screen — styled to match RestScreen.jsx ──────────────────────
function GuidedRestScreen({ nextExercise, nextImageUrl, prevExercise, nextSetNum, totalSets, isLastExercise, totalSteps, onSkip, onEndWorkout,
  exercises = [], exerciseIndex = 0, currentSet = 1, supersets, onAddSet, onCardioChange, burnSlot = null, onSwapNext }) {
  const [restSecs,     setRestSecs]    = useState(REST_DEFAULT);
  const [cardioMode,   setCardioMode]  = useState(null); // null | a key of CARDIO_TYPES (walk/jog/sprint/mtb/road_bike/swim)
  const [cardioTimer,  setCardioTimer] = useState(0);
  const [cardioTotal,  setCardioTotal] = useState(0);   // total seconds of cardio this rest
  const timerRef    = useRef(null);
  const cardioRef   = useRef(null);
  const endRef      = useRef(Date.now() + REST_DEFAULT * 1000); // wall-clock target
  const frozenRef   = useRef(REST_DEFAULT);                     // remaining while cardio pauses it

  // Rest countdown — wall-clock so it survives screen dim / backgrounding.
  useEffect(() => {
    if (cardioMode) { clearInterval(timerRef.current); return; }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((endRef.current - Date.now()) / 1000));
      setRestSecs(rem);
      if (rem <= 0) clearInterval(timerRef.current);
    };
    tick();
    timerRef.current = setInterval(tick, 250);
    return () => clearInterval(timerRef.current);
  }, [cardioMode]);

  // Adjust rest by seconds (moves the wall-clock target, min 5s).
  const adjustRest = (delta) => {
    const cur = Math.max(0, Math.ceil((endRef.current - Date.now()) / 1000));
    const next = Math.max(5, cur + delta);
    endRef.current = Date.now() + next * 1000;
    setRestSecs(next);
  };

  // Auto-advance when rest hits 0
  useEffect(() => {
    if (restSecs === 0 && !cardioMode) {
      const t = setTimeout(onSkip, 900);
      return () => clearTimeout(t);
    }
  }, [restSecs, cardioMode, onSkip]);

  // Round 14: announce what's coming — delayed so it doesn't cancel the
  // "set complete / take a rest" phrase already being spoken (speak() cancels
  // any in-progress utterance).
  useEffect(() => {
    if (!nextExercise?.name) return;
    const t = setTimeout(() => speak(`Next exercise: ${nextExercise.name}`, 1.05, 1.05), 3200);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Cardio timer
  useEffect(() => {
    if (!cardioMode) return;
    cardioRef.current = setInterval(() => {
      setCardioTimer(s => s + 1);
      setCardioTotal(s => s + 1);
    }, 1000);
    return () => clearInterval(cardioRef.current);
  }, [cardioMode]);

  const startCardio = (type) => {
    frozenRef.current = Math.max(0, Math.ceil((endRef.current - Date.now()) / 1000)); // freeze remaining
    setCardioMode(type);
    onCardioChange?.(type); // burn meter: walking/jogging burns more than standing
    setCardioTimer(0);
    speak(`${cardioVerb(type)}! Let's go!`, 1.1, 1.1);
  };
  const stopCardio  = () => {
    clearInterval(cardioRef.current);
    endRef.current = Date.now() + frozenRef.current * 1000; // resume where it paused
    setCardioMode(null);
    onCardioChange?.(null);
  };

  const urgentRest  = restSecs <= 5 && restSecs > 0;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex flex-col justify-center items-center px-3"
      style={{ zIndex: 99990, paddingBottom: "var(--artp-cb-h, 0px)" }}>

      <motion.div
        initial={{ y: "60%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "60%", opacity: 0 }}
        transition={{ type: "spring", damping: 30, stiffness: 320 }}
        className="bg-gray-900 border border-[#00a9ff]/30 text-white w-full max-w-[560px] flex flex-col overflow-hidden"
        style={{
          maxHeight: "88vh",
          borderRadius: "24px",
        }}>

      {/* drag handle */}
      <div className="w-10 h-1 bg-gray-600 rounded-full mx-auto mt-3 mb-1 flex-shrink-0" />
        <div className="p-4 flex flex-col overflow-hidden">

          {!cardioMode ? (
            <>
              {/* ACTIVE RECOVERY header + timer */}
              <div className="flex-shrink-0">
                <div className="flex items-center justify-between mb-1">
                  <h2 className="text-lg font-black text-[#00a9ff]">ACTIVE RECOVERY</h2>
                  <button onClick={onEndWorkout}
                    className="flex items-center gap-1 text-[10px] text-red-400 font-bold border border-red-500/30 rounded-full px-2.5 py-1">
                    <Square className="w-3 h-3" /> End
                  </button>
                </div>

                {totalSets > 1 && nextSetNum && isLastExercise && (
                  <p className="text-[10px] text-blue-400 font-semibold mb-2">Starting Set {nextSetNum} of {totalSets} after this rest</p>
                )}

                {/* Timer row */}
                <div className="flex items-center justify-center gap-3 mb-2">
                  <div className="flex flex-col gap-1.5">
                    <button onClick={() => adjustRest(-15)} disabled={restSecs <= 5}
                      className="w-9 h-9 bg-red-600/50 hover:bg-red-600 rounded-full flex items-center justify-center transition-colors disabled:opacity-40">
                      <Minus className="w-4 h-4" />
                    </button>
                    <button onClick={() => adjustRest(-30)} disabled={restSecs <= 30}
                      className="w-9 h-9 bg-red-600/50 hover:bg-red-600 rounded-full flex items-center justify-center text-[10px] font-bold transition-colors disabled:opacity-40">
                      -30
                    </button>
                  </div>

                  <div className={`text-6xl font-black tabular-nums ${urgentRest ? "text-red-400 animate-pulse" : restSecs === 0 ? "text-green-400" : "text-white"}`}>
                    {restSecs}s
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <button onClick={() => adjustRest(15)}
                      className="w-9 h-9 bg-blue-600/50 hover:bg-blue-600 rounded-full flex items-center justify-center transition-colors">
                      <Plus className="w-4 h-4" />
                    </button>
                    <button onClick={() => adjustRest(30)}
                      className="w-9 h-9 bg-blue-600/50 hover:bg-blue-600 rounded-full flex items-center justify-center text-[10px] font-bold transition-colors">
                      +30
                    </button>
                  </div>
                </div>

                {/* Cardio progress bar */}
                <div className="mb-2">
                  <p className="text-[10px] text-gray-400 text-center mb-1">Cardio: {cardioTotal}s</p>
                  <div className="h-1.5 bg-gray-700 rounded-full overflow-hidden">
                    <div className="h-full bg-[#00a9ff] transition-all duration-1000"
                      style={{ width: `${Math.min(100, (cardioTotal / REST_DEFAULT) * 100)}%` }} />
                  </div>
                </div>
              </div>

              {/* Exercise cards + cardio */}
              <div className="flex-1 overflow-y-auto min-h-0 space-y-3 mt-2">
                {burnSlot}
                {/* Previous / Up Next cards */}
                <div className="grid grid-cols-2 gap-2">
                  {prevExercise && (
                    <div className="bg-green-600/10 border border-green-500/30 rounded-xl p-3">
                      <p className="text-[9px] text-green-400 font-bold mb-2">✓ DONE</p>
                      <div className="text-2xl mb-1">{prevExercise.emoji}</div>
                      <p className="text-[10px] font-semibold text-white leading-tight">{prevExercise.name}</p>
                    </div>
                  )}
                  {nextExercise ? (
                    <div className="bg-[#00a9ff]/10 border border-[#00a9ff]/30 rounded-xl p-3">
                      <p className="text-[9px] text-[#00a9ff] font-bold mb-2">▶ UP NEXT</p>
                      {nextImageUrl ? (
                        <div className="w-full h-16 rounded-lg overflow-hidden mb-1 bg-black/30">
                          <img src={thumbImg(nextImageUrl)} alt={nextExercise.name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                        </div>
                      ) : (
                        <div className="text-2xl mb-1">{nextExercise.emoji}</div>
                      )}
                      <p className="text-[10px] font-semibold text-white leading-tight">{nextExercise.name}</p>
                      {onSwapNext && (
                        <button onClick={onSwapNext}
                          className="mt-2 w-full py-2 rounded-lg bg-[#00e5ff] text-black text-[11px] font-black flex items-center justify-center gap-1 active:scale-95 transition-transform"
                          style={{ minHeight: 40 }}>
                          <ArrowLeftRight className="w-3.5 h-3.5" /> SWAP
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-3 flex items-center justify-center">
                      <p className="text-yellow-400 text-[10px] font-bold text-center">🏆 Last Set Done!</p>
                    </div>
                  )}
                </div>

                {/* Walk / Jog / Sprint */}
                <p className="text-[10px] text-gray-400 text-center uppercase tracking-widest">Choose cardio or skip</p>
                <div className="grid grid-cols-3 gap-2">
                  <button onClick={() => startCardio('walk')}
                    className="flex flex-col items-center gap-1.5 py-3 rounded-xl border-2 border-green-500 bg-green-600/20 text-green-300 active:scale-95 transition-transform">
                    <Footprints className="w-5 h-5" />
                    <span className="text-[10px] font-black">WALK</span>
                  </button>
                  <button onClick={() => startCardio('jog')}
                    className="flex flex-col items-center gap-1.5 py-3 rounded-xl border-2 border-yellow-500 bg-yellow-600/20 text-yellow-300 active:scale-95 transition-transform">
                    <Route className="w-5 h-5" />
                    <span className="text-[10px] font-black">JOG</span>
                  </button>
                  <button onClick={() => startCardio('sprint')}
                    className="flex flex-col items-center gap-1.5 py-3 rounded-xl border-2 border-red-500 bg-red-600/20 text-red-300 active:scale-95 transition-transform">
                    <Zap className="w-5 h-5" />
                    <span className="text-[10px] font-black">SPRINT</span>
                  </button>
                </div>
                <MoreCardio onPick={startCardio} />

                {/* ── The whole circuit ───────────────────────────────────────
                    Rest is the only moment in a workout with time to read, so
                    this is where the full list belongs: what's done, what's
                    running now, and what's still coming. Adding a set lives here
                    too — it's a decision about the workout, and the only other
                    place it existed was a 10px pill mid-exercise and, wrongly,
                    the completion report after the workout had already ended. */}
                {exercises.length > 0 && (
                  <div className="bg-black/30 border border-white/10 rounded-xl overflow-hidden">
                    <div className="flex items-center justify-between px-3 py-2 border-b border-white/10">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                        This circuit
                      </p>
                      <p className="text-[10px] text-gray-500">
                        Set {currentSet} of {totalSets}
                      </p>
                    </div>

                    <div className="divide-y divide-white/5">
                      {exercises.map((ex, i) => {
                        // `exerciseIndex` is the exercise that just finished, so
                        // everything up to and including it is done this set.
                        const done = i <= exerciseIndex;
                        const isNext = i === exerciseIndex + 1 ||
                          (isLastExercise && currentSet < totalSets && i === 0);
                        return (
                          <div key={ex.name}
                            className={`flex items-center gap-2 px-3 py-1.5 ${isNext ? "bg-[#00a9ff]/10" : ""}`}>
                            <span className={`w-4 text-center text-[10px] font-bold shrink-0 ${
                              done ? "text-green-400" : isNext ? "text-[#00a9ff]" : "text-gray-600"
                            }`}>
                              {done ? "✓" : isNext ? "▶" : i + 1}
                            </span>
                            <span className="text-sm shrink-0">{ex.emoji}</span>
                            <span className={`text-[11px] truncate flex-1 ${
                              done ? "text-gray-500 line-through" : isNext ? "text-white font-semibold" : "text-gray-300"
                            }`}>
                              {ex.name}
                            </span>
                            {supersets?.has?.(ex.swappedFrom || ex.name) && (
                              <span className="text-[8px] font-bold text-purple-300 bg-purple-500/20 rounded px-1 py-0.5 shrink-0">
                                SS
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {onAddSet && (
                      <button onClick={onAddSet}
                        className="w-full min-h-[44px] flex items-center justify-center gap-1.5 text-green-400 text-[11px] font-bold border-t border-white/10 active:bg-white/5 transition-colors">
                        <Plus className="w-3.5 h-3.5" /> ADD ANOTHER SET
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Bottom actions */}
              <div className="flex-shrink-0 grid grid-cols-2 gap-2 border-t border-[#00a9ff]/20 pt-3 mt-3">
                <button onClick={onSkip}
                  className="min-h-[48px] rounded-xl border border-gray-500 text-gray-300 font-bold text-xs hover:bg-gray-700 active:scale-95 transition-transform">
                  SKIP REST
                </button>
                <button onClick={onEndWorkout}
                  className="min-h-[48px] rounded-xl border-2 border-red-500/60 bg-red-600/10 text-red-300 font-bold text-xs active:scale-95 transition-transform">
                  END WORKOUT
                </button>
              </div>
            </>
          ) : (
            <>
              {/* Active cardio view */}
              <div className="flex-shrink-0">
                <h2 className="text-2xl font-black text-[#00a9ff] uppercase text-center mb-2">
                  {cardioVerb(cardioMode)}
                </h2>
                <div className="text-6xl font-black text-[#00a9ff] animate-pulse text-center mb-3 tabular-nums">
                  {formatTime(cardioTimer)}
                </div>
                <div className="flex items-center justify-center gap-2 mb-3">
                  <Footprints className="w-5 h-5 text-gray-400" />
                  <span className="text-2xl font-black text-white">{totalSteps}</span>
                  <span className="text-gray-400 text-sm">total steps</span>
                </div>
                <div className="mb-3">
                  <p className="text-[10px] text-gray-400 text-center">Total Cardio: {cardioTotal}s</p>
                  <div className="h-2 bg-gray-700 rounded-full overflow-hidden mt-1">
                    <div className="h-full bg-[#00a9ff] transition-all duration-1000"
                      style={{ width: `${Math.min(100, (cardioTotal / REST_DEFAULT) * 100)}%` }} />
                  </div>
                </div>
              </div>
              <div className="flex-shrink-0 grid grid-cols-2 gap-2 border-t border-[#00a9ff]/20 pt-3">
                <button onClick={stopCardio}
                  className="min-h-[48px] rounded-xl bg-yellow-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 active:scale-95">
                  <Square className="w-4 h-4" /> STOP & SWITCH
                </button>
                <button onClick={() => { stopCardio(); setTimeout(() => onSkip(), 100); }}
                  className="min-h-[48px] rounded-xl bg-green-500 text-white font-bold text-xs active:scale-95">
                  DONE
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

// ── Mid-Exercise Active Recovery modal ────────────────────────────────────────
function MidExerciseRecovery({ totalSteps, onClose }) {
  const [cardioMode,  setCardioMode]  = useState(null);
  const [cardioTimer, setCardioTimer] = useState(0);
  const cardioRef = useRef(null);

  useEffect(() => {
    if (!cardioMode) return;
    cardioRef.current = setInterval(() => setCardioTimer(s => s + 1), 1000);
    return () => clearInterval(cardioRef.current);
  }, [cardioMode]);

  const startCardio = (type) => { setCardioMode(type); setCardioTimer(0); speak(`${cardioVerb(type)}! Let's go!`, 1.1, 1.1); };
  const stopCardio  = () => { clearInterval(cardioRef.current); setCardioMode(null); };

  return createPortal(
    <motion.div initial={{ opacity: 0, y: 60 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 60 }}
      className="fixed inset-0 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center"
      style={{
        zIndex: 100001,
        padding: 'calc(env(safe-area-inset-top, 16px) + 16px) 16px calc(env(safe-area-inset-bottom, 16px) + 16px)',
      }}>

      <div className="bg-gray-900 border border-[#00a9ff]/40 rounded-2xl w-full max-w-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-[#00a9ff]/20 flex items-center justify-between">
          <h2 className="text-[#00a9ff] font-black text-base">ACTIVE RECOVERY</h2>
          <button onClick={onClose} className="text-gray-400 text-xs border border-gray-600 rounded-full px-3 py-1 font-bold">
            ↩ Resume Exercise
          </button>
        </div>

        {!cardioMode ? (
          <div className="p-4 space-y-3">
            <p className="text-gray-400 text-xs text-center">Choose your recovery activity</p>
            <div className="grid grid-cols-3 gap-2">
              <button onClick={() => startCardio('walk')}
                className="flex flex-col items-center gap-2 py-4 rounded-xl border-2 border-green-500 bg-green-600/20 text-green-300 active:scale-95 transition-transform">
                <Footprints className="w-6 h-6" />
                <span className="text-xs font-black">WALK</span>
              </button>
              <button onClick={() => startCardio('jog')}
                className="flex flex-col items-center gap-2 py-4 rounded-xl border-2 border-yellow-500 bg-yellow-600/20 text-yellow-300 active:scale-95 transition-transform">
                <Route className="w-6 h-6" />
                <span className="text-xs font-black">JOG</span>
              </button>
              <button onClick={() => startCardio('sprint')}
                className="flex flex-col items-center gap-2 py-4 rounded-xl border-2 border-red-500 bg-red-600/20 text-red-300 active:scale-95 transition-transform">
                <Zap className="w-6 h-6" />
                <span className="text-xs font-black">SPRINT</span>
              </button>
            </div>
            <MoreCardio onPick={startCardio} />
            <div className="flex items-center justify-center gap-2 mt-1">
              <Footprints className="w-4 h-4 text-gray-400" />
              <span className="text-white font-black text-lg">{totalSteps}</span>
              <span className="text-gray-400 text-sm">total steps</span>
            </div>
            <button onClick={onClose}
              className="w-full py-3 rounded-xl bg-blue-600 text-white font-black text-sm active:scale-95">
              ↩ Return to Exercise
            </button>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            <p className="text-2xl font-black text-[#00a9ff] text-center uppercase animate-pulse">{cardioVerb(cardioMode)}</p>
            <p className="text-5xl font-black text-white text-center tabular-nums">{formatTime(cardioTimer)}</p>
            <div className="flex items-center justify-center gap-2">
              <Footprints className="w-5 h-5 text-gray-400" />
              <span className="text-white font-black text-2xl">{totalSteps}</span>
              <span className="text-gray-400 text-sm">total steps</span>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <button onClick={stopCardio}
                className="py-3 rounded-xl bg-yellow-500 text-white font-black text-sm active:scale-95">
                ⏹ Switch
              </button>
              <button onClick={() => { stopCardio(); onClose(); }}
                className="py-3 rounded-xl bg-blue-600 text-white font-black text-sm active:scale-95">
                ↩ Resume Exercise
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.div>,
    document.body
  );
}

// ── Exit Confirm Sheet ────────────────────────────────────────────────────────
function ExitConfirmSheet({ onConfirm, onCancel }) {
  return createPortal(
    <div className="fixed inset-0 flex items-end justify-center" style={{ zIndex: 100002, paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onCancel} />
      <motion.div
        initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 300 }}
        className="relative w-full max-w-lg bg-[#111] rounded-t-3xl border-t border-gray-700 px-5 pb-6 pt-5 z-10"
      >
        <div className="w-10 h-1 bg-gray-600 rounded-full mx-auto mb-5" />
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 rounded-2xl bg-red-500/20 border border-red-500/30 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6 text-red-400" />
          </div>
          <div>
            <p className="text-white font-bold text-base">End AI Workout?</p>
            <p className="text-gray-400 text-sm">Your progress will be saved.</p>
          </div>
        </div>
        <div className="space-y-2">
          <button onClick={onConfirm} className="w-full py-3.5 rounded-xl bg-red-600 text-white font-black text-base active:scale-95 transition-transform">End Workout</button>
          <button onClick={onCancel} className="w-full py-3.5 rounded-xl border border-gray-700 text-gray-300 font-semibold text-sm active:scale-95 transition-transform">Keep Going</button>
        </div>
      </motion.div>
    </div>,
    document.body
  );
}

// ── Swap exercise sheet (2026-12-16) ─────────────────────────────────────────
// Jace: "I need a swap exercise button in the middle of the workout ... We
// need the ability to swap out exercises that don't have a pull-up bar,
// hanging bar, or a place to do tricep dip." Opens from the preview card, the
// rest screen's Up Next card and the bottom bar. A move that needs gear gets
// its floor substitutes first. The swap holds for the rest of this workout
// (every remaining set); the saved workout keeps the original.
function SwapSheet({ currentName, originalName, takenNames = [], onPick, onCancel }) {
  const [q, setQ] = useState("");
  const [own, setOwn] = useState("");
  const taken = new Set(takenNames);
  const pool = allExercises().filter(e => e.name !== currentName && !taken.has(e.name));
  const need = gearNeed(currentName);
  const subs = noGearSubs(currentName, pool.map(e => e.name)).map(findEx).filter(Boolean);
  const subNames = new Set(subs.map(e => e.name));
  const ql = q.trim().toLowerCase();
  const rest = pool.filter(e => !subNames.has(e.name) && (!ql || e.name.toLowerCase().includes(ql) || (e.cue || "").toLowerCase().includes(ql)));
  const canRestore = originalName && originalName !== currentName && !taken.has(originalName);
  const addOwn = () => {
    const n = own.trim().slice(0, 40);
    if (!n) return;
    addCustomExercises([n]);
    const hit = allExercises().find(e => e.name.toLowerCase() === n.toLowerCase());
    if (hit) onPick(hit.name);
  };
  const Row = ({ ex, highlight }) => (
    <button onClick={() => onPick(ex.name)}
      className={`w-full flex items-center gap-3 text-left rounded-xl border px-3 py-2.5 active:scale-[0.98] transition-transform ${highlight ? "border-[#00e5ff]/60 bg-[#00e5ff]/10" : "border-gray-700 bg-gray-800/60"}`}
      style={{ minHeight: 52 }}>
      <span className="text-2xl leading-none w-8 text-center">{ex.emoji}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-white text-sm font-bold">{ex.name}</span>
        <span className="block text-gray-400 text-[11px] truncate">{ex.cue}</span>
      </span>
      <ArrowLeftRight className="w-4 h-4 text-[#00e5ff] flex-shrink-0" />
    </button>
  );
  return createPortal(
    <div className="fixed inset-0 flex items-end justify-center" style={{ zIndex: 100002, paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onCancel} />
      <motion.div
        initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 300 }}
        className="relative w-full max-w-lg bg-[#0b1220] rounded-t-3xl border-t border-[#00e5ff]/30 px-4 pt-4 pb-4 z-10 flex flex-col"
        style={{ maxHeight: "88vh" }}>
        <div className="w-10 h-1 bg-gray-600 rounded-full mx-auto mb-3 flex-shrink-0" />
        <div className="flex-shrink-0 mb-3">
          <p className="text-[#00e5ff] text-[11px] font-bold uppercase tracking-widest">Swap exercise</p>
          <p className="text-white text-lg font-black leading-tight">{currentName}</p>
          <p className="text-gray-400 text-xs">The new move takes its place for the rest of this workout.</p>
        </div>
        <div className="flex-1 overflow-y-auto min-h-0 space-y-2 pb-2" style={{ WebkitOverflowScrolling: "touch", overscrollBehavior: "contain" }}>
          {subs.length > 0 && (
            <>
              <p className="text-amber-300 text-xs font-bold pt-1">{need?.label}? Do one of these instead:</p>
              {subs.map(ex => <Row key={ex.name} ex={ex} highlight />)}
            </>
          )}
          {canRestore && findEx(originalName) && (
            <>
              <p className="text-gray-400 text-xs font-bold pt-2">Back to the original</p>
              <Row ex={findEx(originalName)} />
            </>
          )}
          <div className="relative pt-2">
            <Search className="absolute left-3 top-1/2 mt-1 -translate-y-1/2 w-4 h-4 text-gray-500" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search all exercises"
              className="w-full bg-gray-900 border border-gray-700 rounded-xl pl-9 pr-3 py-2.5 text-white text-sm outline-none focus:border-[#00e5ff]/60" />
          </div>
          {rest.map(ex => <Row key={ex.name} ex={ex} />)}
          {rest.length === 0 && <p className="text-gray-500 text-xs text-center py-2">No match. Add it as your own below.</p>}
          <div className="pt-2">
            <p className="text-gray-400 text-xs font-bold mb-1">✍️ Or type your own (tap to count)</p>
            <div className="flex gap-2">
              <input value={own} onChange={e => setOwn(e.target.value)} placeholder="e.g. Superman" maxLength={40}
                onKeyDown={e => { if (e.key === "Enter") addOwn(); }}
                className="flex-1 min-w-0 bg-gray-900 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm outline-none focus:border-[#00e5ff]/60" />
              <button onClick={addOwn} disabled={!own.trim()}
                className="px-4 rounded-xl bg-[#00e5ff] text-black font-black text-sm disabled:opacity-40 active:scale-95">USE</button>
            </div>
          </div>
        </div>
        <button onClick={onCancel} className="flex-shrink-0 mt-2 w-full py-3 rounded-xl border border-gray-700 text-gray-300 font-semibold text-sm active:scale-95 transition-transform">Keep {currentName}</button>
      </motion.div>
    </div>,
    document.body
  );
}

// ── Timer overlay (time mode) ────────────────────────────────────────────────
// 2026-11-15 (JT field test, Lunge): "I don't see the exercise I'm supposed to
// do. What's the name of the exercise?" This bar sits ON TOP of RepTracker's
// own title bar, so the name there was hidden. The name now lives in this bar.
function ExerciseNameRow({ name, emoji }) {
  if (!name) return null;
  return (
    <div className="relative px-3 pb-1.5 bg-black/90 flex items-center justify-center gap-2 border-b border-white/10">
      {emoji && <span className="text-lg leading-none">{emoji}</span>}
      <span className="text-white text-lg font-black tracking-tight truncate max-w-[58%]">{name}</span>
      {/* Live heart-rate graph (2026-11-19): only once a strap is sending. */}
      <HeartRateMini className="absolute right-2 top-0 w-[27%]" />
    </div>
  );
}

function TimerOverlay({ exName, exEmoji, secondsLeft, exerciseIndex, total, setNum, totalSets, elapsedSecs, totalSteps, targetReps, isPaused, onSkip, onPause, onEndWorkout, onActiveRecovery, onAddSet, kcal = 0 }) {
  const urgent = secondsLeft <= 5;
  return createPortal(
    <div className="fixed left-0 right-0 z-[10001]"
      style={{ top: "env(safe-area-inset-top, 0px)" }}>
      <div className="h-1 bg-white/10">
        <div className={`h-1 transition-all duration-1000 ${isPaused ? "bg-yellow-400" : urgent ? "bg-red-400" : "bg-blue-400"}`}
          style={{ width: `${(secondsLeft / 60) * 100}%` }} />
      </div>
      <div className="flex items-center justify-between px-3 py-1.5 bg-black/90 backdrop-blur-sm">
        <div className="flex flex-col items-start">
          <span className="text-white/70 text-[10px] font-semibold">Ex {exerciseIndex + 1}/{total}</span>
          {totalSets > 1 && <span className="text-blue-400 text-[9px]">Set {setNum}/{totalSets}</span>}
          {targetReps > 0 && <span className="text-orange-400 text-[9px] font-bold">Target: {targetReps} reps</span>}
        </div>
        <div className={`text-2xl font-black tabular-nums ${isPaused ? "text-yellow-400" : urgent ? "text-red-400" : "text-white"}`}>
          {isPaused ? "⏸" : `${secondsLeft}s`}
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={onActiveRecovery}
            className="flex items-center gap-0.5 text-[#00a9ff] text-[9px] font-bold border border-[#00a9ff]/40 rounded-full px-1.5 py-0.5 bg-[#00a9ff]/10">
            <Footprints className="w-2.5 h-2.5" />
            <span>{totalSteps}</span>
          </button>
          <BurnChip kcal={kcal} />
          <span className="text-gray-400 text-[9px] font-mono">{formatTime(elapsedSecs)}</span>
          {/* Pause and End moved to the bottom ControlBar: as 10px pills wedged
              against the step counter they were ~20px tall and unhittable. */}
          {!isPaused && <button onClick={onSkip} className="text-white/70 text-[11px] underline px-1 py-1">Skip</button>}
          <button onClick={onAddSet} className="text-green-400 text-[10px] font-bold border border-green-500/30 rounded-full px-2 py-1">+Set</button>
        </div>
      </div>
      <ExerciseNameRow name={exName} emoji={exEmoji} />
    </div>,
    document.body
  );
}

// ── AMRAP top bar ────────────────────────────────────────────────────────────
function AmrapBar({ exName, exEmoji, exerciseIndex, total, setNum, totalSets, elapsedSecs, totalSteps, isSS, isPaused, onPause, onEndWorkout, onActiveRecovery, onAddSet, kcal = 0 }) {
  return createPortal(
    <div className="fixed left-0 right-0 z-[10001]"
      style={{ top: "env(safe-area-inset-top, 0px)" }}>
      <div className="h-1 bg-white/10">
        <div className={`h-1 transition-all duration-300 ${isPaused ? "bg-yellow-400" : "bg-blue-400"}`}
          style={{ width: `${(exerciseIndex / total) * 100}%` }} />
      </div>
      <div className="flex items-center justify-between px-3 py-1.5 bg-black/90 backdrop-blur-sm">
        <div className="flex flex-col items-start">
          <span className="text-white/70 text-[10px] font-semibold">Ex {exerciseIndex + 1}/{total}</span>
          {totalSets > 1 && <span className="text-blue-400 text-[9px]">Set {setNum}/{totalSets}</span>}
        </div>
        <div className={`text-[10px] font-bold uppercase tracking-widest ${isPaused ? "text-yellow-400" : "text-white/60"}`}>
          {isPaused ? "PAUSED" : `AMRAP${isSS ? " · SS" : ""}`}
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={onActiveRecovery}
            className="flex items-center gap-0.5 text-[#00a9ff] text-[9px] font-bold border border-[#00a9ff]/40 rounded-full px-1.5 py-0.5 bg-[#00a9ff]/10">
            <Footprints className="w-2.5 h-2.5" />
            <span>{totalSteps}</span>
          </button>
          <BurnChip kcal={kcal} />
          <span className="text-gray-400 text-[9px] font-mono">{formatTime(elapsedSecs)}</span>
          {/* Pause and End live in the bottom ControlBar now — see TimerOverlay. */}
          <button onClick={onAddSet} className="text-green-400 text-[10px] font-bold border border-green-500/30 rounded-full px-2 py-1">+Set</button>
        </div>
      </div>
      <ExerciseNameRow name={exName} emoji={exEmoji} />
    </div>,
    document.body
  );
}

// ── Bottom control bar ───────────────────────────────────────────────────────
// The four controls that must never be hard to hit: pause, add time, reset the
// timer, end the workout. These used to be 10px pills in the top bar, crammed
// beside the step counter — about a 20px touch target, and on a Z Flip the End
// button sat under the step pill. Fixed to the bottom, 56px tall, clear of the
// gesture bar. Rendered for every active phase, including rest and recovery.
function ControlBar({ isPaused, showTimeControls, showReset = false, onPause, onAddTime, onResetTimer, onEndWorkout, onSwap }) {
  const btn = "flex flex-col items-center justify-center gap-0.5 min-h-[56px] rounded-xl font-bold active:scale-95 transition";

  // Publish our own height as a CSS variable so the screens underneath can keep
  // their bottom controls clear of us. RepTracker's DONE button lives exactly
  // where this bar sits, so without this the bar would cover it.
  const elRef = useRef(null);
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const h = elRef.current?.offsetHeight || 76;
      root.style.setProperty("--artp-cb-h", `${h}px`);
    };
    apply();
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", apply);
    return () => {
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", apply);
      root.style.removeProperty("--artp-cb-h");
    };
  }, []);

  return createPortal(
    <div ref={elRef} className="fixed left-0 right-0 bottom-0 bg-black/90 backdrop-blur-sm border-t border-white/10 px-3 pt-2"
      style={{
        // 100000 puts it above every full-screen workout phase (preview 99998,
        // warm-up 99999, rest 99990) and below the exit sheet and active
        // recovery (both 100001), which must be able to cover it.
        zIndex: 100000,
        paddingBottom: "max(env(safe-area-inset-bottom, 0px), 10px)",
      }}>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${2 + (showTimeControls ? 1 : 0) + (showReset ? 1 : 0) + (onSwap ? 1 : 0)}, minmax(0, 1fr))` }}>
        <button onClick={onPause} aria-label={isPaused ? "Resume workout" : "Pause workout"}
          className={`${btn} ${isPaused ? "bg-green-500 text-black" : "bg-yellow-500 text-black"}`}>
          <span className="text-lg leading-none">{isPaused ? "▶" : "⏸"}</span>
          <span className="text-[10px] uppercase tracking-wide">{isPaused ? "Resume" : "Pause"}</span>
        </button>

        {showTimeControls && (
          <button onClick={onAddTime} aria-label="Add thirty seconds to this exercise"
            className={`${btn} bg-blue-600 text-white`}>
            <span className="text-base leading-none font-black">+30s</span>
            <span className="text-[10px] uppercase tracking-wide">Add time</span>
          </button>
        )}

        {/* 2026-12-16: Reset restarts the set: clock AND rep count (Jace:
            "the reset button needs to reset the clock and the rep count").
            Shown in every working mode, not only timed. */}
        {showReset && (
          <button onClick={onResetTimer} aria-label="Reset this set: clock and rep count"
            className={`${btn} border border-white/25 text-white`}>
            <span className="text-lg leading-none">⟲</span>
            <span className="text-[10px] uppercase tracking-wide">Reset</span>
          </button>
        )}

        {onSwap && (
          <button onClick={onSwap} aria-label="Swap exercise"
            className={`${btn} bg-[#00e5ff] text-black`}>
            <ArrowLeftRight className="w-5 h-5" />
            <span className="text-[10px] uppercase tracking-wide">Swap</span>
          </button>
        )}

        <button onClick={onEndWorkout} aria-label="End workout"
          className={`${btn} bg-red-600 text-white`}>
          <span className="text-lg leading-none">■</span>
          <span className="text-[10px] uppercase tracking-wide">End</span>
        </button>
      </div>
    </div>,
    document.body
  );
}

// ── Score units ───────────────────────────────────────────────────────────────
// Most exercises score in reps. Bear crawl scores in FEET, and before this the
// number went into the same `reps` field and got summed into "Total Reps" — so a
// 20-foot crawl silently inflated the rep total by 20. Every score now carries
// the unit it was measured in, and the rep totals only add up the ones that are
// actually reps.
function unitFor(exerciseName) {
  try { return matchExercise(exerciseName)?.unit === 'ft' ? 'ft' : 'reps'; }
  catch (_) { return 'reps'; }
}
/** Sum of rep-scored entries only. Feet and other units are excluded. */
function sumReps(scores) {
  return (scores || []).reduce((s, e) => s + ((e.unit ?? 'reps') === 'reps' ? (e.reps || 0) : 0), 0);
}
/** Totals per non-rep unit, e.g. { ft: 40 }, for display alongside the rep count. */
function sumByUnit(scores) {
  const out = {};
  (scores || []).forEach(e => {
    const u = e.unit ?? 'reps';
    if (u === 'reps') return;
    out[u] = (out[u] || 0) + (e.reps || 0);
  });
  return out;
}

// ── Completion / Report screen ────────────────────────────────────────────────
function CompletionScreen({ scores, totalSteps, elapsedSecs, totalSets, exerciseCount, onRestart, onExit, onViewAchievements, onAdjustReps, onAdjustWeight, getSaveTemplate, saveName, kcal = null }) {
  const totalReps = sumReps(scores);
  // Volume (weight x counted reps), shown in the person's chosen unit. Sets
  // logged in the other unit are converted; bodyweight sets add nothing.
  const dispUnit = getWeightUnit();
  const volumeOf = (s) => convert(setVolume({ reps: s.reps, weight: s.weight, scoreUnit: s.unit ?? 'reps' }), s.weightUnit === 'kg' ? 'kg' : 'lb', dispUnit);
  const totalVolume = (scores || []).reduce((a, s) => a + volumeOf(s), 0);
  const [editingWeight, setEditingWeight] = useState(null); // score index being edited
  const unitTotals = sumByUnit(scores);   // e.g. { ft: 40 } from bear crawls
  const completedSets = totalSets;
  // Calories: the live burn meter's total (2026-11-18) so the report matches
  // what was on screen; ~8 cal/min only if the meter never ran.
  const calEstimate = kcal > 0 ? Math.round(kcal) : Math.round((elapsedSecs / 60) * 8);

  // Group scores by exercise name. Round 28 keeps each set's INDEX in `scores`
  // alongside its rep count, so the +/- controls can address the exact set.
  const byExercise = {};
  scores.forEach((s, i) => {
    if (!byExercise[s.name]) byExercise[s.name] = [];
    byExercise[s.name].push({ reps: s.reps, idx: i, unit: s.unit ?? 'reps', weight: s.weight || 0, weightUnit: s.weightUnit === 'kg' ? 'kg' : 'lb' });
  });

  // Round 27: share the session as an image. Built from the numbers already on
  // this screen - no new tracking, nothing uploaded, the PNG is drawn on-device.
  const [sharing, setSharing] = useState(false);
  // Round 27b: remembered across sessions AND shared with History's share button,
  // so the choice is made once rather than on every row.
  const [variant, setVariant] = useState(() => getShareVariant());

  const pickVariant = (v) => { setVariant(v); setShareVariant(v); };

  const shareData = () => buildShareData({
    date: new Date(),
    durationSecs: elapsedSecs,
    totalReps,
    steps: totalSteps,
    kcal: calEstimate,
    exerciseCount,
    setCount: completedSets,
    // Sets are objects since Round 28 ({reps, idx, unit, ...}); the card wants
    // plain rep counts, so map them (it used to print "[object Object]").
    exercises: Object.entries(byExercise).map(([name, sets]) => ({
      name,
      total: sets.reduce((a, s) => a + (s.reps || 0), 0),
      sets: sets.map((s) => s.reps || 0),
    })),
  });

  // Report what ACTUALLY happened - never claim "shared" when the sheet was
  // dismissed or when we silently fell back to a download.
  const announce = (result) => {
    if (result === "shared") toast.success("Shared!");
    else if (result === "saved") toast.success("Image saved - share it from your photos");
    else if (result === "copied") toast.success("Workout details copied");
    else if (result === "cancelled") { /* user backed out; say nothing */ }
  };

  const handleShareImage = async () => {
    if (sharing) return;
    setSharing(true);
    try { announce(await shareWorkoutCard(shareData(), variant)); }
    finally { setSharing(false); }
  };

  const handleCopyText = async () => {
    announce(await copyDetails(shareData()));
  };

  return (
    <div className="fixed inset-0 bg-[#020817] flex flex-col overflow-y-auto"
      style={{ zIndex: 99990, paddingTop: "env(safe-area-inset-top, 20px)", paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)" }}>
      <div className="max-w-md mx-auto w-full px-5 pt-6 space-y-5 pb-10">

        {/* Header */}
        <div className="text-center space-y-2">
          <div className="text-6xl">🏆</div>
          <h1 className="text-3xl font-black text-white">Workout Complete!</h1>
          <p className="text-gray-400 text-sm">{exerciseCount} exercises · {completedSets} set{completedSets !== 1 ? "s" : ""} · {formatTime(elapsedSecs)}</p>
        </div>

        <div className="flex justify-center"><ClipTray /></div>

        {/* Stat grid */}
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-[#111] border border-gray-800 rounded-xl p-4 text-center">
            <p className="text-3xl font-black text-blue-400">{totalReps}</p>
            <p className="text-gray-500 text-xs mt-0.5">Total Reps</p>
          </div>
          <div className="bg-[#111] border border-gray-800 rounded-xl p-4 text-center">
            <p className="text-3xl font-black text-green-400">{totalSteps}</p>
            <p className="text-gray-500 text-xs mt-0.5">Steps</p>
          </div>
          <div className="bg-[#111] border border-gray-800 rounded-xl p-4 text-center">
            <p className="text-3xl font-black text-purple-400">{formatTime(elapsedSecs)}</p>
            <p className="text-gray-500 text-xs mt-0.5">Duration</p>
          </div>
          <div className="bg-[#111] border border-gray-800 rounded-xl p-4 text-center">
            <p className="text-3xl font-black text-orange-400">~{calEstimate}</p>
            <p className="text-gray-500 text-xs mt-0.5">Est. Calories</p>
          </div>
          {/* Distance-scored work (bear crawl) gets its own tile rather than
              being folded into Total Reps, where 20 feet read as 20 reps. */}
          {unitTotals.ft > 0 && (
            <div className="bg-[#111] border border-gray-800 rounded-xl p-4 text-center col-span-2">
              <p className="text-3xl font-black text-cyan-400">{unitTotals.ft} ft</p>
              <p className="text-gray-500 text-xs mt-0.5">Crawled</p>
            </div>
          )}
          {totalVolume > 0 && (
            <div className="bg-[#111] border border-amber-500/30 rounded-xl p-4 text-center col-span-2">
              <p className="text-3xl font-black text-amber-400">{fmtNum(Math.round(totalVolume))} {dispUnit}</p>
              <p className="text-gray-500 text-xs mt-0.5">Total Volume (weight × reps)</p>
            </div>
          )}
        </div>

        {/* Per-exercise breakdown */}
        <div className="bg-[#111] border border-gray-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-800 flex items-center gap-2">
            <BarChart2 className="w-4 h-4 text-gray-400" />
            <p className="text-white font-semibold text-sm">Exercise Report</p>
            {/* Explicitly "reps", because ± beside a chip labelled "Set 1" read
                as adding SETS to a finished workout. It corrects the count the
                camera recorded, nothing else. */}
            <p className="text-[10px] text-gray-500 ml-auto">Miscounted? ± fixes reps</p>
          </div>
          <div className="divide-y divide-gray-800">
            {Object.entries(byExercise).map(([name, sets], i) => {
              const ex = findEx(name);
              const total = sets.reduce((a, s) => a + s.reps, 0);
              const u = sets[0]?.unit === 'ft' ? 'ft' : 'reps';
              const exVol = sets.reduce((a, s) => a + volumeOf(s), 0);
              return (
                <div key={i} className="px-4 py-3">
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <span className="text-base">{ex?.emoji || "💪"}</span>
                      <span className="text-white text-sm font-medium">{name}</span>
                    </div>
                    <span className="text-right">
                      <span className="text-blue-400 font-bold text-sm">{total} {u}</span>
                      {exVol > 0 && <span className="block text-amber-400 text-[11px] font-bold">{fmtNum(Math.round(exVol))} {dispUnit} vol</span>}
                    </span>
                  </div>
                  {/* Round 28: every set is correctable. The camera misses shallow
                      reps and double-counts on a wobbly tripod - this is the fix
                      without redoing the set. Shown for single-set exercises too. */}
                  <div className="flex gap-2 flex-wrap mt-1.5">
                    {sets.map((s, si) => (
                      <div key={si}
                        className="flex items-center gap-1 bg-gray-800 rounded-lg pl-2 pr-1 py-0.5">
                        <span className="text-[10px] text-gray-400">Set {si + 1}</span>
                        <span className="text-[11px] text-white font-bold tabular-nums min-w-[1.6em] text-center">{s.reps}</span>
                        <span className="text-[9px] text-gray-500">{u}</span>
                        {u === 'reps' && onAdjustWeight && (
                          <button
                            onClick={() => setEditingWeight(editingWeight === s.idx ? null : s.idx)}
                            aria-label={`Weight for ${name} set ${si + 1}: ${weightLabel(s.weight, s.weightUnit)}. Tap to change.`}
                            className={`text-[10px] font-bold px-1.5 rounded ${s.weight > 0 ? "text-amber-300 bg-amber-500/15" : "text-gray-500 bg-black/30"}`}
                            style={{ minHeight: 24 }}>
                            @{weightLabel(s.weight, s.weightUnit)}
                          </button>
                        )}
                        <button
                          onClick={() => onAdjustReps(s.idx, -1)}
                          aria-label={`Remove one rep from ${name} set ${si + 1}`}
                          className="w-6 h-6 flex items-center justify-center rounded text-gray-400 active:bg-gray-700 active:scale-90 transition-transform"
                          style={{ minHeight: 24 }}>
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => onAdjustReps(s.idx, +1)}
                          aria-label={`Add one rep to ${name} set ${si + 1}`}
                          className="w-6 h-6 flex items-center justify-center rounded text-blue-400 active:bg-gray-700 active:scale-90 transition-transform"
                          style={{ minHeight: 24 }}>
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                  {sets.some(s => s.idx === editingWeight) && (() => {
                    const s = sets.find(x => x.idx === editingWeight);
                    return (
                      <div className="mt-2">
                        <WeightInput compact value={s.weight} unit={s.weightUnit}
                          onChange={(w, wu) => onAdjustWeight(s.idx, w, wu)} />
                        <button onClick={() => setEditingWeight(null)}
                          className="mt-1 text-[11px] text-gray-400 underline">Done</button>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>

        {/* Summary totals */}
        <div className="bg-gradient-to-br from-blue-500/10 to-purple-500/10 border border-blue-500/20 rounded-2xl p-4">
          <p className="text-white font-bold text-sm mb-2">Workout Summary</p>
          <div className="space-y-1.5 text-xs text-gray-400">
            <div className="flex justify-between"><span>Exercises completed</span><span className="text-white font-semibold">{exerciseCount}</span></div>
            <div className="flex justify-between"><span>Sets completed</span><span className="text-white font-semibold">{completedSets}</span></div>
            <div className="flex justify-between"><span>Total reps</span><span className="text-white font-semibold">{totalReps}</span></div>
            {totalVolume > 0 && (
              <div className="flex justify-between"><span>Total volume</span><span className="text-amber-400 font-semibold">{fmtNum(Math.round(totalVolume))} {dispUnit}</span></div>
            )}
            <div className="flex justify-between"><span>Steps during rest</span><span className="text-white font-semibold">{totalSteps}</span></div>
            <div className="flex justify-between"><span>Total time</span><span className="text-white font-semibold">{formatTime(elapsedSecs)}</span></div>
            <div className="flex justify-between"><span>Est. calories burned</span><span className="text-orange-400 font-semibold">~{calEstimate} kcal</span></div>
          </div>
        </div>

        {/* Save as a reusable workout → My Workouts, optionally onto a program day */}
        {getSaveTemplate && <SaveWorkoutPanel defaultName={saveName} getTemplate={getSaveTemplate} />}

        {/* Card shape picker - sits directly above the button it affects, so the
            choice reads as part of sharing rather than a stray setting. */}
        <div className="flex items-center justify-between gap-3 pt-2">
          <span className="text-gray-500 text-xs font-medium">Card shape</span>
          <div role="radiogroup" aria-label="Share card shape"
            className="flex gap-1 p-1 rounded-xl bg-[#111] border border-gray-800">
            {SHARE_VARIANTS.map((v) => {
              const on = variant === v.id;
              return (
                <button key={v.id} role="radio" aria-checked={on}
                  onClick={() => pickVariant(v.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    on ? "bg-[#00a9ff] text-[#04121F]" : "text-gray-400"
                  }`}>
                  {v.label} <span className={on ? "opacity-70" : "opacity-60"}>{v.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Share row - image first, text as the equal-weight alternative */}
        <div className="grid grid-cols-2 gap-3">
          <button onClick={handleShareImage} disabled={sharing}
            className="flex items-center justify-center gap-2 py-3.5 rounded-xl text-white font-bold active:scale-95 transition-transform shadow-lg disabled:opacity-60"
            style={{ background: "linear-gradient(135deg, #00A9FF, #0066cc)", boxShadow: "0 8px 24px rgba(0,169,255,0.30)" }}>
            <Share2 className="w-5 h-5" /> {sharing ? "Building…" : "Share image"}
          </button>
          <button onClick={handleCopyText}
            className="flex items-center justify-center gap-2 py-3.5 rounded-xl border border-gray-700 text-gray-200 font-bold active:scale-95 transition-transform">
            <Copy className="w-5 h-5" /> Copy details
          </button>
        </div>

        <div className="space-y-3">
          <button onClick={onViewAchievements}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-white font-bold active:scale-95 transition-transform shadow-lg"
            style={{ background: "linear-gradient(135deg, #f59e0b, #d97706)", boxShadow: "0 8px 24px rgba(245,158,11,0.35)" }}>
            <Trophy className="w-5 h-5" /> View Achievements &amp; History
          </button>
          <button onClick={onRestart}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-blue-600 text-white font-bold active:scale-95 transition-transform shadow-lg">
            <RotateCcw className="w-5 h-5" /> Run Again
          </button>
          <button onClick={onExit}
            className="w-full py-3 rounded-xl border border-gray-700 text-gray-300 font-semibold text-sm active:scale-95 transition-transform">
            Back to Programs
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Error boundary — prevents blank screen if a child crashes ─────────────────
class ARTPErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div className="fixed inset-0 bg-[#020817] flex flex-col items-center justify-center px-6 text-center"
          style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 48px)" }}>
          <AlertTriangle className="w-14 h-14 text-red-400 mb-4" />
          <h2 className="text-white text-xl font-bold mb-2">Couldn't load workout</h2>
          <p className="text-gray-400 text-sm mb-6">This can happen if the camera or sensors took too long. Try again.</p>
          <div className="flex gap-3">
            <button
              onClick={() => this.setState({ error: null })}
              className="px-6 py-3 rounded-xl bg-green-600 text-white font-bold text-sm"
            >
              ↺ Try Again
            </button>
            <button
              onClick={() => window.history.back()}
              className="px-6 py-3 rounded-xl bg-gray-700 text-white font-bold text-sm"
            >
              ← Go Back
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Main component ────────────────────────────────────────────────────────────
// ── Manual tap counter — for conditioning moves the pose model can't count ──
function ManualRepCounter({ onCount }) {
  const [count, setCount] = React.useState(0);
  const bump = (d) => setCount((c) => { const n = Math.max(0, c + d); onCount(n); return n; });
  return (
    <div className="fixed left-1/2 -translate-x-1/2 z-[99985]"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 104px + var(--artp-cb-h, 0px))" }}>
      <div className="bg-black/80 backdrop-blur-md border border-[#00a9ff]/40 rounded-2xl px-3 py-2 flex items-center gap-3 shadow-2xl">
        <button onClick={() => bump(-1)} aria-label="minus one rep"
          className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white text-2xl font-bold flex items-center justify-center active:scale-95">−</button>
        <div className="text-center min-w-[60px]">
          <div className="text-white text-3xl font-black leading-none tabular-nums">{count}</div>
          <div className="text-[10px] text-gray-400 font-semibold tracking-wider">REPS</div>
        </div>
        <button onClick={() => bump(1)} aria-label="add one rep"
          className="w-14 h-14 rounded-full bg-[#00a9ff] hover:bg-[#0090e0] text-white text-3xl font-black flex items-center justify-center active:scale-95 shadow-lg shadow-[#00a9ff]/30">+</button>
      </div>
    </div>
  );
}

// ── Rep Entry Screen (2026-11-15) ───────────────────────────────────────────
// JT field test: "the burpee... just automatically went to the next exercise.
// Need time to enter the reps." For moves the camera doesn't count (manual +
// conditioning), the end of the set now stops here and WAITS — no timer, no
// auto-advance — until the user saves a number. Shows the exercise sample again
// so you can confirm what you just did. Prefilled with whatever was tapped.
function RepEntryScreen({ exercise, imageUrl, initialReps = 0, setNum, totalSets, onSave }) {
  const [val, setVal] = useState(String(initialReps || 0));
  const n = Math.max(0, parseInt(val, 10) || 0);
  const bump = (d) => setVal(String(Math.max(0, n + d)));
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      className="fixed inset-0 z-[99997] bg-[#020817] flex flex-col overflow-y-auto"
      style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)", paddingBottom: "calc(16px + var(--artp-cb-h, 0px))" }}>
      <div className="px-5 flex-1 flex flex-col items-center gap-4 max-w-md w-full mx-auto">
        <div className="text-center">
          <p className="text-[#00a9ff] text-xs font-bold tracking-widest">SET {setNum}{totalSets > 1 ? ` OF ${totalSets}` : ""} COMPLETE</p>
          <h2 className="text-white text-2xl font-black mt-1">Log your {exercise?.name}</h2>
          <p className="text-gray-400 text-sm">Take your time — nothing moves on until you save.</p>
        </div>

        <div className="relative w-full aspect-video rounded-2xl overflow-hidden border border-white/15 bg-black/40 flex items-center justify-center">
          {imageUrl
            ? <img src={mediumImg(imageUrl)} alt={`${exercise?.name} sample`} decoding="async" className="w-full h-full object-contain" />
            : <div className="text-6xl">{exercise?.emoji}</div>}
          <span className="absolute top-2 left-2 text-[9px] font-bold tracking-widest bg-black/70 text-white/80 px-1.5 py-0.5 rounded">SAMPLE</span>
        </div>
        {exercise?.cue && <p className="text-gray-300 text-xs text-center -mt-2">{exercise.cue}</p>}

        <div className="flex items-center gap-4">
          <button type="button" onClick={() => bump(-1)} aria-label="minus one rep"
            className="w-14 h-14 rounded-full bg-white/10 text-white text-3xl font-bold active:scale-95">−</button>
          <input type="number" inputMode="numeric" pattern="[0-9]*" min="0" max="9999"
            value={val} onFocus={(e) => e.target.select()}
            onChange={(e) => setVal(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
            aria-label="Reps completed"
            className="w-36 text-center text-6xl font-black tabular-nums bg-black/40 text-white rounded-2xl border border-white/20 py-2 outline-none focus:border-[#00a9ff]" />
          <button type="button" onClick={() => bump(1)} aria-label="add one rep"
            className="w-14 h-14 rounded-full bg-[#00a9ff] text-white text-3xl font-black active:scale-95">+</button>
        </div>
        <div className="flex gap-2">
          {[5, 10].map(d => (
            <button key={d} type="button" onClick={() => bump(d)}
              className="px-4 h-10 rounded-xl bg-gray-800 border border-white/10 text-white font-bold active:scale-95">+{d}</button>
          ))}
          <button type="button" onClick={() => setVal("0")}
            className="px-4 h-10 rounded-xl bg-gray-800 border border-white/10 text-gray-400 font-bold active:scale-95">Clear</button>
        </div>

        <button type="button" onClick={() => onSave(n)}
          className="mt-auto w-full h-14 rounded-2xl bg-[#00a9ff] hover:bg-[#0090e0] text-white text-lg font-black shadow-lg shadow-[#00a9ff]/30 active:scale-95">
          SAVE {n} REPS
        </button>
      </div>
    </motion.div>
  );
}

// ── Warm-up Screen — guided timed mobility sequence ──────────────────────────
function WarmupScreen({ onFinish, onSkipAll, imageMap = {}, totalSteps = 0 }) {
  const [idx, setIdx]   = useState(0);
  const [secs, setSecs] = useState(WARMUP_ROUTINE[0].seconds);
  // Round 14: warm-up used to start ticking the moment the screen mounted —
  // no start button, so it blew through arm circles while you set up the phone.
  // Nothing runs until the user presses START WARM-UP.
  const [started, setStarted] = useState(false);
  // Get-ready countdown before each move (2026-10-01, shortened 10-06).
  // Jumping straight from one move's timer into the next gave you no time to
  // read what was coming or get into position.
  //
  // 3 seconds, not the 5 it shipped at: across six moves that was 30 seconds of
  // standing still, and it made the warm-up feel padded. The trade is that the
  // spoken name now has to share the 3 seconds with the digits, so it's been cut
  // to "Next: Toe Touches" — the form cue is on screen to read and doesn't need
  // saying. speak() cancels whatever is already talking, which is why the name
  // goes at 3 and the digits only at 2 and 1.
  const PREP_SECS = 3;
  const [prep, setPrep] = useState(null);   // null = not prepping
  const move = WARMUP_ROUTINE[idx];
  const moveImg = (move.imgKeys || []).map((k) => imageMap[k]).find(Boolean);
  const isLast = idx >= WARMUP_ROUTINE.length - 1;
  // Round 16: tap-to-count reps for stretch moves (Toe Touches), reset per move
  const [moveReps, setMoveReps] = useState(0);
  useEffect(() => { setMoveReps(0); }, [idx]);

  // Prep countdown. Announces the move at the top, then the digits.
  useEffect(() => {
    if (!started || prep === null) return;
    if (prep === PREP_SECS) speak(`Next: ${move.name}`, 1.05, 1.05);
    else if (prep > 0) speak(String(prep), 1.2, 1.2);
    if (prep <= 0) {
      speak("Begin!", 1.1, 1.15);
      setPrep(null);           // hands over to the move timer below
      return;
    }
    const t = setTimeout(() => setPrep((p) => (p === null ? null : p - 1)), 1000);
    return () => clearTimeout(t);
  }, [prep, started, idx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Per-move countdown — PURE decrement only, no side effects. (Round 22: the
  // old version called setIdx/setSecs/onFinish from inside this updater's own
  // callback; an impure functional updater can be invoked more than once by
  // React's setState scheduling, which was firing the advance logic twice per
  // tick and cascading through the rest of the routine. This mirrors the
  // countdown pattern already used correctly above for the 3-2-1 phase.)
  useEffect(() => {
    if (!started || prep !== null) return;   // held while getting ready
    const t = setInterval(() => setSecs((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [started, idx, prep]);

  // Advance once secs actually reaches 0, read from committed state on the
  // next render — never from inside the tick's own updater.
  useEffect(() => {
    if (!started || prep !== null || secs > 0) return;
    if (isLast) { speak("Warm-up complete! Let's go.", 1.1, 1.1); onFinish(); }
    else { goToMove(idx + 1); }
  }, [secs, started, prep]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Move to a step and run its get-ready countdown first. */
  const goToMove = (i) => {
    setIdx(i);
    setSecs(WARMUP_ROUTINE[i].seconds);
    setPrep(PREP_SECS);
  };

  const nextMove = () => {
    if (isLast) onFinish();
    else goToMove(idx + 1);
  };

  /** Skip just the get-ready countdown and start the move now. */
  const skipPrep = () => { setPrep(null); speak("Begin!", 1.1, 1.15); };

  return createPortal(
    <div className="fixed inset-0 bg-[#020817] flex flex-col text-white"
      style={{ zIndex: 99999, paddingTop: "max(env(safe-area-inset-top, 0px), 52px)", paddingBottom: "calc(max(env(safe-area-inset-bottom, 0px), 16px) + var(--artp-cb-h, 0px))" }}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 pb-3">
        <div className="flex items-center gap-2">
          <Flame className="w-5 h-5 text-orange-400" />
          <span className="text-sm font-bold uppercase tracking-widest text-orange-400">Warm-Up</span>
        </div>
        <button onClick={onSkipAll} className="text-gray-400 text-xs font-semibold border border-gray-700 rounded-full px-3 py-1.5 active:scale-95">
          Skip warm-up
        </button>
      </div>

      {/* Progress dots */}
      <div className="flex items-center justify-center gap-1.5 mb-6">
        {WARMUP_ROUTINE.map((_, i) => (
          <span key={i} className={`h-1.5 rounded-full transition-all ${i === idx ? "w-6 bg-orange-400" : i < idx ? "w-1.5 bg-orange-400/60" : "w-1.5 bg-gray-700"}`} />
        ))}
      </div>

      {/* Current move */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
        {moveImg ? (
          <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-2xl overflow-hidden border-2 border-orange-400/40 mb-4 bg-black/30 shadow-lg">
            <img src={mediumImg(moveImg)} alt={move.name} decoding="async" className="w-full h-full object-cover" />
          </div>
        ) : (
          <div className="text-[120px] leading-none mb-4">{move.emoji}</div>
        )}
        <h2 className="text-3xl font-black mb-2">{move.name}</h2>
        <p className="text-gray-400 text-sm max-w-xs leading-relaxed mb-8">{move.cue}</p>
        {started && prep !== null ? (
          /* Get ready — the move's name and image are already above, so this
             just has to say how long until it starts. */
          <>
            <p className="text-orange-300 text-sm font-bold uppercase tracking-widest">Get ready</p>
            <div className="text-8xl font-black tabular-nums text-white leading-none mt-1">
              {prep > 0 ? prep : "GO"}
            </div>
            <button onClick={skipPrep}
              className="mt-5 text-gray-400 text-xs font-semibold border border-gray-700 rounded-full px-4 py-2 active:scale-95">
              Start now
            </button>
          </>
        ) : started ? (
          <>
            <div className="text-7xl font-black tabular-nums text-orange-400">{secs}</div>
            <p className="text-gray-600 text-xs mt-1 uppercase tracking-widest">seconds</p>
            {move.showSteps && (
              <div className="flex items-center gap-2 mt-4 bg-[#00a9ff]/10 border border-[#00a9ff]/40 rounded-2xl px-5 py-2.5">
                <Footprints className="w-5 h-5 text-[#00a9ff]" />
                <span className="text-white font-black text-2xl tabular-nums">{totalSteps}</span>
                <span className="text-gray-400 text-xs font-semibold uppercase">steps</span>
              </div>
            )}
            {move.countReps && (
              <button onClick={() => setMoveReps((r) => r + 1)}
                className="mt-4 flex items-center gap-3 bg-orange-500/15 border-2 border-orange-400/50 rounded-2xl px-6 py-3 active:scale-95 transition-transform">
                <span className="text-orange-300 font-black text-3xl tabular-nums">{moveReps}</span>
                <span className="text-orange-200 text-xs font-bold uppercase tracking-wide text-left">reps<br/>tap to count</span>
              </button>
            )}
          </>
        ) : (
          <p className="text-orange-300/90 text-sm font-semibold max-w-xs">
            {WARMUP_ROUTINE.length} moves · {Math.round(WARMUP_TOTAL_SECS / 60 * 10) / 10} min — timer starts when you press START
          </p>
        )}
      </div>

      {/* Controls */}
      <div className="px-4 space-y-2">
        {started ? (
          <button onClick={nextMove}
            className="w-full py-4 rounded-2xl font-black text-lg text-white active:scale-95 transition-transform flex items-center justify-center gap-2"
            style={{ background: "linear-gradient(135deg, #f97316, #ea580c)", boxShadow: "0 8px 24px rgba(249,115,22,0.35)" }}>
            <SkipForward className="w-5 h-5" /> {isLast ? "Start Workout" : "Next Move"}
          </button>
        ) : (
          <button onClick={() => { setStarted(true); setPrep(PREP_SECS); }}
            className="w-full py-4 rounded-2xl font-black text-lg text-white active:scale-95 transition-transform flex items-center justify-center gap-2"
            style={{ background: "linear-gradient(135deg, #f97316, #ea580c)", boxShadow: "0 8px 24px rgba(249,115,22,0.35)" }}>
            <Flame className="w-5 h-5" /> START WARM-UP
          </button>
        )}
        <p className="text-gray-600 text-[11px] text-center">
          {!started ? "Get in position, then start when ready"
            : prep !== null ? `Next: ${move.name} · ${move.seconds}s`
            : `Move ${idx + 1} of ${WARMUP_ROUTINE.length} · auto-advances`}
        </p>
      </div>
    </div>,
    document.body
  );
}

// ── Crash-safe session snapshot ─────────────────────────────────────────────
// A phone call, a notification, or Android reclaiming memory from a
// camera-heavy page destroys this component and every useState in it. The
// exercise SELECTION was already persisted below; the work in progress was
// not, so a backgrounded workout came back empty and the set was lost.
// We snapshot the live state on every meaningful change and whenever the page
// is hidden, then offer to resume it from the setup screen.
const SESSION_KEY = "artp_active_session";
const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000; // a snapshot older than this is stale

function readSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || s.v !== 1) return null;
    if (Date.now() - (s.savedAt || 0) > SESSION_MAX_AGE_MS) return null;
    // Only worth offering if actual work happened.
    const didWork = (Array.isArray(s.scores) && s.scores.length > 0) || s.elapsedSecs > 0;
    return didWork ? s : null;
  } catch { return null; }
}

function clearSession() {
  try { localStorage.removeItem(SESSION_KEY); } catch {}
}

function ARTPWorkoutInner() {
  const navigate = useNavigate();

  // ── Setup state ─────────────────────────────────────────────────
  const [phase,          setPhase]         = useState("setup");
  const [mode,           setMode]          = useState(null);
  // An interrupted workout found at mount — drives the Resume card on setup.
  const [resumable,      setResumable]     = useState(() => readSession());

  // Chrome control. The setup screen is an ordinary page and keeps the bottom
  // tab bar; everything from warm-up onward is immersive and hides it.
  // Layout.jsx listens for this event.
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("rns:immersive", { detail: phase !== "setup" })
    );
  }, [phase]);

  // Always hand the chrome back when this page unmounts.
  useEffect(
    () => () =>
      window.dispatchEvent(new CustomEvent("rns:immersive", { detail: false })),
    []
  );
  const [timePerEx,      setTimePerEx]     = useState(45);
  const [totalSets,      setTotalSets]     = useState(3);

  // Lazy-init directly from localStorage — no useEffect race condition
  const [selected, setSelected] = useState(() => {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const { selectedNames } = JSON.parse(raw);
        if (Array.isArray(selectedNames) && selectedNames.length > 0)
          return new Set(selectedNames);
      }
    } catch {}
    return new Set(ALL_EXERCISES.map(e => e.name));
  });

  const [supersets, setSupersets] = useState(() => {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const { supersetNames } = JSON.parse(raw);
        if (Array.isArray(supersetNames)) return new Set(supersetNames);
      }
    } catch {}
    return new Set();
  });

  const [savedName,      setSavedName]     = useState(() => localStorage.getItem(SAVE_KEY + "_name") || "");
  const [showSaveInput,  setShowSaveInput] = useState(false);
  const [saveNameInput,  setSaveNameInput] = useState("");

  // ── Working state ───────────────────────────────────────────────
  const [exerciseIndex,  setExerciseIndex]  = useState(0);
  const [currentSet,     setCurrentSet]     = useState(1);
  const [countdownSecs,  setCountdownSecs]  = useState(3);
  const [timerSecs,      setTimerSecs]      = useState(45);
  // False while the tracker is still calibrating (bear crawl), so the timed
  // countdown waits for "Go" (doc 51, rebuilt 2026-12-14).
  const [trackerArmed,   setTrackerArmed]   = useState(true);
  useEffect(() => { if (phase !== "working") setTrackerArmed(true); }, [phase]);
  const [scores,         setScores]         = useState([]); // { name, reps, set, isSuperset, unit, weight, weightUnit }
  // Added weight for the set about to be done (0 = bodyweight). The ref is what
  // finishExercise reads, so a timer expiry can never record a stale weight.
  const [setWeight,      setSetWeight]      = useState({ weight: 0, unit: getWeightUnit() });
  const setWeightRef = useRef({ weight: 0, unit: getWeightUnit() });
  const [totalSteps,     setTotalSteps]     = useState(0);
  const [elapsedSecs,    setElapsedSecs]    = useState(0);
  const [showExitSheet,  setShowExitSheet]  = useState(false);
  // Round 22: pause is tracked as a SET OF REASONS ('manual', 'recovery', …)
  // instead of one boolean. Each source can only ever add/remove its OWN
  // reason — the manual pause button never touches 'recovery' and vice versa —
  // so one source finishing can't clobber a pause the other source started.
  // The workout is paused iff the set is non-empty; showMidRest (whether the
  // active-recovery modal is mounted) is derived from the 'recovery' reason so
  // there's a single source of truth instead of two booleans that can drift.
  const [pauseReasons,   setPauseReasons]   = useState(() => new Set());
  const isPaused    = pauseReasons.size > 0;
  const showMidRest = pauseReasons.has("recovery");
  const addPauseReason = useCallback((reason) => {
    setPauseReasons(prev => (prev.has(reason) ? prev : new Set(prev).add(reason)));
  }, []);
  const removePauseReason = useCallback((reason) => {
    setPauseReasons(prev => (prev.has(reason) ? new Set([...prev].filter(r => r !== reason)) : prev));
  }, []);
  const [targetRepsPerEx, setTargetRepsPerEx] = useState(12);
  const [repGoalPerEx,   setRepGoalPerEx]   = useState(20); // used in "goal" mode
  const [warmupEnabled,  setWarmupEnabled]  = useState(() => localStorage.getItem("artp_warmup") === "1");
  const [autoTrack,      setAutoTrackState] = useState(() => getAutoTrack());
  const toggleAutoTrack = useCallback(() => {
    setAutoTrackState(v => { const nv = !v; saveAutoTrack(nv); return nv; });
  }, []);

  const timerRef      = useRef(null);
  const elapsedRef    = useRef(null);
  const pendingReps   = useRef(0);
  const aiRepsRef     = useRef(0);   // live count from RepTracker (Round 15)
  const manualRepsRef = useRef(0);   // live count from ManualRepCounter
  const [entryDraft, setEntryDraft] = useState(0); // prefill for the rep-entry screen
  const stepBaseRef   = useRef(0);
  const stepLastRef   = useRef(0);
  const exImageMapRef = useRef({}); // exercise name → image_url from backend

  // Fetch exercise images from backend once on mount (best-effort, no-op on failure)
  useEffect(() => {
    base44.entities.Exercise.list().then(list => {
      const map = {};
      list.forEach(ex => {
        if (ex.name && ex.image_url) map[ex.name.toLowerCase()] = ex.image_url;
      });
      exImageMapRef.current = map;
    }).catch(() => {});
  }, []);

  // Mid-workout swaps (2026-12-16): original name → swapped-in name. Kept apart
  // from `selected` because activeList follows the library order, so renaming
  // a selected move would move it to another slot.
  const [swaps, setSwaps] = useState({});
  const baseList   = allExercises().filter(e => selected.has(e.name));
  const activeList = baseList.map(e => {
    const to = swaps[e.name];
    const ex = to && findEx(to);
    return ex ? swappedEntry(e.name, ex) : e;
  });
  const isSSEx     = (ex) => !!ex && supersets.has(ex.swappedFrom || ex.name);
  const currentEx  = activeList[exerciseIndex];
  const isLastEx   = exerciseIndex === activeList.length - 1;

  // ── Live burn meter (2026-11-18) ──────────────────────────────────────────
  const [restCardio, setRestCardio] = useState(null); // walk/jog/sprint picked on the rest screen
  useEffect(() => { if (phase !== "rest") setRestCardio(null); }, [phase]);
  const burnStats = useBodyStats();
  const burnMet = phase === "rest" ? (restCardio ? metForCardio(restCardio) : MET.rest) : metForExercise(currentEx?.name);
  const burn = useBurnTracker({
    running: (phase === "working" || phase === "rest") && !isPaused,
    met: burnMet, weightLbs: burnStats.weightLbs,
  });

  // (saved selection is loaded directly in lazy state initialisers above)

  // ── Crash-safe snapshot of the live workout ─────────────────────────────
  // Mirrored into a ref every render so the hidden/pagehide handlers below
  // always flush the CURRENT values, not the ones captured when they bound.
  const sessionRef = useRef(null);
  sessionRef.current = {
    v: 1, savedAt: Date.now(), phase, mode,
    exerciseIndex, currentSet, totalSets, timePerEx, timerSecs,
    elapsedSecs, totalSteps, scores,
    selectedNames: [...selected], supersetNames: [...supersets], swaps,
    targetRepsPerEx, repGoalPerEx,
  };

  const writeSession = useCallback(() => {
    const s = sessionRef.current;
    if (!s || s.phase === "setup" || s.phase === "done") return;
    try { localStorage.setItem(SESSION_KEY, JSON.stringify({ ...s, savedAt: Date.now() })); } catch {}
  }, []);

  // Meaningful changes only. Deliberately NOT keyed on elapsedSecs: that ticks
  // every second and would hammer localStorage for no benefit — the interval
  // below keeps the clock and step count fresh instead.
  useEffect(() => { writeSession(); },
    [phase, mode, exerciseIndex, currentSet, scores, totalSteps, swaps, writeSession]);

  // The moments that actually matter: a call, a notification, or the screen
  // locking. pagehide also fires on the process teardown visibilitychange can
  // miss, which is exactly how a workout got lost.
  useEffect(() => {
    const flush = () => writeSession();
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    const id = setInterval(flush, 10000);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
      clearInterval(id);
    };
  }, [writeSession]);

  // Restore an interrupted workout. Comes back PAUSED on purpose: the camera
  // needs re-acquiring and nobody wants reps counting while the phone is still
  // being picked up.
  const resumeSession = () => {
    const s = resumable;
    if (!s) return;
    if (Array.isArray(s.selectedNames) && s.selectedNames.length) setSelected(new Set(s.selectedNames));
    if (Array.isArray(s.supersetNames)) setSupersets(new Set(s.supersetNames));
    setSwaps(s.swaps && typeof s.swaps === "object" ? s.swaps : {});
    setMode(s.mode ?? null);
    setExerciseIndex(s.exerciseIndex ?? 0);
    setCurrentSet(s.currentSet ?? 1);
    setTotalSets(s.totalSets ?? 3);
    setTimePerEx(s.timePerEx ?? 45);
    setTimerSecs(s.timerSecs ?? s.timePerEx ?? 45);
    setElapsedSecs(s.elapsedSecs ?? 0);
    setTotalSteps(s.totalSteps ?? 0);
    setScores(Array.isArray(s.scores) ? s.scores : []);
    setTargetRepsPerEx(s.targetRepsPerEx ?? 12);
    setRepGoalPerEx(s.repGoalPerEx ?? 20);
    setResumable(null);
    addPauseReason("manual");
    setPhase(s.phase === "rest" ? "rest" : "working");
    speak("Workout resumed. Press play when you are ready.", 1.05, 1.05);
  };

  const discardSession = () => { clearSession(); setResumable(null); };

  // Elapsed timer — stops when paused
  useEffect(() => {
    if ((phase === "working" || phase === "rest") && !isPaused) {
      elapsedRef.current = setInterval(() => setElapsedSecs(s => s + 1), 1000);
    } else {
      clearInterval(elapsedRef.current);
    }
    return () => clearInterval(elapsedRef.current);
  }, [phase, isPaused]);

  // What gets saved as a reusable workout: the exercise list plus the AiRTP
  // settings, so "Start" brings back the same session.
  const buildArtpTemplate = () => ({
    source: "artp",
    exercises: allExercises().filter(e => selected.has(e.name)).map(e => ({
      exercise_name: e.name,
      sets: totalSets,
      target_reps: mode === "goal" ? repGoalPerEx : mode === "time" ? targetRepsPerEx : 0,
      target_time: mode === "time" ? timePerEx : 0,
      superset_with_next: supersets.has(e.name),
    })),
    artpSettings: { ...(mode ? { mode } : {}), totalSets, timePerEx, repGoalPerEx, targetRepsPerEx },
  });

  // The quick "Reload" slot on this screen (this phone only).
  const saveLocalSlot = (nm) => {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ selectedNames: [...selected], supersetNames: [...supersets] }));
    localStorage.setItem(SAVE_KEY + "_name", nm);
    setSavedName(nm);
  };

  const saveProgram = (name) => {
    const nm = name?.trim() || "My ARTP";
    saveLocalSlot(nm);
    setShowSaveInput(false);
    setSaveNameInput("");
    // 2026-10-29: also a real SavedWorkout, so it's in My Workouts on every
    // device and can go on a day in My Programs. (The local slot stays as the
    // quick "Reload" on this screen.)
    saveWorkoutTemplate({ name: nm, ...buildArtpTemplate() })
      .then(() => toast.success(`Saved "${nm}" — find it in My Workouts`))
      .catch(() => toast.error("Saved on this phone only — couldn't reach your account"));
  };

  // ── Ab programs / single move: /ARTPWorkout?abs=<id> or ?ex=<name> ──────
  // Launched from the Abs page (2026-11-15). Loads the moves + 3 sets + mode;
  // the user still presses START so they can set the phone up first.
  useEffect(() => {
    let params = null;
    try { params = new URLSearchParams(window.location.search); } catch (_) { return; }
    const absId = params.get("abs");
    const exName = params.get("ex");
    if (absId) {
      const p = findAbProgram(absId);
      if (!p) return;
      const names = p.exercises.filter(n => ALL_EXERCISES.some(a => a.name === n));
      if (!names.length) return;
      setSelected(new Set(names));
      setSupersets(new Set());
      setTotalSets(p.sets || 3);
      if (p.mode) setMode(p.mode);
      if (p.repGoal) setRepGoalPerEx(p.repGoal);
      if (p.timePerEx) setTimePerEx(p.timePerEx);
      setSavedName(p.name);
      toast.success(`Loaded "${p.name}" · ${p.sets || 3} sets — press START`);
    } else if (exName && allExercises().some(a => a.name === exName)) {
      setSelected(new Set([exName]));
      setSupersets(new Set());
      setTotalSets(3);
      toast.success(`Loaded ${exName} · 3 sets — pick a mode and press START`);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Start a saved AiRTP workout: /ARTPWorkout?saved=<id> ────────────────
  useEffect(() => {
    let id = null;
    try { id = new URLSearchParams(window.location.search).get("saved"); } catch (_) {}
    if (!id) return;
    (async () => {
      try {
        const rows = await base44.entities.SavedWorkout.filter({ id });
        const w = rows?.[0];
        if (!w) { toast.error("That saved workout wasn't found"); return; }
        // Moves AiRTP doesn't have become your own (tap-to-count) moves
        // instead of being dropped (2026-12-14).
        const names = [...new Set((w.exercises || []).map(e => canonicalName(e.exercise_name)).filter(Boolean))];
        if (!names.length) { toast.error("That saved workout has no exercises"); return; }
        const added = addCustomExercises(names);
        if (added.length) bumpCustom();
        setSelected(new Set(names));
        setSupersets(new Set((w.exercises || []).filter(e => e.superset_with_next).map(e => e.exercise_name)));
        const st = w.artp_settings || {};
        if (st.totalSets || w.exercises?.[0]?.sets) setTotalSets(st.totalSets || w.exercises[0].sets);
        if (st.timePerEx) setTimePerEx(st.timePerEx);
        if (st.repGoalPerEx) setRepGoalPerEx(st.repGoalPerEx);
        if (st.targetRepsPerEx) setTargetRepsPerEx(st.targetRepsPerEx);
        if (st.mode) setMode(st.mode);
        setSavedName(w.name);
        toast.success(`Loaded "${w.name}" — press START`);
      } catch (_) {
        toast.error("Couldn't load that saved workout");
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore exercise selection from the last saved snapshot
  const reloadSaved = () => {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const { selectedNames, supersetNames } = JSON.parse(raw);
      if (Array.isArray(selectedNames) && selectedNames.length > 0) setSelected(new Set(selectedNames));
      if (Array.isArray(supersetNames)) setSupersets(new Set(supersetNames));
    } catch {}
  };

  const clearSaved = () => {
    localStorage.removeItem(SAVE_KEY);
    localStorage.removeItem(SAVE_KEY + "_name");
    setSavedName("");
    setSelected(new Set(ALL_EXERCISES.map(e => e.name)));
    setSupersets(new Set());
  };

  const chooseForMe = () => {
    const count = 6 + Math.floor(Math.random() * 7);
    setSelected(new Set(shuffle(ALL_EXERCISES).slice(0, count).map(e => e.name)));
    setSupersets(new Set());
  };

  // Re-render when your own moves change (they live in a module-level list).
  const [, setCustomVersion] = useState(0);
  const bumpCustom = () => setCustomVersion(v => v + 1);
  const [customName, setCustomName] = useState("");
  const addCustom = () => {
    const n = customName.trim();
    if (!n) return;
    const known = findEx(canonicalName(n));
    const name = known ? known.name : n.slice(0, 40);
    if (!known) addCustomExercises([name]);
    setSelected(prev => new Set([...prev, name]));
    setCustomName("");
    bumpCustom();
    toast.success(known ? `${name} is already in the list — selected it` : `Added ${name} · tap to count or type your reps`);
  };
  const deleteCustom = (name) => {
    removeCustomExercise(name);
    setSelected(prev => { const s = new Set(prev); s.delete(name); return s; });
    setSupersets(prev => { const s = new Set(prev); s.delete(name); return s; });
    bumpCustom();
  };

  const toggleExercise = (name) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(name)) { if (next.size <= 1) return prev; next.delete(name); }
      else next.add(name);
      return next;
    });
  };

  const toggleSuperset = (name) => {
    setSupersets(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };

  // Round 28: id of the WorkoutSession row this workout created, so rep
  // corrections can be written back. Null until the session actually saves.
  const savedSessionIdRef = useRef(null);
  const resaveTimerRef = useRef(null);
  const pendingResaveRef = useRef(null);

  const writeCorrections = async (snapshot) => {
    if (!savedSessionIdRef.current) return;
    try {
      const { exercises, totalVolumeLbs } = buildExercisesWithSets(snapshot);
      await base44.entities.WorkoutSession.update(savedSessionIdRef.current, {
        total_reps: sumReps(snapshot),
        exercises_completed: exercises,
        total_volume_lbs: totalVolumeLbs,
      });
    } catch (_) {
      // Non-fatal: the on-screen report is still correct for this session.
    }
  };

  // ── Save ARTP session to backend so History & Achievements track it ──────────
  // NOTE: declared BEFORE finishExercise so it is initialised when finishExercise's
  // dependency array is evaluated (avoids temporal-dead-zone ReferenceError crash).
  const saveArtpSession = useCallback(async (finalScores, finalSteps, finalElapsed) => {
    try {
      // Reps only — a bear crawl's feet must not land in total_reps, which feeds
      // History, streaks and achievements.
      const totalReps = sumReps(finalScores);
      const calEstimate = burn.totalRef.current > 0 ? Math.round(burn.totalRef.current) : Math.round((finalElapsed / 60) * 8);
      // Per-set reps + weight, and volume in lbs (weights.js).
      const { exercises: exercisesCompleted, totalVolumeLbs } = buildExercisesWithSets(finalScores);

      // Round 28: keep the created record's id so rep corrections made on the
      // completion screen can be written back instead of being display-only.
      // createProWorkout re-checks the Pro entitlement server-side.
      const createdId = (await base44.functions.invoke('createProWorkout', { action: 'session', data: {
        start_time: new Date(Date.now() - finalElapsed * 1000).toISOString(),
        end_time: new Date().toISOString(),
        duration: finalElapsed,
        total_reps: totalReps,
        calories_burned: calEstimate,
        exercises_completed: exercisesCompleted,
        total_volume_lbs: totalVolumeLbs,
        cardio_analytics: {
          total_steps: finalSteps,
          total_distance_miles: Math.round((finalSteps / 2100) * 100) / 100,
          walk: { count: 0, total_time: 0, total_steps: 0, total_distance_miles: 0 },
          jog:  { count: 0, total_time: 0, total_steps: 0, total_distance_miles: 0 },
          sprint: { count: 0, total_time: 0, total_steps: 0, longest_sprint: 0, shortest_sprint: 0 },
        } } })).data?.id;
      if (createdId) {
        savedSessionIdRef.current = createdId;
        // A correction made while the create was in flight.
        if (pendingResaveRef.current) {
          const snap = pendingResaveRef.current;
          pendingResaveRef.current = null;
          writeCorrections(snap);
        }
      }

      // Update streak
      const { updateStreak } = await import('@/components/services/streakManager');
      const user = await base44.auth.me();
      await updateStreak(user);
    } catch (_) {
      // Non-fatal — workout was still completed
    }
  }, []);

  // ── Advance / finish helpers ─────────────────────────────────────
  const finishExercise = useCallback((reps) => {
    clearInterval(timerRef.current);
    const w = unitFor(currentEx.name) === 'reps' ? setWeightRef.current : { weight: 0, unit: setWeightRef.current.unit };
    const newScore = { name: currentEx.name, reps: reps || 0, set: currentSet, isSuperset: isSSEx(currentEx), unit: unitFor(currentEx.name), weight: w.weight || 0, weightUnit: w.unit };
    setScores(prev => {
      const updated = [...prev, newScore];
      if (isLastEx && currentSet >= totalSets) {
        // Workout naturally complete — save to backend
        clearInterval(elapsedRef.current);
        setElapsedSecs(e => {
          saveArtpSession(updated, totalSteps, e);
          return e;
        });
      }
      return updated;
    });

    if (isLastEx) {
      if (currentSet < totalSets) {
        speak(`Set ${currentSet} complete! Take a rest.`, 1.05, 1.05);
        setPhase("rest");
      } else {
        speak("Workout complete! Amazing work!", 1.1, 1.1);
        clearInterval(elapsedRef.current);
        setPhase("done");
      }
    } else {
      speak("Rest. Get ready for next exercise.", 1.05, 1.05);
      setPhase("rest");
    }
  }, [currentEx, isLastEx, supersets, currentSet, totalSets, totalSteps, saveArtpSession]);

  // ── End of a set (2026-11-15) ──────────────────────────────────────────
  // Every "set is over" path (timer hits 0, SKIP, DONE, goal reached) comes
  // through here. Camera-counted moves record and move on as before. Moves the
  // camera does NOT count (manual: Burpee, Mountain Climber, Sit-Up, ... and
  // the tap-assisted conditioning moves) go to the "entry" phase and wait for
  // the user to save a number. "entry" is its own phase so the working-phase
  // timer can't re-fire finishExercise while the screen is up.
  const needsRepEntry = useCallback((ex) => {
    if (!ex || unitFor(ex.name) !== "reps") return false;
    if (ex.manual || CONDITIONING_EXERCISES.has(ex.name)) return true;
    try { return matchExercise(ex.name)?.trackable === false; } catch (_) { return false; }
  }, []);

  const endSet = useCallback((reps) => {
    clearInterval(timerRef.current);
    if (needsRepEntry(currentEx)) {
      setEntryDraft(Math.max(reps || 0, manualRepsRef.current || 0, pendingReps.current || 0));
      setPhase("entry");
      speak(`Set done. Enter your ${currentEx.name} reps.`, 1.05, 1.05);
      return;
    }
    finishExercise(reps);
  }, [currentEx, needsRepEntry, finishExercise]);
  const endSetRef = useRef(endSet);
  endSetRef.current = endSet;

  const saveEnteredReps = useCallback((n) => {
    pendingReps.current = n;
    finishExercise(n);
  }, [finishExercise]);

  const advanceToNext = useCallback(() => {
    pendingReps.current = 0;
    aiRepsRef.current = 0;
    manualRepsRef.current = 0;
    if (isLastEx && currentSet < totalSets) {
      // Start next set
      setCurrentSet(s => s + 1);
      setExerciseIndex(0);
      setTimerSecs(timePerEx);
      setPhase("preview");
    } else if (!isLastEx) {
      setExerciseIndex(exerciseIndex + 1);
      setTimerSecs(timePerEx);
      setPhase("preview");
    }
  }, [exerciseIndex, isLastEx, currentSet, totalSets, timePerEx]);

  // Countdown 3-2-1
  useEffect(() => {
    if (phase !== "countdown") return;
    if (countdownSecs <= 0) { setPhase("preview"); return; }
    const t = setTimeout(() => setCountdownSecs(s => s - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, countdownSecs]);

  // Per-exercise timed countdown — stops when paused
  useEffect(() => {
    if (phase !== "working" || mode !== "time") return;
    if (isPaused || !trackerArmed) { clearInterval(timerRef.current); return; }
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setTimerSecs(s => {
        // Pure updater (2026-11-15) — the end-of-set call lives in the effect
        // below, so React's double-invoked updaters can't fire it twice.
        if (s <= 1) { clearInterval(timerRef.current); return 0; }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current);
  }, [phase, mode, exerciseIndex, currentSet, isPaused, trackerArmed]);

  useEffect(() => {
    if (phase === "working" && mode === "time" && timerSecs === 0) endSetRef.current(pendingReps.current);
  }, [phase, mode, timerSecs]);

  // Audible time cues (Round 15) — the tiny top-bar timer can't be read from a
  // tripod across the room; the camera view now shows a big countdown too.
  useEffect(() => {
    if (phase !== "working" || mode !== "time" || isPaused) return;
    if (timerSecs === 10) speak("10 seconds", 1.1, 1.1);
    else if (timerSecs > 0 && timerSecs <= 3) speak(String(timerSecs), 1.2, 1.2);
  }, [timerSecs, phase, mode, isPaused]);

  // Release the shared camera when the session ends (and on unmount) — during
  // the workout the stream stays alive so iOS asks for permission only once.
  useEffect(() => {
    if (phase === "setup" || phase === "done") releaseSharedCamera();
  }, [phase]);
  useEffect(() => () => releaseSharedCamera(), []);

  const handleStart = () => {
    if (!mode || activeList.length === 0) return;
    setExerciseIndex(0); setCurrentSet(1); setScores([]); setSwaps({});
    setCountdownSecs(3); setTimerSecs(timePerEx);
    setElapsedSecs(0); setTotalSteps(0); setPauseReasons(new Set());
    pendingReps.current = 0; aiRepsRef.current = 0; manualRepsRef.current = 0;
    stepBaseRef.current = 0; stepLastRef.current = 0;
    burn.reset();
    setPhase(warmupEnabled ? "warmup" : "countdown");
  };

  const handleRestart = () => {
    setExerciseIndex(0); setCurrentSet(1); setScores([]); setSwaps({});
    setCountdownSecs(3); setTimerSecs(timePerEx);
    setElapsedSecs(0); setTotalSteps(0); setPauseReasons(new Set());
    pendingReps.current = 0; aiRepsRef.current = 0; manualRepsRef.current = 0;
    stepBaseRef.current = 0; stepLastRef.current = 0;
    burn.reset();
    setPhase("setup");
  };

  const handleRepTrackerComplete = useCallback((reps) => {
    // 2026-11-04: DONE used to record ONLY the tracker's count, silently
    // dropping taps on the ManualRepCounter overlay (conditioning moves). Take
    // the higher of the two, same rule as the timer/skip paths.
    const final = Math.max(reps || 0, manualRepsRef.current || 0);
    pendingReps.current = final;
    endSet(final); // camera moves advance immediately; manual moves stop at rep entry
  }, [endSet]);

  // Accumulate steps across StepTracker remounts (each phase creates a new instance starting from 0)
  const handleStepUpdate = useCallback((count) => {
    if (count < stepLastRef.current) {
      // Detected remount — carry forward the previous total
      stepBaseRef.current += stepLastRef.current;
    }
    stepLastRef.current = count;
    setTotalSteps(stepBaseRef.current + count);
  }, []);

  // ── Intercept Android hardware back button during active workout phases ──────
  // Without this the WebView navigates away and the workout is lost with no warning.
  useEffect(() => {
    if (phase === "setup" || phase === "done") return; // let normal back work here
    let handle = null;
    // Dynamic + vite-ignored: only resolves when running inside a Capacitor native shell.
    // No-ops (and safely fails) on plain web builds where @capacitor/app isn't installed.
    const pkg = "@capacitor/app";
    import(/* @vite-ignore */ pkg).then(({ App }) => {
      App.addListener("backButton", () => {
        addPauseReason("manual");
        setShowExitSheet(true);
      }).then(h => { handle = h; }).catch(() => {});
    }).catch(() => {});
    return () => { handle?.remove?.(); };
  }, [phase]);

  // Manual pause/resume — toggles ONLY the 'manual' reason. Never touches
  // 'recovery', so opening/closing active recovery can't silently cancel an
  // unrelated manual pause (or vice versa) the way the old single boolean did.
  const handlePauseToggle = useCallback(() => {
    setPauseReasons(prev => {
      const next = new Set(prev);
      if (next.has("manual")) next.delete("manual"); else next.add("manual");
      return next;
    });
  }, []);

  // ── Timer controls (timed mode) ───────────────────────────────────────────
  // Two things were impossible before: giving yourself more time on an exercise
  // that needed it, and restarting a set whose first few seconds were wasted
  // getting into frame. Both only touch `timerSecs` — the per-exercise
  // countdown — so the total elapsed clock and the step count stay honest.
  const addTime = useCallback((secs) => {
    setTimerSecs(s => Math.max(0, s) + secs);
    speak(`${secs} seconds added`, 1.05, 1.05);
  }, []);

  // 2026-12-16: Reset restarts the whole set, clock AND rep count. Before,
  // the bottom-bar Reset only refilled the timer and RepTracker's RESET only
  // zeroed the count. Both buttons now land here. `resetNonce` tells
  // RepTracker to zero its count and remounts the tap counter.
  const [resetNonce, setResetNonce] = useState(0);
  const resetTimer = useCallback(() => {
    setTimerSecs(timePerEx);
    pendingReps.current = 0; aiRepsRef.current = 0; manualRepsRef.current = 0;
    setResetNonce(n => n + 1);
    speak("Set reset", 1.05, 1.05);
  }, [timePerEx]);

  // ── Swap exercise (2026-12-16) ────────────────────────────────────────────
  const [swapSlot, setSwapSlot] = useState(null);   // index in activeList, or null
  const nextSlot = isLastEx ? (currentSet < totalSets ? 0 : null) : exerciseIndex + 1;
  const openSwap = (slot) => {
    if (slot == null || !activeList[slot]) return;
    addPauseReason("swap");
    setSwapSlot(slot);
  };
  const closeSwap = () => { setSwapSlot(null); removePauseReason("swap"); };
  const applySwap = (newName) => {
    const slot = swapSlot;
    closeSwap();
    const orig = baseList[slot]?.name;
    if (!orig || !newName) return;
    setSwaps(prev => {
      const n = { ...prev };
      if (newName === orig) delete n[orig]; else n[orig] = newName;
      return n;
    });
    // Swapping the move you're on: back to its preview so you can set up for
    // the new one. Reps from the abandoned move aren't recorded.
    if (slot === exerciseIndex && (phase === "working" || phase === "preview")) {
      clearInterval(timerRef.current);
      pendingReps.current = 0; aiRepsRef.current = 0; manualRepsRef.current = 0;
      setTimerSecs(timePerEx);
      setPhase("preview");
    }
    speak(`Swapped to ${newName}`, 1.05, 1.05);
  };

  /**
   * Round 28: manual rep correction.
   *
   * The pose model miscounts sometimes — shallow reps get skipped, a shifting
   * camera double-counts. Every set is now editable from the completion report.
   * `scores` is the source of truth for the report, so adjusting it updates the
   * on-screen totals immediately; the backend row is patched a beat later so a
   * run of taps on +/- is one write, not ten.
   *
   * Corrections made on the rest screen land BEFORE the session is saved (the
   * save only fires on the final set of the final exercise), so those need no
   * write-back at all — only the completion-screen path does.
   */
  // Debounced write-back of corrections (reps or weight). If the session row
  // doesn't exist yet (create still in flight), the latest scores are parked
  // and saveArtpSession writes them as soon as it has the id.
  const scheduleResave = useCallback((snapshot) => {
    if (!savedSessionIdRef.current) { pendingResaveRef.current = snapshot; return; }
    clearTimeout(resaveTimerRef.current);
    resaveTimerRef.current = setTimeout(() => { writeCorrections(snapshot); }, 900);
  }, []);

  const adjustReps = useCallback((scoreIndex, delta) => {
    setScores(prev => {
      if (scoreIndex < 0 || scoreIndex >= prev.length) return prev;
      const next = [...prev];
      const cur = next[scoreIndex];
      const reps = Math.max(0, (cur.reps || 0) + delta);
      if (reps === cur.reps) return prev;       // already at 0, nothing changed
      next[scoreIndex] = { ...cur, reps };

      scheduleResave(next);
      return next;
    });
  }, [scheduleResave]);

  // Weights: change the added weight of one finished set (completion report).
  const adjustWeight = useCallback((scoreIndex, weight, unit) => {
    setWeightUnit(unit);
    setScores(prev => {
      if (scoreIndex < 0 || scoreIndex >= prev.length) return prev;
      const cur = prev[scoreIndex];
      const w = parseWeight(weight);
      if (w === (cur.weight || 0) && unit === cur.weightUnit) return prev;
      const next = [...prev];
      next[scoreIndex] = { ...cur, weight: w, weightUnit: unit };
      rememberWeight(cur.name, w, unit);
      scheduleResave(next);
      return next;
    });
  }, [scheduleResave]);

  useEffect(() => () => clearTimeout(resaveTimerRef.current), []);

  // ── Weights: what the preview card's weight box starts at ────────────
  // Same exercise earlier in THIS workout → that weight (set 2 starts where
  // set 1 was). Otherwise the last weight ever used for it. Otherwise blank.
  const changeSetWeight = useCallback((weight, unit) => {
    const w = { weight: parseWeight(weight), unit: unit === 'kg' ? 'kg' : 'lb' };
    setWeightRef.current = w;
    setSetWeight(w);
    setWeightUnit(w.unit);
    if (currentEx) rememberWeight(currentEx.name, w.weight, w.unit);
  }, [currentEx]);

  useEffect(() => {
    if (phase !== "preview" || !currentEx) return;
    let w = null;
    for (let i = scores.length - 1; i >= 0; i--) {
      if (scores[i].name === currentEx.name && scores[i].weightUnit) { w = { weight: scores[i].weight || 0, unit: scores[i].weightUnit }; break; }
    }
    if (!w) { const last = getLastWeight(currentEx.name); w = last || { weight: 0, unit: getWeightUnit() }; }
    setWeightRef.current = w;
    setSetWeight(w);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, currentEx?.name, currentSet]);

  const handleEndWorkout = () => { removePauseReason("manual"); setShowExitSheet(true); };

  const confirmEndWorkout = () => {
    clearInterval(timerRef.current);
    clearInterval(elapsedRef.current);
    setShowExitSheet(false);
    setScores(prev => {
      const extra = (currentEx && pendingReps.current > 0)
        ? [{ name: currentEx.name, reps: pendingReps.current, set: currentSet, isSuperset: isSSEx(currentEx), unit: unitFor(currentEx.name),
             weight: unitFor(currentEx.name) === 'reps' ? (setWeightRef.current.weight || 0) : 0, weightUnit: setWeightRef.current.unit }]
        : [];
      const finalScores = [...prev, ...extra];
      // Save to backend (non-blocking)
      saveArtpSession(finalScores, totalSteps, elapsedSecs);
      return finalScores;
    });
    speak("Workout complete!", 1.05, 1.05);
    clearSession(); // finished cleanly — nothing left to recover
    setPhase("done");
  };

  // ── Detect when app returns from background (notifications) ──────────
  // Visibility/appState changes handled in RepTracker directly (RAF recovery).
  // For step counter: native Java sensor auto-recovers; DeviceMotion can't.

  // ── Single-return render — keeps StepTracker mounted across all phases ──
  // This fixes the bug where step counting stopped between phases (the tracker
  // was being unmounted/remounted on every phase transition).

  const isWorkoutActive = phase !== "setup" && phase !== "done";

  // Step badge portal — rendered separately so it persists across all phases
  const stepBadgePortal = isWorkoutActive ? createPortal(
    <div className="fixed z-[10002] flex items-center gap-1 bg-black/70 backdrop-blur-sm border border-white/10 rounded-full px-3 py-1.5 pointer-events-none select-none"
      style={{ top: "calc(env(safe-area-inset-top, 0px) + 6px)", right: "12px" }}>
      <Footprints className="w-3.5 h-3.5 text-[#00a9ff]" />
      <span className="text-white text-xs font-bold tabular-nums">{totalSteps}</span>
      <span className="text-gray-400 text-[10px]">steps</span>
    </div>,
    document.body
  ) : null;

  // ── PHASE: setup ───────────────────────────────────────────────────
  // Round 23: root used to be `min-h-screen flex flex-col` with the scrollable
  // body as a `flex-1 overflow-y-auto` child and the START bar as a plain
  // `flex-shrink-0` footer below it (Round 13c). That's a SECOND, nested scroll
  // container sitting inside Layout's own #main-content (also overflow-y-auto)
  // — and the inner box was sized via `min-h-screen` (100vh). On iOS Safari,
  // 100vh is computed against the LARGEST possible viewport (chrome hidden),
  // taller than the actual visible area while the address bar is showing; the
  // page's html/body are `position: fixed` (Layout.jsx) so there's no natural
  // document scroll to reveal the shortfall, and touch scroll gestures land on
  // the INNER scroll box first — so the footer ends up sized off the bottom of
  // the real viewport with no reliable way to scroll it into view. Same root
  // cause class as the Round 22 Build Workout fix (AIWorkoutGenerator.jsx):
  // don't nest a second scroll container / don't rely on fixed+vh sizing —
  // let Layout's #main-content be the ONLY scroll owner.
  //
  // SUPERSEDED IN PART (Round 28): the "pin the bar with `sticky`" half of this
  // was wrong and cost three rounds. Sticky is still bounded by its containing
  // block, and this root is `min-h-screen` (100vh) — the very oversizing the
  // paragraph above describes — so the bar rode below the visible area again as
  // soon as Round 25 put the tab bar back on this screen. The START bar is now
  // a `position: fixed` PORTAL to document.body (see its comment below).
  // The "one scroll owner" rule above still stands; do NOT nest a scroll box.
  if (phase === "setup") return (
    <>
    <div className="min-h-screen bg-[#020817] text-white">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 bg-[#111] border-b border-gray-800 sticky top-0 z-10"
        style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 52px)", paddingBottom: "12px" }}>
        <button onClick={() => navigate(createPageUrl("PresetPrograms"))} className="text-gray-400 p-1">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <Brain className="w-5 h-5 text-blue-400" />
        <div className="flex-1 min-w-0">
          <h1 className="text-sm font-bold leading-tight truncate">{savedName || "AI Rep Tracking Program"}</h1>
          <p className="text-[10px] text-gray-500">{selected.size} exercises · {totalSets} set{totalSets !== 1 ? "s" : ""}</p>
        </div>
        <span className="bg-blue-500/20 text-blue-400 text-[10px] font-bold border border-blue-500/30 rounded-full px-2.5 py-0.5 shrink-0">PRO</span>
      </div>

      <div className="px-4 py-4 space-y-4 pb-6">

        {/* ── Interrupted workout ──────────────────────────────────── */}
        {resumable && (
          <div className="rounded-2xl border-2 border-amber-500/50 bg-amber-500/10 p-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center flex-shrink-0">
                <Timer className="w-5 h-5 text-amber-400" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-amber-400 font-bold uppercase tracking-widest mb-0.5">Unfinished workout</p>
                <p className="text-white font-black text-base">
                  {(resumable.scores || []).reduce((n, s) => n + (s.reps || 0), 0)} reps · {formatTime(resumable.elapsedSecs || 0)}
                </p>
                <p className="text-gray-400 text-xs mt-0.5">
                  Exercise {(resumable.exerciseIndex ?? 0) + 1}, set {resumable.currentSet ?? 1}
                  {resumable.totalSteps ? ` · ${resumable.totalSteps} steps` : ""}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <button onClick={resumeSession}
                className="min-h-[48px] rounded-xl bg-amber-500 text-black font-black text-sm active:scale-95">
                RESUME
              </button>
              <button onClick={discardSession}
                className="min-h-[48px] rounded-xl border border-gray-700 text-gray-300 font-bold text-sm active:scale-95">
                Discard
              </button>
            </div>
          </div>
        )}

        {/* ── Saved Program card ───────────────────────────────────── */}
        {savedName ? (
          <div className="rounded-2xl border-2 border-blue-500/40 bg-blue-500/10 p-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-500/20 flex items-center justify-center flex-shrink-0">
                <Save className="w-5 h-5 text-blue-400" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-blue-400 font-bold uppercase tracking-widest mb-0.5">Saved Program</p>
                <p className="text-white font-black text-base truncate">{savedName}</p>
                <p className="text-gray-400 text-xs mt-0.5">
                  {selected.size} exercise{selected.size !== 1 ? "s" : ""}
                  {supersets.size > 0 ? ` · ${supersets.size} superset${supersets.size !== 1 ? "s" : ""}` : ""}
                </p>
              </div>
              <div className="flex flex-col gap-1.5 flex-shrink-0">
                <button onClick={reloadSaved}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-black active:scale-95 transition-transform">
                  ↺ Reload
                </button>
                <button
                  onClick={() => { setShowSaveInput(true); setSaveNameInput(savedName); }}
                  className="px-3 py-1.5 rounded-xl bg-[#1a1a1a] border border-gray-700 text-gray-300 text-xs font-semibold active:scale-95 transition-transform">
                  Rename
                </button>
              </div>
            </div>
            {/* Clear saved */}
            <button onClick={clearSaved}
              className="mt-2.5 w-full text-[10px] text-gray-600 underline text-center active:text-red-400 transition-colors">
              Remove saved program
            </button>
          </div>
        ) : (
          /* No saved program yet — show save button prominently */
          <div className="rounded-2xl border border-dashed border-gray-700 p-3 text-center">
            <p className="text-gray-500 text-xs mb-2">No saved program · customise below and save</p>
            <button onClick={() => { setShowSaveInput("save"); setSaveNameInput("My ARTP"); }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1a1a1a] border border-gray-600 text-gray-300 text-xs font-bold active:scale-95 transition-transform">
              <Save className="w-3.5 h-3.5" /> Save Current Selection
            </button>
          </div>
        )}

        {/* Save / Rename input */}
        <AnimatePresence>
          {showSaveInput === "save" && (
            <motion.div key="save-to" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              {/* 2026-11-17: "Save to" dropdown — My Workouts, a program day, or replace a saved workout */}
              <SaveWorkoutPanel defaultName={saveNameInput || "My ARTP"} getTemplate={buildArtpTemplate}
                onDone={(rec) => saveLocalSlot(rec?.name || "My ARTP")} />
              <button onClick={() => setShowSaveInput(false)}
                className="mt-1.5 w-full text-[11px] text-gray-500 underline text-center">Close</button>
            </motion.div>
          )}
          {showSaveInput === true && (
            <motion.div key="rename" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <div className="flex gap-2">
                <input value={saveNameInput} onChange={e => setSaveNameInput(e.target.value)}
                  placeholder="Program name…"
                  className="flex-1 bg-[#1a1a1a] border border-gray-600 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-blue-500" autoFocus />
                <button onClick={() => saveProgram(saveNameInput)} className="px-4 py-3 rounded-xl bg-blue-600 text-white font-bold text-sm active:scale-95">Save</button>
                <button onClick={() => setShowSaveInput(false)} className="px-3 py-3 rounded-xl bg-gray-800 text-gray-400 text-sm">✕</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Quick Actions: Choose for Me + Conditioning Day + All/Clear */}
        <div className="flex gap-2 flex-wrap">
          <button onClick={chooseForMe}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-sm text-white active:scale-95 transition-transform"
            style={{ background: "linear-gradient(135deg, #7c3aed, #4f46e5)", boxShadow: "0 4px 14px rgba(124,58,237,0.35)" }}>
            <Shuffle className="w-4 h-4" /> Random
          </button>
          <button
            onClick={() => setSelected(new Set(ALL_EXERCISES.filter(e => CONDITIONING_EXERCISES.has(e.name)).map(e => e.name)))}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-sm text-white active:scale-95 transition-transform"
            style={{ background: "linear-gradient(135deg, #dc2626, #ea580c)", boxShadow: "0 4px 14px rgba(220,38,38,0.35)" }}>
            <Zap className="w-4 h-4" /> Conditioning
          </button>
          <button
            onClick={() => { setSelected(new Set(ABS_EXERCISES.filter(e => !e.beta).map(e => e.name))); setSupersets(new Set()); setTotalSets(3); }}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-sm text-black active:scale-95 transition-transform"
            style={{ background: "linear-gradient(135deg, #eab308, #f59e0b)", boxShadow: "0 4px 14px rgba(234,179,8,0.35)" }}>
            <Target className="w-4 h-4" /> Abs
          </button>
          <button
            onClick={() => selected.size === ALL_EXERCISES.length
              ? setSelected(new Set([ALL_EXERCISES[0].name]))
              : setSelected(new Set(ALL_EXERCISES.map(e => e.name)))}
            className="px-3 py-3 rounded-xl font-semibold text-sm text-gray-300 bg-[#1a1a1a] border border-gray-700 active:scale-95">
            {selected.size === ALL_EXERCISES.length ? "Clear" : "All"}
          </button>
        </div>

        {/* Sets selector — Repeat icon randomises both exercises AND sets */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-white font-bold text-sm">Number of Sets</p>
            <button
              onClick={() => {
                // Randomise exercises: pick 4–10 from the full list
                const exCount = 4 + Math.floor(Math.random() * 7); // 4-10
                setSelected(new Set(shuffle(ALL_EXERCISES).slice(0, exCount).map(e => e.name)));
                setSupersets(new Set());
                // Randomise sets: 1–5
                setTotalSets(SETS_OPTIONS[Math.floor(Math.random() * SETS_OPTIONS.length)]);
              }}
              className="flex items-center gap-1 text-[10px] text-purple-400 border border-purple-500/40 bg-purple-500/10 rounded-full px-2.5 py-1 active:scale-95 transition-transform hover:bg-purple-500/20">
              <Repeat className="w-3 h-3" /> Randomize All
            </button>
          </div>
          <div className="flex gap-2">
            {SETS_OPTIONS.map(n => (
              <button key={n} onClick={() => setTotalSets(n)}
                className={`flex-1 py-3 rounded-xl font-black text-base border-2 transition-all active:scale-95 ${totalSets === n ? "border-blue-400 bg-blue-900/30 text-blue-300" : "border-gray-700 text-gray-400"}`}>
                {n}
              </button>
            ))}
          </div>
          <p className="text-gray-600 text-[10px] text-center">
            {selected.size} exercise{selected.size !== 1 ? "s" : ""} × {totalSets} set{totalSets !== 1 ? "s" : ""} = {selected.size * totalSets} total working sets
          </p>
        </div>

        {/* Warm-up toggle */}
        <button
          onClick={() => setWarmupEnabled(v => { const nv = !v; localStorage.setItem("artp_warmup", nv ? "1" : "0"); return nv; })}
          className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl border-2 transition-all active:scale-[0.99] ${warmupEnabled ? "border-orange-400/60 bg-orange-500/10" : "border-gray-700 bg-[#111]"}`}>
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${warmupEnabled ? "bg-orange-500/20" : "bg-gray-800"}`}>
            <Flame className={`w-5 h-5 ${warmupEnabled ? "text-orange-400" : "text-gray-600"}`} />
          </div>
          <div className="flex-1 min-w-0 text-left">
            <p className="text-white font-bold text-sm">Warm-up routine</p>
            <p className="text-gray-500 text-[11px]">{Math.round(WARMUP_TOTAL_SECS / 60 * 10) / 10} min mobility before you start</p>
          </div>
          <div className={`w-12 h-7 rounded-full p-1 transition-colors flex-shrink-0 ${warmupEnabled ? "bg-orange-500" : "bg-gray-700"}`}>
            <div className={`w-5 h-5 rounded-full bg-white transition-transform ${warmupEnabled ? "translate-x-5" : "translate-x-0"}`} />
          </div>
        </button>

        {/* Auto Track toggle (2026-10-29) */}
        <button
          onClick={toggleAutoTrack}
          className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl border-2 transition-all active:scale-[0.99] ${autoTrack ? "border-green-400/60 bg-green-500/10" : "border-gray-700 bg-[#111]"}`}>
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${autoTrack ? "bg-green-500/20" : "bg-gray-800"}`}>
            <Camera className={`w-5 h-5 ${autoTrack ? "text-green-400" : "text-gray-600"}`} />
          </div>
          <div className="flex-1 min-w-0 text-left">
            <p className="text-white font-bold text-sm">Auto Track</p>
            <p className="text-gray-500 text-[11px]">Camera opens on every exercise and starts when you're in frame — no taps</p>
          </div>
          <div className={`w-12 h-7 rounded-full p-1 transition-colors flex-shrink-0 ${autoTrack ? "bg-green-500" : "bg-gray-700"}`}>
            <div className={`w-5 h-5 rounded-full bg-white transition-transform ${autoTrack ? "translate-x-5" : "translate-x-0"}`} />
          </div>
        </button>

        {/* Superset info */}
        <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20">
          <LinkIcon className="w-4 h-4 text-purple-400 shrink-0 mt-0.5" />
          <p className="text-purple-300 text-xs leading-relaxed">
            <span className="font-bold">Superset</span> — tap 🔗 on an exercise to chain it with the next (no rest between them).
          </p>
        </div>

        {/* Exercise list */}
        <div className="bg-[#111] border border-gray-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <p className="text-white font-semibold text-sm">Exercises</p>
              <span className="text-blue-400 text-xs font-semibold whitespace-nowrap">{selected.size} selected</span>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                onClick={() => setSelected(new Set(allExercises().map(e => e.name)))}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-blue-300 bg-blue-500/10 border border-blue-500/40 active:scale-95 transition-transform">
                Select all
              </button>
              <button
                onClick={() => setSelected(new Set())}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-gray-300 bg-gray-700/40 border border-gray-600 active:scale-95 transition-transform">
                Clear all
              </button>
            </div>
          </div>
          <div className="divide-y divide-gray-800/50">
            {/* 2026-11-15: abs grouped under their own header at the bottom. */}
            {[...ALL_EXERCISES.filter(e => e.group !== "abs"), { _header: "abs" }, ...ABS_EXERCISES, { _header: "custom" }, ...CUSTOM_EXERCISES].map((ex) => {
              if (ex._header === "custom") return (
                <div key="hdr-custom" className="px-3 py-2.5 bg-cyan-500/10 space-y-2">
                  <p className="text-[#00e5ff] text-xs font-black tracking-widest">✍️ YOUR OWN EXERCISES</p>
                  <p className="text-gray-400 text-[10px] leading-snug">Any move, by name. No camera: tap to count or type your reps at the end of each set.</p>
                  <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addCustom(); }}>
                    <input value={customName} onChange={(e) => setCustomName(e.target.value)} maxLength={40}
                      placeholder="e.g. Superman, Pull-Up, Kettlebell Swing"
                      aria-label="Exercise name"
                      className="flex-1 min-w-0 bg-[#0a0f1e] border border-gray-700 rounded-lg px-3 py-2 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-[#00e5ff]" />
                    <button type="submit" disabled={!customName.trim()}
                      className="px-3 py-2 rounded-lg text-xs font-black text-[#020817] bg-[#00e5ff] disabled:opacity-40 active:scale-95 flex items-center gap-1">
                      <Plus className="w-3.5 h-3.5" /> ADD
                    </button>
                  </form>
                </div>
              );
              if (ex._header) return (
                <div key="hdr-abs" className="flex items-center justify-between px-3 py-2.5 bg-yellow-500/10">
                  <p className="text-yellow-400 text-xs font-black tracking-widest">🎯 ABS & CORE</p>
                  <div className="flex gap-1.5">
                    <button onClick={() => setSelected(prev => new Set([...prev, ...ABS_EXERCISES.map(e => e.name)]))}
                      className="px-2 py-0.5 rounded-md text-[10px] font-bold text-yellow-300 border border-yellow-500/40 active:scale-95">+ all abs</button>
                    <button onClick={() => navigate(createPageUrl("Abs"))}
                      className="px-2 py-0.5 rounded-md text-[10px] font-bold text-gray-300 border border-gray-600 active:scale-95">Ab programs</button>
                  </div>
                </div>
              );
              const isSelected = selected.has(ex.name);
              const isSS = supersets.has(ex.name);
              return (
                <div key={ex.name} className={`flex items-center gap-3 px-3 py-3 transition-colors ${isSelected ? "" : "opacity-40"}`}>
                  <button onClick={() => toggleExercise(ex.name)}
                    className={`w-7 h-7 rounded-lg border-2 flex items-center justify-center flex-shrink-0 transition-all active:scale-90 ${isSelected ? "bg-blue-500 border-blue-500" : "bg-transparent border-gray-600"}`}>
                    {isSelected && <CheckCircle className="w-4 h-4 text-white" />}
                  </button>
                  <span className="text-base flex-shrink-0">{ex.emoji}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-white text-sm font-medium leading-tight">{ex.name}</p>
                    <p className="text-gray-500 text-[10px] truncate">{ex.cue}</p>
                  </div>
                  {isSelected && (
                    <button onClick={() => toggleSuperset(ex.name)} title="Superset with next"
                      className={`p-1.5 rounded-lg transition-all active:scale-90 ${isSS ? "bg-purple-500/30 text-purple-400 border border-purple-500/40" : "text-gray-700 border border-gray-700"}`}>
                      <LinkIcon className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {ex.custom && (
                    <button onClick={() => deleteCustom(ex.name)} aria-label={`Remove ${ex.name}`} title="Remove"
                      className="p-1.5 rounded-lg text-gray-500 border border-gray-700 active:scale-90">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {ex.manual
                    ? <span className="text-gray-500 text-[10px] flex-shrink-0">TAP ✋</span>
                    : <span className="text-blue-400/60 text-[10px] flex-shrink-0">{ex.beta ? "AI β" : "AI ✓"}</span>}
                </div>
              );
            })}
          </div>
        </div>

        {/* Mode selection */}
        <div className="space-y-3">
          <p className="text-white font-bold text-sm">Choose mode</p>
          <div className="grid grid-cols-3 gap-2">
            <button onClick={() => setMode("amrap")}
              className={`rounded-2xl border-2 p-3 text-left transition-all ${mode === "amrap" ? "border-blue-400 bg-blue-900/30" : "border-gray-700 bg-[#111]"}`}>
              <Zap className={`w-4 h-4 mb-1.5 ${mode === "amrap" ? "text-blue-400" : "text-gray-600"}`} />
              <p className="text-white font-bold text-xs">AMRAP</p>
              <p className="text-gray-400 text-[10px] mt-0.5 leading-tight">Max reps, tap Done</p>
            </button>
            <button onClick={() => setMode("time")}
              className={`rounded-2xl border-2 p-3 text-left transition-all ${mode === "time" ? "border-orange-400 bg-orange-900/20" : "border-gray-700 bg-[#111]"}`}>
              <Clock className={`w-4 h-4 mb-1.5 ${mode === "time" ? "text-orange-400" : "text-gray-600"}`} />
              <p className="text-white font-bold text-xs">Timed</p>
              <p className="text-gray-400 text-[10px] mt-0.5 leading-tight">Fixed time, auto-advances</p>
            </button>
            <button onClick={() => setMode("goal")}
              className={`rounded-2xl border-2 p-3 text-left transition-all ${mode === "goal" ? "border-green-400 bg-green-900/20" : "border-gray-700 bg-[#111]"}`}>
              <Target className={`w-4 h-4 mb-1.5 ${mode === "goal" ? "text-green-400" : "text-gray-600"}`} />
              <p className="text-white font-bold text-xs">Rep Goal</p>
              <p className="text-gray-400 text-[10px] mt-0.5 leading-tight">Hit target, auto-advances</p>
            </button>
          </div>
        </div>

        <AnimatePresence>
          {mode === "time" && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="space-y-3 overflow-hidden">
              <div className="space-y-2">
                <p className="text-white font-bold text-sm">Time per exercise</p>
                <div className="flex gap-3">
                  {TIME_OPTIONS.map(opt => (
                    <button key={opt.seconds} onClick={() => setTimePerEx(opt.seconds)}
                      className={`flex-1 py-3 rounded-xl font-bold text-base border-2 transition-all ${timePerEx === opt.seconds ? "border-orange-400 bg-orange-500/20 text-orange-300" : "border-gray-700 text-gray-400"}`}>
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-white font-bold text-sm">Target reps per set</p>
                <div className="flex gap-2">
                  {REP_OPTIONS.map(n => (
                    <button key={n} onClick={() => setTargetRepsPerEx(n)}
                      className={`flex-1 py-3 rounded-xl font-bold text-sm border-2 transition-all active:scale-95 ${targetRepsPerEx === n ? "border-orange-400 bg-orange-500/20 text-orange-300" : "border-gray-700 text-gray-400"}`}>
                      {n}
                    </button>
                  ))}
                </div>
                <p className="text-gray-600 text-[10px] text-center">Rep target shown during exercise — complete then wait for timer</p>
              </div>
            </motion.div>
          )}
          {mode === "goal" && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="space-y-3 overflow-hidden">
              <div className="space-y-2">
                <p className="text-white font-bold text-sm">Rep target per exercise</p>
                <div className="flex gap-2">
                  {[10, 15, 20, 25, 30, 50].map(n => (
                    <button key={n} onClick={() => setRepGoalPerEx(n)}
                      className={`flex-1 py-3 rounded-xl font-bold text-sm border-2 transition-all active:scale-95 ${repGoalPerEx === n ? "border-green-400 bg-green-500/20 text-green-300" : "border-gray-700 text-gray-400"}`}>
                      {n}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 px-3 py-2 bg-green-500/10 border border-green-500/20 rounded-xl">
                  <CheckCircle className="w-4 h-4 text-green-400 flex-shrink-0" />
                  <p className="text-green-300 text-xs">When you hit <span className="font-bold">{repGoalPerEx} reps</span>, the exercise auto-advances</p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

      </div>

      {/* Which build is this? Sits here because the ARTP setup screen is where
          every test session starts, so it's the first thing to check when
          something that was supposedly fixed still looks broken. */}
      <BuildStamp />

      {/* Reserve the space the fixed START bar occupies, so the last exercise
          row can always be scrolled clear of it. */}
      <div aria-hidden="true" style={{ height: "calc(148px + var(--nav-h, 68px) + env(safe-area-inset-bottom, 0px))" }} />
    </div>

    {/* ── START bar ────────────────────────────────────────────────────────
        Round 28: this is now `position: fixed`, PORTALED to document.body.

        History of this one control, because it has burned three rounds:
          R13c  in-flow footer inside a nested scroll box   -> off-screen on iOS
          R23   `sticky bottom-0` in Layout's #main-content -> fine until R25
          R25   restored the bottom tab bar on this screen  -> nav covered it
          R26   `sticky` + bottom: var(--nav-h)             -> STILL unreachable

        Sticky can only ever pin inside its containing block, and this one is
        `min-h-screen` (100vh) — which iOS Safari computes against the LARGEST
        viewport, so the block's bottom edge sits below the visible area and the
        bar rides down with it. Layout's #main-content also carries its own
        bottom padding, which shifts the sticky rectangle again.

        A portal to document.body removes every one of those variables: fixed
        positioning resolves against the viewport, and portaling escapes
        Layout's page-transition transform (the R22 trap that makes `fixed`
        unreliable INSIDE the tree). This is the same escape hatch RepTracker
        and every other ARTP overlay already use. Do not revert this to sticky.

        z-index 60: above BottomNav (z-50), far below the workout overlays
        (9990+). Only mounts during phase === "setup". */}
    {createPortal(
      <motion.div
        initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 400, damping: 35 }}
        className="px-4 pt-3 border-t border-white/10"
        style={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: "calc(var(--nav-h, 68px) + env(safe-area-inset-bottom, 0px))",
          zIndex: 60,
          paddingBottom: "14px",
          background: "linear-gradient(to top, #020817 78%, rgba(2,8,23,0.92))",
        }}
      >
        {/* Round 29: made louder. The blue->purple gradient sat too close to the
            dark navy page and the blue tab bar right underneath it, so the most
            important control on the screen read as just another panel. A white
            ring lifts it off the background without abandoning brand colour,
            and the label is heavier and tracked out. */}
        <button
          onClick={handleStart}
          disabled={!mode || activeList.length === 0}
          className="w-full max-w-md mx-auto py-5 rounded-2xl font-black text-xl disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition-all flex items-center justify-center gap-3"
          style={{
            minHeight: 64, // bigger tap target - it was "too hard to click"
            color: (!mode || activeList.length === 0) ? "#9CA3AF" : "#FFFFFF",
            letterSpacing: "0.01em",
            background: (!mode || activeList.length === 0)
              ? "#374151"
              : "linear-gradient(135deg, #2563EB, #7C3AED)",
            border: (!mode || activeList.length === 0)
              ? "2px solid #4B5563"
              : "2px solid rgba(255,255,255,0.92)",
            boxShadow: (!mode || activeList.length === 0)
              ? "none"
              : "0 0 0 4px rgba(37,99,235,0.22), 0 10px 30px -6px rgba(124,58,237,0.65)",
            textShadow: (!mode || activeList.length === 0) ? "none" : "0 1px 2px rgba(0,0,0,0.35)",
          }}
        >
          <Play className="w-6 h-6" />
          {activeList.length === 0 ? "Select at least 1 exercise"
            : mode ? `START · ${activeList.length} Exercises × ${totalSets} Set${totalSets !== 1 ? "s" : ""}`
            : "Choose a mode above"}
        </button>
      </motion.div>,
      document.body
    )}
    </>
  );

  // ── All active workout phases — single return keeps StepTracker alive ──────
  // A single <> wrapper ensures <StepTracker> is NEVER unmounted between phases,
  // fixing the bug where step counting stopped on every phase transition.
  return (
    <>
      {/* Global step tracker — mounts once when workout starts, unmounts on done/setup */}
      <StepTracker key="artp-global-step-tracker" isActive={true} onStepUpdate={handleStepUpdate} />

      {/* Persistent step badge */}
      {stepBadgePortal}

      {/* Persistent bottom controls — pause, add time, reset, end. Present in
          every phase except the 3-2-1 countdown, so the workout can always be
          stopped without hunting for a 10px pill behind the step counter. */}
      {/* 2026-10-01: this was gated only against the countdown, so after End the
          Pause and End buttons stayed pinned over the completion report — live
          workout controls on a workout that had already finished, covering the
          bottom of the report as well. The workout is over at `done`; there is
          nothing left to pause or end. */}
      {isWorkoutActive && phase !== "countdown" && (
        <ControlBar
          isPaused={isPaused}
          showTimeControls={phase === "working" && mode === "time"}
          showReset={phase === "working"}
          onPause={handlePauseToggle}
          onAddTime={() => addTime(30)}
          onResetTimer={resetTimer}
          onEndWorkout={handleEndWorkout}
          onSwap={phase === "working" ? () => openSwap(exerciseIndex)
            : phase === "rest" && nextSlot != null ? () => openSwap(nextSlot)
            : undefined}
        />
      )}

      {/* 2026-12-16: ONE end-workout sheet for every phase. It used to be
          rendered only inside the working, rep-entry and rest screens, so End
          on the preview ("START NOW") and warm-up screens set the flag and
          nothing appeared: Jace could not end the workout from there. */}
      <AnimatePresence>
        {isWorkoutActive && showExitSheet && (
          <ExitConfirmSheet key="exit-global" onConfirm={confirmEndWorkout} onCancel={() => setShowExitSheet(false)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isWorkoutActive && swapSlot != null && activeList[swapSlot] && (
          <SwapSheet
            key={`swap-${swapSlot}`}
            currentName={activeList[swapSlot].name}
            originalName={baseList[swapSlot]?.name}
            takenNames={activeList.filter((_, i) => i !== swapSlot).map(e => e.name)}
            onPick={applySwap}
            onCancel={closeSwap}
          />
        )}
      </AnimatePresence>

      {/* ── Warm-up ───────────────────────────────────────────────── */}
      {phase === "warmup" && (
        <WarmupScreen
          imageMap={exImageMapRef.current}
          totalSteps={totalSteps}
          onFinish={() => { setCountdownSecs(3); setPhase("countdown"); }}
          onSkipAll={() => { setCountdownSecs(3); setPhase("countdown"); }}
        />
      )}

      {/* ── Countdown ─────────────────────────────────────────────── */}
      {phase === "countdown" && createPortal(
        <div className="fixed inset-0 bg-[#020817] flex flex-col items-center justify-center"
          style={{ zIndex: 99999, paddingTop: "max(env(safe-area-inset-top, 0px), 52px)", paddingBottom: "max(env(safe-area-inset-bottom, 0px), 16px)" }}>
          <AnimatePresence mode="wait">
            <motion.div key={countdownSecs} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 1.5, opacity: 0 }} transition={{ duration: 0.35 }} className="text-center">
              <div className="text-9xl font-black text-white tabular-nums">{countdownSecs > 0 ? countdownSecs : "GO!"}</div>
              <p className="text-gray-400 mt-4 text-lg">First up: {activeList[0]?.name}</p>
              {totalSets > 1 && <p className="text-blue-400 text-sm mt-1">{totalSets} sets · {activeList.length} exercises each</p>}
            </motion.div>
          </AnimatePresence>
        </div>,
        document.body
      )}

      {/* ── Preview ───────────────────────────────────────────────── */}
      {phase === "preview" && createPortal(
        <>
          <ExercisePreviewCard
            key={`pv-${exerciseIndex}-${currentSet}-${currentEx?.name}`}
            exercise={currentEx}
            setNum={currentSet}
            totalSets={totalSets}
            imageUrl={exImageMapRef.current[currentEx?.name?.toLowerCase()]}
            onStart={() => { setPhase("working"); }}
            onActiveRecovery={() => { addPauseReason("recovery"); speak("Active recovery mode", 1.05, 1.05); }}
            weight={setWeight.weight}
            weightUnit={setWeight.unit}
            onWeightChange={currentEx && unitFor(currentEx.name) === 'reps' ? changeSetWeight : undefined}
            autoTrack={autoTrack}
            onToggleAutoTrack={toggleAutoTrack}
            autoArmed={!showMidRest}
            onSwap={() => openSwap(exerciseIndex)}
          />
          <AnimatePresence>
            {showMidRest && (
              <MidExerciseRecovery
                key="mid-rest-preview"
                totalSteps={totalSteps}
                onClose={() => removePauseReason("recovery")}
              />
            )}
          </AnimatePresence>
        </>,
        document.body
      )}

      {/* ── Rep entry (manual / non-camera moves) ─────────────────── */}
      {phase === "entry" && createPortal(
        <>
          <RepEntryScreen
            key={`entry-${exerciseIndex}-set${currentSet}`}
            exercise={currentEx}
            imageUrl={exImageMapRef.current[currentEx?.name?.toLowerCase()]}
            initialReps={entryDraft}
            setNum={currentSet}
            totalSets={totalSets}
            onSave={saveEnteredReps}
          />
        </>,
        document.body
      )}

      {/* ── Rest ──────────────────────────────────────────────────── */}
      {phase === "rest" && createPortal(
        <AnimatePresence>
          <GuidedRestScreen
            key="rest"
            nextExercise={isLastEx && currentSet < totalSets ? activeList[0] : activeList[exerciseIndex + 1]}
            nextImageUrl={exImageMapRef.current[((isLastEx && currentSet < totalSets ? activeList[0] : activeList[exerciseIndex + 1])?.name || "").toLowerCase()]}
            prevExercise={activeList[exerciseIndex]}
            nextSetNum={isLastEx && currentSet < totalSets ? currentSet + 1 : currentSet}
            totalSets={totalSets}
            isLastExercise={isLastEx}
            totalSteps={totalSteps}
            onSkip={advanceToNext}
            onEndWorkout={handleEndWorkout}
            exercises={activeList}
            exerciseIndex={exerciseIndex}
            currentSet={currentSet}
            supersets={supersets}
            onAddSet={() => { setTotalSets(s => s + 1); speak("Set added", 1.05, 1.05); }}
            onCardioChange={setRestCardio}
            onSwapNext={nextSlot != null ? () => openSwap(nextSlot) : undefined}
            burnSlot={<BurnMeter compact kcal={burn.kcal} rate={burn.rate} met={burnMet} age={burnStats.age} weightIsDefault={burnStats.weightIsDefault} />}
          />
        </AnimatePresence>,
        document.body
      )}

      {/* ── Done ──────────────────────────────────────────────────── */}
      {phase === "done" && createPortal(
        <CompletionScreen
          scores={scores}
          totalSteps={totalSteps}
          elapsedSecs={elapsedSecs}
          totalSets={currentSet}
          exerciseCount={activeList.length}
          onRestart={handleRestart}
          onExit={() => navigate(createPageUrl("PresetPrograms"))}
          onViewAchievements={() => navigate(createPageUrl("Achievements"))}
          onAdjustReps={adjustReps}
          onAdjustWeight={adjustWeight}
          getSaveTemplate={buildArtpTemplate}
          saveName={savedName || `AiRTP ${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}
          kcal={burn.kcal}
        />,
        document.body
      )}

      {/* ── Working ───────────────────────────────────────────────── */}
      {phase === "working" && (
        <>
          {/* Round 20: PORTAL'd — these fixed modals were trapped by the Layout's
              framer-motion transform and rendered invisibly behind the RepTracker
              (active recovery "did nothing"; exit sheet was at risk too). */}
          {createPortal(
            <AnimatePresence>
              {showMidRest && (
                <MidExerciseRecovery
                  key="mid-rest"
                  totalSteps={totalSteps}
                  onClose={() => removePauseReason("recovery")}
                />
              )}
            </AnimatePresence>,
            document.body
          )}

          {mode === "time" && (
            <TimerOverlay
              exName={currentEx?.name}
              exEmoji={currentEx?.emoji}
              secondsLeft={timerSecs}
              exerciseIndex={exerciseIndex}
              total={activeList.length}
              setNum={currentSet}
              totalSets={totalSets}
              elapsedSecs={elapsedSecs}
              totalSteps={totalSteps}
              targetReps={targetRepsPerEx}
              kcal={burn.kcal}
              isPaused={isPaused}
              onSkip={() => endSet(pendingReps.current)}
              onPause={handlePauseToggle}
              onEndWorkout={handleEndWorkout}
              onActiveRecovery={() => { addPauseReason("recovery"); speak("Active recovery mode", 1.05, 1.05); }}
              onAddSet={() => setTotalSets(s => s + 1)}
            />
          )}

          {(mode === "amrap" || mode === "goal") && (
            <AmrapBar
              exName={currentEx?.name}
              exEmoji={currentEx?.emoji}
              exerciseIndex={exerciseIndex}
              total={activeList.length}
              setNum={currentSet}
              totalSets={totalSets}
              elapsedSecs={elapsedSecs}
              totalSteps={totalSteps}
              isSS={isSSEx(currentEx)}
              kcal={burn.kcal}
              isPaused={isPaused}
              onPause={handlePauseToggle}
              onEndWorkout={handleEndWorkout}
              onActiveRecovery={() => { addPauseReason("recovery"); speak("Active recovery mode", 1.05, 1.05); }}
              onAddSet={() => setTotalSets(s => s + 1)}
            />
          )}

          <RepTracker
            key={`artp-${exerciseIndex}-set${currentSet}`}
            exerciseName={currentEx?.name}
            exerciseEmoji={currentEx?.emoji}
            customConfig={manualConfigFor(currentEx?.name)}
            previewImageUrl={exImageMapRef.current[currentEx?.name?.toLowerCase()] ? mediumImg(exImageMapRef.current[currentEx.name.toLowerCase()]) : null}
            previewCue={currentEx?.cue || ""}
            previewTip={currentEx?.cameraTip || ""}
            setLabel={totalSets > 1 ? `Set ${currentSet}/${totalSets}` : ""}
            targetReps={mode === "goal" ? repGoalPerEx : mode === "time" ? targetRepsPerEx : 0}
            autoAdvance={mode === "goal"}
            defaultFacingMode="user"
            keepCameraAlive={true}
            timedMode={mode === "time"}
            secondsLeft={mode === "time" ? timerSecs : null}
            onCountChange={(c) => {
              aiRepsRef.current = c;
              pendingReps.current = Math.max(aiRepsRef.current, manualRepsRef.current);
            }}
            onArmedChange={setTrackerArmed}
            paused={isPaused}
            /* No onPause: pausing now lives in the persistent ControlBar below,
               which is 56px tall instead of 14. Passing it would stack two
               pause buttons and squeeze the DONE button. */
            onComplete={handleRepTrackerComplete}
            onClose={handleEndWorkout}
            resetSignal={resetNonce}
            onReset={resetTimer}
          />
          {CONDITIONING_EXERCISES.has(currentEx?.name) && (
            <ManualRepCounter
              key={`mc-${exerciseIndex}-set${currentSet}-r${resetNonce}`}
              onCount={(n) => {
                manualRepsRef.current = n;
                pendingReps.current = Math.max(aiRepsRef.current, manualRepsRef.current);
              }}
            />
          )}
        </>
      )}
    </>
  );
}

export default function ARTPWorkout() {
  const navigate = useNavigate();
  const [isPro,    setIsPro]    = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    User.me()
      .then(u => setIsPro(hasAirtpGenieAccess(u)))
      .catch(() => setIsPro(false))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-[#00a9ff] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!isPro) {
    return (
      <div className="min-h-screen bg-black flex flex-col items-center justify-center px-6 text-center">
        <div className="text-6xl mb-4">🤖</div>
        <h1 className="text-2xl font-black text-white mb-2">AI Rep Tracking</h1>
        <p className="text-gray-400 mb-6 max-w-xs">
          AI-powered pose detection and automatic rep counting is a Pro feature.
          Upgrade to unlock it.
        </p>
        <button
          onClick={() => navigate(createPageUrl("Pricing"))}
          className="bg-[#00a9ff] hover:bg-[#007fbf] text-white font-bold px-8 py-3 rounded-xl text-lg"
        >
          View Plans
        </button>
        <button
          onClick={() => navigate(-1)}
          className="mt-4 text-gray-500 text-sm underline"
        >
          Go back
        </button>
      </div>
    );
  }

  return <ARTPErrorBoundary><ARTPWorkoutInner /></ARTPErrorBoundary>;
}