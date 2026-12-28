/**
 * RepTracker.jsx
 * Full-screen rep counter for REPSANDSTEPS.
 *
 * Three modes based on exerciseConfig.trackable:
 *   true           → MediaPipe pose tracking + skeleton overlay (full auto)
 *   'experimental' → MediaPipe pose tracking + yellow "Beta" badge
 *   false          → Manual tap-to-count (no camera, no MediaPipe)
 *
 * Usage:
 *   <RepTracker
 *     exerciseName="Push-Up"
 *     targetReps={20}
 *     onComplete={(count) => { ... }}
 *     onClose={() => { ... }}
 *   />
 */

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { matchExercise, RepCounter, DistanceTracker, getExercisesByCategory } from "@/lib/exerciseTracking";
import {
  X, Camera, Activity, CheckCircle,
  ChevronUp, ChevronDown, AlertTriangle, RotateCcw, Hand, FlaskConical,
  Pause, Play as PlayIcon, Users, Route, Crosshair,
  Video, VideoOff, Circle, Square, Download, Mic, MicOff, CameraOff, Keyboard,
} from "lucide-react";

// ─── MediaPipe CDN ────────────────────────────────────────────────────────────

const CONNECTIONS = [
  [11,12],[11,13],[13,15],[12,14],[14,16],
  [11,23],[12,24],[23,24],
  [23,25],[24,26],[25,27],[26,28],
  [27,29],[28,30],[29,31],[30,32],[27,31],[28,32],
];

