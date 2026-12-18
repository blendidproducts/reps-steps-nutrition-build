import React, { useState, useEffect, useRef } from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { hasAirtpGenieAccess } from "@/lib/proCheck";
import { toast } from 'sonner';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  ArrowLeft,
  Play,
  Timer,
  ChevronRight,
  Check,
  Target,
  Zap,
  TrendingUp,
  RefreshCw,
  Trash2,
  Link as LinkIcon,
  GripVertical,
  Mic,
  Sparkles,
  Plus,
  Search,
  X
} from "lucide-react";
import { motion } from "framer-motion";
import { findNamedExercisesInText } from "@/lib/exerciseNameMatch";

/* Training focus — orthogonal to difficulty. Each one biases exercise selection
   toward the movements that actually serve that goal, and `match` is checked
   against the exercise name so it works off the existing library with no new
   fields on the Exercise entity. */
const FOCUS_OPTIONS = [
  { id: "balanced", emoji: "⚖️", label: "Balanced", color: "#00a9ff",
    hint: "A bit of everything", match: null },
  { id: "strength", emoji: "🏋️", label: "Strength", color: "#f97316",
    hint: "Push, pull, squat patterns",
    match: /push|squat|lunge|dip|pull|plank|bridge|split/i },
  { id: "conditioning", emoji: "🔥", label: "Conditioning", color: "#ef4444",
    hint: "Keep the heart rate up",
    match: /jump|burpee|knee|jack|climber|kick|crawl|sprint|skater/i },
  { id: "military", emoji: "🎖️", label: "Military", color: "#4ade80",
    hint: "Push-ups, plank, running",
    match: /push|plank|sit|run|crawl|squat/i },
];

