// ============================================================
// Fitness-friendly mode: a second site-wide toggle, independent of Diabetes-friendly (ui-render.js).
// Ask for sex, age, height, weight, activity level and a goal once; compute a daily calorie target
// (Mifflin-St Jeor -> BMR, x an activity multiplier -> TDEE, +/-500 kcal for lose/gain); split it
// across meals/day into a per-meal calorie ceiling, and use that ceiling to filter dishes, recipes
// and drinks the same way Diabetes-friendly filters by carbs/sugar. Not medical advice: the numbers
// are estimates from a standard formula, not a professional's assessment.
// ============================================================
const FITNESS_KEY = 'akla_fitness';
const FITNESS_DEFAULTS = {
  on: false, calculated: false, units: 'metric',
  sex: 'female', age: 30, heightCm: 165, weightKg: 65,
  activity: 'moderate', goal: 'maintain',
  mealsPerDay: 3, dailyKcal: null, perMeal: null
};
const FITNESS_ACTIVITY_MULTIPLIERS = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, veryActive: 1.9 };
const FITNESS_GOAL_ADJUST = { lose: -500, maintain: 0, gain: 500 };

let fitness = { ...FITNESS_DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(FITNESS_KEY));
  if (saved && typeof saved === 'object') fitness = { ...FITNESS_DEFAULTS, ...saved };
} catch (e) { /* no saved setting */ }
fitness.on = fitness.on === true;
fitness.calculated = fitness.calculated === true;
let fitnessEditing = false;   // true while the calculator is reopened via "Edit" on an already-calculated result
// true while the result view (daily target / meals-per-day / per-meal, once calculated) is expanded
// via the small "Edit" button next to the toggle; collapsed by default since the chip already shows
// the per-meal number. Resets to false whenever the toggle is switched off.
let fitnessPanelOpen = false;

function saveFitness() {
  try { localStorage.setItem(FITNESS_KEY, JSON.stringify(fitness)); } catch (e) { /* not saved */ }
}

// { maxCalories } while the mode is on and a target has been calculated, otherwise null
function fitnessFilter() {
  return (fitness.on && fitness.calculated && fitness.perMeal != null) ? { maxCalories: fitness.perMeal } : null;
}

function fitnessChipText() {
  return `Fitness: ≤${fitness.perMeal} kcal/meal`;
}

// A dish without a calorie figure cannot be checked, so it does not pass
function dishMeetsFitness(dish) {
  const kcal = dish && dish.calories;
  return typeof kcal === 'number' && kcal <= fitness.perMeal;
}

// Mifflin-St Jeor: BMR -> x activity multiplier = TDEE -> +/- goal adjustment -> daily kcal (rounded
// to the nearest 10, floored at 1000 so a small/inactive/aggressive-loss combination stays sane).
function fitnessComputeDaily({ sex, age, heightCm, weightKg, activity, goal }) {
  const bmr = 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === 'male' ? 5 : -161);
  const tdee = bmr * (FITNESS_ACTIVITY_MULTIPLIERS[activity] || FITNESS_ACTIVITY_MULTIPLIERS.moderate);
  const adjusted = tdee + (FITNESS_GOAL_ADJUST[goal] || 0);
  return Math.max(1000, Math.round(adjusted / 10) * 10);
}

const fitnessLbToKg = lb => lb * 0.45359237;
const fitnessKgToLb = kg => kg / 0.45359237;
const fitnessFtInToCm = (ft, inches) => (ft * 12 + inches) * 2.54;
function fitnessCmToFtIn(cm) {
  const totalIn = cm / 2.54;
  const ft = Math.floor(totalIn / 12);
  return { ft, inches: Math.round(totalIn - ft * 12) };
}

// Reads the currently-visible height/weight inputs (whichever unit is showing) as cm/kg,
// falling back to the saved stats for anything left blank.
function fitnessReadHeightCm() {
  if (fitness.units === 'imperial') {
    const ft = Number(document.getElementById('fitnessHeightFt').value);
    const inches = Number(document.getElementById('fitnessHeightIn').value);
    return (ft || inches) ? fitnessFtInToCm(ft || 0, inches || 0) : fitness.heightCm;
  }
  const cm = Number(document.getElementById('fitnessHeightCm').value);
  return cm > 0 ? cm : fitness.heightCm;
}
function fitnessReadWeightKg() {
  if (fitness.units === 'imperial') {
    const lb = Number(document.getElementById('fitnessWeightLb').value);
    return lb > 0 ? fitnessLbToKg(lb) : fitness.weightKg;
  }
  const kg = Number(document.getElementById('fitnessWeightKg').value);
  return kg > 0 ? kg : fitness.weightKg;
}

