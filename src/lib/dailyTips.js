/**
 * Daily tips for the bottom coaching ticker (CoachTicker.jsx). Doc 67, 2026-12-18.
 *
 * RULE: every tip must trace to a public, citable source (project standard:
 * never invent health guidance). Keep tips general: no doses, no medical
 * advice, no calorie or macro prescriptions. Add new tips with a `source`.
 *
 * Sources:
 *  PAG  = HHS Physical Activity Guidelines for Americans, 2nd ed. (2018)
 *         https://health.gov/our-work/nutrition-physical-activity/physical-activity-guidelines
 *  ACSM = ACSM consensus on physical activity and type 2 diabetes (Kanaley 2022),
 *         summary: https://www.aafp.org/afp/2023/0100/practice-guidelines-physical-activity-diabetes
 *  DGA  = Dietary Guidelines for Americans 2025-2030 (USDA/HHS, Jan 2026)
 *         https://www.usda.gov/sites/default/files/documents/dga-fact-sheet.pdf
 *  SLEEP= AASM/SRS consensus: adults need 7+ hours (Watson et al. 2015)
 *         https://aasm.org/resources/pdf/pressroom/adult-sleep-duration-consensus.pdf
 *  ADA  = ADA Standards of Care 2026 / Colberg 2017 key points
 *         https://pmc.ncbi.nlm.nih.gov/articles/PMC5317029/
 *
 * `to` is an optional page name (createPageUrl) the tip opens when tapped.
 */
export const DAILY_TIPS = [
  // Activity
  { text: "Aim for 150–300 minutes of moderate activity a week. Brisk walks count.", source: "PAG", to: "ARTPWorkout" },
  { text: "Train every major muscle group at least 2 days a week.", source: "PAG", to: "PresetPrograms" },
  { text: "Any activity counts. Short bouts through the day add up.", source: "PAG" },
  { text: "Over 50? Add balance work: single-leg stands, step-ups, tai chi.", source: "PAG", to: "Stretches" },
  { text: "Sitting a lot? Move for about 3 minutes every 30 minutes.", source: "ACSM" },
  { text: "A short walk after meals helps control blood sugar.", source: "ACSM" },
  { text: "Stretch 2–3 times a week. Hold each stretch 10–30 seconds.", source: "ADA", to: "Stretches" },
  { text: "Lift until the last reps feel hard, then add weight once you beat your rep target.", source: "ADA" },

  // Nutrition
  { text: "Get quality protein at every meal: eggs, fish, poultry, beans, lentils.", source: "DGA", to: "Nutrition" },
  { text: "Choose whole, minimally processed foods most of the time.", source: "DGA", to: "Nutrition" },
  { text: "Swap sugary drinks for water. The new guidelines recommend no added sugar.", source: "DGA" },
  { text: "Pick fiber-rich whole grains over white bread and crackers.", source: "DGA", to: "Nutrition" },
  { text: "Cook with olive oil and get fats from whole foods like nuts and avocado.", source: "DGA" },
  { text: "Fill your plate with vegetables and fruit first.", source: "DGA", to: "Nutrition" },

  // Recovery
  { text: "Adults need 7 or more hours of sleep a night to recover and perform.", source: "SLEEP" },
  { text: "Hot day? Drink extra water and train in the cooler hours.", source: "ADA" },
];

/** Same tips all day, a different set tomorrow. */
export function tipsForToday(count = 3, date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((date - start) / 86400000);
  const n = DAILY_TIPS.length;
  const out = [];
  for (let i = 0; i < Math.min(count, n); i++) {
    out.push(DAILY_TIPS[(dayOfYear * count + i) % n]);
  }
  return out;
}