export default function AIWorkoutGenerator() {
  const navigate = useNavigate();
  const [currentStep, setCurrentStep] = useState(1);
  const [promptText, setPromptText] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [justTranscribed, setJustTranscribed] = useState(false);
  const promptInputRef = useRef(null);
  const [workoutLevel, setWorkoutLevel] = useState(null);
  const [workoutFocus, setWorkoutFocus] = useState("balanced");
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [selectedTime, setSelectedTime] = useState(null);
  const [customTime, setCustomTime] = useState("");
  const [isFreeTime, setIsFreeTime] = useState(false);
  const [selectedReps, setSelectedReps] = useState(null);
  const [customReps, setCustomReps] = useState("");
  const [autoReps, setAutoReps] = useState(true);
  const [allExercises, setAllExercises] = useState([]);
  const [selectedExercises, setSelectedExercises] = useState([]);
  const [user, setUser] = useState(null);
  const [settings, setSettings] = useState({
    defaultSets: [3],
    defaultReps: [15],
    restTime: [30],
    includeWarmup: true,
    useWeightVest: false,
    vestWeightLbs: [10]
  });

  useEffect(() => {
    const initialize = async () => {
      try {
        const currentUser = await base44.auth.me();
        setUser(currentUser);
        
        const isPro = hasAirtpGenieAccess(currentUser); // Pro or $1.99 Starter Pack (2026-12-10)
        if (!isPro) {
          toast.error('AI Workout Generator is a PRO feature');
          navigate(createPageUrl("Pricing"));
          return;
        }
      } catch (error) {
        navigate(createPageUrl("Pricing"));
        return;
      }
      
      const exercises = await base44.entities.Exercise.list();
      setAllExercises(exercises);
    };
    initialize();
  }, []);

  const selectExercisesByCategory = async () => {
    if (!selectedCategory || !selectedTime || !workoutLevel) return;

    let filtered = [];
    if (selectedCategory === 'upper') {
      filtered = allExercises.filter(ex => ex.category === 'upper_body' && ex.metric !== 'time');
    } else if (selectedCategory === 'lower') {
      filtered = allExercises.filter(ex => ex.category === 'lower_body' && ex.metric !== 'time');
    } else if (selectedCategory === 'mix') {
      filtered = allExercises.filter(ex => 
        ['upper_body', 'lower_body', 'core', 'full_body'].includes(ex.category) && ex.metric !== 'time'
      );
    }

    // Filter by difficulty level
    if (workoutLevel === 'beginner') {
      filtered = filtered.filter(ex => ex.difficulty === 'beginner' || ex.difficulty === 'intermediate');
    } else if (workoutLevel === 'intermediate') {
      filtered = filtered.filter(ex => ex.difficulty !== 'advanced');
    }

    // Focus bias. Applied as a PREFERENCE, not a filter: if the focus leaves
    // too few exercises to build a session from, fall back to the full pool
    // rather than handing back a three-move workout.
    const focus = FOCUS_OPTIONS.find((f) => f.id === workoutFocus);
    if (focus?.match) {
      const preferred = filtered.filter((ex) => focus.match.test(ex.name || ""));
      if (preferred.length >= 5) filtered = preferred;
    }

    // Determine number of exercises based on time
    const numExercises = Math.min(Math.max(5, Math.floor(selectedTime / 5)), filtered.length);
    const shuffled = filtered.sort(() => 0.5 - Math.random());
    const selected = shuffled.slice(0, numExercises).map(ex => ({
      ...ex,
      superset_with_next: false
    }));
    
    setSelectedExercises(selected);
  };

  useEffect(() => {
    if (currentStep === 3 && selectedExercises.length > 0) {
      // Calculate and set settings when reaching step 3
      const totalMinutes = isFreeTime ? 999 : selectedTime;
      const numExercises = selectedExercises.length;
      
      let sets = 3;
      let reps = 15;
      let rest = 30;
      
      // Level-based adjustments
      if (workoutLevel === 'beginner') {
        sets = 2;
        reps = 10;
        rest = 45;
      } else if (workoutLevel === 'intermediate') {
        sets = 3;
        reps = 15;
        rest = 30;
      } else if (workoutLevel === 'advanced') {
        sets = 4;
        reps = 20;
        rest = 20;
      }

      // Time-based adjustments
      if (totalMinutes <= 15) {
        sets = Math.max(1, sets - 1);
        rest = 20;
      } else if (totalMinutes >= 45) {
        sets = Math.min(5, sets + 1);
      }

      // CRITICAL: If user selected specific reps, calculate to hit target EXACTLY
      if (!autoReps && selectedReps && selectedReps > 0) {
        const totalSets = numExercises * sets;
        reps = Math.max(5, Math.round(selectedReps / totalSets));
        // Ensure we hit the target as closely as possible
        const actualTotal = numExercises * sets * reps;
        if (actualTotal < selectedReps) {
          // Increase reps to get closer
          reps = Math.ceil(selectedReps / totalSets);
        }
      }

      setSettings({
        defaultSets: [sets],
        defaultReps: [reps],
        restTime: [rest],
        includeWarmup: true,
        useWeightVest: false,
        vestWeightLbs: [10]
      });
    }
  }, [currentStep, selectedExercises, workoutLevel, selectedTime, isFreeTime, autoReps, selectedReps]);

  // Recalculate settings when user adjusts sliders in step 3
  useEffect(() => {
    if (currentStep === 3 && !autoReps && selectedReps && selectedReps > 0 && selectedExercises.length > 0) {
      // User wants specific total reps - adjust to hit target
      const numExercises = selectedExercises.length;
      const totalSets = numExercises * settings.defaultSets[0];
      const calculatedReps = Math.ceil(selectedReps / totalSets);
      
      const cappedReps = Math.max(5, Math.min(50, calculatedReps));
      if (cappedReps !== settings.defaultReps[0]) {
        setSettings(prev => ({
          ...prev,
          defaultReps: [cappedReps]
        }));
      }
    }
  }, [settings.defaultSets, currentStep, autoReps, selectedReps, selectedExercises]);

  const updateSettings = (updates) => {
    setSettings(prev => ({ ...prev, ...updates }));
  };

  const updateSetting = (key, value) => {
    updateSettings({ [key]: value });
  };

  const removeExercise = (index) => {
    const updated = selectedExercises.filter((_, i) => i !== index);
    setSelectedExercises(updated);
  };

  /**
   * Round 28: add a named exercise to a generated workout.
   *
   * The generator picks exercises by category, so there was no way to say
   * "and add Burpees" after it built the list — you could only remove or swap.
   * Type (or dictate) a name, pick the match, it lands at the end of the list.
   *
   * New entries carry the same sets/target_reps as the rest of the workout so
   * the time and rep estimates stay correct; the step-3 effect recalculates
   * anyway, this just means the row is never briefly blank.
   */
  const [showAddExercise, setShowAddExercise] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const addInputRef = useRef(null);

  const addExerciseMatches = () => {
    const q = addQuery.trim().toLowerCase();
    // No query yet: show a few so the panel isn't an empty box on open.
    if (!q) return allExercises.slice(0, 8);
    return allExercises
      .filter(ex => (ex.name || "").toLowerCase().includes(q))
      .slice(0, 12);
  };

  const addExercise = (exercise) => {
    const template = selectedExercises[0] || {};
    setSelectedExercises(prev => ([
      ...prev,
      {
        ...exercise,
        superset_with_next: false,
        sets: template.sets || settings.defaultSets[0],
        target_reps: template.target_reps || settings.defaultReps[0],
      },
    ]));
    setAddQuery("");
    setShowAddExercise(false);
    toast.success(`${exercise.name} added`);
  };

  const swapExercise = (index, newExercise) => {
    const updated = [...selectedExercises];
    updated[index] = { ...newExercise, superset_with_next: updated[index].superset_with_next || false };
    setSelectedExercises(updated);
  };

  /**
   * Round 29: superset-all.
   *
   * `superset_with_next` chains an exercise to the FOLLOWING one, so the last
   * exercise can never carry the flag - there is nothing after it to pair with.
   * "All supersetted" therefore means: every entry except the last is flagged.
   * A 0- or 1-exercise workout can't be supersetted at all, so it reads false.
   */
  const allSupersetted =
    selectedExercises.length > 1 &&
    selectedExercises.slice(0, -1).every(ex => ex.superset_with_next);

  const setAllSupersets = (on) => {
    setSelectedExercises(prev => prev.map((ex, i) => ({
      ...ex,
      superset_with_next: on ? i < prev.length - 1 : false,
    })));
  };

  const toggleSuperset = (index) => {
    const updated = [...selectedExercises];
    updated[index] = {
      ...updated[index],
      superset_with_next: !updated[index].superset_with_next
    };
    setSelectedExercises(updated);
  };

  const onDragEnd = (result) => {
    if (!result.destination) return;
    
    const items = Array.from(selectedExercises);
    const [reorderedItem] = items.splice(result.source.index, 1);
    items.splice(result.destination.index, 0, reorderedItem);
    
    setSelectedExercises(items);
  };

  const canProceed = () => {
    if (currentStep === 1) return workoutLevel !== null;
    if (currentStep === 2) return selectedCategory !== null && (selectedTime !== null || isFreeTime);
    if (currentStep === 3) return selectedExercises.length > 0;
    return false;
  };

  const proceedToNextStep = () => {
    if (currentStep === 2) {
      // Round 29: only GENERATE if there's nothing built yet. Previously this
      // regenerated unconditionally, so stepping back to 2 (to change the
      // level, or reach the warm-up / vest switches) and forward again threw
      // away every edit - removed exercises, reorders, supersets, added ones.
      // Regenerating is now an explicit act: the "Regenerate" button on step 3.
      if (selectedExercises.length === 0) selectExercisesByCategory();
    }
    setCurrentStep(currentStep + 1);
  };

  /** Round 29: explicit opt-in replacement of the list (was the silent behaviour). */
  const regenerateExercises = () => {
    selectExercisesByCategory();
    toast.success("Workout regenerated");
  };

  // ── WorkoutGenie prompt: type or speak a request, get a workout ──────────────
  const parsePrompt = (text) => {
    const t = (text || "").toLowerCase();
    let level = "beginner";
    if (/advanc|hard|elite|expert|tough/.test(t)) level = "advanced";
    else if (/intermediate|medium|moderate/.test(t)) level = "intermediate";
    let cat = "mix";
    if (/upper|arm|chest|push|pull|back|shoulder|bicep|tricep/.test(t)) cat = "upper";
    else if (/lower|leg|squat|glute|quad|calf|lunge|hamstring/.test(t)) cat = "lower";
    const timeMatch = t.match(/(\d+)\s*(min|minute)/);
    const time = timeMatch ? Math.max(5, parseInt(timeMatch[1], 10)) : 20;
    const repMatch = t.match(/(\d+)\s*reps?/);
    const reps = repMatch ? parseInt(repMatch[1], 10) : null;
    return { level, cat, time, reps };
  };

  const generateFromPrompt = (text) => {
    const req = (text ?? promptText).trim();
    if (!req) { toast.error("Tell me what workout you want, e.g. \"quick 15 min upper body\""); return; }
    if (!allExercises.length) { toast.error("Still loading exercises — try again in a second."); return; }
    const { level, cat, time, reps } = parsePrompt(req);
    setWorkoutLevel(level);
    setSelectedCategory(cat);
    setSelectedTime(time);
    setIsFreeTime(false);
    if (reps) { setAutoReps(false); setSelectedReps(reps); }

    let filtered = [];
    if (cat === "upper") filtered = allExercises.filter(ex => ex.category === "upper_body" && ex.metric !== "time");
    else if (cat === "lower") filtered = allExercises.filter(ex => ex.category === "lower_body" && ex.metric !== "time");
    else filtered = allExercises.filter(ex => ["upper_body", "lower_body", "core", "full_body"].includes(ex.category) && ex.metric !== "time");
    if (level === "beginner") filtered = filtered.filter(ex => ex.difficulty === "beginner" || ex.difficulty === "intermediate");
    else if (level === "intermediate") filtered = filtered.filter(ex => ex.difficulty !== "advanced");

    // Round 22: exercises explicitly named in the prompt ("burpees, mountain
    // climbers, push-ups") are a HARD CONSTRAINT, not a suggestion — they must
    // appear in the result regardless of the guessed category/difficulty
    // filters above. Matched against the Exercise table the same way
    // ActiveWorkout resolves saved workout names (@/lib/exerciseNameMatch).
    const namedExercises = findNamedExercisesInText(req, allExercises);
    const namedIds = new Set(namedExercises.map(ex => ex.id));
    const rest = filtered.filter(ex => !namedIds.has(ex.id));

    const numExercises = Math.min(Math.max(5, Math.floor(time / 5)), rest.length + namedExercises.length);
    const fillCount = Math.max(0, numExercises - namedExercises.length);
    const shuffled = [...rest].sort(() => 0.5 - Math.random());
    const selected = [...namedExercises, ...shuffled.slice(0, fillCount)].map(ex => ({ ...ex, superset_with_next: false }));
    if (!selected.length) { toast.error("No matching exercises found — try different words."); return; }

    // Validate every named exercise actually made it into the result. It
    // always should (they're prepended unconditionally above) — this guards
    // against silently dropping a name instead of telling the user.
    const includedIds = new Set(selected.map(ex => ex.id));
    const missingNamed = namedExercises.filter(ex => !includedIds.has(ex.id));
    if (missingNamed.length > 0) {
      toast.error(`Couldn't include: ${missingNamed.map(ex => ex.name).join(", ")} — check spelling and try again.`);
    }

    setSelectedExercises(selected);
    const namedNote = namedExercises.length ? ` — incl. ${namedExercises.map(ex => ex.name).join(", ")}` : "";
    toast.success(`Built a ${level} ${cat === "mix" ? "full-body" : cat} workout (${selected.length} moves)${namedNote}`);
    setCurrentStep(3);
  };

  // Round 22: voice input used to call generateFromPrompt() straight from the
  // speech-recognition result — the user never saw what was actually heard
  // before a workout got built from it, so a mis-transcribed word silently
  // built the wrong thing. Now it only fills the (already editable) prompt
  // field and waits for the user to review/correct it and explicitly confirm
  // via the Generate button (or Enter) — same path as typed prompts, so it
  // goes through the same named-exercise hard-constraint matching (Fix 4).
  const startVoicePrompt = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast.error("Voice input is not supported in this browser — please type instead."); return; }
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setIsListening(true);
    setJustTranscribed(false);
    rec.onresult = (e) => {
      const said = e.results[0][0].transcript;
      setPromptText(said);
      setIsListening(false);
      setJustTranscribed(true);
      toast.info("Review what we heard, then tap Generate my workout");
      // Put the transcript in front of the user for editing rather than
      // generating immediately — a native select() also highlights it so a
      // wrong word is obvious and easy to overwrite.
      requestAnimationFrame(() => { promptInputRef.current?.focus(); promptInputRef.current?.select(); });
    };
    rec.onerror = () => { setIsListening(false); toast.error("Didn't catch that — try again or type it."); };
    rec.onend = () => setIsListening(false);
    try { rec.start(); } catch (_) { setIsListening(false); }
  };

  const startWorkout = async () => {
    if (selectedExercises.length === 0) {
      toast.error('No exercises selected');
      return;
    }

    let exercisesToUse = [...selectedExercises];
    
    if (settings.includeWarmup) {
      // Round 18: the warm-up matches the day's focus — leg day gets lower-body
      // dynamic moves, upper day gets upper-body, mixed gets a blend.
      // All stretch names are canonical DB records so images resolve.
      // Two-sided stretches use 30s (15s per side — ActiveWorkout announces the switch).
      const W = (id, name, secs) => ({ id, name, category: 'warmup', metric: 'time', difficulty: 'beginner', target_time: secs });
      const catCount = (c) => exercisesToUse.filter(ex => ex.category === c).length;
      const lower = catCount('lower_body'), upper = catCount('upper_body');
      const focus = lower >= upper * 2 ? 'lower' : upper >= lower * 2 ? 'upper' : 'mix';
      const warmupExercises =
        focus === 'lower' ? [
          W('warmup-1', 'Walk in Place', 60),
          W('warmup-2', 'Hip Circles', 20),
          W('warmup-3', 'Toe Touches', 20),
          W('warmup-4', 'Standing Quadriceps Stretch', 30),
          W('warmup-5', 'Standing Hamstring Stretch', 30),
        ] : focus === 'upper' ? [
          W('warmup-1', 'Walk in Place', 60),
          W('warmup-2', 'Arm Circles Forward', 20),
          W('warmup-3', 'Shoulder Cross-Body Stretch', 30),
          W('warmup-4', 'Overhead Tricep Stretch', 30),
          W('warmup-5', 'Chest Opener Stretch', 30),
        ] : [
          W('warmup-1', 'Walk in Place', 60),
          W('warmup-2', 'Toe Touches', 20),
          W('warmup-3', 'Arm Circles Forward', 15),
          W('warmup-4', 'Hip Circles', 20),
          W('warmup-5', 'Chest Opener Stretch', 30),
        ];
      exercisesToUse = [...warmupExercises, ...exercisesToUse];
    }

    const workoutData = {
      name: `AI ${workoutLevel.toUpperCase()} ${selectedCategory?.toUpperCase()} Workout - ${new Date().toLocaleDateString()}`,
      exercises: exercisesToUse.map((ex) => ({
        exercise_id: ex.id,
        exercise_name: ex.name,
        target_reps: ex.metric === 'time' ? 0 : (ex.target_reps || settings.defaultReps[0]),
        target_time: ex.target_time || 0,
        completed_reps: 0,
        completed_time: 0,
        sets: ex.category === 'warmup' ? 1 : (ex.sets || settings.defaultSets[0]),
        superset_with_next: ex.superset_with_next || false,
        category: ex.category || 'full_body',
        metric: ex.metric || 'reps'
      })),
      workout_type: "rep_based",
      difficulty: workoutLevel,
      weight_added_lbs: settings.useWeightVest ? settings.vestWeightLbs[0] : 0,
      rest_time: settings.restTime[0]
    };

    try {
      toast.loading('Creating workout...');
      // The Pro gate above is only a UI check; the record is created by a
      // backend function that re-verifies the entitlement server-side.
      const response = await base44.functions.invoke('createProWorkout', {
        action: 'workout',
        data: workoutData,
      });
      const workout = response?.data?.id ? { id: response.data.id } : null;
      
      if (!workout || !workout.id) {
        throw new Error('Workout created but no ID returned');
      }
      
      toast.dismiss();
      toast.success('AI Workout created!');
      navigate(`${createPageUrl("ActiveWorkout")}?workoutId=${workout.id}`);
    } catch (error) {
      toast.dismiss();
      console.error('Failed to start workout:', error);
      toast.error(`Failed to create workout: ${error.message || 'Unknown error'}`);
    }
  };

  const getEstimatedTime = () => {
    if (!selectedExercises.length) return 0;
    const warmupTime = settings.includeWarmup ? 170 : 0; // avg of the focus-based warm-up variants
    let workTime = 0;
    let totalSets = 0;
    
    selectedExercises.forEach(ex => {
      const sets = ex.sets || settings.defaultSets[0];
      totalSets += sets;
      if (ex.metric === 'time' || ex.target_time > 0) {
        workTime += (ex.target_time || 0) * sets;
      } else {
        workTime += (ex.target_reps || settings.defaultReps[0]) * sets * 2; // 2 sec per rep
      }
    });

    const restTime = Math.max(0, (totalSets - 1) * settings.restTime[0]);
    return Math.ceil((warmupTime + workTime + restTime) / 60);
  };

  const getEstimatedTotalReps = () => {
    if (!selectedExercises.length) return 0;
    return selectedExercises.reduce((total, ex) => total + ((ex.target_reps || settings.defaultReps[0]) * (ex.sets || settings.defaultSets[0])), 0);
  };

  const isTimeValid = () => {
    if (isFreeTime) return true;
    const estimated = getEstimatedTime();
    return estimated <= selectedTime;
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Header */}
      <div className="bg-gradient-to-br from-purple-900 via-indigo-900 to-blue-900 text-white py-6 sm:py-10">
        <div className="container mx-auto px-3 sm:px-6 lg:px-8 max-w-full overflow-hidden">
          <div className="flex items-center gap-3 sm:gap-4 mb-4">
            {/* Round 29: this used to jump straight to Exercises from ANY step,
                throwing away a fully built workout with no warning. Back now
                steps 3 -> 2 -> 1 and only leaves the page from step 1, so you
                can go back to change warm-up/vest/level and keep your list. */}
            <Button
              variant="outline"
              size="icon"
              onClick={() => {
                if (currentStep > 1) setCurrentStep(currentStep - 1);
                else navigate(createPageUrl("Exercises"));
              }}
              aria-label={currentStep > 1 ? `Back to step ${currentStep - 1}` : "Back to Exercises"}
              className="bg-white/10 text-white border-white/20 hover:bg-white/20 rounded-lg flex-shrink-0 w-11 h-11"
            >
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-black truncate flex items-center gap-2">
                🤖 AI AUTO MODE
              </h1>
              <p className="text-sm sm:text-base text-white/90 font-medium">AI picks exercises automatically</p>
            </div>
          </div>

          {/* PRO Features Highlight */}
          <div className="bg-gradient-to-r from-yellow-500/20 via-orange-500/20 to-purple-500/20 backdrop-blur-sm border-2 border-yellow-400/30 rounded-xl p-3 sm:p-6 max-w-3xl mx-auto">
            <div className="flex items-start gap-2 sm:gap-3">
              <Zap className="w-6 h-6 sm:w-8 sm:h-8 md:w-10 md:h-10 text-yellow-400 flex-shrink-0 animate-pulse mt-0.5" />
              <div className="min-w-0 flex-1">
                <h3 className="text-base sm:text-lg md:text-xl font-bold text-white mb-1 sm:mb-2">⭐ PRO FEATURE</h3>
                <ul className="space-y-1 sm:space-y-1.5 text-xs sm:text-sm md:text-base text-white/90">
                  <li className="leading-tight">✨ <strong>Zero thinking required</strong> - AI does all the work</li>
                  <li className="leading-tight">🎯 <strong>Smart exercise selection</strong> based on your level</li>
                  <li className="leading-tight">⚡ <strong>Instant workout generation</strong> in 3 easy steps</li>
                  <li className="leading-tight">🔥 <strong>Optimized for your goals</strong> - time, intensity & focus</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Progress Steps */}
      <div className="bg-gray-900/50 border-b border-gray-800">
        <div className="container mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-4 max-w-full overflow-hidden">
          <div className="flex items-center justify-between max-w-3xl mx-auto">
            <div className="flex items-center gap-1 sm:gap-2">
              <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-bold text-sm ${
                currentStep >= 1 ? 'bg-brand-blue text-white' : 'bg-gray-700 text-gray-400'
              }`}>
                {currentStep > 1 ? <Check className="w-4 h-4 sm:w-5 sm:h-5" /> : '1'}
              </div>
              <span className={`text-xs sm:text-sm font-medium ${currentStep >= 1 ? 'text-white' : 'text-gray-400'}`}>
                Level
              </span>
            </div>

            <div className={`flex-1 h-1 mx-1 sm:mx-2 rounded ${currentStep > 1 ? 'bg-brand-blue' : 'bg-gray-700'}`} />

            <div className="flex items-center gap-1 sm:gap-2">
              <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-bold text-sm ${
                currentStep >= 2 ? 'bg-brand-blue text-white' : 'bg-gray-700 text-gray-400'
              }`}>
                {currentStep > 2 ? <Check className="w-4 h-4 sm:w-5 sm:h-5" /> : '2'}
              </div>
              <span className={`text-xs sm:text-sm font-medium ${currentStep >= 2 ? 'text-white' : 'text-gray-400'}`}>
                Setup
              </span>
            </div>

            <div className={`flex-1 h-1 mx-1 sm:mx-2 rounded ${currentStep > 2 ? 'bg-brand-blue' : 'bg-gray-700'}`} />

            <div className="flex items-center gap-1 sm:gap-2">
              <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-bold text-sm ${
                currentStep >= 3 ? 'bg-brand-blue text-white' : 'bg-gray-700 text-gray-400'
              }`}>
                3
              </div>
              <span className={`text-xs sm:text-sm font-medium ${currentStep >= 3 ? 'text-white' : 'text-gray-400'}`}>
                Confirm
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky action bar — Round 22: this used to be a fixed bottom bar
          portal'd to <body> (Round 20, to escape the Layout's framer-motion
          transform trap). On an iPhone SE (375pt) that bar covered enough of
          the viewport that Next/Start Workout became unreachable. Sticky
          positioning doesn't need the portal escape — the transform trap only
          affects fixed/absolute overlays (it works by giving them a new
          containing block); position:sticky is governed by the nearest
          scrolling ancestor (#main-content, which has overflow-y-auto) and
          isn't affected by an ancestor's transform. Staying in normal flow
          also means it can never cover page content below it. */}
      <div className="sticky top-0 z-40 bg-gray-900/95 backdrop-blur-lg border-b-2 border-brand-blue/30 shadow-lg">
        <div className="container mx-auto max-w-3xl px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3">
          <div className="flex justify-between items-center gap-3 sm:gap-4">
            {currentStep > 1 ? (
              <Button
                variant="outline"
                onClick={() => setCurrentStep(currentStep - 1)}
                className="bg-gray-800 border-gray-700 text-white hover:bg-gray-700 rounded-lg px-3 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-base"
              >
                <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5 mr-1.5" />
                Back
              </Button>
            ) : (
              <div />
            )}

            {currentStep < 3 ? (
              <Button
                onClick={proceedToNextStep}
                disabled={!canProceed()}
                className="bg-brand-blue hover:bg-brand-blue/90 text-white rounded-xl disabled:opacity-50 disabled:cursor-not-allowed px-6 sm:px-10 py-2.5 sm:py-3 text-sm sm:text-base font-bold shadow-lg flex-1 max-w-xs"
              >
                Next
                <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5 ml-2" />
              </Button>
            ) : (
              <Button
                onClick={startWorkout}
                disabled={!canProceed()}
                className="bg-gradient-to-r from-brand-blue to-blue-600 hover:opacity-90 text-white font-bold text-sm sm:text-base px-5 sm:px-8 py-2.5 sm:py-3 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed shadow-2xl flex-1 max-w-md mx-auto"
              >
                <Play className="w-4 h-4 sm:w-5 sm:h-5 mr-2" />
                START WORKOUT
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Round 29: "Use Weight Vest" and "Include Warm-up" are the LAST two
          controls on step 3, and pb-8/pb-10 (32-40px) wasn't enough to clear
          the 68px bottom tab bar - both were unreachable on a phone. This is
          the same class of bug as the ARTP START bar: the wrapper is
          min-h-screen (100vh), which iOS Safari sizes against the largest
          viewport, so the tail of the page sits below the real fold. Padding
          now tracks the actual nav height (--nav-h, defined in Layout.jsx)
          plus the safe-area inset, with room to spare. */}
      <div
        className="container mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 md:py-8 max-w-4xl overflow-x-hidden"
        style={{ paddingBottom: "calc(var(--nav-h, 68px) + env(safe-area-inset-bottom, 0px) + 40px)" }}
      >
        {/* Step 1: Choose Level */}
        {currentStep === 1 && (
          <motion.div
            initial={{ opacity: 0, x: 50 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -50 }}
          >
            {/* WorkoutGenie prompt — type or speak what you want */}
            <Card className="bg-gradient-to-br from-[#0a1f3c] to-gray-900 border-[#00a9ff]/40 rounded-xl mb-4">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-center gap-2 mb-2">
                  <Sparkles className="w-5 h-5 text-[#00a9ff]" />
                  <h3 className="text-white font-bold">Ask WorkoutGenie</h3>
                </div>
                <p className="text-gray-400 text-xs sm:text-sm mb-3">
                  Type or speak what you want — e.g. "quick 15 minute upper body" or "advanced leg day".
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    ref={promptInputRef}
                    value={promptText}
                    onChange={(e) => { setPromptText(e.target.value); setJustTranscribed(false); }}
                    onKeyDown={(e) => { if (e.key === "Enter") generateFromPrompt(); }}
                    placeholder="Describe your workout..."
                    className={`flex-1 bg-gray-900 text-white transition-colors ${
                      justTranscribed ? "border-[#00a9ff] ring-2 ring-[#00a9ff]/40" : "border-gray-700"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={startVoicePrompt}
                    aria-label="Speak your workout request"
                    className={`shrink-0 w-11 h-11 rounded-xl flex items-center justify-center border transition-all ${
                      isListening ? "bg-red-600 border-red-400 animate-pulse" : "bg-gray-800 border-white/15 hover:bg-gray-700"
                    }`}
                  >
                    <Mic className="w-5 h-5 text-white" />
                  </button>
                </div>
                {justTranscribed && (
                  <p className="text-[#00a9ff] text-xs mt-2 flex items-center gap-1.5">
                    <Mic className="w-3 h-3 flex-shrink-0" /> Heard you — review the text above (edit if needed), then tap Generate
                  </p>
                )}
                <Button
                  onClick={() => { setJustTranscribed(false); generateFromPrompt(); }}
                  className="w-full mt-3 bg-[#00a9ff] hover:bg-[#0090e0] text-white font-bold"
                >
                  <Sparkles className="w-4 h-4 mr-2" /> Generate my workout
                </Button>
                <p className="text-center text-gray-500 text-xs mt-3">— or build it step by step below —</p>
              </CardContent>
            </Card>

            <Card className="bg-gray-900 border-gray-800 rounded-xl">
              <CardHeader>
                <CardTitle className="text-white text-xl sm:text-2xl flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 sm:w-6 sm:h-6 text-brand-blue" />
                  Step 1: Choose Your Level
                </CardTitle>
                <p className="text-sm sm:text-base text-gray-400">Select your fitness level</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <button
                  onClick={() => setWorkoutLevel('beginner')}
                  aria-pressed={workoutLevel === 'beginner'}
                  aria-label="Select Beginner level"
                  className={`w-full p-4 sm:p-6 md:p-8 rounded-xl border-2 transition-all text-left ${
                    workoutLevel === 'beginner'
                      ? 'bg-green-600/20 border-green-500 text-white'
                      : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-green-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xl sm:text-2xl md:text-3xl font-bold mb-1 sm:mb-2">🌱 Beginner</div>
                      <div className="text-xs sm:text-sm md:text-base text-gray-400 leading-tight">New to fitness or just starting out</div>
                      <div className="text-xs sm:text-sm text-gray-500 mt-0.5 sm:mt-1 leading-tight">Lower intensity, fewer sets</div>
                    </div>
                    {workoutLevel === 'beginner' && <Check className="w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8 text-green-500 flex-shrink-0" />}
                  </div>
                </button>

                <button
                  onClick={() => setWorkoutLevel('intermediate')}
                  aria-pressed={workoutLevel === 'intermediate'}
                  aria-label="Select Intermediate level"
                  className={`w-full p-4 sm:p-6 md:p-8 rounded-xl border-2 transition-all text-left ${
                    workoutLevel === 'intermediate'
                      ? 'bg-yellow-600/20 border-yellow-500 text-white'
                      : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-yellow-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xl sm:text-2xl md:text-3xl font-bold mb-1 sm:mb-2">💪 Intermediate</div>
                      <div className="text-xs sm:text-sm md:text-base text-gray-400 leading-tight">Regular training, good form</div>
                      <div className="text-xs sm:text-sm text-gray-500 mt-0.5 sm:mt-1 leading-tight">Moderate intensity, balanced sets</div>
                    </div>
                    {workoutLevel === 'intermediate' && <Check className="w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8 text-yellow-500 flex-shrink-0" />}
                  </div>
                </button>

                <button
                  onClick={() => setWorkoutLevel('advanced')}
                  aria-pressed={workoutLevel === 'advanced'}
                  aria-label="Select Advanced level"
                  className={`w-full p-4 sm:p-6 md:p-8 rounded-xl border-2 transition-all text-left ${
                    workoutLevel === 'advanced'
                      ? 'bg-red-600/20 border-red-500 text-white'
                      : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-red-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xl sm:text-2xl md:text-3xl font-bold mb-1 sm:mb-2">🔥 Advanced</div>
                      <div className="text-xs sm:text-sm md:text-base text-gray-400 leading-tight">Experienced athlete, high endurance</div>
                      <div className="text-xs sm:text-sm text-gray-500 mt-0.5 sm:mt-1 leading-tight">High intensity, maximum sets</div>
                    </div>
                    {workoutLevel === 'advanced' && <Check className="w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8 text-red-500 flex-shrink-0" />}
                  </div>
                </button>

                {/* ── Focus ─────────────────────────────────────────────────
                    Difficulty says how hard; focus says what KIND. They're
                    independent — an advanced conditioning session and an
                    advanced strength session share nothing but the intensity. */}
                <div className="pt-5 mt-5 border-t border-gray-800">
                  <p className="text-sm font-semibold text-white mb-1">Training focus</p>
                  <p className="text-xs text-gray-500 mb-3">Biases which movements get picked</p>
                  <div className="grid grid-cols-2 gap-2">
                    {FOCUS_OPTIONS.map((f) => (
                      <button key={f.id} onClick={() => setWorkoutFocus(f.id)}
                        aria-pressed={workoutFocus === f.id}
                        className={`min-h-[56px] rounded-xl border-2 px-3 py-2 text-left transition-all ${
                          workoutFocus === f.id
                            ? "bg-white/5 text-white"
                            : "bg-gray-800/50 border-gray-700 text-gray-300"
                        }`}
                        style={workoutFocus === f.id ? { borderColor: f.color } : undefined}>
                        <div className="text-sm font-bold">{f.emoji} {f.label}</div>
                        <div className="text-[10px] text-gray-500 leading-tight">{f.hint}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* ── Assess me ─────────────────────────────────────────────
                    Deliberately not a fourth difficulty chip. A test has no
                    difficulty — every event is max effort by definition — so it
                    is a different thing to start, not a different setting. */}
                <button
                  onClick={() => navigate(createPageUrl("FitnessTest"))}
                  className="w-full mt-4 rounded-xl border-2 border-dashed border-[#00a9ff]/50 bg-[#00a9ff]/5 p-4 text-left active:scale-[0.99] transition">
                  <div className="flex items-center gap-3">
                    <div className="text-2xl">📋</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-white font-bold text-sm">I just want a fitness test</p>
                      <p className="text-gray-400 text-xs leading-snug mt-0.5">
                        Measure where you are instead of training. Navy PRT, RepsAndSteps
                        output score, strength or conditioning.
                      </p>
                    </div>
                    <ChevronRight className="w-5 h-5 text-[#00a9ff] shrink-0" />
                  </div>
                </button>
              </CardContent>
            </Card>
          </motion.div>
        )}

        {/* Step 2: Body Parts + Time + Reps */}
        {currentStep === 2 && (
          <motion.div
            initial={{ opacity: 0, x: 50 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -50 }}
            className="space-y-4 sm:space-y-6"
          >
            <Card className="bg-gray-900 border-gray-800 rounded-xl">
              <CardHeader>
                <CardTitle className="text-white text-xl sm:text-2xl flex items-center gap-2">
                  <Target className="w-5 h-5 sm:w-6 sm:h-6 text-brand-blue" />
                  Step 2: Workout Setup
                </CardTitle>
                <p className="text-sm sm:text-base text-gray-400">Choose body focus, duration, and rep targets</p>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Body Focus */}
                <div>
                  <Label className="text-white text-base sm:text-lg font-semibold mb-3 block">Body Focus</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <button
                     onClick={() => setSelectedCategory('upper')}
                     aria-pressed={selectedCategory === 'upper'}
                     aria-label="Focus on Upper Body"
                     className={`p-3 sm:p-4 md:p-6 rounded-xl border-2 transition-all ${
                       selectedCategory === 'upper'
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-blue-500/50'
                      }`}
                    >
                      <div className="text-2xl sm:text-3xl md:text-4xl mb-1 sm:mb-2">💪</div>
                      <div className="font-bold text-xs sm:text-sm md:text-base">UPPER BODY</div>
                      <div className="text-xs text-gray-400 mt-0.5 sm:mt-1 leading-tight">Chest, Arms, Back</div>
                    </button>

                    <button
                      onClick={() => setSelectedCategory('lower')}
                      aria-pressed={selectedCategory === 'lower'}
                      aria-label="Focus on Lower Body"
                      className={`p-3 sm:p-4 md:p-6 rounded-xl border-2 transition-all ${
                        selectedCategory === 'lower'
                          ? 'bg-green-600/20 border-green-500 text-white'
                          : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-green-500/50'
                      }`}
                    >
                      <div className="text-2xl sm:text-3xl md:text-4xl mb-1 sm:mb-2">🦵</div>
                      <div className="font-bold text-xs sm:text-sm md:text-base">LOWER BODY</div>
                      <div className="text-xs text-gray-400 mt-0.5 sm:mt-1 leading-tight">Legs, Glutes, Calves</div>
                    </button>

                    <button
                      onClick={() => setSelectedCategory('mix')}
                      aria-pressed={selectedCategory === 'mix'}
                      aria-label="Focus on Mixed full body"
                      className={`p-3 sm:p-4 md:p-6 rounded-xl border-2 transition-all ${
                        selectedCategory === 'mix'
                          ? 'bg-purple-600/20 border-purple-500 text-white'
                          : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-purple-500/50'
                      }`}
                    >
                      <div className="text-2xl sm:text-3xl md:text-4xl mb-1 sm:mb-2">🔥</div>
                      <div className="font-bold text-xs sm:text-sm md:text-base">MIXED</div>
                      <div className="text-xs text-gray-400 mt-0.5 sm:mt-1 leading-tight">Full Body Balance</div>
                    </button>
                  </div>
                </div>

                {/* Duration */}
                <div>
                  <Label className="text-white text-base sm:text-lg font-semibold mb-3 block">Workout Duration</Label>
                  <div role="group" aria-label="Select workout duration" className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 md:gap-4 mb-4">
                    {[15, 30, 45, 60].map(minutes => (
                      <button
                        key={minutes}
                        onClick={() => {
                          setSelectedTime(minutes);
                          setIsFreeTime(false);
                          setCustomTime("");
                        }}
                        aria-pressed={selectedTime === minutes && !isFreeTime}
                        aria-label={`${minutes} minute workout`}
                        className={`p-3 sm:p-4 md:p-6 rounded-xl border-2 transition-all ${
                          selectedTime === minutes && !isFreeTime
                            ? 'bg-brand-blue/20 border-brand-blue text-white'
                            : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-brand-blue/50'
                        }`}
                      >
                        <Timer className="w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8 mx-auto mb-1 sm:mb-2" />
                        <div className="text-xl sm:text-2xl md:text-3xl font-bold">{minutes}</div>
                        <div className="text-xs sm:text-sm leading-tight">MINUTES</div>
                      </button>
                    ))}
                  </div>

                  <div className="space-y-3 sm:space-y-4">
                    <div className="flex gap-3">
                      <Input
                        type="number"
                        placeholder="Custom time (minutes)"
                        value={customTime}
                        onChange={(e) => {
                          setCustomTime(e.target.value);
                          if (e.target.value) {
                            setSelectedTime(parseInt(e.target.value));
                            setIsFreeTime(false);
                          }
                        }}
                        className="flex-1 bg-gray-800 border-gray-700 text-white"
                      />
                      <Button
                        onClick={() => {
                          if (customTime) {
                            setSelectedTime(parseInt(customTime));
                            setIsFreeTime(false);
                          }
                        }}
                        className="bg-brand-blue hover:bg-brand-blue/90"
                      >
                        Set
                      </Button>
                    </div>

                    <button
                      onClick={() => {
                        setIsFreeTime(true);
                        setSelectedTime(999);
                        setCustomTime("");
                      }}
                      aria-pressed={isFreeTime}
                      aria-label="No time limit"
                      className={`w-full p-4 sm:p-6 rounded-xl border-2 transition-all ${
                        isFreeTime
                          ? 'bg-purple-600/20 border-purple-500 text-white'
                          : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-purple-500/50'
                      }`}
                    >
                      <div className="text-lg sm:text-xl font-bold mb-2">⏱️ NO TIME LIMIT</div>
                      <div className="text-xs sm:text-sm text-gray-400">Train at your own pace</div>
                    </button>
                  </div>
                </div>

                {/* Rep Count */}
                <div>
                  <Label className="text-white text-base sm:text-lg font-semibold mb-3 block">Rep Count</Label>

                  <button
                    onClick={() => {
                      setAutoReps(true);
                      setSelectedReps(null);
                    }}
                    aria-pressed={autoReps}
                    aria-label="Let AI choose reps automatically"
                    className={`w-full p-4 sm:p-6 rounded-xl border-2 transition-all text-left mb-4 ${
                      autoReps
                        ? 'bg-brand-blue/20 border-brand-blue'
                        : 'bg-gray-800/50 border-gray-700 hover:border-brand-blue/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-lg sm:text-xl font-bold text-white mb-1">✨ Choose For Me</div>
                        <div className="text-xs sm:text-sm text-gray-400">AI optimizes reps based on level & time</div>
                      </div>
                      {autoReps && <Check className="w-5 h-5 sm:w-6 sm:h-6 text-brand-blue" />}
                    </div>
                  </button>

                  <div>
                    <p className="text-white font-medium mb-3 text-sm sm:text-base">Or manually set total reps:</p>
                    <div role="group" aria-label="Select total rep count" className="grid grid-cols-3 sm:grid-cols-5 gap-2 mb-4">
                      {[100, 150, 200, 250, 300].map(reps => (
                        <button
                          key={reps}
                          onClick={() => {
                            setSelectedReps(reps);
                            setAutoReps(false);
                            setCustomReps("");
                          }}
                          aria-pressed={selectedReps === reps && !autoReps && !customReps}
                          aria-label={`${reps} total reps`}
                          className={`p-2 sm:p-3 md:p-4 rounded-xl border-2 transition-all ${
                            selectedReps === reps && !autoReps && !customReps
                              ? 'bg-brand-blue/20 border-brand-blue text-white'
                              : 'bg-gray-800/50 border-gray-700 text-gray-300 hover:border-brand-blue/50'
                          }`}
                        >
                          <div className="text-lg sm:text-xl md:text-2xl font-bold leading-tight">{reps}</div>
                          <div className="text-xs leading-tight">REPS</div>
                        </button>
                      ))}
                    </div>

                    <div className="flex gap-3">
                      <Input
                        type="number"
                        placeholder="Custom total reps"
                        value={customReps}
                        onChange={(e) => {
                          setCustomReps(e.target.value);
                          if (e.target.value) {
                            setSelectedReps(parseInt(e.target.value));
                            setAutoReps(false);
                          }
                        }}
                        className="flex-1 bg-gray-800 border-gray-700 text-white"
                      />
                      <Button
                        onClick={() => {
                          if (customReps) {
                            setSelectedReps(parseInt(customReps));
                            setAutoReps(false);
                          }
                        }}
                        className="bg-brand-blue hover:bg-brand-blue/90"
                      >
                        Set
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}

        {/* Step 3: Confirm & Customize */}
        {currentStep === 3 && (
          <motion.div
            initial={{ opacity: 0, x: 50 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -50 }}
            className="space-y-4"
          >
            <Card className="bg-gray-900 border-gray-800 rounded-xl">
              <CardHeader>
                <CardTitle className="text-white text-xl sm:text-2xl flex items-center gap-2">
                  <Zap className="w-5 h-5 sm:w-6 sm:h-6 text-brand-blue" />
                  Workout Summary
                </CardTitle>
                <p className="text-sm sm:text-base text-gray-400">Review your AI-generated workout</p>
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm sm:text-base">
                  <div className="flex justify-between p-2 sm:p-3">
                    <span className="text-gray-400">Level:</span>
                    <span className="font-bold text-white capitalize">{workoutLevel}</span>
                  </div>
                  <div className="flex justify-between p-2 sm:p-3">
                    <span className="text-gray-400">Body Focus:</span>
                    <span className="font-bold text-white capitalize">{selectedCategory} body</span>
                  </div>
                  <div className="flex justify-between p-2 sm:p-3">
                    <span className="text-gray-400">Target Duration:</span>
                    <span className="font-bold text-brand-blue">{isFreeTime ? 'No Limit' : `${selectedTime} min`}</span>
                  </div>
                  <div className="flex justify-between p-2 sm:p-3">
                    <span className="text-gray-400">Estimated Time:</span>
                    <span className={`font-bold ${isTimeValid() ? 'text-green-400' : 'text-red-400'}`}>
                      {getEstimatedTime()} min
                    </span>
                  </div>
                  {!autoReps && selectedReps && (
                    <div className="flex justify-between p-2 sm:p-3">
                      <span className="text-gray-400">Target Total Reps:</span>
                      <span className="font-bold text-purple-400">{selectedReps} reps</span>
                    </div>
                  )}
                  <div className="flex justify-between p-2 sm:p-3">
                    <span className="text-gray-400">Actual Total Reps:</span>
                    <span className={`font-bold ${!autoReps && selectedReps && Math.abs(getEstimatedTotalReps() - selectedReps) <= 10 ? 'text-green-400' : 'text-brand-blue'}`}>
                      {getEstimatedTotalReps()} reps
                    </span>
                  </div>
                  <div className="p-2 sm:p-3 text-xs text-gray-500">
                    ({selectedExercises.length} exercises × {settings.defaultSets[0]} sets × {settings.defaultReps[0]} reps)
                  </div>
                  {!autoReps && selectedReps && Math.abs(getEstimatedTotalReps() - selectedReps) > 10 && (
                    <div className="p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-lg">
                      <p className="text-yellow-400 text-xs sm:text-sm">
                        ℹ️ Your target of {selectedReps} reps will result in approximately {getEstimatedTotalReps()} reps based on your selected time and settings.
                      </p>
                    </div>
                  )}
                  <div className="flex justify-between p-2 sm:p-3">
                    <span className="text-gray-400">Exercises:</span>
                    <span className="font-bold text-white">{selectedExercises.length} exercises</span>
                  </div>
                </div>
                {!isTimeValid() && (
                  <div className="mt-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg">
                    <p className="text-red-400 text-xs sm:text-sm">
                      ⚠️ Workout exceeds time limit. Reduce sets/reps in settings below.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Exercise List with Drag & Drop */}
            <Card className="bg-gray-900 border-gray-800 rounded-xl">
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-white text-lg sm:text-xl">Exercise List</CardTitle>
                    <p className="text-xs sm:text-sm text-gray-400">Drag to reorder, swap, or configure supersets</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      onClick={regenerateExercises}
                      aria-label="Regenerate the exercise list"
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-gray-800 border border-gray-700 text-gray-300 text-xs sm:text-sm font-bold active:scale-95 transition-transform"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span className="hidden sm:inline">Regenerate</span>
                    </button>
                    <button
                      onClick={() => {
                        setShowAddExercise(v => !v);
                        setAddQuery("");
                        setTimeout(() => addInputRef.current?.focus(), 50);
                      }}
                      aria-expanded={showAddExercise}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand-blue/15 border border-brand-blue/40 text-brand-blue text-xs sm:text-sm font-bold active:scale-95 transition-transform"
                    >
                      {showAddExercise ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                      {showAddExercise ? "Close" : "Add"}
                    </button>
                  </div>
                </div>

                {/* Round 29: superset the WHOLE workout in one tap, rather than
                    chaining each exercise by hand. Chains every exercise to the
                    next, so the last one is never flagged - a superset needs
                    something to pair with. */}
                {/* 2026-11-13 (JT: "superset all was not clicking, not active or
                    enabled"): the 36x20px switch was too small to hit and its
                    OFF state looked disabled on the dark theme. The whole row
                    is now one big toggle button with a clear ON/OFF state. */}
                <button
                  type="button"
                  onClick={() => setAllSupersets(!allSupersetted)}
                  disabled={selectedExercises.length < 2}
                  aria-pressed={allSupersetted}
                  aria-label="Superset every exercise"
                  className={`mt-3 w-full flex items-center justify-between gap-3 p-3 min-h-[60px] rounded-xl border text-left transition-colors active:scale-[0.99] disabled:opacity-40 ${
                    allSupersetted ? "bg-purple-600/30 border-purple-400" : "bg-purple-500/10 border-purple-500/40"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <LinkIcon className="w-4 h-4 text-purple-300 flex-shrink-0" aria-hidden="true" />
                      <span className="text-white text-sm font-bold">Superset everything</span>
                    </div>
                    <p className="text-xs text-gray-300 mt-0.5">
                      {allSupersetted
                        ? "On: no rest between any exercise. Tap to undo."
                        : "Tap to chain every exercise to the next — no rest between them"}
                    </p>
                  </div>
                  <span
                    className={`flex-shrink-0 relative inline-flex items-center w-14 h-8 rounded-full transition-colors ${allSupersetted ? "bg-purple-500" : "bg-gray-600"}`}
                    aria-hidden="true"
                  >
                    <span className={`absolute w-6 h-6 rounded-full bg-white shadow transition-transform ${allSupersetted ? "translate-x-7" : "translate-x-1"}`} />
                  </span>
                </button>

                {/* Round 28: type or dictate a name (e.g. "Burpees") and add it to
                    the generated workout. Uses the same Exercise library the
                    generator draws from, so anything addable is trackable. */}
                {showAddExercise && (
                  <div className="mt-3 p-3 rounded-xl bg-gray-800/60 border border-gray-700">
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-900 border border-gray-700">
                      <Search className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                      <input
                        ref={addInputRef}
                        value={addQuery}
                        onChange={(e) => setAddQuery(e.target.value)}
                        placeholder="Type an exercise — e.g. Burpees"
                        aria-label="Search for an exercise to add"
                        className="flex-1 bg-transparent text-white text-sm outline-none placeholder:text-gray-600"
                      />
                      {addQuery && (
                        <button onClick={() => setAddQuery("")} aria-label="Clear search"
                          className="text-gray-500 flex-shrink-0">
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="mt-2 max-h-56 overflow-y-auto space-y-1">
                      {addExerciseMatches().length === 0 ? (
                        <p className="text-gray-500 text-xs px-2 py-3">
                          No exercise called “{addQuery}” in your library. Try another name, or add it
                          under Exercises first so it can be tracked.
                        </p>
                      ) : (
                        addExerciseMatches().map((ex) => {
                          const already = selectedExercises.some(s => s.id === ex.id);
                          return (
                            <button
                              key={ex.id}
                              onClick={() => addExercise(ex)}
                              className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-gray-900 border border-gray-700 text-left active:scale-[0.99] transition-transform"
                            >
                              <span className="min-w-0">
                                <span className="block text-white text-sm font-medium truncate">{ex.name}</span>
                                <span className="block text-gray-500 text-[11px] capitalize">
                                  {(ex.category || "").replace(/_/g, " ")}
                                  {already ? " · already in this workout" : ""}
                                </span>
                              </span>
                              <Plus className="w-4 h-4 text-brand-blue flex-shrink-0" aria-hidden="true" />
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </CardHeader>
              <CardContent>
                <DragDropContext onDragEnd={onDragEnd}>
                  <Droppable droppableId="exercises">
                    {(provided) => (
                      <div {...provided.droppableProps} ref={provided.innerRef} className="space-y-2 sm:space-y-3">
                        {selectedExercises.map((exercise, index) => (
                          <Draggable key={`${exercise.id}-${index}`} draggableId={`${exercise.id}-${index}`} index={index}>
                            {(provided) => (
                              <div 
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                className="bg-gray-800/50 rounded-lg p-3 sm:p-4 border border-gray-700"
                              >
                                <div className="flex items-start gap-2 sm:gap-3">
                                  <div {...provided.dragHandleProps} className="mt-1 cursor-grab active:cursor-grabbing" aria-label={`Drag to reorder ${exercise.name}`} role="button">
                                                     <GripVertical className="w-4 h-4 sm:w-5 sm:h-5 text-gray-400" aria-hidden="true" />
                                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-start justify-between mb-2 sm:mb-3">
                                      <div className="flex-1 min-w-0">
                                        <h4 className="text-white font-semibold text-sm sm:text-base truncate">{exercise.name}</h4>
                                        <p className="text-xs text-gray-400 mt-1">{exercise.category}</p>
                                        
                                        {exercise.metric !== 'time' ? (
                                          <div className="mt-2 flex items-center gap-3">
                                            <div className="flex items-center gap-2">
                                              <Label className="text-xs text-gray-400">Sets:</Label>
                                              <Input 
                                                type="number" 
                                                value={exercise.sets || settings.defaultSets[0]}
                                                onChange={(e) => {
                                                  const val = parseInt(e.target.value);
                                                  if (!isNaN(val) && val > 0) {
                                                    const updated = [...selectedExercises];
                                                    updated[index] = { ...updated[index], sets: val };
                                                    setSelectedExercises(updated);
                                                  }
                                                }}
                                                className="w-14 h-8 text-xs bg-gray-900 border-gray-700 text-center"
                                                placeholder="Sets"
                                              />
                                            </div>
                                            <div className="flex items-center gap-2">
                                              <Label className="text-xs text-gray-400">Reps:</Label>
                                              <Input 
                                                type="number" 
                                                value={exercise.target_reps || settings.defaultReps[0]}
                                                onChange={(e) => {
                                                  const val = parseInt(e.target.value);
                                                  if (!isNaN(val) && val > 0) {
                                                    const updated = [...selectedExercises];
                                                    updated[index] = { ...updated[index], target_reps: val };
                                                    setSelectedExercises(updated);
                                                  }
                                                }}
                                                className="w-16 h-8 text-xs bg-gray-900 border-gray-700 text-center"
                                                placeholder="Reps"
                                              />
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="mt-2 flex items-center gap-2">
                                            <Label className="text-xs text-gray-400">Time (s):</Label>
                                            <Input 
                                              type="number" 
                                              value={exercise.target_time || 0}
                                              onChange={(e) => {
                                                const val = parseInt(e.target.value);
                                                if (!isNaN(val) && val > 0) {
                                                  const updated = [...selectedExercises];
                                                  updated[index] = { ...updated[index], target_time: val };
                                                  setSelectedExercises(updated);
                                                }
                                              }}
                                              className="w-16 h-8 text-xs bg-gray-900 border-gray-700 text-center"
                                              placeholder="Secs"
                                            />
                                          </div>
                                        )}
                                      </div>
                                      <div className="flex gap-1 flex-shrink-0 ml-2">
                                        <button
                                          onClick={() => {
                                            const similar = allExercises.filter(ex => 
                                              ex.category === exercise.category && ex.id !== exercise.id
                                            );
                                            if (similar.length > 0) {
                                              const random = similar[Math.floor(Math.random() * similar.length)];
                                              swapExercise(index, random);
                                            }
                                          }}
                                          className="w-11 h-11 bg-blue-600/50 hover:bg-blue-600 rounded-full flex items-center justify-center transition-colors touch-manipulation"
                                          title="Swap Exercise"
                                          aria-label="Swap exercise"
                                        >
                                          <RefreshCw className="w-4 h-4 text-white" />
                                        </button>
                                        <button
                                          onClick={() => removeExercise(index)}
                                          className="w-11 h-11 bg-red-600/50 hover:bg-red-600 rounded-full flex items-center justify-center transition-colors touch-manipulation"
                                          title="Remove Exercise"
                                          aria-label="Remove exercise"
                                        >
                                          <Trash2 className="w-4 h-4 text-white" />
                                        </button>
                                      </div>
                                    </div>

                                    {index < selectedExercises.length - 1 && (
                                      <button
                                        onClick={() => toggleSuperset(index)}
                                        className={`w-full flex items-center justify-between p-2 rounded-lg border-2 transition-all ${
                                          exercise.superset_with_next
                                            ? 'bg-purple-600/20 border-purple-500 text-purple-300'
                                            : 'bg-gray-700/50 border-gray-600 text-gray-400 hover:border-gray-500'
                                        }`}
                                      >
                                        <div className="flex items-center gap-2">
                                          <LinkIcon className="w-3 h-3 sm:w-4 sm:h-4" />
                                          <span className="text-xs sm:text-sm font-medium">Superset with next</span>
                                        </div>
                                        {exercise.superset_with_next && <Check className="w-3 h-3 sm:w-4 sm:h-4" />}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </DragDropContext>
              </CardContent>
            </Card>

            {/* Fine-tune Settings */}
            <Card className="bg-gray-900 border-gray-800 rounded-xl">
              <CardHeader>
                <CardTitle className="text-white text-lg sm:text-xl">Fine-tune Settings</CardTitle>
                <p className="text-xs sm:text-sm text-gray-400">Adjust workout parameters</p>
              </CardHeader>
              <CardContent className="space-y-4 sm:space-y-6 pb-6">
                <div className="space-y-3">
                  <Label className="text-white text-sm sm:text-base">Sets per Exercise</Label>
                  <div className="flex items-center gap-3">
                    <Slider
                      value={settings.defaultSets}
                      onValueChange={(value) => {
                        const updates = { defaultSets: value };
                        if (!autoReps && selectedReps && selectedReps > 0 && selectedExercises.length > 0) {
                          const totalSets = selectedExercises.length * value[0];
                          const calculatedReps = Math.ceil(selectedReps / totalSets);
                          updates.defaultReps = [Math.max(5, Math.min(50, calculatedReps))];
                        }
                        updateSettings(updates);
                      }}
                      min={1}
                      max={5}
                      step={1}
                      className="flex-1"
                    />
                    <Input
                      type="number"
                      value={settings.defaultSets[0]}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(1000, parseInt(e.target.value) || 0));
                        const updates = { defaultSets: [val] };
                        if (!autoReps && selectedReps && selectedReps > 0 && selectedExercises.length > 0) {
                          const totalSets = selectedExercises.length * val;
                          const calculatedReps = Math.ceil(selectedReps / totalSets);
                          updates.defaultReps = [Math.max(5, Math.min(50, calculatedReps))];
                        }
                        updateSettings(updates);
                      }}
                      className="w-20 bg-gray-800 border-gray-700 text-white text-center font-bold"
                      min={0}
                      max={1000}
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="text-white text-sm sm:text-base">Reps per Set</Label>
                  <div className="flex items-center gap-3">
                    <Slider
                      value={settings.defaultReps}
                      onValueChange={(value) => updateSetting('defaultReps', value)}
                      min={5}
                      max={50}
                      step={1}
                      className="flex-1"
                    />
                    <Input
                      type="number"
                      value={settings.defaultReps[0]}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(1000, parseInt(e.target.value) || 0));
                        updateSetting('defaultReps', [val]);
                      }}
                      className="w-20 bg-gray-800 border-gray-700 text-white text-center font-bold"
                      min={0}
                      max={1000}
                    />
                  </div>
                  {!autoReps && selectedReps && (
                    <p className="text-xs text-gray-400">
                      Adjust to hit your target of {selectedReps} reps
                    </p>
                  )}
                </div>

                <div className="space-y-3">
                  <Label className="text-white text-sm sm:text-base">Rest Time (seconds)</Label>
                  <div className="flex items-center gap-3">
                    <Slider
                      value={settings.restTime}
                      onValueChange={(value) => updateSetting('restTime', value)}
                      min={15}
                      max={120}
                      step={5}
                      className="flex-1"
                    />
                    <Input
                      type="number"
                      value={settings.restTime[0]}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(1000, parseInt(e.target.value) || 0));
                        updateSetting('restTime', [val]);
                      }}
                      className="w-20 bg-gray-800 border-gray-700 text-white text-center font-bold"
                      min={0}
                      max={1000}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between p-3 sm:p-4 bg-gray-800/50 rounded-xl border border-gray-700">
                  <div>
                    <Label className="text-white text-sm sm:text-base font-medium">Include Warm-up</Label>
                    <p className="text-xs sm:text-sm text-gray-400">5 dynamic warm-up exercises</p>
                  </div>
                  <Switch
                    checked={settings.includeWarmup}
                    onCheckedChange={(checked) => updateSetting('includeWarmup', checked)}
                  />
                </div>

                <div className="flex items-center justify-between p-3 sm:p-4 bg-gray-800/50 rounded-xl border border-gray-700">
                  <div>
                    <Label className="text-white text-sm sm:text-base font-medium">Use Weight Vest</Label>
                    <p className="text-xs sm:text-sm text-gray-400">Add extra resistance</p>
                  </div>
                  <Switch
                    checked={settings.useWeightVest}
                    onCheckedChange={(checked) => updateSetting('useWeightVest', checked)}
                  />
                </div>

                {settings.useWeightVest && (
                  <div className="space-y-3">
                    <Label className="text-white text-sm sm:text-base">Vest Weight (LBS)</Label>
                    <div className="flex items-center gap-3">
                      <Slider
                        value={settings.vestWeightLbs}
                        onValueChange={(value) => updateSetting('vestWeightLbs', value)}
                        min={5}
                        max={50}
                        step={5}
                        className="flex-1"
                      />
                      <Input
                        type="number"
                        value={settings.vestWeightLbs[0]}
                        onChange={(e) => {
                          const val = Math.max(0, Math.min(1000, parseInt(e.target.value) || 0));
                          updateSetting('vestWeightLbs', [val]);
                        }}
                        className="w-20 bg-gray-800 border-gray-700 text-white text-center font-bold"
                        min={0}
                        max={1000}
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>
        )}
      </div>

      <style>
        {`
          /* Slider styling */
          [data-orientation="horizontal"].relative.h-2.w-full.grow.overflow-hidden.rounded-full {
            height: 10px !important;
            background-color: #374151 !important;
            border-radius: 9999px !important;
          }
          
          [data-orientation="horizontal"].absolute.h-full {
            background-color: #00a9ff !important;
            height: 10px !important;
            border-radius: 9999px !important;
          }
          
          [role="slider"].block.h-5.w-5.rounded-full {
            background-color: #00a9ff !important;
            border: 3px solid #ffffff !important;
            box-shadow: 0 0 10px rgba(0, 169, 255, 0.8) !important;
            width: 24px !important;
            height: 24px !important;
          }
          
          [data-state="checked"] {
            background-color: #00a9ff !important;
          }
        `}
      </style>
    </div>
  );
}