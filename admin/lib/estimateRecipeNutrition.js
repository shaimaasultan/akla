// Estimates calories and nutrition PER SERVING for every recipe in data/recipes, from the recipe's
// `ingredients` + `measures` and the per-100 g table in ingredientNutrition.json.
//
//   node admin/lib/estimateRecipeNutrition.js          write the estimates into the recipe files
//   node admin/lib/estimateRecipeNutrition.js --dry    just print them
//   npm run estimate-nutrition
//
// These are estimates (calories.confidence 0.7): measures are turned into grams with typical unit
// weights, cooking losses and absorbed oil are ignored. A recipe whose calories.confidence is 0.9 or
// more is treated as set by hand and left alone, so you can override any recipe with real numbers.
const fs = require("fs");
const path = require("path");
const { rebuildRecipeIndex } = require("./rebuildRecipeIndex");
const { writeJsonAtomic } = require("./atomicWrite.js");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const RECIPE_DIR = path.join(REPO_ROOT, "data", "recipes");
const TABLE = JSON.parse(fs.readFileSync(path.join(__dirname, "ingredientNutrition.json"), "utf8"));
const ESTIMATE_CONFIDENCE = 0.7;
const NUTRIENTS = ["kcal", "protein_g", "carbs_g", "fat_g", "fiber_g", "sugar_g", "sodium_mg"];

const fraction = s => {
  const t = s.trim();
  const mixed = t.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / parseInt(mixed[3], 10);
  const simple = t.match(/^(\d+)\/(\d+)$/);
  if (simple) return parseInt(simple[1], 10) / parseInt(simple[2], 10);
  return parseFloat(t);
};

const DESCRIPTORS = new Set(["small", "medium", "large", "big", "ripe", "very", "fresh", "whole", "boneless", "frozen",
  "dried", "ground", "canned", "plain", "shredded", "chopped", "grated", "crushed", "thick", "thin", "flat", "of"]);