// Fills the height/weight inputs for whichever unit is current from the given cm/kg values,
// without touching a box the user is actively typing in.
function fitnessFillHeightWeight(heightCm, weightKg) {
  const setIfIdle = (id, value) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = value;
  };
  if (fitness.units === 'imperial') {
    const { ft, inches } = fitnessCmToFtIn(heightCm);
    setIfIdle('fitnessHeightFt', ft);
    setIfIdle('fitnessHeightIn', inches);
    setIfIdle('fitnessWeightLb', Math.round(fitnessKgToLb(weightKg)));
  } else {
    setIfIdle('fitnessHeightCm', Math.round(heightCm));
    setIfIdle('fitnessWeightKg', Math.round(weightKg));
  }
}

function fitnessToggleUnits() {
  const heightCm = fitnessReadHeightCm();
  const weightKg = fitnessReadWeightKg();
  fitness.units = fitness.units === 'metric' ? 'imperial' : 'metric';
  saveFitness();
  syncFitnessBar();
  fitnessFillHeightWeight(heightCm, weightKg);
}

function fitnessSetGoalCheckboxes(goal) {
  document.querySelectorAll('#fitnessCalc .fitness-goal-check input').forEach(cb => {
    cb.checked = cb.dataset.goal === goal;
  });
}
function fitnessCurrentGoal() {
  const checked = document.querySelector('#fitnessCalc .fitness-goal-check input:checked');
  return (checked && checked.dataset.goal) || fitness.goal;
}

// Toggling either mode tints the shared bar; safe to call any time after this file has loaded
// (see the comment on setDiabetes in ui-render.js for why it isn't called from there directly)
function syncHealthBarShell() {
  const bar = document.getElementById('healthBar');
  if (bar) bar.classList.toggle('is-on', diabetes.on || fitness.on);
}

function syncFitnessBar() {
  const panel = document.getElementById('fitnessPanel');
  if (!panel) return;
  const toggle = document.getElementById('fitnessToggle');
  toggle.setAttribute('aria-checked', String(fitness.on));
  toggle.classList.toggle('is-on', fitness.on);

  // Once a target exists, the chip already shows it: the result view only opens via the small
  // "Edit" button next to the toggle, not automatically just because the mode is on.
  const panelBtn = document.getElementById('fitnessPanelToggleBtn');
  panelBtn.hidden = !(fitness.on && fitness.calculated);
  panelBtn.setAttribute('aria-expanded', String(fitnessPanelOpen));

  const showCalc = fitness.on && (!fitness.calculated || fitnessEditing);
  const showResult = fitness.on && fitness.calculated && !fitnessEditing && fitnessPanelOpen;
  panel.hidden = !(showCalc || showResult);
  document.getElementById('fitnessCalc').hidden = !showCalc;
  document.getElementById('fitnessResult').hidden = !showResult;
  document.getElementById('fitnessUnitsBtn').textContent = fitness.units === 'imperial' ? 'ft/in · lb' : 'cm · kg';
  document.getElementById('fitnessMetricRow').hidden = fitness.units === 'imperial';
  document.getElementById('fitnessImperialRow').hidden = fitness.units !== 'imperial';

  if (showCalc) {
    const sexSel = document.getElementById('fitnessSex');
    const ageInput = document.getElementById('fitnessAge');
    const activitySel = document.getElementById('fitnessActivity');
    if (document.activeElement !== sexSel) sexSel.value = fitness.sex;
    if (document.activeElement !== ageInput) ageInput.value = fitness.age;
    if (document.activeElement !== activitySel) activitySel.value = fitness.activity;
    fitnessFillHeightWeight(fitness.heightCm, fitness.weightKg);
    fitnessSetGoalCheckboxes(fitness.goal);
  }
  if (showResult) {
    document.getElementById('fitnessDailyKcal').textContent = fitness.dailyKcal ?? '—';
    const mealsInput = document.getElementById('fitnessMealsPerDay');
    const perMealInput = document.getElementById('fitnessPerMeal');
    if (document.activeElement !== mealsInput) mealsInput.value = fitness.mealsPerDay;
    if (document.activeElement !== perMealInput) perMealInput.value = fitness.perMeal;
  }
  syncHealthBarShell();
}