// Shared camera, pose model and leftover clips live in trackingSession.js so
// they survive this component unmounting at the end of every set.
import {
  MEDIAPIPE_CDN, MODEL_URL, acquireCamera, cameraIsLive, setCameraLostHandler,
  releaseSharedCamera, stopSharedStream, getSharedLandmarker, nextVideoTs,
  preferredFacing, rememberFacing, addPendingClip,
} from "./trackingSession";
export { releaseSharedCamera, cameraIsLive, setCameraLostHandler };
// ─── Depth requirement levels (2026-10-14) ────────────────────────────────────
// Fraction of the standard descent required. Scales the distance below
// standing, so "Assisted" means half as far down on every exercise.
const DEPTH_LEVELS = [
  { v: 1,    label: "Standard" },
  { v: 0.75, label: "Easier" },
  { v: 0.5,  label: "Assisted" },
  { v: 0.3,  label: "Mobility" },
];
function readCustomDepths() {
  try { return JSON.parse(localStorage.getItem("rns_depth_custom") || "{}") || {}; } catch (_) { return {}; }
}
function writeCustomDepths(map) {
  try { localStorage.setItem("rns_depth_custom", JSON.stringify(map)); } catch (_) {}
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function RepTracker({ exerciseName, targetReps, onComplete, onClose, defaultFacingMode = "user", exerciseEmoji = "", setLabel = "", paused = false, onPause, autoAdvance = false, onCountChange, keepCameraAlive = false, secondsLeft = null, timedMode = false, strictDepth = false, customConfig = null, countingEnabled = true, previewImageUrl = null, previewCue = "", previewTip = "", onArmedChange, resetSignal = 0, onReset }) {
  // How-to card on the camera view (2026-11-15) — open by default, collapses
  // to a GUIDE chip so it never has to sit over the body for the whole set.
  const [showGuide, setShowGuide] = useState(true);
  // Fold after 10s so it isn't parked over the depth meter all set.
  useEffect(() => {
    const t = setTimeout(() => setShowGuide(false), 10000);
    return () => clearTimeout(t);
  }, []);
  // customConfig (2026-10-14): a movement learned by the Movement Trainer
  // (lib/movementTemplates.js) is counted in place of a library exercise.
  const initialConfig = customConfig || matchExercise(exerciseName);

  const videoRef       = useRef(null);
  const canvasRef      = useRef(null);
  const landmarkerRef  = useRef(null);
  const streamRef      = useRef(null);
  const animFrameRef   = useRef(null);
  const repCounterRef  = useRef(null);
  const lastVideoTime  = useRef(-1);
  const frameSkipRef   = useRef(0); // Finding 4a: throttles angle/stage UI updates, not rep counting

  const [isLoading,      setIsLoading]      = useState(initialConfig.trackable !== false);
  const [loadError,      setLoadError]      = useState(null);
  const [showCamTip,     setShowCamTip]     = useState(false);
  const [repCount,       setRepCount]       = useState(0);
  const [stage,          setStage]          = useState(null);
  const [currentAngle,   setCurrentAngle]   = useState(0);
  const [showSkeleton,   setShowSkeleton]   = useState(true);
  const [facingMode,     setFacingMode]     = useState(() => {
    return preferredFacing(defaultFacingMode);
  });
  const [repFlash,       setRepFlash]       = useState(false);
  // Manual mode: type the rep total instead of tapping (2026-11-04)
  const [numEntryOpen,   setNumEntryOpen]   = useState(false);
  const [numDraft,       setNumDraft]       = useState("");
  // ── Camera health (2026-10-07) ────────────────────────────────
  // `cameraLost` is the reason string when the stream dies, null when healthy.
  const [cameraLost,     setCameraLost]     = useState(null);
  const [reacquiring,    setReacquiring]    = useState(false);
  const lastFrameTime    = useRef({ t: 0, at: 0 });
  // ── Recording (2026-10-07) ────────────────────────────────────
  const recorderRef      = useRef(null);
  // 2026-10-19: recordings now capture the CANVAS (camera + skeleton) with the
  // counter's live numbers stamped on, so a clip shows what the counter saw.
  const recOverlayRef    = useRef(false);   // true while a canvas recording runs
  const lastUpdateRef    = useRef(null);    // last counter.update() result, for the stamp
  // 2026-10-22: a dedicated, fixed-size canvas for recordings. iOS recorded the
  // live canvas at the default 300x150 (squashed), because the live canvas is
  // resized every frame. This one is sized once, before captureStream().
  const recCanvasRef     = useRef(null);
  const recChunksRef     = useRef([]);
  const recAudioRef      = useRef(null);   // the mic track, if sound was on
  const recTimerRef      = useRef(null);
  const [recording,      setRecording]      = useState(false);
  const [recSeconds,     setRecSeconds]     = useState(0);
  const [recError,       setRecError]       = useState(null);
  const [recReady,       setRecReady]       = useState(null); // { url, name, size }
  const [recWithSound,   setRecWithSound]   = useState(() => {
    try { return localStorage.getItem("rns_rec_sound") !== "0"; } catch (_) { return true; }
  });
  const [partials,       setPartials]       = useState(0);  // shallow attempts this set
  const [shallowFlash,   setShallowFlash]   = useState(false);
  // Live depth scale from the counter: your standing reading and the depth line
  // it computed from it. Null until the standing read settles (about a second).
  const [depthScale,     setDepthScale]     = useState(null);
  // ── Depth requirement (2026-10-14) ────────────────────────────
  // JT: reps "need a deviation for the amount of going down ... an offset for
  // people with a disability trying to get back into shape." Two controls,
  // only on depth-judged exercises and never on a fitness test (strictDepth):
  //   level  - how much of the standard descent is required, remembered for
  //            every exercise (Standard / Easier / Assisted / Mobility)
  //   custom - "count at my depth": a line learned from your own attempts,
  //            remembered per exercise, overrides the level
  const [depthLevel,     setDepthLevel]     = useState(() => {
    try { const v = parseFloat(localStorage.getItem("rns_depth_assist")); return DEPTH_LEVELS.some((l) => l.v === v) ? v : 1; } catch (_) { return 1; }
  });
  const [customDepth,    setCustomDepth]    = useState(() => readCustomDepths());
  const [canLearnDepth,  setCanLearnDepth]  = useState(false);
  // ── Distance mode (bear crawl) ────────────────────────────────
  const distTrackerRef = useRef(null);
  const distModeRef    = useRef(initialConfig.mode === "distance"); // read inside the RAF loop
  const distPhaseRef   = useRef("calibrating");
  const distDoneRef    = useRef(false);  // guards against firing onComplete twice
  const [distPhase,      setDistPhase]      = useState("calibrating"); // 'calibrating' | 'tracking'
  const [calProgress,    setCalProgress]    = useState(0);
  const [calReason,      setCalReason]      = useState("not_visible"); // why calibration is waiting
  const [distFeet,       setDistFeet]       = useState(0);   // travelled from the mark
  const [distTracking,   setDistTracking]   = useState(false);
  const [distConfidence, setDistConfidence] = useState("poor");
  const [poseDetected,         setPoseDetected]         = useState(false);
  const [multiPersonDetected,  setMultiPersonDetected]  = useState(false);
  const [exerciseConfig, setExerciseConfig] = useState(initialConfig);
  const [selectedEx,     setSelectedEx]     = useState(initialConfig);
  const [showExPicker,   setShowExPicker]   = useState(false);
  // Derived from current exerciseConfig so picker-switches work correctly
  const [isManualMode,   setIsManualMode]   = useState(initialConfig.trackable === false);
  const [isExperimental, setIsExperimental] = useState(initialConfig.trackable === 'experimental');

  // ── Camera tip banner — shown for 5s after camera loads ───────
  useEffect(() => {
    if (!isLoading && !loadError && initialConfig.trackable !== false) {
      setShowCamTip(true);
      const t = setTimeout(() => setShowCamTip(false), 5000);
      return () => clearTimeout(t);
    }
  }, [isLoading, loadError]); // eslint-disable-line

  // ── Init exercise ──────────────────────────────────────────────
  useEffect(() => {
    const cfg = customConfig || matchExercise(exerciseName);
    setExerciseConfig(cfg);
    setSelectedEx(cfg);
    setIsManualMode(cfg.trackable === false);
    setIsExperimental(cfg.trackable === 'experimental');
    repCounterRef.current = new RepCounter(cfg);
    // Distance exercises (bear crawl) measure travel, not reps. The tracker
    // needs a reference capture before it can report feet, so it starts in the
    // calibrating phase and the UI asks the person to stand on the mark.
    if (cfg.mode === "distance") {
      distTrackerRef.current = new DistanceTracker({ refFeet: cfg.calibrateFeet ?? 6 });
      distModeRef.current = true;
      setDistPhase("calibrating");
      setCalProgress(0);
      setDistFeet(0);
    } else {
      distTrackerRef.current = null;
      distModeRef.current = false;
    }
  }, [exerciseName]);

  // Apply the depth requirement to whichever counter is live. Declared after
  // the init effect so it runs after the counter exists; re-runs when the
  // exercise, the level or the learned line changes. A fitness test
  // (strictDepth) is scored against a published standard, so it always gets
  // the standard line.
  const depthAdjustable = !strictDepth && !!exerciseConfig?.relativeDepth;
  const myDepth = exerciseConfig?.id ? customDepth[exerciseConfig.id] : undefined;
  useEffect(() => {
    const c = repCounterRef.current;
    if (!c) return;
    c.assist = depthAdjustable ? depthLevel : 1;
    c.customRep = depthAdjustable && typeof myDepth === "number" ? myDepth : null;
    setCanLearnDepth(false);
  }, [exerciseName, exerciseConfig, depthLevel, myDepth, depthAdjustable]);

  function cycleDepthLevel() {
    // Leaving "my depth" goes back to the level; otherwise step to the next level.
    if (typeof myDepth === "number") { clearMyDepth(); return; }
    const i = DEPTH_LEVELS.findIndex((l) => l.v === depthLevel);
    const next = DEPTH_LEVELS[(i + 1) % DEPTH_LEVELS.length].v;
    setDepthLevel(next);
    try { localStorage.setItem("rns_depth_assist", String(next)); } catch (_) {}
  }
  function learnMyDepth() {
    const c = repCounterRef.current;
    const line = c?.suggestCustomRep?.();
    if (typeof line !== "number" || !exerciseConfig?.id) return;
    const map = { ...readCustomDepths(), [exerciseConfig.id]: line };
    writeCustomDepths(map);
    setCustomDepth(map);
    setCanLearnDepth(false);
    speakOnce("Got it. Counting at your depth.");
  }
  function clearMyDepth() {
    if (!exerciseConfig?.id) return;
    const map = { ...readCustomDepths() };
    delete map[exerciseConfig.id];
    writeCustomDepths(map);
    setCustomDepth(map);
  }
  const depthLabel = typeof myDepth === "number"
    ? "My depth"
    : (DEPTH_LEVELS.find((l) => l.v === depthLevel)?.label || "Standard");

  // ── Load MediaPipe (skipped when starting in manual mode) ──────
  useEffect(() => {
    if (initialConfig.trackable === false) return;

    let cancelled = false;

    async function init() {
      try {
        setIsLoading(true);
        setLoadError(null);
        // 2026-10-29: ONE model for the whole workout (trackingSession.js).
        // It used to be built and closed every set: seconds of loading per set
        // (a timed set burned while it loaded) and a new GPU context each time.
        // The camera opens in parallel with the model instead of after it.
        const [landmarker] = await Promise.all([getSharedLandmarker(), acquireCamera(facingMode)]);
        if (cancelled) return;   // shared — never closed here
        landmarkerRef.current = landmarker;
        await startCamera(facingMode);
        setIsLoading(false);
      } catch (err) {
        if (!cancelled) {
          console.error("RepTracker init error:", err);
          setLoadError(
            err?.name === "NotAllowedError"
              ? "Camera permission is off for this site. iPhone: Settings → Safari → Camera → Allow, then reopen the workout."
              : err?.name === "NotReadableError"
                ? "Another app is using the camera. Close it and tap Try again."
                : (err?.message || "Failed to load body tracking.")
          );
          setIsLoading(false);
        }
      }
    }

    init();
    return () => { cancelled = true; cleanup(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Camera ─────────────────────────────────────────────────────
  const startCamera = useCallback(async (mode) => {
    cancelAnimationFrame(animFrameRef.current);
    const stream = await acquireCamera(mode); // reuses live stream — no new permission prompt
    streamRef.current = stream;
    const track = stream.getVideoTracks()[0];
    if (track) {
      try {
        const caps = track.getCapabilities?.();
        if (caps?.zoom) await track.applyConstraints({ advanced: [{ zoom: caps.zoom.min }] });
      } catch (_) {}
    }
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      await new Promise((res) => { video.onloadedmetadata = res; });
      video.play();
      scheduleDetection();
    }
  }, []);

  // ── 2026-10-29: attach the camera once the <video> actually exists ──────────
  // ROOT CAUSE of "camera doesn't come on until I tap FRONT/REAR": init() runs
  // startCamera() while the loading screen is up, and the <video> element is
  // only rendered AFTER loading (see "Main tracker" below). videoRef was null,
  // so the stream was opened but never attached and the detection loop never
  // started — a black screen and 0 reps until the flip button (or a camera
  // recovery) called startCamera() again with the element present. Every set
  // mounts a new tracker, so it happened on every exercise.
  useEffect(() => {
    if (isLoading || loadError || isManualMode) return;
    const v = videoRef.current;
    const st = streamRef.current;
    if (!v || !st || v.srcObject === st) return;
    v.srcObject = st;
    const go = () => { v.play().catch(() => {}); cancelAnimationFrame(animFrameRef.current); scheduleDetection(); };
    if (v.readyState >= 1) go(); else v.onloadedmetadata = go;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, loadError, isManualMode]);

  const flipCamera = useCallback(async () => {
    const next = facingMode === "user" ? "environment" : "user";
    setFacingMode(next);
    rememberFacing(next);
    await startCamera(next);
  }, [facingMode, startCamera]);

  /** Re-acquire the camera after the system took it away. */
  const recoverCamera = useCallback(async () => {
    setReacquiring(true);
    try {
      stopSharedStream();                    // drop the dead one first (model stays)
      lastFrameTime.current = { t: 0, at: 0 };
      await startCamera(facingModeRef.current);
      setCameraLost(null);
    } catch (e) {
      setCameraLost(e?.name === "NotAllowedError" ? "denied" : "failed");
    } finally {
      setReacquiring(false);
    }
  }, [startCamera]);

  // ── Workout video recording (2026-10-07) ─────────────────────────────────
  // 2026-10-19: records the CANVAS — camera image + skeleton + a strip with the
  // live rep count and depth readings — so a clip of a missed rep shows exactly
  // what the counter saw (JT: "enable the skeleton in the video"). The skeleton
  // is drawn while recording even if SKEL is off. Browsers without
  // canvas.captureStream fall back to the old behaviour: a CLONE of the raw
  // camera track (a second getUserMedia would fight the shared stream, and on
  // iOS would re-prompt).
  //
  // iOS Safari records MP4 (H.264 + AAC) and does NOT support WebM, so the
  // mime list is ordered mp4-first rather than the usual webm-first.
  // Source: https://webkit.org/blog/11353/mediarecorder-api/
  const REC_MIMES = [
    'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
    "video/mp4",
    'video/webm;codecs="vp9,opus"',
    'video/webm;codecs="vp8,opus"',
    "video/webm",
  ];
  const pickRecMime = () => {
    if (typeof MediaRecorder === "undefined") return null;
    for (const m of REC_MIMES) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (_) {}
    }
    return "";   // let the browser choose
  };

  const stopRecording = useCallback(() => {
    try { recorderRef.current?.state === "recording" && recorderRef.current.stop(); } catch (_) {}
    // Release the microphone the moment recording ends. On iOS the mic is what
    // puts the recording indicator in the status bar, so holding it open past
    // the recording would leave that showing for the rest of the workout.
    try { recAudioRef.current?.getTracks().forEach((t) => t.stop()); } catch (_) {}
    recAudioRef.current = null;
    if (recTimerRef.current) { clearInterval(recTimerRef.current); recTimerRef.current = null; }
    recorderRef.current = null;
    recOverlayRef.current = false;
    recCanvasRef.current = null;
    setRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    setRecError(null);
    // Revoke the previous clip's URL before dropping the reference to it —
    // otherwise every re-record pins another whole video in memory, which on a
    // phone is how a long workout runs the tab out of it.
    setRecReady((prev) => {
      if (prev?.url) { try { URL.revokeObjectURL(prev.url); } catch (_) {} }
      return null;
    });
    if (typeof MediaRecorder === "undefined") {
      setRecError("This browser can't record video. On iPhone, use Safari.");
      return;
    }
    const camera = streamRef.current;
    const videoTrack = camera?.getVideoTracks?.()[0];
    if (!videoTrack || videoTrack.readyState !== "live") {
      setRecError("The camera isn't running — start it before recording.");
      return;
    }
    try {
      let canvasTrack = null;
      try {
        const live = canvasRef.current;
        const cw = live?.width || 390, ch = live?.height || 700;
        const k = Math.min(2, 1080 / Math.max(cw, 1));          // ~2x the screen, <= 1080 wide
        const rc = document.createElement("canvas");
        rc.width = Math.round(cw * k / 2) * 2;                    // even sizes for H.264
        rc.height = Math.round(ch * k / 2) * 2;
        recCanvasRef.current = rc;
        const cs = rc.captureStream?.(30);
        canvasTrack = cs?.getVideoTracks?.()[0] || null;
        if (!canvasTrack) recCanvasRef.current = null;
      } catch (_) { canvasTrack = null; recCanvasRef.current = null; }
      const tracks = [canvasTrack || videoTrack.clone()];
      recOverlayRef.current = !!canvasTrack;
      if (recWithSound) {
        // Requested here and nowhere else, so the mic is only ever on while a
        // recording is actually running.
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        recAudioRef.current = mic;
        tracks.push(...mic.getAudioTracks());
      }
      let mixed = new MediaStream(tracks);
      const mimeType = pickRecMime();
      let rec;
      try {
        rec = new MediaRecorder(mixed, mimeType ? { mimeType } : undefined);
      } catch (err) {
        if (!recOverlayRef.current) throw err;
        // This browser won't record a canvas: fall back to the raw camera.
        try { tracks[0].stop(); } catch (_) {}
        tracks[0] = videoTrack.clone();
        recOverlayRef.current = false;
        recCanvasRef.current = null;
        mixed = new MediaStream(tracks);
        rec = new MediaRecorder(mixed, mimeType ? { mimeType } : undefined);
      }
      recChunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data?.size) recChunksRef.current.push(e.data); };
      rec.onerror = () => { setRecError("Recording stopped unexpectedly."); stopRecording(); };
      rec.onstop = () => {
        const type = rec.mimeType || mimeType || "video/mp4";
        const blob = new Blob(recChunksRef.current, { type });
        recChunksRef.current = [];
        try { mixed.getTracks().forEach((t) => t.stop()); } catch (_) {}
        if (!blob.size) { if (mountedRef.current) setRecError("Nothing was recorded."); return; }
        const ext = type.includes("mp4") ? "mp4" : "webm";
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const clip = {
          url: URL.createObjectURL(blob),
          blob,
          name: `repsandsteps-${(exerciseName || "workout").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${stamp}.${ext}`,
          size: blob.size,
        };
        // 2026-10-29: when a set ends on its own (timer, goal, DONE) the tracker
        // unmounts and onstop fires AFTER that — the clip used to be dropped
        // right here. It now goes to the clip tray the workout screen shows.
        if (mountedRef.current) setRecReady(clip);
        else addPendingClip(clip);
      };
      rec.start(1000);           // 1s chunks, so a crash still leaves something
      recorderRef.current = rec;
      setRecording(true);
      setRecSeconds(0);
      recTimerRef.current = setInterval(() => setRecSeconds((n) => n + 1), 1000);
    } catch (e) {
      // The mic is the usual refusal here, and it must not take the camera with it.
      try { recAudioRef.current?.getTracks().forEach((t) => t.stop()); } catch (_) {}
      recAudioRef.current = null;
      recOverlayRef.current = false;
      setRecError(
        e?.name === "NotAllowedError"
          ? "Microphone permission was declined. Turn SOUND off to record video only."
          : "Couldn't start recording on this device."
      );
      setRecording(false);
    }
  }, [recWithSound, exerciseName, stopRecording]);

  /** Hand the finished file to the person: the share sheet on iOS, else a download. */
  const saveRecording = useCallback(async () => {
    if (!recReady) return;
    const file = new File([recReady.blob], recReady.name, { type: recReady.blob.type });
    // iOS Safari ignores <a download> for blobs; the share sheet is the only
    // route to Photos or Files, so try it first where it is actually available.
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "RepsAndSteps workout" });
        return;
      }
    } catch (_) { /* cancelled, or unsupported — fall through */ }
    const a = document.createElement("a");
    a.href = recReady.url;
    a.download = recReady.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [recReady]);

  // Recording must never outlive the tracker, or the mic stays open.
  const recReadyRef = useRef(null);
  useEffect(() => { recReadyRef.current = recReady; }, [recReady]);
  const mountedRef = useRef(true);
  useEffect(() => () => {
    mountedRef.current = false;   // set first: onstop below must see it
    try { recorderRef.current?.state === "recording" && recorderRef.current.stop(); } catch (_) {}
    try { recAudioRef.current?.getTracks().forEach((t) => t.stop()); } catch (_) {}
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    // An unsaved clip is handed to the tray instead of being revoked.
    if (recReadyRef.current) addPendingClip(recReadyRef.current);
  }, []);

  // A camera that dies mid-recording ends the recording too — the file is kept.
  useEffect(() => { if (cameraLost && recording) stopRecording(); }, [cameraLost, recording, stopRecording]);

  const cleanup = useCallback(() => {
    cancelAnimationFrame(animFrameRef.current);
    // keepCameraAlive: a workout — camera AND model stay up between sets.
    // Otherwise this tracker was the only user, so free both.
    if (!keepCameraAlive) releaseSharedCamera();
    streamRef.current = null;
    landmarkerRef.current = null;
  }, [keepCameraAlive]);

  // ── Detection loop ─────────────────────────────────────────────
  const scheduleDetection = useCallback(() => {
    animFrameRef.current = requestAnimationFrame(detect);
  }, []); // eslint-disable-line

  const detect = useCallback(() => {
    const video = videoRef.current, canvas = canvasRef.current;
    const landmarker = landmarkerRef.current, counter = repCounterRef.current;
    if (!video || !canvas || !landmarker || video.readyState < 2) {
      animFrameRef.current = requestAnimationFrame(detect); return;
    }
    const ctx = canvas.getContext("2d");
    const fm  = facingModeRef.current;
    const skl = showSkeletonRef.current;
    const vW  = video.videoWidth, vH = video.videoHeight;
    const sW  = canvas.parentElement?.clientWidth  || window.innerWidth;
    const sH  = canvas.parentElement?.clientHeight || window.innerHeight;
    canvas.width = sW; canvas.height = sH;
    const va = vW / vH, ca = sW / sH;
    let dW, dH, dX, dY;
    if (va > ca) { dW = sW; dH = sW / va; dX = 0; dY = (sH - dH) / 2; }
    else         { dH = sH; dW = sH * va; dX = (sW - dW) / 2; dY = 0; }
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, sW, sH);
    ctx.save();
    if (fm === "user") { ctx.translate(dX + dW, dY); ctx.scale(-1, 1); ctx.drawImage(video, 0, 0, dW, dH); }
    else               { ctx.drawImage(video, dX, dY, dW, dH); }
    ctx.restore();
    const ts = nextVideoTs();   // shared model: timestamps must rise across mounts
    if (ts !== lastVideoTime.current) {
      lastVideoTime.current = ts;
      try {
        const result = landmarker.detectForVideo(video, ts);
        const rawPeople = result?.landmarks || [];

        // Finding 4b (2026-08-20): a low-confidence secondary detection (e.g.
        // a shadow on the ground from a low tripod) used to count as a real
        // "second person" and pause reps — isMulti was a raw length check
        // with no confidence filtering, even though the PRIMARY person was
        // already gated by the same 0.35 visibility bar below. Apply that
        // same existing bar to every detected pose, not just the first one,
        // before it counts toward the multi-person total.
        const KEY_PTS = [11, 12, 23, 24];
        // 2026-12-28 (doc 72, JT: the hips "should not be related to the
        // tricep dip"): this gate averaged shoulders AND hips, so a dip with
        // the hips down behind the bench or hidden by the legs could read as
        // "no person" and nothing counted. Arm-tracked exercises
        // (config.armOnlyPose) also pass on one clearly seen arm.
        const visAvg = (p, pts) => pts.reduce((s, i) => s + (p?.[i]?.visibility ?? 0), 0) / pts.length;
        const poseConfidence = (p) => {
          const torso = visAvg(p, KEY_PTS);
          if (!exConfigRef.current?.armOnlyPose) return torso;
          return Math.max(torso, visAvg(p, [11, 13, 15]), visAvg(p, [12, 14, 16]));
        };
        const confidentPeople = rawPeople.filter((p) => poseConfidence(p) >= 0.35);
        const numPeople = confidentPeople.length;

        // Multiple people in frame → pause counting, warn user
        const isMulti = numPeople > 1;
        multiPersonRef.current = isMulti;
        setMultiPersonDetected(isMulti);

        if (numPeople > 0) {
          const lm = confidentPeople[0]; // most-prominent confident person
          setPoseDetected(true);
          if (skl || recOverlayRef.current) drawSkeleton(ctx, lm, sW, sH, fm, 0, 1, dX, dY, dW, dH);

          // ── Distance mode (bear crawl) ───────────────────────────────
          // Measures travel instead of counting reps. Two phases: hold still on
          // the mark to capture the reference size, then crawl.
          if (distModeRef.current && distTrackerRef.current) {
            const dt = distTrackerRef.current;
            if (!pausedRef.current && !isMulti) {
              if (distPhaseRef.current === "calibrating") {
                const c = dt.calibrate(lm);
                setCalProgress(c.progress);
                setDistTracking(c.tracking);
                setCalReason(c.reason || "hold");
                if (c.ready) {
                  distPhaseRef.current = "tracking";
                  setDistPhase("tracking");
                  speakOnce("Go!");
                }
              } else {
                const d = dt.update(lm);
                setDistTracking(d.tracking);
                setDistConfidence(d.confidence);
                const ft = Math.round(d.distanceFt);
                setDistFeet(ft);
                const target = exConfigRef.current?.targetFeet || 0;
                if (target && ft >= target && !distDoneRef.current) {
                  distDoneRef.current = true;
                  speakOnce("Distance complete!");
                  onCompleteRef.current?.(ft);
                }
              }
            }
          }
          // Only count when: not paused, single confident person
          else if (counter && !pausedRef.current && !isMulti) {
            // Frame aspect for metrics that mix x and y (sit-up torso rise).
            if (vW > 0 && vH > 0) counter.aspect = vW / vH;
            const u = counter.update(lm);
            lastUpdateRef.current = u;
            // Finding 4a (2026-08-20): the no-pose banner (React state) could
            // show stale info while the skeleton (drawn straight to canvas,
            // outside React) already reflected the current frame — this
            // component was firing setState for a continuously-changing angle
            // on every single detected frame (~60Hz), and that sustained
            // render churn — on a phone already busy running MediaPipe
            // inference — let React's commit fall behind the canvas's
            // immediate paint. Throttle only the high-churn UI fields
            // (angle/stage) to ~20Hz; rep-counting itself (counter.update
            // above) still runs every frame, so no rep can be missed by this.
            frameSkipRef.current = (frameSkipRef.current + 1) % 3;
            if (frameSkipRef.current === 0) {
              // Only publish a real measurement. u.angle is null on a tracking
              // dropout, and Math.round(null) is 0 — which on the depth meter
              // would read as "you're at parallel" and turn the bar green.
              if (typeof u.angle === "number" && !Number.isNaN(u.angle)) {
                setCurrentAngle(Math.round(u.angle));
              }
              setStage(u.stage);
              // Depth exercises calibrate their own thresholds against your
              // standing reading, so the meter has to draw the moving line
              // rather than a fixed one — otherwise it shows you crossing a
              // line that isn't the one being counted.
              if (typeof u.topEst === "number" && u.topEst > 1) {
                setDepthScale({ top: u.topEst, line: u.depthLine });
              }
            }
            setRepCount(u.count);
            if (u.repCounted) { triggerRepFlash(); announceRep(u.count); setCanLearnDepth(false); }
            // A shallow attempt. Saying so is the whole point — a rep that
            // silently doesn't count reads as the tracker being broken.
            if (u.partialCounted) {
              setPartials(u.partials);
              flagShallow();
              // Two or more attempts that keep stopping at the same depth:
              // offer to count at that depth (never on a fitness test).
              if (!strictRef.current && counter.customRep == null &&
                  exConfigRef.current?.relativeDepth && counter.suggestCustomRep?.() != null) {
                setCanLearnDepth(true);
              }
            }
          }
        } else { setPoseDetected(false); }
      } catch (_) {}
    }
    // Recording stamp: the counter's own numbers, burned into the clip. The
    // on-screen HUD is HTML over the canvas, so it never reaches the recording.
    const rc = recCanvasRef.current;
    if (recOverlayRef.current && rc) {
      try {
        // Copy the live frame (camera + skeleton) to the fixed-size recording
        // canvas, then stamp it there only - the live screen stays clean.
        const rctx = rc.getContext("2d");
        rctx.drawImage(canvas, 0, 0, rc.width, rc.height);
        const ctx = rctx, sW = rc.width, sH = rc.height;
        const u = lastUpdateRef.current || {};
        const f = (v) => (typeof v === "number" && !Number.isNaN(v) ? Math.round(v) : "--");
        const lines = [
          `${exConfigRef.current?.name || "Exercise"}   ${new Date().toLocaleTimeString()}`,
          `REPS ${u.count ?? 0}   SHALLOW ${u.partials ?? 0}   ${u.stage ? u.stage.toUpperCase() : "-"}${u.tracking === false ? "   NO READING" : ""}`,
          `DEPTH ${f(u.angle)}   REP LINE ${f(u.depthLine)}   ARM ${f(u.armLine)}   TOP ${f(u.topEst)}`,
        ];
        const fs = Math.max(12, Math.round(sW / 30));
        ctx.save();
        ctx.font = `bold ${fs}px ui-monospace, Menlo, monospace`;
        const pad = Math.round(fs * 0.5), lh = Math.round(fs * 1.3);
        const w = Math.min(sW - 2 * pad, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 2 * pad);
        ctx.fillStyle = "rgba(0,0,0,0.65)";
        ctx.fillRect(pad, pad, w, lh * lines.length + pad);
        ctx.fillStyle = "#ffffff";
        ctx.textBaseline = "top";
        lines.forEach((l, i) => ctx.fillText(l, pad * 2, pad + pad / 2 + i * lh, w - 2 * pad));
        // Big rep count, bottom-right, readable at a glance like the live HUD
        // (JT 2026-10-21: "I want it to show the rep count").
        const big = Math.max(40, Math.round(sW / 5));
        const label = Math.max(12, Math.round(big / 4));
        const cnt = String(u.count ?? 0);
        ctx.font = `900 ${big}px system-ui, -apple-system, sans-serif`;
        const cw = ctx.measureText(cnt).width;
        const bw = Math.max(cw, big * 1.1) + big * 0.4, bh = big * 1.25 + label;
        const bx = sW - bw - pad, by = sH - bh - pad * 2 - Math.round(sH * 0.12);
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = "#00e5ff";
        ctx.textAlign = "center";
        ctx.fillText(cnt, bx + bw / 2, by + label * 0.4);
        ctx.font = `800 ${label}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = "#ffffff";
        ctx.fillText(`REPS${u.partials ? `  ·  ${u.partials} SHALLOW` : ""}`, bx + bw / 2, by + big * 1.05 + label * 0.2, bw - pad);
        ctx.restore();
      } catch (_) {}
    }
    animFrameRef.current = requestAnimationFrame(detect);
  }, []);

  const showSkeletonRef = useRef(showSkeleton);
  useEffect(() => { showSkeletonRef.current = showSkeleton; }, [showSkeleton]);
  // Mirrored for the RAF closure, which captures first-render values.
  const exConfigRef = useRef(exerciseConfig);
  useEffect(() => { exConfigRef.current = exerciseConfig; }, [exerciseConfig]);
  const strictRef = useRef(strictDepth);
  useEffect(() => { strictRef.current = strictDepth; }, [strictDepth]);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);
  const facingModeRef = useRef(facingMode);
  useEffect(() => { facingModeRef.current = facingMode; }, [facingMode]);

  // ── Camera loss: detect it, say so, offer to recover ──────────────────────
  // JT's report, 2026-10-07: "the camera is not able to record video".
  //
  // On iOS Safari a camera track gets taken away for ordinary reasons — the
  // page is backgrounded, another app or a real incoming call claims the
  // camera, or iOS reclaims it on a long session. The track moves to
  // readyState 'ended' (or 'muted'), but <video> keeps showing its LAST FRAME
  // and video.readyState stays >= 2, so detect() happily carried on against a
  // frozen image: no error, no recovery, reps silently stop.
  //
  // Holding one shared stream for a whole workout — right in itself, it stops
  // iOS re-prompting per exercise — widens the window for this from one set to
  // the entire session, which is why it shows up in real use and never in a
  // quick test.
  //
  // Three signals, because iOS uses all three depending on the cause:
  //   1. the track fires 'ended' / 'mute'   (wired in acquireCamera)
  //   2. the page returns from background with a dead track
  //   3. neither fires and frames simply stop arriving
  useEffect(() => {
    setCameraLostHandler((reason) => setCameraLost(reason));
    return () => setCameraLostHandler(null);
  }, []);

  // 2026-10-14: try ONE silent recovery before asking. Most losses are iOS
  // reclaiming the camera briefly; re-acquiring works without a tap, and the
  // panel only appears if it doesn't. A denied permission can't be fixed
  // silently, so that goes straight to the panel. The attempt counter resets
  // once the camera has been healthy for 20s, so a later loss gets its own try.
  const autoRecoverTries = useRef(0);
  const [autoRecovering, setAutoRecovering] = useState(false);
  useEffect(() => {
    if (!cameraLost) {
      const t = setTimeout(() => { autoRecoverTries.current = 0; }, 20000);
      return () => clearTimeout(t);
    }
    if (cameraLost === "denied" || cameraLost === "failed" || autoRecoverTries.current >= 1) return;
    autoRecoverTries.current += 1;
    setAutoRecovering(true);
    const t = setTimeout(() => { recoverCamera().finally(() => setAutoRecovering(false)); }, 600);
    return () => { clearTimeout(t); setAutoRecovering(false); };
  }, [cameraLost, recoverCamera]);

  useEffect(() => {
    if (initialConfig.trackable === false) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (!cameraIsLive()) setCameraLost("backgrounded");
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [initialConfig.trackable]);

  useEffect(() => {
    if (initialConfig.trackable === false || cameraLost) return;
    // Signal 3. A live camera advances video.currentTime continuously. If it
    // hasn't moved in 3s while the page is visible, the feed is frozen whatever
    // the track claims about itself.
    const FROZEN_MS = 3000;
    const id = setInterval(() => {
      const v = videoRef.current;
      if (!v || document.visibilityState !== "visible") return;
      const now = performance.now();
      // A paused workout isn't a frozen camera. Restart the clock instead.
      if (userPausedRef.current) { lastFrameTime.current = { t: v.currentTime, at: now }; return; }
      const seen = lastFrameTime.current;
      if (v.currentTime !== seen.t) {
        lastFrameTime.current = { t: v.currentTime, at: now };
        return;
      }
      if (seen.at && now - seen.at > FROZEN_MS) setCameraLost("frozen");
    }, 1000);
    return () => clearInterval(id);
  }, [cameraLost, initialConfig.trackable]);
  // Pause + multi-person refs (read inside RAF closure)
  // countingEnabled=false (2026-11-04): camera and skeleton run so you can get
  // into position, but no rep counts until the test clock starts. Same effect
  // on counting as `paused`, without the PAUSED overlay over the camera.
  const pausedRef = useRef(paused || !countingEnabled);
  useEffect(() => { pausedRef.current = paused || !countingEnabled; }, [paused, countingEnabled]);
  // The workout's own pause only — the camera keeps running while waiting
  // for the test clock, so frozen-feed and background recovery still apply.
  const userPausedRef = useRef(paused);
  useEffect(() => { userPausedRef.current = paused; }, [paused]);
  const multiPersonRef = useRef(false);

  // ── Notification / background recovery ────────────────────────
  // When the app comes back from background (notification opened, app switcher, etc.)
  // requestAnimationFrame stops firing. Restart the detection loop on return.
  useEffect(() => {
    let appListener = null;

    const recover = () => {
      if (userPausedRef.current) return;
      const video = videoRef.current;
      const landmarker = landmarkerRef.current;
      if (!video || !landmarker) return;
      // Cancel any stale frame, restart loop
      cancelAnimationFrame(animFrameRef.current);
      // If video track was suspended, try to resume
      if (video.paused) {
        video.play().catch(() => {});
      }
      scheduleDetection();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") recover();
    };

    document.addEventListener("visibilitychange", handleVisibility);

    // Capacitor app state (more reliable than visibilitychange on Android)
    // Dynamic + vite-ignored: only resolves inside a Capacitor native shell.
    // No-ops (and safely fails) on plain web builds where @capacitor/app isn't installed.
    const capacitorAppPkg = "@capacitor/app";
    import(/* @vite-ignore */ capacitorAppPkg).then(({ App }) => {
      App.addListener("appStateChange", ({ isActive }) => {
        if (isActive) recover();
      }).then(h => { appListener = h; }).catch(() => {});
    }).catch(() => {});

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      appListener?.remove?.();
    };
  }, []); // eslint-disable-line

  // ── Bottom bar height (2026-12-28) ─────────────────────────────
  // Publish the camera view's bottom-bar height (it already includes the ARTP
  // control bar and safe area) so overlays above it sit clear of DONE instead
  // of guessing a pixel offset.
  const barObserverRef = useRef(null);
  const bottomBarRef = useCallback((el) => {
    const root = document.documentElement;
    barObserverRef.current?.disconnect();
    barObserverRef.current = null;
    if (!el) { root.style.removeProperty("--rt-bar-h"); return; }
    const apply = () => root.style.setProperty("--rt-bar-h", `${el.offsetHeight}px`);
    apply();
    if (typeof ResizeObserver !== "undefined") {
      barObserverRef.current = new ResizeObserver(apply);
      barObserverRef.current.observe(el);
    }
  }, []);

  // ── Live count reporting (Round 15) ────────────────────────────
  // The parent commits these reps even if DONE is never pressed (timer expiry,
  // skip, end-workout). Fixes "0 reps in summary" for timed exercises.
  useEffect(() => { onCountChange?.(repCount); }, [repCount]); // eslint-disable-line
  // Distance mode: report FEET live, so a timed set, Skip or End records the
  // crawl instead of 0 (doc 51, rebuilt 2026-12-14).
  useEffect(() => { if (exerciseConfig?.mode === "distance") onCountChange?.(distFeet); }, [distFeet]); // eslint-disable-line
  // Armed = the set can run. False while a distance move is still calibrating,
  // so the parent's countdown doesn't eat the setup time.
  useEffect(() => {
    onArmedChange?.(!(exerciseConfig?.mode === "distance" && distPhase === "calibrating"));
  }, [distPhase, exerciseConfig?.mode]); // eslint-disable-line

  // ── Auto-advance when rep target is reached (goal mode) ────────
  useEffect(() => {
    if (autoAdvance && targetReps > 0 && repCount >= targetReps) {
      const t = setTimeout(() => onComplete?.(repCount), 600);
      return () => clearTimeout(t);
    }
  }, [repCount, autoAdvance, targetReps]); // eslint-disable-line

  // ── Skeleton drawing ───────────────────────────────────────────
  function drawSkeleton(ctx, lm, w, h, fm, cs = 0, cw = 1, lbX = 0, lbY = 0, lbW = w, lbH = h) {
    const sx = (x) => { const a = (x - cs) / cw; return lbX + (fm === "user" ? 1 - a : a) * lbW; };
    const sy = (y) => lbY + y * lbH;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(0,169,255,0.3)"; ctx.lineWidth = 14;
    for (const [a, b] of CONNECTIONS) {
      if (lm[a]?.visibility > 0.4 && lm[b]?.visibility > 0.4) {
        ctx.beginPath(); ctx.moveTo(sx(lm[a].x), sy(lm[a].y)); ctx.lineTo(sx(lm[b].x), sy(lm[b].y)); ctx.stroke();
      }
    }
    ctx.strokeStyle = "rgba(0,200,255,0.95)"; ctx.lineWidth = 6;
    for (const [a, b] of CONNECTIONS) {
      if (lm[a]?.visibility > 0.4 && lm[b]?.visibility > 0.4) {
        ctx.beginPath(); ctx.moveTo(sx(lm[a].x), sy(lm[a].y)); ctx.lineTo(sx(lm[b].x), sy(lm[b].y)); ctx.stroke();
      }
    }
    for (let i = 11; i <= 32; i++) {
      const p = lm[i]; if (!p || p.visibility < 0.4) continue;
      const x = sx(p.x), y = sy(p.y);
      ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y,  8, 0, Math.PI * 2); ctx.fillStyle = i >= 23 ? "#22c55e" : "#ef4444"; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y,  3.5, 0, Math.PI * 2); ctx.fillStyle = "white"; ctx.fill();
    }
  }

  // ── Rep flash + TTS ────────────────────────────────────────────
  function triggerRepFlash() {
    setRepFlash(true);
    setTimeout(() => setRepFlash(false), 400);
  }
  // ── Shallow-rep feedback ───────────────────────────────────────
  // Flashes the on-screen badge and says "go deeper" — but not every time, or
  // it becomes a nag that talks over the rep count. Once every 4 seconds at
  // most, and never while the rep count is being announced.
  const lastShallowSpeakRef = useRef(0);
  function flagShallow() {
    setShallowFlash(true);
    setTimeout(() => setShallowFlash(false), 1200);
    try {
      const now = performance.now();
      if ("speechSynthesis" in window && now - lastShallowSpeakRef.current > 4000) {
        lastShallowSpeakRef.current = now;
        const u = new SpeechSynthesisUtterance("Go deeper");
        u.rate = 1.1; u.pitch = 1.0; u.volume = 0.9;
        window.speechSynthesis.speak(u);
      }
    } catch (_) {}
  }

  // One-shot spoken cue, for distance-mode transitions. Not throttled by a
  // timer — the caller only fires each of these once per effort.
  function speakOnce(text) {
    try {
      if (!("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.05; u.pitch = 1.05; u.volume = 0.9;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  function announceRep(count) {
    try {
      if ("speechSynthesis" in window && count % 5 === 0) {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(`${count}`);
        u.rate = 1.3; u.pitch = 1.2; u.volume = 0.8;
        window.speechSynthesis.speak(u);
      }
    } catch (_) {}
  }

  // ── Manual tap ─────────────────────────────────────────────────
  function handleManualTap() {
    const next = repCount + 1;
    setRepCount(next);
    triggerRepFlash();
    announceRep(next);
  }
  function handleManualUndo() {
    setRepCount((c) => Math.max(0, c - 1));
  }
  function openNumEntry() {
    setNumDraft(repCount ? String(repCount) : "");
    setNumEntryOpen(true);
  }
  function commitNumEntry() {
    const n = parseInt(numDraft, 10);
    if (Number.isFinite(n) && n >= 0 && n <= 9999) {
      setRepCount(n);
      if (repCounterRef.current?.setCount) repCounterRef.current.setCount(n);
    }
    setNumEntryOpen(false);
  }

  // ── Exercise picker ────────────────────────────────────────────
  function changeExercise(cfg) {
    setExerciseConfig(cfg);
    setSelectedEx(cfg);
    setIsManualMode(cfg.trackable === false);
    setIsExperimental(cfg.trackable === 'experimental');
    repCounterRef.current = new RepCounter(cfg);
    repCounterRef.current.setCount(repCount);
    setPartials(0); // shallow count belongs to the old exercise's thresholds
    setDepthScale(null);
    setShowExPicker(false);
  }

  // 2026-12-16: the parent can restart the set (bottom-bar Reset), and our own
  // RESET tells the parent so it can restart its clock too. Jace: "the reset
  // button needs to reset the clock and the rep count."
  const resetSignalRef = useRef(resetSignal);
  useEffect(() => {
    if (resetSignalRef.current === resetSignal) return;
    resetSignalRef.current = resetSignal;
    resetCount();
  }, [resetSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  function handleResetPress() {
    resetCount();
    onReset?.();
  }

  function resetCount() {
    setRepCount(0);
    setPartials(0);
    setDepthScale(null);   // the standing read is re-taken from scratch
    if (repCounterRef.current) repCounterRef.current.reset();
    // In distance mode RESET means "re-measure from the mark", which has to
    // re-capture the reference — the phone or the person may have moved.
    if (distTrackerRef.current) {
      distTrackerRef.current.reset();
      distDoneRef.current = false;
      distPhaseRef.current = "calibrating";
      setDistPhase("calibrating");
      setCalProgress(0);
      setCalReason("not_visible");
      setDistFeet(0);
    }
  }
  // Distance mode reports the feet travelled, not a rep count.
  function handleDone()  { cleanup(); onComplete?.(isDistanceMode ? distFeet : repCount); }
  function handleClose() { cleanup(); onClose?.(); }

  const categories = getExercisesByCategory();
  const isDistanceMode = exerciseConfig?.mode === "distance";
  const unitLabel  = exerciseConfig?.mode === "time" ? "sec"
                   : isDistanceMode ? "ft" : "reps";
  const targetFeet = exerciseConfig?.targetFeet || 0;
  // The number the big counter shows and the DONE button reports.
  const shownCount = isDistanceMode ? distFeet : repCount;
  const shownTarget = isDistanceMode ? targetFeet : targetReps;

  // ── Depth meter ────────────────────────────────────────────────
  // Exercises whose tracking metric IS depth (squats — see squatDepthMetric in
  // exerciseTracking.js) get a bar, not just a number: a number tells you where
  // you are, a bar with a line on it tells you how much further to go. Scale
  // runs from the standing reading to a little past the target, so the target
  // line sits high enough that a deep rep still has visible travel below it.
  const readoutUnit = exerciseConfig?.unit ?? "°";
  const meterCfg = exerciseConfig?.depthMeter || null;
  const meter = (() => {
    if (!meterCfg) return null;
    // Prefer the counter's live scale — your standing reading and the line it
    // derived from it. The config values are only the scale shown in the first
    // second of a set, before the standing read settles.
    const top = depthScale?.top ?? meterCfg.top;
    const target = (typeof depthScale?.line === "number") ? depthScale.line : meterCfg.target;
    const floor = target - (top - target) * 0.35;
    const span = top - floor;
    if (!(span > 0)) return null;
    const frac = (v) => Math.max(0, Math.min(1, (top - v) / span));
    return {
      fillPct: frac(currentAngle) * 100,
      targetPct: frac(target) * 100,
      atDepth: currentAngle <= target,
      calibrated: !!depthScale,
    };
  })();

  // ════════════════════════════════════════════════════════════════
  // MANUAL TAP MODE
  // ════════════════════════════════════════════════════════════════
  if (isManualMode) {
    return createPortal(
      <div style={{ zIndex: 9999, position: 'fixed', inset: 0 }} className="bg-[#020817] flex flex-col select-none">

        {/* Top bar */}
        <div
          className="flex items-center justify-between px-4 pb-3 bg-[#0a1628]/95 border-b border-white/10"
          style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}
        >
          <div className="flex items-center gap-2">
            <button onClick={handleClose} className="w-9 h-9 bg-black/60 rounded-full flex items-center justify-center border border-white/20">
              <X className="w-5 h-5 text-white" />
            </button>
            {/* Pause on the tap-count screen too (doc 56, rebuilt 2026-12-14). */}
            {onPause && (
              <button onClick={onPause} aria-label={paused ? "Resume" : "Pause"}
                className={`w-9 h-9 rounded-full flex items-center justify-center border ${paused ? "bg-green-600/30 border-green-500/50" : "bg-yellow-600/20 border-yellow-500/40"}`}>
                {paused ? <PlayIcon className="w-4 h-4 text-green-400" /> : <Pause className="w-4 h-4 text-yellow-400" />}
              </button>
            )}
          </div>
          <button onClick={() => setShowExPicker((p) => !p)} className="flex items-center gap-2 bg-black/60 rounded-full px-3 py-1.5 border border-white/20">
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: exerciseConfig?.color }} />
            <span className="text-white text-sm font-bold truncate max-w-[160px]">{exerciseConfig?.name || exerciseName}</span>
            <ChevronDown className="w-4 h-4 text-white/70" />
          </button>
          <div className="flex items-center gap-1.5 bg-gray-800 rounded-full px-2.5 py-1 border border-white/10">
            <Hand className="w-3.5 h-3.5 text-gray-400" />
            <span className="text-gray-400 text-[10px] font-bold uppercase tracking-wide">Manual</span>
          </div>
        </div>

        {/* Tap zone */}
        <button onClick={handleManualTap} className={`relative flex-1 flex flex-col items-center justify-center ${(previewImageUrl || previewCue) ? "gap-3" : "gap-6"} active:bg-white/5 transition-colors w-full`}>
          <AnimatePresence>
            {repFlash && (
              <motion.div key="flash" initial={{ opacity: 0.4 }} animate={{ opacity: 0 }} transition={{ duration: 0.35 }}
                className="absolute inset-0 bg-[#00a9ff] pointer-events-none" />
            )}
          </AnimatePresence>

          {/* Sample preview (2026-11-15) — manual moves have no camera feed, so
              the window shows what the move looks like instead of a blank
              screen. pointer-events-none: taps still count through it. */}
          {(previewImageUrl || previewCue) && (
            <div className="pointer-events-none w-full max-w-xs px-4 flex flex-col items-center gap-1.5">
              {previewImageUrl ? (
                <div className="relative w-full aspect-video rounded-2xl overflow-hidden border border-white/15 bg-black/40">
                  <img src={previewImageUrl} alt={`${exerciseName} sample`} decoding="async" className="w-full h-full object-contain" />
                  <span className="absolute top-1.5 left-1.5 text-[9px] font-bold tracking-widest bg-black/70 text-white/80 px-1.5 py-0.5 rounded">SAMPLE</span>
                </div>
              ) : (
                exerciseEmoji ? <div className="text-5xl leading-none">{exerciseEmoji}</div> : null
              )}
              {previewCue && <p className="text-white/60 text-xs text-center leading-snug">{previewCue}</p>}
            </div>
          )}

          {timedMode && secondsLeft != null && (
            <div className={`pointer-events-none px-4 py-0.5 rounded-2xl border bg-black/60 ${secondsLeft <= 5 ? "border-red-500/70" : "border-white/20"}`}>
              <span className={`font-black tabular-nums text-3xl ${secondsLeft <= 5 ? "text-red-400" : "text-white"}`}>{secondsLeft}s</span>
            </div>
          )}

          <motion.div
            animate={repFlash ? { scale: 1.12 } : { scale: 1 }}
            transition={{ type: "spring", stiffness: 400, damping: 15 }}
            className="flex flex-col items-center"
          >
            <div className={`${(previewImageUrl || previewCue) ? "text-[88px]" : "text-[120px]"} font-black leading-none tabular-nums`} style={{ color: exerciseConfig?.color || "#00a9ff" }}>
              {repCount}
            </div>
            <div className="text-white/50 text-sm font-semibold uppercase tracking-widest mt-1">
              {targetReps ? `${unitLabel} / ${targetReps}` : unitLabel}
            </div>
          </motion.div>

          <div className="flex flex-col items-center gap-2">
            <div className="w-16 h-16 rounded-full border-2 border-dashed border-white/20 flex items-center justify-center">
              <Hand className="w-7 h-7 text-white/30" />
            </div>
            <p className="text-white/30 text-sm font-medium">TAP ANYWHERE TO COUNT</p>
            <p className="text-white/20 text-xs">No auto-tracking for this one · or use TYPE # below</p>
          </div>
        </button>

        {/* Bottom bar */}
        {/* --artp-cb-h is set by the ARTP bottom control bar while it's mounted
            (0 everywhere else), so DONE/RESET never sit underneath it. */}
        <div className="bg-[#020817]/95 backdrop-blur-sm border-t border-white/10 px-4 pt-3 flex flex-col gap-2"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 12px) + 12px + var(--artp-cb-h, 0px))' }}>
          {exerciseConfig?.formCues?.length > 0 && (
            <div className="w-full">
              <p className="text-[10px] text-gray-500 uppercase tracking-wide mb-0.5">Form Tip</p>
              <p className="text-xs text-gray-300 leading-snug">{exerciseConfig.formCues[repCount % exerciseConfig.formCues.length]}</p>
            </div>
          )}
          <div className="flex items-center gap-3">
            {/* Type the total instead of tapping (2026-11-04) — sits where the
                camera-flip button would be in camera mode. */}
            <button onClick={openNumEntry} aria-label="Type the number of reps"
              className="flex-shrink-0 flex flex-col items-center justify-center gap-1 w-12 h-14 bg-gray-800 rounded-2xl border border-[#00a9ff]/40 active:scale-95 transition-transform">
              <Keyboard className="w-5 h-5 text-[#00a9ff]" />
              <span className="text-[#00a9ff] text-[10px] font-bold leading-none">TYPE #</span>
            </button>
            <button onClick={handleManualUndo} aria-label="Minus one rep"
              className="flex-shrink-0 flex flex-col items-center justify-center gap-1 w-12 h-14 bg-gray-800 rounded-2xl border border-white/15 active:scale-95 transition-transform">
              <span className="text-white text-xl font-black leading-none">−1</span>
            </button>
            <button onClick={handleResetPress}
              className="flex-shrink-0 flex flex-col items-center justify-center gap-1 w-14 h-14 bg-gray-800 rounded-2xl border border-white/15 active:scale-95 transition-transform">
              <RotateCcw className="w-5 h-5 text-gray-400" />
              <span className="text-gray-400 text-[10px] font-bold leading-none">RESET</span>
            </button>
            <button onClick={handleDone}
              className="flex-1 h-14 bg-[#00a9ff] hover:bg-[#0090e0] active:scale-95 transition-transform text-white font-bold rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-[#00a9ff]/30">
              <CheckCircle className="w-5 h-5" />
              <span className="text-base">DONE — {repCount} {unitLabel}</span>
            </button>
          </div>
        </div>

        {/* Type-the-number sheet (2026-11-04) */}
        {numEntryOpen && (
          <div className="absolute inset-0 z-40 bg-black/70 flex items-center justify-center px-6"
            onClick={() => setNumEntryOpen(false)}>
            <form onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => { e.preventDefault(); commitNumEntry(); }}
              className="w-full max-w-xs bg-[#0f172a] rounded-2xl border border-white/15 p-5 flex flex-col gap-4">
              <p className="text-white font-bold text-center">How many {unitLabel}?</p>
              <input
                type="number" inputMode="numeric" pattern="[0-9]*" min="0" max="9999"
                autoFocus value={numDraft}
                onChange={(e) => setNumDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                aria-label={`Number of ${unitLabel}`}
                className="w-full text-center text-5xl font-black tabular-nums bg-black/40 text-white rounded-xl border border-white/20 py-3 outline-none focus:border-[#00a9ff]"
              />
              <div className="flex gap-3">
                <button type="button" onClick={() => setNumEntryOpen(false)}
                  className="flex-1 h-12 rounded-xl bg-gray-800 text-gray-300 font-bold">Cancel</button>
                <button type="submit"
                  className="flex-1 h-12 rounded-xl bg-[#00a9ff] text-white font-bold">Save</button>
              </div>
            </form>
          </div>
        )}

        {/* Exercise picker sheet */}
        <AnimatePresence>
          {showExPicker && (
            <motion.div key="picker" initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 28, stiffness: 300 }}
              className="absolute inset-x-0 bottom-0 z-30 bg-[#0f172a] rounded-t-2xl border-t border-white/10 max-h-[75vh] flex flex-col">
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                <p className="text-white font-bold text-base">Select Exercise</p>
                <button onClick={() => setShowExPicker(false)}><X className="w-5 h-5 text-gray-400" /></button>
              </div>
              <div className="overflow-y-auto flex-1 p-3 space-y-3"
                style={{ paddingBottom: 'calc(12px + var(--artp-cb-h, 0px))' }}>
                {Object.entries(categories).map(([cat, exList]) => (
                  <div key={cat}>
                    <p className="text-xs font-bold uppercase tracking-widest text-gray-500 mb-1.5 px-1">{cat}</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {exList.map((ex) => (
                        <button key={ex.id} onClick={() => changeExercise(ex)}
                          className={`text-left px-3 py-2 rounded-lg border text-sm font-medium transition-all ${
                            selectedEx?.id === ex.id ? "border-[#00a9ff]/60 bg-[#00a9ff]/10 text-white" : "border-white/10 bg-white/5 text-gray-300"
                          }`}>
                          <span className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle" style={{ backgroundColor: ex.color }} />
                          {ex.name}
                          {ex.mode === "time"            && <span className="ml-1 text-[10px] text-gray-500">(timed)</span>}
                          {ex.trackable === 'experimental' && <span className="ml-1 text-[10px] text-yellow-500">~</span>}
                          {ex.trackable === false          && <span className="ml-1 text-[10px] text-gray-600">✋</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>,
      document.body
    );
  }

  // ════════════════════════════════════════════════════════════════
  // POSE TRACKING MODE (trackable: true or 'experimental')
  // ════════════════════════════════════════════════════════════════
  return createPortal(
    <div style={{ zIndex: 9999, position: 'fixed', inset: 0 }} className="bg-black flex flex-col select-none">

      {/* Loading */}
      <AnimatePresence>
        {isLoading && (
          <motion.div key="loading" initial={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-[#020817] flex flex-col items-center justify-center z-20">
            <div className="w-16 h-16 border-4 border-[#00a9ff]/30 border-t-[#00a9ff] rounded-full animate-spin mb-6" />
            <p className="text-white text-lg font-bold mb-2">Loading Body Tracker</p>
            <p className="text-gray-400 text-sm text-center px-8">
              Downloading AI pose model…<br />
              <span className="text-xs">(First time may take 10-15 seconds on mobile data)</span>
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Error */}
      {loadError && !isLoading && (
        <div className="absolute inset-0 bg-[#020817] flex flex-col items-center justify-center z-20 p-6">
          <AlertTriangle className="w-16 h-16 text-red-400 mb-4" />
          <p className="text-white text-xl font-bold mb-2">Body Tracking Unavailable</p>
          <p className="text-gray-400 text-sm text-center mb-6">{loadError}</p>
          <Button onClick={handleClose} className="bg-brand-blue text-white">Go Back</Button>
        </div>
      )}

      {/* Main tracker */}
      {!isLoading && !loadError && (
        <>
          <div className="relative flex-1 overflow-hidden">
            <video ref={videoRef} className="absolute inset-0 w-full h-full object-cover opacity-0 pointer-events-none" playsInline muted autoPlay />
            <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover bg-black" />

            {/* Rep flash */}
            <AnimatePresence>
              {repFlash && (
                <motion.div key="flash" initial={{ opacity: 0.6 }} animate={{ opacity: 0 }} transition={{ duration: 0.4 }}
                  className="absolute inset-0 bg-[#00a9ff] pointer-events-none" />
              )}
            </AnimatePresence>

            {/* Top bar */}
            {/* Round 20: SOLID top bar (text was unreadable over camera) + set
                label folded into the picker; skeleton toggle moved to bottom bar */}
            <div className="absolute top-0 left-0 right-0 z-10 flex items-center justify-between px-3 bg-black/85 backdrop-blur-sm border-b border-white/10"
              style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', paddingBottom: '10px' }}>
              <button onClick={handleClose} className="w-9 h-9 bg-black/60 rounded-full flex items-center justify-center border border-white/20">
                <X className="w-5 h-5 text-white" />
              </button>
              <button onClick={() => setShowExPicker((p) => !p)} className="flex items-center gap-2 bg-black/60 rounded-full px-3 py-1.5 border border-white/20">
                {exerciseEmoji && <span className="text-base leading-none">{exerciseEmoji}</span>}
                <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: exerciseConfig?.color }} />
                <span className="text-white text-sm font-bold truncate max-w-[140px]">{exerciseConfig?.name || exerciseName}</span>
                {setLabel && <span className="text-gray-400 text-xs flex-shrink-0">{setLabel}</span>}
                <ChevronDown className="w-4 h-4 text-white/70" />
              </button>
              {isExperimental ? (
                <div className="flex items-center gap-1.5 bg-yellow-500/20 rounded-full px-2.5 py-1 border border-yellow-500/40">
                  <FlaskConical className="w-3.5 h-3.5 text-yellow-400" />
                  <span className="text-yellow-400 text-[10px] font-bold uppercase tracking-wide">Beta</span>
                </div>
              ) : (
                <div className="w-9" />
              )}
            </div>

            {/* No pose warning */}
            {!poseDetected && !multiPersonDetected && (
              <div className="absolute left-0 right-0 flex justify-center z-10" style={{ top: 'calc(env(safe-area-inset-top, 0px) + 150px)' }}>
                <div className="bg-yellow-600/80 text-white text-xs px-3 py-1.5 rounded-full flex items-center gap-1.5">
                  <AlertTriangle className="w-3 h-3" />
                  No pose detected — step back
                </div>
              </div>
            )}

            {/* Multiple-person warning — reps auto-paused */}
            {multiPersonDetected && (
              <div className="absolute left-0 right-0 flex justify-center z-10" style={{ top: 'calc(env(safe-area-inset-top, 0px) + 150px)' }}>
                <div className="bg-red-600/90 text-white text-xs px-4 py-2 rounded-full flex items-center gap-2 font-bold shadow-lg">
                  <Users className="w-3.5 h-3.5" />
                  Multiple people detected — reps paused
                </div>
              </div>
            )}

            {/* Paused overlay */}
            <AnimatePresence>
              {paused && (
                <motion.div key="paused-overlay"
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="absolute inset-0 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center z-10 pointer-events-none">
                  <div className="bg-black/60 border border-white/20 rounded-3xl px-8 py-6 text-center">
                    <Pause className="w-12 h-12 text-white mx-auto mb-3" />
                    <p className="text-white font-black text-2xl">PAUSED</p>
                    <p className="text-gray-400 text-xs mt-1">Reps & timers stopped</p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Camera tip banner — dismissible, shown on load */}
            {showCamTip && (
              <div className="absolute left-3 right-3 flex items-center gap-2 bg-black/85 border border-white/20 rounded-xl px-4 py-3 z-20 shadow-xl"
                style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 130px)' }}>
                <Camera className="w-5 h-5 text-[#00a9ff] flex-shrink-0" />
                <div className="flex-1">
                  <p className="text-white text-xs font-bold leading-tight">
                    {facingMode === "user"
                      ? "⚠️ Front camera active — tap REAR to switch for most exercises"
                      : "✓ Rear camera active — tap FRONT below if exercise needs front view"}
                  </p>
                </div>
                <button onClick={() => setShowCamTip(false)} className="text-gray-400 flex-shrink-0 pl-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Experimental ribbon */}
            {isExperimental && poseDetected && (
              <div className="absolute left-0 right-0 flex justify-center z-10" style={{ top: 'calc(env(safe-area-inset-top, 0px) + 150px)' }}>
                <div className="bg-yellow-600/60 text-white text-xs px-3 py-1.5 rounded-full flex items-center gap-1.5">
                  <FlaskConical className="w-3 h-3" />
                  Experimental — counts may be approximate
                </div>
              </div>
            )}

            {/* Round 20: name/set pill removed — it duplicated the top-bar picker
                and collided with the skeleton toggle and warnings at the same offset */}

            {/* BIG countdown — readable from across the room (timed mode).
                Round 23: RepTracker is portal'd to document.body at z-9999, but
                ARTPWorkout ALSO portals its own TimerOverlay/AmrapBar bar to
                document.body at the SAME top-of-screen coordinates with a
                HIGHER z-index (z-[10001]) — the two overlay systems don't share
                a coordinate space, each assumes it's the only thing anchored to
                the top. This +56px offset was tuned (Round 20) against
                RepTracker's OWN top bar only (~54px tall) with almost no
                margin; it never accounted for ARTPWorkout's separate bar, whose
                own height varies 1-3 stacked lines (Set/Target rows are
                conditional) and can exceed that budget, painting over the top
                of this pill. Pushed further down with real clearance + shrunk
                the digits so any residual overlap is less likely to matter. */}
            {timedMode && secondsLeft != null && !paused && (
              <div className="absolute left-0 right-0 flex justify-center z-10 pointer-events-none"
                style={{ top: 'calc(env(safe-area-inset-top, 0px) + 112px)' }}>
                <div className={`px-5 py-1 rounded-3xl border backdrop-blur-sm bg-black/60 ${secondsLeft <= 5 ? "border-red-500/70" : "border-white/25"}`}>
                  <span className={`font-black tabular-nums leading-none ${secondsLeft <= 5 ? "text-red-400 animate-pulse" : "text-white"}`}
                    style={{ fontSize: "44px" }}>{secondsLeft}</span>
                  <span className="text-white/50 font-bold text-base ml-1">s</span>
                </div>
              </div>
            )}

            {/* Round 20: floating center form-cue removed — it blocked the view;
                the bottom bar still shows the rotating form tip */}

            {/* How-to guide card (2026-11-15). JT on the Lunge: "There's no
                guide... no actual name of the exercise... no instructions."
                Name + sample picture + cue + camera setup, top-right, small.
                Tap the X to fold it to a GUIDE chip; tap the chip to reopen. */}
            {(previewImageUrl || previewCue || previewTip) && (
              <div className="absolute right-2 z-10" style={{ top: 'calc(env(safe-area-inset-top, 0px) + 176px)' }}>
                {showGuide ? (
                  <div className="w-[150px] bg-black/85 backdrop-blur-sm border border-white/20 rounded-2xl overflow-hidden shadow-xl">
                    <div className="flex items-center justify-between px-2 pt-1.5">
                      <span className="text-[9px] font-black tracking-widest text-[#00a9ff]">HOW TO</span>
                      <button onClick={() => setShowGuide(false)} aria-label="Hide guide" className="p-0.5 text-gray-400">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="px-2 text-white text-sm font-black leading-tight">
                      {exerciseEmoji ? `${exerciseEmoji} ` : ""}{exerciseName}
                    </p>
                    {previewImageUrl && (
                      <img src={previewImageUrl} alt={`${exerciseName} sample`} decoding="async"
                        onError={(e) => { e.currentTarget.style.display = "none"; }}
                        className="mt-1.5 w-full aspect-video object-cover border-y border-white/10" />
                    )}
                    {previewCue && <p className="px-2 pt-1.5 text-[11px] text-gray-200 leading-snug">{previewCue}</p>}
                    {previewTip && <p className="px-2 pt-1 pb-2 text-[10px] text-[#00a9ff]/80 leading-snug">📷 {previewTip}</p>}
                    {!previewTip && <div className="pb-2" />}
                  </div>
                ) : (
                  <button onClick={() => setShowGuide(true)}
                    className="bg-black/80 border border-white/20 rounded-full px-3 py-1.5 text-[11px] font-bold text-white flex items-center gap-1 shadow-lg">
                    📖 GUIDE
                  </button>
                )}
              </div>
            )}

            {/* Rep counter */}
            <div className="absolute bottom-4 left-4 z-10">
              <motion.div animate={repFlash ? { scale: 1.15 } : { scale: 1 }} transition={{ type: "spring", stiffness: 400, damping: 15 }}
                className="bg-black/75 rounded-2xl px-4 py-3 border border-[#00a9ff]/50 backdrop-blur-sm">
                <div className="text-6xl font-black leading-none tabular-nums" style={{ color: exerciseConfig?.color || "#00a9ff" }}>
                  {shownCount}
                </div>
                <div className="text-white/60 text-xs font-semibold mt-0.5 uppercase tracking-wide">
                  {unitLabel}{shownTarget ? ` / ${shownTarget}` : ""}
                </div>
              </motion.div>

              {/* Distance confidence. The reading degrades with range and the
                  person deserves to know rather than trust a number that is
                  quietly getting worse — see DistanceTracker's range note. */}
              {isDistanceMode && distPhase === "tracking" && (
                <div className={`mt-1.5 rounded-xl px-3 py-1.5 border backdrop-blur-sm bg-black/75 ${
                  !distTracking ? "border-red-500/60"
                    : distConfidence === "good" ? "border-green-500/50"
                    : distConfidence === "fair" ? "border-amber-500/50" : "border-red-500/50"
                }`}>
                  <span className={`text-[11px] font-bold uppercase tracking-wide ${
                    !distTracking ? "text-red-400"
                      : distConfidence === "good" ? "text-green-400"
                      : distConfidence === "fair" ? "text-amber-400" : "text-red-400"
                  }`}>
                    {!distTracking ? "Lost you — crawl back in frame"
                      : distConfidence === "good" ? "Tracking"
                      : distConfidence === "fair" ? "Tracking · rough" : "Too far to measure"}
                  </span>
                </div>
              )}

              {/* Shallow attempts. Shown rather than hidden: a rep that didn't
                  count looks like a broken tracker unless you say why. */}
              {partials > 0 && (
                <motion.div animate={shallowFlash ? { scale: 1.1 } : { scale: 1 }}
                  transition={{ type: "spring", stiffness: 400, damping: 15 }}
                  className={`mt-1.5 rounded-xl px-3 py-1.5 border backdrop-blur-sm ${
                    shallowFlash ? "bg-amber-500/30 border-amber-400" : "bg-black/75 border-amber-500/40"
                  }`}>
                  <span className="text-amber-400 text-xs font-bold tabular-nums">{partials} too shallow</span>
                </motion.div>
              )}

              {/* Depth requirement (2026-10-14). Shown on depth-judged exercises,
                  never on a fitness test. "Count at my depth" appears only after
                  repeated attempts stop at the same depth. */}
              {depthAdjustable && canLearnDepth && (
                <button onClick={learnMyDepth}
                  className="block mt-1.5 min-h-[44px] rounded-xl px-3 bg-amber-500 text-black text-xs font-black active:scale-95 shadow-lg pointer-events-auto">
                  COUNT AT MY DEPTH
                </button>
              )}
              {depthAdjustable && (
                <button onClick={cycleDepthLevel}
                  aria-label={`Depth requirement: ${depthLabel}. Tap to change.`}
                  className={`block mt-1.5 min-h-[36px] rounded-full px-3 border text-[11px] font-bold active:scale-95 pointer-events-auto backdrop-blur-sm ${
                    depthLabel === "Standard"
                      ? "bg-black/70 border-white/20 text-white/70"
                      : "bg-[#00a9ff]/20 border-[#00a9ff]/60 text-[#7fd4ff]"
                  }`}>
                  Depth: {depthLabel}{typeof myDepth === "number" ? " ✕" : ""}
                </button>
              )}
            </div>

            {/* Distance progress — same slot the depth meter uses, since no
                exercise has both. Fills from the bottom as the lane is covered. */}
            {isDistanceMode && distPhase === "tracking" && targetFeet > 0 && (
              <div className="absolute bottom-4 right-4 z-10 flex flex-col items-center gap-1">
                <span className="text-[9px] font-bold uppercase tracking-wider text-white/50">
                  {targetFeet} FT
                </span>
                <div className="relative w-3.5 h-28 rounded-full bg-black/70 border border-white/20 overflow-hidden">
                  <div className="absolute left-0 right-0 bottom-0 transition-all duration-200"
                    style={{
                      height: `${Math.min(100, (distFeet / targetFeet) * 100)}%`,
                      background: distFeet >= targetFeet ? "#22c55e" : "#06b6d4",
                    }} />
                </div>
                <span className="text-[9px] font-bold uppercase tracking-wider text-white/50">START</span>
              </div>
            )}

            {/* Depth meter + stage + readout */}
            {!isDistanceMode && (
            <div className="absolute bottom-4 right-4 z-10 flex flex-col items-end gap-1.5">
              {meter && (
                <div className="flex flex-col items-center gap-1 mb-1">
                  <span className={`text-[9px] font-bold uppercase tracking-wider ${meter.atDepth ? "text-green-400" : "text-white/50"}`}>
                    {meter.atDepth ? "DEPTH ✓" : "DEEPER"}
                  </span>
                  <div className="relative w-3.5 h-28 rounded-full bg-black/70 border border-white/20 overflow-hidden">
                    {/* Fill grows downward as the hips drop */}
                    <div className="absolute left-0 right-0 top-0"
                      style={{ height: `${meter.fillPct}%`, background: meter.atDepth ? "#22c55e" : "#00a9ff" }} />
                    {/* The line that has to be crossed: hip level with the knee */}
                    <div className="absolute left-0 right-0 h-[2px] bg-white shadow"
                      style={{ top: `${meter.targetPct}%` }} />
                  </div>
                </div>
              )}
              {stage && (
                <div className="flex items-center gap-1.5 bg-black/75 rounded-full px-3 py-1 border border-white/20"
                  style={{ borderColor: exerciseConfig?.color ? `${exerciseConfig.color}60` : undefined }}>
                  {stage === "up" ? <ChevronUp className="w-4 h-4 text-green-400" /> : <ChevronDown className="w-4 h-4 text-blue-400" />}
                  <span className="text-white text-xs font-bold uppercase">{stage}</span>
                </div>
              )}
              <div className="bg-black/75 rounded-full px-3 py-1 border border-white/20">
                <span className="text-white/60 text-xs">{exerciseConfig?.primaryJoint} </span>
                <span className="text-white text-xs font-bold">{currentAngle}{readoutUnit}</span>
              </div>
            </div>
            )}

            {/* ── Distance calibration ──────────────────────────────────────
                The whole method rests on one known distance: stand on the mark,
                hold still, and the apparent body size recorded there becomes the
                yardstick for the rest of the crawl. Nothing can be measured
                before this, so it owns the screen until it's done. */}
            {isDistanceMode && distPhase === "calibrating" && (() => {
              // 2026-12-14 (doc 51, rebuilt): a card, not a full-screen cover,
              // so you can see yourself in frame while setting up.
              const msg = {
                not_visible: ["I can't see you", "Get your whole body in frame, hips toward the phone."],
                too_close:   ["Too close to the phone", `Go to your start line, ${exerciseConfig?.calibrateFeet ?? 6} ft in front of the phone.`],
                standing:    ["Get down into the crawl", "Hands and feet on the floor, knees hovering, on the start line."],
                hold:        ["Hold still…", "Stay in the crawl on the line until you hear Go."],
              }[calReason] || ["Hold still…", ""];
              const good = calReason === "hold";
              return (
                <div className="absolute inset-x-3 bottom-28 z-20 flex justify-center pointer-events-none">
                  <div className="w-full max-w-sm rounded-2xl bg-black/85 border border-[#06b6d4]/50 px-4 py-3 text-center">
                    <div className="flex items-center justify-center gap-2">
                      <Crosshair className="w-5 h-5 text-[#06b6d4]" />
                      <p className={`font-bold text-base ${good ? "text-green-400" : "text-amber-300"}`}>{msg[0]}</p>
                    </div>
                    <p className="text-gray-300 text-xs mt-1 leading-snug">{msg[1]}</p>
                    <div className="w-full h-2 bg-white/10 rounded-full mt-3 overflow-hidden">
                      <div className="h-full bg-[#06b6d4] transition-all duration-150"
                        style={{ width: `${Math.round(calProgress * 100)}%` }} />
                    </div>
                    <p className="text-[10px] text-gray-500 mt-2 leading-relaxed">
                      Setup: phone upright on the floor, {exerciseConfig?.calibrateFeet ?? 6} ft behind your start line, facing down the lane.
                      Crawl straight away from it. Good to about 15 ft, rough to 30 ft.
                    </p>
                  </div>
                </div>
              );
            })()}

            {/* Round 20: skeleton toggle moved into the bottom bar */}
          </div>

          {/* ── Camera stopped ──────────────────────────────────────────
              Previously this state was invisible: the feed froze on its last
              frame and the rep count simply stopped moving with nothing said.
              Saying so, and offering the one button that fixes it, is the whole
              feature. */}
          {/* 2026-10-14: this panel used to sit at the BOTTOM of the tracker,
              where ARTP's PAUSE / END bar covers the screen — JT's screenshots
              show the RESUME button half-hidden behind it. It is now centred
              over the video, above everything, with a full-width 56px button.
              While the one silent retry runs, only a small notice shows. */}
          {cameraLost && autoRecovering && (
            <div className="absolute inset-x-0 top-1/3 z-40 flex justify-center pointer-events-none px-6">
              <div className="rounded-full bg-black/80 border border-amber-500/50 px-4 py-2 flex items-center gap-2">
                <CameraOff className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-amber-200">Reconnecting camera…</span>
              </div>
            </div>
          )}
          {cameraLost && !autoRecovering && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 px-5"
              role="alertdialog" aria-labelledby="cam-stopped-title">
              <div className="w-full max-w-sm rounded-2xl border border-amber-500/60 bg-[#1a1206]/95 backdrop-blur-sm p-5 shadow-2xl">
                <div className="flex items-start gap-2.5">
                  <CameraOff className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p id="cam-stopped-title" className="text-base font-bold text-amber-200">Camera stopped</p>
                    <p className="text-[11px] text-amber-200/80 leading-snug mt-0.5">
                      {cameraLost === "denied"
                        ? "Camera permission was turned off. Allow it in your browser settings, then tap Resume."
                        : cameraLost === "backgrounded"
                          ? "iOS released the camera while the app was in the background. Your count is safe."
                          : cameraLost === "frozen"
                            ? "The camera stopped sending frames. Your count is safe — reps just weren't being read."
                            : "Something else took the camera. Your count is safe."}
                    </p>
                    <button onClick={recoverCamera} disabled={reacquiring} autoFocus
                      className="mt-4 min-h-[56px] w-full rounded-xl bg-amber-500 text-black font-black text-base active:scale-95 disabled:opacity-50">
                      {reacquiring ? "RESTARTING…" : "RESUME CAMERA"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── Recording indicator ─────────────────────────────────────── */}
          {recording && (
            <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5
                            rounded-full bg-red-600/95 px-3 py-1 shadow-lg">
              <Circle className="w-2.5 h-2.5 fill-white text-white animate-pulse" />
              <span className="text-white text-[11px] font-black tabular-nums tracking-wide">
                REC {Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, "0")}
              </span>
              {recWithSound
                ? <Mic className="w-3 h-3 text-white/90" />
                : <MicOff className="w-3 h-3 text-white/70" />}
            </div>
          )}

          {/* ── Finished recording ──────────────────────────────────────── */}
          {recReady && !recording && (
            <div className="absolute inset-x-0 z-30 px-4 pb-4" style={{ bottom: "var(--rt-bar-h, calc(var(--artp-cb-h, 0px) + 96px))" }}>
              <div className="rounded-2xl border border-[#00a9ff]/50 bg-[#041020]/95 backdrop-blur-sm p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Video className="w-4 h-4 text-[#00a9ff]" />
                  <p className="text-sm font-bold text-white">
                    Recording ready · {(recReady.size / 1048576).toFixed(1)} MB
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={saveRecording}
                    className="min-h-[44px] rounded-xl bg-[#00a9ff] text-white font-black text-sm active:scale-95 flex items-center justify-center gap-1.5">
                    <Download className="w-4 h-4" /> SAVE
                  </button>
                  <button onClick={() => { try { URL.revokeObjectURL(recReady.url); } catch (_) {} setRecReady(null); }}
                    className="min-h-[44px] rounded-xl border border-gray-700 text-gray-300 font-bold text-sm active:scale-95">
                    DISCARD
                  </button>
                </div>
                <p className="text-[10px] text-gray-500 leading-snug">
                  SAVE opens your phone's share sheet, so you can send it to Photos, Files or anywhere else.
                </p>
              </div>
            </div>
          )}

          {recError && (
            <div className="absolute inset-x-0 z-30 px-4 pb-4" style={{ bottom: "var(--rt-bar-h, calc(var(--artp-cb-h, 0px) + 96px))" }}>
              <div className="rounded-2xl border border-red-500/50 bg-[#1a0606]/95 backdrop-blur-sm p-3 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <p className="flex-1 text-[11px] text-red-200 leading-snug">{recError}</p>
                <button onClick={() => setRecError(null)} className="text-red-300 text-xs font-bold px-1">OK</button>
              </div>
            </div>
          )}

          {/* Bottom bar */}
          <div ref={bottomBarRef} className="bg-[#020817]/95 backdrop-blur-sm border-t border-white/10 px-4 pt-2 flex flex-col gap-2"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 12px) + 12px + var(--artp-cb-h, 0px))' }}>
            {exerciseConfig?.formCues?.length > 0 && (
              <div className="w-full">
                <p className="text-[10px] text-gray-500 uppercase tracking-wide mb-0.5">💡 Form Tip</p>
                <p className="text-xs text-gray-300 leading-snug">{exerciseConfig.formCues[repCount % exerciseConfig.formCues.length]}</p>
              </div>
            )}
            <div className="flex flex-col gap-2 landscape:flex-row landscape:items-center">
            {/* 2026-12-28: DONE has its own full-width row. It used to share one
                with five fixed-width tools, which left it a sliver on a phone.
                Sideways there is width to spare, so they share a row again. */}
            <button onClick={handleDone}
              className="w-full landscape:flex-1 h-14 flex-shrink-0 bg-[#00a9ff] hover:bg-[#0090e0] active:scale-95 transition-transform text-white font-bold rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-[#00a9ff]/30">
              <CheckCircle className="w-5 h-5" />
              <span className="text-base">DONE — {shownCount} {unitLabel}</span>
            </button>
            <div className="flex items-center gap-2 landscape:flex-1">
              <button onClick={flipCamera}
                className="flex-1 min-w-0 flex flex-col items-center justify-center gap-1 h-12 bg-gray-800 rounded-2xl border border-white/15 active:scale-95 transition-transform">
                <Camera className="w-5 h-5 text-white" />
                <span className="text-white text-[10px] font-bold leading-none">{facingMode === "user" ? "FRONT" : "REAR"}</span>
              </button>
              {onPause && (
                <button onClick={onPause}
                  className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 h-12 rounded-2xl border active:scale-95 transition-transform ${
                    paused
                      ? "bg-green-600/30 border-green-500/50"
                      : "bg-yellow-600/20 border-yellow-500/40"
                  }`}>
                  {paused
                    ? <><PlayIcon className="w-5 h-5 text-green-400" /><span className="text-green-400 text-[9px] font-bold leading-none">RESUME</span></>
                    : <><Pause className="w-5 h-5 text-yellow-400" /><span className="text-yellow-400 text-[9px] font-bold leading-none">PAUSE</span></>
                  }
                </button>
              )}
              <button onClick={() => setShowSkeleton((p) => !p)}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 h-12 rounded-2xl border active:scale-95 transition-transform ${
                  showSkeleton ? "bg-[#00a9ff]/30 border-[#00a9ff]/60" : "bg-gray-800 border-white/15"
                }`}>
                <Activity className={`w-5 h-5 ${showSkeleton ? "text-[#00a9ff]" : "text-gray-500"}`} />
                <span className={`text-[9px] font-bold leading-none ${showSkeleton ? "text-[#00a9ff]" : "text-gray-500"}`}>SKEL</span>
              </button>
              <button onClick={handleResetPress}
                className="flex-1 min-w-0 flex flex-col items-center justify-center gap-1 h-12 bg-gray-800 rounded-2xl border border-white/15 active:scale-95 transition-transform">
                <RotateCcw className="w-5 h-5 text-gray-400" />
                <span className="text-gray-400 text-[9px] font-bold leading-none">RESET</span>
              </button>
              {/* Record the set. Long-press isn't discoverable enough for a
                  gym, so sound is its own small toggle beside it. */}
              <button onClick={recording ? stopRecording : startRecording}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 h-12 rounded-2xl border active:scale-95 transition-transform ${
                  recording ? "bg-red-600/30 border-red-500/60" : "bg-gray-800 border-white/15"
                }`}>
                {recording
                  ? <><Square className="w-5 h-5 text-red-400" /><span className="text-red-400 text-[9px] font-bold leading-none">STOP</span></>
                  : <><Video className="w-5 h-5 text-gray-400" /><span className="text-gray-400 text-[9px] font-bold leading-none">REC</span></>}
              </button>
              {!recording && (
                <button
                  onClick={() => setRecWithSound((p) => {
                    const next = !p;
                    try { localStorage.setItem("rns_rec_sound", next ? "1" : "0"); } catch (_) {}
                    return next;
                  })}
                  className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 h-12 rounded-2xl border active:scale-95 transition-transform ${
                    recWithSound ? "bg-[#00a9ff]/25 border-[#00a9ff]/60" : "bg-gray-800 border-white/15"
                  }`}>
                  {recWithSound
                    ? <><Mic className="w-5 h-5 text-[#00a9ff]" /><span className="text-[#00a9ff] text-[9px] font-bold leading-none">SOUND</span></>
                    : <><MicOff className="w-5 h-5 text-gray-500" /><span className="text-gray-500 text-[9px] font-bold leading-none">MUTE</span></>}
                </button>
              )}
            </div>
            </div>
          </div>
        </>
      )}

      {/* Exercise picker sheet */}
      <AnimatePresence>
        {showExPicker && (
          <motion.div key="picker" initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 28, stiffness: 300 }}
            className="absolute inset-x-0 bottom-0 z-30 bg-[#0f172a] rounded-t-2xl border-t border-white/10 max-h-[75vh] flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <p className="text-white font-bold text-base">Select Exercise</p>
              <button onClick={() => setShowExPicker(false)}><X className="w-5 h-5 text-gray-400" /></button>
            </div>
            <div className="overflow-y-auto flex-1 p-3 space-y-3"
              style={{ paddingBottom: 'calc(12px + var(--artp-cb-h, 0px))' }}>
              {Object.entries(categories).map(([cat, exList]) => (
                <div key={cat}>
                  <p className="text-xs font-bold uppercase tracking-widest text-gray-500 mb-1.5 px-1">{cat}</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {exList.map((ex) => (
                      <button key={ex.id} onClick={() => changeExercise(ex)}
                        className={`text-left px-3 py-2 rounded-lg border text-sm font-medium transition-all ${
                          selectedEx?.id === ex.id ? "border-[#00a9ff]/60 bg-[#00a9ff]/10 text-white" : "border-white/10 bg-white/5 text-gray-300"
                        }`}>
                        <span className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle" style={{ backgroundColor: ex.color }} />
                        {ex.name}
                        {ex.mode === "time"               && <span className="ml-1 text-[10px] text-gray-500">(timed)</span>}
                        {ex.trackable === 'experimental'  && <span className="ml-1 text-[10px] text-yellow-500">~</span>}
                        {ex.trackable === false           && <span className="ml-1 text-[10px] text-gray-600">✋</span>}
                           </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    document.body
  );
}