// How many grams a measure such as "1.5 cups jasmine rice" or "3 cloves garlic, minced" is
function measureToGrams(name, measure, entry, notes) {
  const m = measure.toLowerCase().trim();

  // "2 cans (400 g each) chickpeas", "1 ball (300 g) pizza dough", "1 can (400 ml) coconut milk"
  const paren = m.match(/^(\d+(?:\.\d+)?)?\s*[a-z ]*?\((\d+(?:\.\d+)?)\s*(?:g|ml)(?:\s*each)?\)/);
  if (paren) return (paren[1] ? parseFloat(paren[1]) : 1) * parseFloat(paren[2]);

  // "A handful of parsley", "A pinch of cinnamon"
  let qty, rest;
  const article = m.match(/^(?:a|an)\s+(.*)$/);
  const numbered = m.match(/^(?:about\s+)?(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(?:\s*(?:to|-)\s*\d+(?:\.\d+)?)?\s*(.*)$/);
  if (numbered) { qty = fraction(numbered[1]); rest = numbered[2]; }
  else if (article && /^(?:big |large |small )?(?:handful|pinch)/.test(article[1])) { qty = 1; rest = article[1]; }
  else {
    // "Salt, to taste", "Maple syrup, to serve": no amount given
    if (entry.default_g == null) notes.push(`no amount in "${measure}", assumed 5 g`);
    return entry.default_g ?? 5;
  }

  // adjectives before the unit ("large", "thick") scale a piece
  const words = rest.replace(/[,()]/g, " ").split(/\s+/).filter(Boolean);
  let scale = 1, i = 0;
  while (i < words.length && DESCRIPTORS.has(words[i])) {
    if (words[i] === "large" || words[i] === "big") scale *= 1.25;
    if (words[i] === "small") scale *= 0.75;
    if (words[i] === "thick") scale *= 1.5;
    i++;
  }
  const unit = (words[i] || "").replace(/s$/, "");

  const cup = entry.cup ?? 240;
  const tbsp = entry.tbsp ?? cup / 16;
  const tsp = entry.tsp ?? (entry.tbsp ? entry.tbsp / 3 : cup / 48);

  if (unit === "g" || unit === "gram") return qty;
  if (unit === "kg" || unit === "kilo") return qty * 1000;
  if (unit === "ml") return qty;
  if (unit === "l" || unit === "liter" || unit === "litre") return qty * 1000;
  if (unit === "cup") return qty * cup;
  if (unit === "tbsp" || unit === "tablespoon") return qty * tbsp;
  if (unit === "tsp" || unit === "teaspoon") return qty * tsp;
  if (unit === "handful") return qty * (entry.handful ?? 25) * (scale > 1 ? 1.3 : 1);
  if (unit === "pinch") return qty * 0.4;
  if (unit === "cm") return 15;                                   // "5 cm piece ginger"

  // whole items: eggs, onions, cloves, slices, fillets ...
  if (/\bjuiced\b/.test(m) && entry.juice) return qty * entry.juice;
  if (entry.each == null) { notes.push(`no per-item weight for "${name}" (${measure}), assumed 50 g`); return qty * 50 * scale; }
  return qty * entry.each * scale;
}

// { calories, nutrition } per serving for one recipe, plus notes about anything that had to be assumed
function estimateRecipe(recipe) {
  const totals = Object.fromEntries(NUTRIENTS.map(n => [n, 0]));
  const notes = [];
  (recipe.ingredients || []).forEach((name, idx) => {
    const entry = TABLE[name];
    if (!entry) { notes.push(`"${name}" is not in ingredientNutrition.json`); return; }
    const grams = measureToGrams(name, (recipe.measures || [])[idx] || name, entry, notes);
    entry.per100.forEach((per100, k) => { totals[NUTRIENTS[k]] += (grams * per100) / 100; });
  });
  const servings = Math.max(1, recipe.servings || 1);
  const each = key => Math.round(totals[key] / servings);
  return {
    calories: each("kcal"),
    nutrition: {
      protein_g: each("protein_g"), carbs_g: each("carbs_g"), fat_g: each("fat_g"),
      fiber_g: each("fiber_g"), sugar_g: each("sugar_g"), sodium_mg: each("sodium_mg")
    },
    notes
  };
}

function estimateAll({ write }) {
  const rows = [];
  const files = fs.readdirSync(RECIPE_DIR).filter(f => /^recipe_\d+\.json$/.test(f)).sort();
  for (const f of files) {
    const file = path.join(RECIPE_DIR, f);
    const recipe = JSON.parse(fs.readFileSync(file, "utf8"));
    const manual = recipe.calories && recipe.calories.confidence >= 0.9;
    const est = estimateRecipe(recipe);
    rows.push({ recipe, est, manual });
    if (!write || manual) continue;

    // keep the key order tidy: calories + nutrition right after servings
    const out = {};
    for (const [k, v] of Object.entries(recipe)) {
      if (k === "calories" || k === "nutrition") continue;
      out[k] = v;
      if (k === "servings") {
        out.calories = { value: est.calories, confidence: ESTIMATE_CONFIDENCE };
        out.nutrition = est.nutrition;
      }
    }
    writeJsonAtomic(file, out, { trailingNewline: true });
  }
  if (write) rebuildRecipeIndex();
  return rows;
}

module.exports = { estimateRecipe, measureToGrams, estimateAll };

if (require.main === module) {
  const dry = process.argv.includes("--dry");
  const rows = estimateAll({ write: !dry });
  console.log("id          kcal  prot carb  fat fibr sugr  sodium  servings  name");
  for (const { recipe, est, manual } of rows) {
    const n = est.nutrition;
    console.log(`${recipe.recipe_id}  ${String(est.calories).padStart(4)}  ${String(n.protein_g).padStart(4)} ${String(n.carbs_g).padStart(4)} ${String(n.fat_g).padStart(4)} ${String(n.fiber_g).padStart(4)} ${String(n.sugar_g).padStart(4)}  ${String(n.sodium_mg).padStart(6)}  ${String(recipe.servings).padStart(8)}  ${recipe.name}${manual ? "  (set by hand, kept)" : ""}`);
    est.notes.forEach(note => console.log(`             note: ${note}`));
  }
  console.log(dry ? "\n(dry run: nothing written)" : `\nWrote calories + nutrition into ${rows.filter(r => !r.manual).length} recipe files and rebuilt the index.`);
}