// Reads the calculator's current inputs, computes the daily target and per-meal ceiling, saves and
// switches the bar over to the compact result view.
function fitnessCalculate() {
  fitness.sex = document.getElementById('fitnessSex').value === 'male' ? 'male' : 'female';
  fitness.age = Math.min(100, Math.max(10, Math.round(Number(document.getElementById('fitnessAge').value)) || fitness.age));
  fitness.heightCm = Math.min(250, Math.max(100, fitnessReadHeightCm()));
  fitness.weightKg = Math.min(300, Math.max(30, fitnessReadWeightKg()));
  fitness.activity = document.getElementById('fitnessActivity').value in FITNESS_ACTIVITY_MULTIPLIERS
    ? document.getElementById('fitnessActivity').value : 'moderate';
  fitness.goal = fitnessCurrentGoal();
  fitness.dailyKcal = fitnessComputeDaily(fitness);
  fitness.mealsPerDay = fitness.mealsPerDay || 3;
  fitness.perMeal = Math.round(fitness.dailyKcal / fitness.mealsPerDay);
  fitness.calculated = true;
  fitnessEditing = false;
  fitnessPanelOpen = false;   // collapse back to just the chip; the small Edit button reopens it
  saveFitness();
  refreshAfterFitnessChange();
}

// Switch the mode on/off, or change meals/day or the per-meal ceiling directly (mirrors setDiabetes)
function setFitness(patch) {
  if ('on' in patch) fitness.on = patch.on === true;
  if ('mealsPerDay' in patch) {
    const n = Math.round(Number(patch.mealsPerDay));
    if (Number.isFinite(n) && n >= 1) {
      fitness.mealsPerDay = Math.min(8, n);
      if (fitness.dailyKcal != null) fitness.perMeal = Math.round(fitness.dailyKcal / fitness.mealsPerDay);
    }
  }
  if ('perMeal' in patch) {
    const n = Math.round(Number(patch.perMeal));
    if (Number.isFinite(n) && n >= 0) fitness.perMeal = Math.min(5000, n);
  }
  saveFitness();
  refreshAfterFitnessChange();
}

// Shared by fitnessCalculate/setFitness: redraw the bar and whichever list is showing
function refreshAfterFitnessChange() {
  syncFitnessBar();
  currentPage = 1;
  const view = currentRoute.view;
  if (view === 'dishes' || view === 'search') { renderDishList(); updateActiveFilterChips(); }
  else if (view === 'recipes') renderRecipesPage();
  else if (view === 'drinks') renderDrinksPage();
  else if (view === 'flyers') renderFlyersPage();
  if (typeof updateRecipeHeaderCounts === 'function') updateRecipeHeaderCounts();
}

// placeHealthBar (ui-render.js) moves the shared #healthBar element between pages; both toggles
// live in it, so there's no separate placement function for fitness.

function wireFitnessBar() {
  const toggle = document.getElementById('fitnessToggle');
  if (!toggle) return;
  toggle.addEventListener('click', () => {
    const turningOn = !fitness.on;
    if (!turningOn) fitnessPanelOpen = false;   // collapsed again next time it's switched back on
    setFitness({ on: turningOn });
  });
  document.getElementById('fitnessPanelToggleBtn').addEventListener('click', () => {
    fitnessPanelOpen = !fitnessPanelOpen;
    syncFitnessBar();
  });
  document.getElementById('fitnessUnitsBtn').addEventListener('click', fitnessToggleUnits);
  document.getElementById('fitnessCalculateBtn').addEventListener('click', fitnessCalculate);
  document.getElementById('fitnessEditBtn').addEventListener('click', () => { fitnessEditing = true; syncFitnessBar(); });
  document.querySelectorAll('#fitnessCalc .fitness-goal-check input').forEach(cb => {
    cb.addEventListener('change', () => { if (cb.checked) fitnessSetGoalCheckboxes(cb.dataset.goal); });
  });

  const mealsInput = document.getElementById('fitnessMealsPerDay');
  mealsInput.addEventListener('input', () => { if (mealsInput.value !== '') setFitness({ mealsPerDay: mealsInput.value }); });
  mealsInput.addEventListener('blur', () => { mealsInput.value = fitness.mealsPerDay; });

  const perMealInput = document.getElementById('fitnessPerMeal');
  perMealInput.addEventListener('input', () => { if (perMealInput.value !== '') setFitness({ perMeal: perMealInput.value }); });
  perMealInput.addEventListener('blur', () => { perMealInput.value = fitness.perMeal; });

  syncFitnessBar();
}

// The fitness toggle bar (markup in ui.html)
wireFitnessBar();
