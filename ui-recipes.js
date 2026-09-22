// ui-recipes.js - "What's in your kitchen?": tell it the ingredients you have (say them or type
// them) and it suggests the recipes in data/recipes/ that you can cook with them.
//
//   1. Pure part: ingredient matching, reading a request ("chicken, rice and garlic, vegan, under
//      30 minutes") and ranking recipes. No DOM, so it is tested in Node.
//   2. Browser part: the header button + voice panel (shared with the chef-hat, see
//      createVoicePanel in ui-voice.js), the Recipe ideas page and the single recipe page.

if (typeof module !== 'undefined' && module.exports) {
  // In the browser these helpers are globals from ui-voice.js
  var { voiceNormalise, voiceSingular, voiceLooseKey, voiceSameThing, voiceEscapeRegExp, parseVoiceQuery, parseVoiceRemoval } = require('./ui-voice.js');
}

// ============================================================
// 1. Matching and parsing
// ============================================================

// Things a kitchen is assumed to have: they are never listed as "missing"
const RECIPE_PANTRY = new Set(['salt', 'pepper', 'black pepper', 'water', 'ice', 'oil', 'olive oil', 'vegetable oil', 'cooking oil']);

// In "chicken broth" or "coconut milk" the last word changes what the thing is, so having
// "chicken" or "coconut" does not mean you have it (but "chicken" does cover "chicken breast")
const RECIPE_PRODUCT_HEADS = new Set(['broth', 'sauce', 'stock', 'milk', 'butter', 'powder', 'flake', 'extract',
  'syrup', 'cream', 'juice', 'paste', 'vinegar', 'noodle', 'masala']);

// Everyday alternative names (spoken -> the name used in the recipes)
const RECIPE_SYNONYMS = {
  coriander: 'cilantro', scallion: 'green onion', scallions: 'green onion', 'spring onion': 'green onion', 'spring onions': 'green onion',
  garbanzo: 'chickpeas', garbanzos: 'chickpeas', 'garbanzo beans': 'chickpeas', mince: 'ground beef', 'minced beef': 'ground beef',
  capsicum: 'bell pepper', yoghurt: 'yogurt', 'plain flour': 'flour', 'parmesan cheese': 'parmesan', 'mozzarella cheese': 'mozzarella',
  courgette: 'zucchini', aubergine: 'eggplant', 'corn flour': 'cornstarch', cornflour: 'cornstarch', 'caster sugar': 'sugar',
  'chilli': 'red chili', 'chili': 'red chili', 'chilies': 'red chili', 'chillies': 'red chili', 'chili pepper': 'red chili'
};

// Categories you can say instead of naming each ingredient: "fish" covers salmon and tuna, "meat" covers
// chicken, beef ... A member may be a plain word ("chicken" also covers "chicken breast").
const RECIPE_GROUPS = {
  fish: ['salmon', 'tuna', 'cod', 'trout', 'sardines', 'anchovies', 'tilapia', 'haddock'],
  seafood: ['salmon', 'tuna', 'cod', 'trout', 'sardines', 'anchovies', 'shrimp', 'prawns', 'crab', 'lobster', 'squid'],
  meat: ['chicken', 'beef', 'pork', 'lamb', 'turkey', 'bacon', 'sausage', 'ham'],
  poultry: ['chicken', 'turkey', 'duck'],
  berries: ['strawberries', 'blueberries', 'raspberries', 'blackberries', 'cranberries', 'mixed berries'],
  citrus: ['lemon', 'lime', 'oranges', 'grapefruit'],
  cheese: ['cheddar cheese', 'feta cheese', 'mozzarella', 'parmesan', 'cheese'],
  herbs: ['basil', 'thai basil', 'cilantro', 'parsley', 'mint', 'thyme', 'oregano', 'dill', 'rosemary'],
  nuts: ['peanuts', 'almonds', 'almond butter', 'walnuts', 'cashews', 'pine nuts', 'pistachios'],
  pasta: ['pasta', 'spaghetti', 'penne', 'macaroni'],
  legumes: ['chickpeas', 'red lentils', 'white beans', 'lentils', 'black beans', 'kidney beans'],
  vegetables: ['carrot', 'broccoli', 'celery', 'onion', 'red onion', 'green onion', 'tomatoes', 'zucchini', 'eggplant', 'spinach',
    'mushrooms', 'cucumber', 'red bell pepper', 'sweet potato', 'lettuce', 'peas', 'kale', 'cabbage', 'cauliflower'],
  fruit: ['banana', 'bananas', 'apple', 'mango', 'oranges', 'lemon', 'lime', 'strawberries', 'blueberries', 'raspberries',
    'mixed berries', 'watermelon', 'avocado']
};
// looked up the way words are compared (singular): "berries" -> "berry", "citrus" -> "citru"
const RECIPE_GROUP_LOOKUP = new Map(Object.entries(RECIPE_GROUPS).map(([name, members]) => [recipeWords(name).join(' '), members]));
const recipeGroupOf = term => RECIPE_GROUP_LOOKUP.get(recipeWords(term).join(' ')) || null;

// Words in a request that are not ingredients
const RECIPE_FILLER = new Set(('i ive have got we are is there what can make cook with using use some any a an the of my please ' +
  'show me give suggest recipe recipes meal meals dish dishes idea ideas something anything ingredient ingredients fridge pantry ' +
  'left over overs leftover leftovers only just also then need want like id to for from in on at that its it and or plus about ' +
  'tell find get how whats do does could would should minutes minute mins hour hours done stop finished thanks thank cooking').split(' '));
const RECIPE_UNITS = new Set(('g gram grams kg kilo kilos cup cups tbsp tsp tablespoon tablespoons teaspoon teaspoons piece pieces ' +
  'clove cloves slice slices can cans pound pounds lb lbs oz ounce ounces ml l liter litre bunch handful pinch').split(' '));

function recipeWords(name) {
  return voiceNormalise(name).trim().split(' ').filter(Boolean).map(voiceSingular);
}

// Does what you have ("chicken", or a category like "fish") cover this recipe ingredient ("chicken breast")?
function recipeIngredientMatches(userTerm, recipeIngredient) {
  const members = recipeGroupOf(userTerm);
  if (members) return members.some(m => recipeIngredientMatchesOne(m, recipeIngredient));
  return recipeIngredientMatchesOne(userTerm, recipeIngredient);
}

// The same for one plain ingredient name
function recipeIngredientMatchesOne(userTerm, recipeIngredient) {
  const u = recipeWords(userTerm), r = recipeWords(recipeIngredient);
  if (!u.length || !r.length) return false;
  // plain "butter" / "milk" / "cream" is not covered by "almond butter" / "coconut milk" (a different thing)
  if (r.length === 1 && RECIPE_PRODUCT_HEADS.has(r[0]) && u.length > 1) return false;
  if (r.every(w => u.includes(w))) return true;                    // you named everything the recipe needs
  if (u.every(w => r.includes(w))) {                                // the recipe is more specific than you
    // "chicken" covers "chicken breast", but not "chicken broth" / "coconut milk" / "almond butter": the last
    // word makes those a different thing, so only naming all of it (the rule above) counts
    if (r.length > 1 && RECIPE_PRODUCT_HEADS.has(r[r.length - 1])) return false;
    return true;
  }
  // spelled or heard differently ("tomatoe", "coriander"/"cilantro" are handled by the synonym table)
  return u.length === 1 && r.length === 1 && u[0].length >= 4 && voiceLooseKey(u[0]) === voiceLooseKey(r[0]);
}

// Everything a request can mention, taken from the recipe index
function buildRecipeVocab(recipes) {
  const tags = new Set(), allergens = new Set(), ingredients = new Set();
  (recipes || []).forEach(r => {
    (r.tags || []).forEach(t => tags.add(t));
    (r.allergens || []).forEach(a => allergens.add(a));
    (r.ingredients || []).forEach(i => ingredients.add(i));
  });
  return { tags: [...tags], allergens: [...allergens], ingredients: [...ingredients], restaurants: [], haystack: '' };
}

const RECIPE_NO_DISH_VOCAB = { tags: [], allergens: [], ingredients: [], restaurants: [], haystack: '' };

// "under 30 minutes", "in 20 mins", "half an hour", "an hour" -> minutes (and the text without it)
function extractRecipeTime(text) {
  let s = voiceNormalise(text);
  let minutes = null;
  const take = (re, fn) => { s = s.replace(re, (...m) => { minutes = fn(m); return ' '; }); };
  take(/\b(?:half an hour|half hour)\b/, () => 30);
  take(/\b(?:an hour|1 hour)\b/, () => 60);
  take(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/, m => Math.round(parseFloat(m[1]) * 60));
  take(/\b(?:(?:under|less than|within|in|max(?:imum)?(?: of)?|at most|up to|no more than|around|about)\s+)?(\d+)\s*(?:minutes?|mins?)\b/, m => parseInt(m[1], 10));
  return { minutes, rest: s };
}

// "serves 4", "servings 3", "for 2 people", "3 servings", "feed 6" -> how many people (and the text without it).
// The recipes are filtered to those that serve at least that many. (Number words are already digits here.)
function extractRecipeServings(text) {
  let s = String(text);
  let servings = null;
  const take = (re, fn) => { s = s.replace(re, (...m) => { servings = fn(m); return ' '; }); };
  const people = '(?:people|persons?|guests|adults|diners|of us|servings?|portions?)';
  take(/\b(?:serves?|serving|servings|feeds?|feeding)\s+(?:at least\s+|for\s+|up to\s+)?(\d+)\b(?:\s+(?:people|persons?|guests|adults|diners))?/, m => parseInt(m[1], 10));
  if (servings === null) take(new RegExp(`\\b(\\d+)\\s*${people}\\b`), m => parseInt(m[1], 10));
  // "for 3" only counts with a people word or at the end of a phrase, so "for 3 tomatoes" is left alone
  if (servings === null) take(new RegExp(`\\bfor\\s+(\\d+)(?=\\s+${people}\\b|\\s*(?:,|$))(?:\\s+${people}\\b)?`), m => parseInt(m[1], 10));
  return { servings: servings > 0 ? servings : null, rest: s };
}

// Read a request such as "chicken, rice and garlic, vegan, no nuts, under 30 minutes, serves 4".
//   spec.clear / spec.removal (drop X) / spec.additive ("also ...")
//   spec.ingredients: what you have; spec.unknown: words no recipe uses
//   spec.tags, spec.allergens (to avoid), spec.exclude (ingredients to avoid), spec.maxMinutes, spec.servings,
//   spec.maxCalories (per serving)
function parseRecipeQuery(rawText, vocab) {
  const spec = { clear: false, additive: false, removal: null, ingredients: [], unknown: [],
                 tags: [], allergens: [], exclude: [], maxMinutes: null, servings: null, maxCalories: null };

  if (parseVoiceQuery(rawText, RECIPE_NO_DISH_VOCAB).clear) { spec.clear = true; return spec; }
  const rem = parseVoiceRemoval(rawText, vocab);
  if (rem) { spec.removal = rem; return spec; }

  const { minutes, rest: afterTime } = extractRecipeTime(rawText);
  spec.maxMinutes = minutes;
  const { servings, rest } = extractRecipeServings(afterTime);
  spec.servings = servings;

  // tags ("vegan", "quick"), allergens and ingredients to avoid ("no nuts", "without onion"), "also ..."
  // A word that is both a tag and an ingredient ("tea", "coffee") means the ingredient you have here:
  // "black tea, milk and ginger" is not a request for tea-tagged drinks. Those words get a trailing "__"
  // so the tag pass skips them (the ingredient pass below strips it again) and "black tea" stays whole.
  const ingredientWords = new Set(vocab.ingredients.flatMap(recipeWords));
  const ambiguous = (vocab.tags || []).filter(t => ingredientWords.has(voiceSingular(t.toLowerCase())));
  const protectedRest = ambiguous.length
    ? rest.replace(new RegExp(`\\b(${ambiguous.map(voiceEscapeRegExp).join('|')})\\b`, 'gi'), '$1__')
    : rest;
  const parsed = parseVoiceQuery(protectedRest, vocab);
  spec.additive = parsed.additive;
  spec.tags = parsed.tags;
  spec.allergens = parsed.allergens;
  spec.exclude = parsed.exclude;
  spec.maxCalories = parsed.maxCalories;                 // "under 500 calories", "low calorie" (per serving)

  // what is left are the ingredients you have
  // A spoken phrase is an ingredient name when it fits inside a recipe's ingredient ("chicken" and
  // "chicken breast" fit "chicken breast"; "tomatoes onions eggs" fits nothing, so it is split up)
  const known = phrase => {
    if (recipeGroupOf(phrase)) return true;                         // "fish", "meat", "berries" ...
    const u = recipeWords(phrase);
    return u.length > 0 && vocab.ingredients.some(r => { const rw = recipeWords(r); return u.every(w => rw.includes(w)); });
  };
  const pieces = (parsed.rest || '').split(/\s*(?:,|&|\band\b|\bplus\b|\bwith\b|\bor\b)\s*/);
  for (const piece of pieces) {
    const words = piece.split(' ')
      .map(w => w.replace(/[^a-z0-9]/g, ''))
      .filter(w => w && !RECIPE_FILLER.has(w) && !/^\d+$/.test(w) && !RECIPE_UNITS.has(w));
    let i = 0;
    while (i < words.length) {
      let taken = 0;
      for (let n = Math.min(3, words.length - i); n >= 1 && !taken; n--) {
        const phrase = words.slice(i, i + n).join(' ');
        const canonical = RECIPE_SYNONYMS[phrase] || phrase;
        if (known(canonical)) {
          if (!spec.ingredients.includes(canonical)) spec.ingredients.push(canonical);
          taken = n;
        }
      }
      if (!taken) {
        // a word of a longer name, spelled differently? ("tomatoe")
        const w = words[i];
        const loose = w.length >= 4 && vocab.ingredients.flatMap(r => recipeWords(r)).find(x => voiceLooseKey(x) === voiceLooseKey(w));
        if (loose) { if (!spec.ingredients.includes(loose)) spec.ingredients.push(loose); }
        else if (w.length > 1 && !spec.unknown.includes(w)) spec.unknown.push(w);
        taken = 1;
      }
      i += taken;
    }
  }
  return spec;
}

// ---- ranking ----

// Which of a recipe's ingredients you have / are missing (the pantry is assumed)
function matchRecipe(recipe, terms) {
  const have = [], missing = [], pantry = [], used = new Set();
  for (const ing of recipe.ingredients || []) {
    const hits = terms.filter(t => recipeIngredientMatches(t, ing));
    if (hits.length) { have.push(ing); hits.forEach(t => used.add(t)); continue; }
    if (RECIPE_PANTRY.has(ing.toLowerCase())) pantry.push(ing);
    else missing.push(ing);
  }
  return { have, missing, pantry, used: [...used] };
}

// Search text: every word must appear in the recipe's name, description, ingredients or tags
// (singular or plural: "tomato" finds "tomatoes")
function recipeMatchesSearch(recipe, text) {
  const words = String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [recipe.name, recipe.description, ...(recipe.ingredients || []), ...(recipe.tags || [])].join(' ').toLowerCase();
  return words.every(w => haystack.includes(w) || haystack.includes(voiceSingular(w)));
}

function recipePassesFilters(recipe, f) {
  if (f.search && !recipeMatchesSearch(recipe, f.search)) return false;
  const tags = (recipe.tags || []).map(t => t.toLowerCase());
  if ((f.tags || []).some(t => !tags.includes(t.toLowerCase()))) return false;
  const allergens = (recipe.allergens || []).map(a => a.toLowerCase());
  if ((f.allergens || []).some(a => allergens.includes(a.toLowerCase()))) return false;
  if ((f.exclude || []).some(e => (recipe.ingredients || []).some(ing => recipeIngredientMatches(e, ing)))) return false;
  if (f.maxMinutes != null && (recipe.total_minutes || 0) > f.maxMinutes) return false;
  if (f.servings != null && (recipe.servings || 0) < f.servings) return false;      // serves at least that many
  if (f.maxCalories != null && recipe.calories != null && recipe.calories > f.maxCalories) return false;   // per serving
  // diabetes limits { maxCarbs, maxSugar } (g per serving): a recipe without nutrition data cannot be checked, so it is left out
  if (f.diabetes) {
    const n = recipe.nutrition;
    if (!n || typeof n.carbs_g !== 'number' || typeof n.sugar_g !== 'number') return false;
    if (n.carbs_g > f.diabetes.maxCarbs || n.sugar_g > f.diabetes.maxSugar) return false;
  }
  // fitness target { maxCalories } (kcal per serving): a recipe without calories cannot be checked
  if (f.fitness && (typeof recipe.calories !== 'number' || recipe.calories > f.fitness.maxCalories)) return false;
  return true;
}

// Sort orders for the Recipes page. 'best' = the most complete match first (with no ingredients
// given it is simply A-Z).
const RECIPE_SORTS = {
  best: (a, b) => a.missing.length - b.missing.length || b.used.length - a.used.length ||
    (a.recipe.total_minutes || 0) - (b.recipe.total_minutes || 0) || a.recipe.name.localeCompare(b.recipe.name),
  name: (a, b) => a.recipe.name.localeCompare(b.recipe.name),
  time: (a, b) => (a.recipe.total_minutes || 0) - (b.recipe.total_minutes || 0) || a.recipe.name.localeCompare(b.recipe.name),
  servings: (a, b) => (b.recipe.servings || 0) - (a.recipe.servings || 0) || a.recipe.name.localeCompare(b.recipe.name),
  calories: (a, b) => (a.recipe.calories ?? Infinity) - (b.recipe.calories ?? Infinity) || a.recipe.name.localeCompare(b.recipe.name),
  protein: (a, b) => ((b.recipe.nutrition && b.recipe.nutrition.protein_g) || 0) - ((a.recipe.nutrition && a.recipe.nutrition.protein_g) || 0) || a.recipe.name.localeCompare(b.recipe.name),
  // `votes` (ui-votes.js) only exists in the browser; the tests run without it
  votes: (a, b) => recipeVotes(b.recipe.recipe_id) - recipeVotes(a.recipe.recipe_id) || a.recipe.name.localeCompare(b.recipe.name)
};
function recipeVotes(id) { return typeof votes !== 'undefined' ? votes.count(id) : 0; }

// state = { ingredients, tags, allergens, exclude, maxMinutes, servings, maxCalories, search, diabetes: {maxCarbs, maxSugar} | null }
// With ingredients, only recipes that use at least one are listed; without, every recipe that passes
// the filters is. Returns { rows, ready, almost, more }: rows sorted by `sort`; ready / almost / more
// group the same rows by how many ingredients are missing (0 / 1-2 / more), best match first.
function suggestRecipes(recipes, state, sort = 'best') {
  const terms = state.ingredients || [];
  let rows = (recipes || []).filter(r => recipePassesFilters(r, state)).map(r => ({ recipe: r, ...matchRecipe(r, terms) }));
  if (terms.length) rows = rows.filter(row => row.used.length > 0);
  const byBest = [...rows].sort(RECIPE_SORTS.best);
  // "best match" means nothing without ingredients: list A-Z instead
  rows.sort(sort === 'best' && !terms.length ? RECIPE_SORTS.name : (RECIPE_SORTS[sort] || RECIPE_SORTS.best));
  return {
    rows,
    ready: byBest.filter(r => r.missing.length === 0),
    almost: byBest.filter(r => r.missing.length >= 1 && r.missing.length <= 2),
    more: byBest.filter(r => r.missing.length >= 3)
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { recipeIngredientMatches, buildRecipeVocab, parseRecipeQuery, extractRecipeTime, matchRecipe,
                     recipePassesFilters, recipeMatchesSearch, suggestRecipes, extractRecipeServings, RECIPE_PANTRY, RECIPE_SORTS };
}

// ============================================================
// 2. Browser part
// ============================================================
if (typeof document !== 'undefined') (function recipesUi() {
  const $ = id => document.getElementById(id);
  const STATE_KEY = 'akla_recipe_state';
  const emptyState = () => ({ ingredients: [], tags: [], allergens: [], exclude: [], maxMinutes: null, servings: null, maxCalories: null, search: '' });
  const SORT_KEY = 'akla_recipe_sort';
  let recipeSort = 'best';
  try { const saved = sessionStorage.getItem(SORT_KEY); if (saved && RECIPE_SORTS[saved]) recipeSort = saved; } catch (e) { /* default */ }

  let state = emptyState();
  try {
    const saved = JSON.parse(sessionStorage.getItem(STATE_KEY));
    if (saved && Array.isArray(saved.ingredients)) state = { ...emptyState(), ...saved };
  } catch (e) { /* no saved state */ }
  const save = () => { try { sessionStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) { /* not saved */ } };
  const hasAny = () => state.ingredients.length > 0 || state.tags.length > 0 || state.allergens.length > 0 ||
    state.exclude.length > 0 || state.maxMinutes != null || state.servings != null || state.maxCalories != null || !!state.search;

  let index = null, vocab = null, panel = null;
  async function ensureIndex() {
    if (!index) {
      index = await loadRecipeIndex();
      vocab = buildRecipeVocab(index.recipes);
    }
    return index;
  }

  // ---- two pages share this code: Recipes (food) and Drinks (recipes tagged `drinks`) ----
  const isDrink = r => (r.tags || []).includes('drinks');
  const PAGES = {
    recipes: { view: 'recipes', prefix: 'recipe', noun: 'recipe', ready: 'Ready to cook',
               ask: 'what you can cook', pick: r => !isDrink(r) },
    drinks:  { view: 'drinks',  prefix: 'drink',  noun: 'drink',  ready: 'Ready to make',
               ask: 'which drinks you can make', pick: isDrink }
  };
  const pageEl = (page, suffix) => $(page.prefix + suffix);          // e.g. recipeResults / drinkResults
  const itemsOf = page => index.recipes.filter(page.pick);
  const pageOfRoute = () => PAGES[currentRoute.view] || null;
  function renderCurrentPage() { const p = pageOfRoute(); if (p) renderListPage(p); }
  // The filters as the ranking code sees them: yours, plus the site-wide diabetes limits (ui-render.js)
  const activeFilters = () => ({ ...state, diabetes: diabetesFilter(), fitness: fitnessFilter() });

  // The header pill: recipes shown / total (like the dishes count, it follows the recipe filters).
  // It counts the food recipes; the drinks have their own tab.
  function updateHeaderCounts() {
    if (!index) return;
    const food = itemsOf(PAGES.recipes);
    const shown = suggestRecipes(food, activeFilters(), 'best').rows.length;
    const a = $('recipeCount'), b = $('totalRecipes');
    if (a) a.textContent = shown;
    if (b) b.textContent = food.length;
  }
  window.updateRecipeHeaderCounts = updateHeaderCounts;   // called when the diabetes limits change

  const minutesText = n => n >= 60 && n % 60 === 0 ? `${n / 60} h` : `${n} min`;

  // ---- what you have: chips + Clear Filters ----
  function renderChips(page) {
    const bar = pageEl(page, 'Chips');
    if (!bar) return;
    bar.innerHTML = '';
    const add = (html, onClose) => bar.appendChild(createFilterChip(html, () => { onClose(); save(); renderCurrentPage(); }));
    state.ingredients.forEach(t => add(`${msi('kitchen')} ${escapeHtml(t)}`, () => { state.ingredients = state.ingredients.filter(x => x !== t); }));
    state.tags.forEach(t => add(`${msi('label')} ${escapeHtml(t)}`, () => { state.tags = state.tags.filter(x => x !== t); }));
    state.allergens.forEach(a => add(`${msi('block')} No ${escapeHtml(a)}`, () => { state.allergens = state.allergens.filter(x => x !== a); }));
    state.exclude.forEach(e => add(`${msi('block')} No ${escapeHtml(e)}`, () => { state.exclude = state.exclude.filter(x => x !== e); }));
    if (state.maxMinutes != null) add(`${msi('schedule')} Under ${minutesText(state.maxMinutes)}`, () => { state.maxMinutes = null; });
    if (state.maxCalories != null) add(`${msi('local_fire_department')} Under ${state.maxCalories} kcal`, () => { state.maxCalories = null; });
    if (state.servings != null) add(`${msi('group')} ${state.servings}+ servings`, () => { state.servings = null; });
    if (state.search) add(`${msi('search')} "${escapeHtml(state.search)}"`, () => { state.search = ''; });
    // the diabetes/fitness limits are standing site-wide settings: their chip switches them off (Clear Filters leaves them alone)
    if (diabetesFilter()) bar.appendChild(createFilterChip(`${msi('glucose')} ${escapeHtml(diabetesChipText())}`, () => setDiabetes({ on: false })));
    if (fitnessFilter()) bar.appendChild(createFilterChip(`${msi('fitness_center')} ${escapeHtml(fitnessChipText())}`, () => setFitness({ on: false })));
    if (!hasAny() && !diabetesFilter() && !fitnessFilter()) bar.innerHTML = '<span class="no-filters-text">No filters applied</span>';

    const clear = pageEl(page, 'ClearBtn');
    if (clear) { clear.disabled = !hasAny(); clear.classList.toggle('has-filters', hasAny()); }
  }

  // ---- the Recipes / Drinks list pages ----
  // Small badge shown on a recipe/drink card or its page when Diabetes-friendly and/or
  // Fitness-friendly are on and this recipe meets whichever of them is active (mirrors
  // dishHealthBadge in ui-render.js). No badge when neither mode is on, or when it fails one.
  function recipeHealthBadge(recipe) {
    const dOn = diabetes.on, fOn = !!fitnessFilter();
    if (!dOn && !fOn) return '';
    const n = recipe.nutrition;
    if (dOn && !(n && typeof n.carbs_g === 'number' && typeof n.sugar_g === 'number' &&
      n.carbs_g <= diabetes.maxCarbs && n.sugar_g <= diabetes.maxSugar)) return '';
    if (fOn && !(typeof recipe.calories === 'number' && recipe.calories <= fitness.perMeal)) return '';
    const parts = [];
    if (dOn) parts.push(`carbs ≤${diabetes.maxCarbs} g, sugar ≤${diabetes.maxSugar} g`);
    if (fOn) parts.push(`≤${fitness.perMeal} kcal/meal`);
    return `<span class="limits-badge" title="Meets: ${escapeHtml(parts.join(' and '))}">${msi('check_circle')} Within your limits</span>`;
  }

  // Pulls the 11-character video id out of a YouTube link — watch/shorts/youtu.be/already-an-embed
  // link, with or without extra query params — or null if it isn't a recognizable YouTube link.
  function youtubeVideoId(url) {
    if (typeof url !== 'string') return null;
    const m = url.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  }

  // Whether recipeVideoHtml would show anything for this recipe — a recognized YouTube link, or any
  // other plain http(s) link. Used for the small "Video" badge on cards, without building the panel.
  function recipeHasVideo(recipe) {
    const url = recipe.video_url;
    return !!url && typeof url === 'string' && (!!youtubeVideoId(url) || !!safeUrl(url));
  }

  // A recipe's optional video (Contract.json: video_url). A recognized YouTube link is embedded —
  // via our own markup and the privacy-enhanced youtube-nocookie.com domain, built from the id we
  // parsed out, never the given url dropped straight into an iframe src. Anything else that's still
  // a plain http(s) link (safeUrl, from ui-render.js) is shown as a plain link instead, so the field
  // isn't wasted just because it points at a different video host.
  function recipeVideoHtml(recipe) {
    const url = recipe.video_url;
    if (!url || typeof url !== 'string') return '';
    const videoId = youtubeVideoId(url);
    if (videoId) {
      return `
      <div class="view-panel recipe-video">
        <h3>${msi('play_circle')} Video</h3>
        <div class="recipe-video-frame">
          <iframe src="https://www.youtube-nocookie.com/embed/${videoId}" title="${escapeHtml(recipe.name)} video" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
        </div>
      </div>`;
    }
    const safe = safeUrl(url);
    return safe ? `
      <div class="view-panel recipe-video">
        <h3>${msi('play_circle')} Video</h3>
        <a class="restaurant-link" href="${safe}" target="_blank" rel="noopener noreferrer">${msi('open_in_new')} Watch the video</a>
      </div>` : '';
  }

  function cardHtml(row, kind, page) {
    const r = row.recipe;
    // no badge when browsing without ingredients: nothing to be "ready" or "missing" yet
    const badge = kind === 'plain' ? ''
      : kind === 'ready'
      ? `<span class="recipe-badge is-ready">${msi('check_circle')} ${page.ready}</span>`
      : `<span class="recipe-badge ${kind === 'almost' ? 'is-almost' : 'is-more'}">Missing ${row.missing.length}</span>`;
    const have = row.have.slice(0, 5).map(escapeHtml).join(', ') + (row.have.length > 5 ? ` +${row.have.length - 5}` : '');
    const missing = row.missing.map(m => `<span class="recipe-missing">${escapeHtml(m)}</span>`).join('');
    const tags = (r.tags || []).slice(0, 4).map(t => `<span class="recipe-tag">${escapeHtml(t)}</span>`).join('');
    // The card's picture (lazy-loaded; a missing file just leaves the card without it)
    const thumb = r.thumbnail
      ? `<img class="recipe-card-img" src="${escapeHtml(r.thumbnail)}" alt="" width="800" height="600" loading="lazy" onerror="this.remove()">`
      : '';
    return `
      <a class="recipe-card" role="listitem" href="#/recipe/${encodeURIComponent(r.recipe_id)}">
        ${thumb}
        <div class="recipe-card-body">
        <div class="recipe-card-top">
          <h4 class="recipe-card-name">${escapeHtml(r.name)}</h4>
          ${badge}
        </div>
        <p class="recipe-card-desc">${escapeHtml(r.description || '')}</p>
        <div class="recipe-card-meta">
          <span>${msi('schedule')} ${Number(r.total_minutes) || 0} min</span>
          <span>${msi('group')} ${Number(r.servings) || 0} serving${r.servings !== 1 ? 's' : ''}</span>
          ${r.calories != null ? `<span title="Calories per serving">${msi('local_fire_department')} ${Number(r.calories) || 0} kcal</span>` : ''}
          ${recipeHasVideo(r) ? `<span class="recipe-video-tag" title="Has a video">${msi('play_circle')} Video</span>` : ''}
          ${votes.buttonHtml(r.recipe_id)}
        </div>
        <div class="recipe-card-tags">${tags}</div>
        ${recipeHealthBadge(r) ? `<div class="recipe-card-badges">${recipeHealthBadge(r)}</div>` : ''}
        ${state.ingredients.length ? `
          <div class="recipe-card-have">${msi('check')} You have: ${have || '-'}</div>
          ${missing ? `<div class="recipe-card-missing">${msi('shopping_basket')} You need: ${missing}</div>` : ''}` : ''}
        </div>
      </a>`;
  }

  function sectionHtml(title, hint, rows, kind, gridClass, page, total = rows.length) {
    if (!rows.length) return '';
    return `
      <section class="recipe-group">
        <div class="recipe-group-head">
          <h4 class="recipe-group-title">${title} <span class="recipe-group-count">${total}</span></h4>
          <span class="recipe-group-hint">${hint}</span>
        </div>
        <div class="recipe-grid${gridClass}" role="list">${rows.map(row => cardHtml(row, kind, page)).join('')}</div>
      </section>`;
  }

  // Keep the search box and the sort dropdown in step with the state (without disturbing typing)
  function syncControls(page) {
    const box = pageEl(page, 'SearchBox');
    if (box && document.activeElement !== box && box.value !== state.search) box.value = state.search;
    const sel = pageEl(page, 'SortSelect');
    if (sel) sel.value = recipeSort;
  }

  // Paging, like the dishes list: PAGE_SIZE items at a time and "Load More (N remaining)".
  // Any change to the filters, sort, List/Grid, diabetes limits or tab starts again from the first page.
  let recipePage = 1;
  let pagingKey = '';

  async function renderListPage(page) {
    const results = pageEl(page, 'Results');
    if (!results) return;
    renderChips(page);
    syncControls(page);
    try { await ensureIndex(); } catch (e) {
      results.innerHTML = `<div class="empty-state"><div>Couldn't load the ${page.noun}s.</div></div>`;
      return;
    }
    await votes.ready;
    if (currentRoute.view !== page.view) return;   // navigated away while loading

    const items = itemsOf(page);
    const filters = activeFilters();
    const { rows, ready, almost, more } = suggestRecipes(items, filters, recipeSort);
    updateHeaderCounts();
    const countEl = pageEl(page, 'ResultsCount');
    if (countEl) {
      const n = rows.length, all = items.length;
      countEl.textContent = (hasAny() || filters.diabetes || filters.fitness) ? `${n} of ${all} ${page.noun}s` : `${all} ${page.noun}s`;
    }

    const key = JSON.stringify([page.view, state, recipeSort, viewMode, filters.diabetes, filters.fitness]);
    if (key !== pagingKey) { pagingKey = key; recipePage = 1; }
    const limit = recipePage * PAGE_SIZE;

    // Browsing with no ingredients yet: everything is listed, with a nudge to say what you have
    const ask = state.ingredients.length ? '' : `
      <div class="recipe-ask">
        <span>${msi('kitchen')} Tell me what's in your kitchen and I'll show ${page.ask}.</span>
        <button id="${page.prefix}AskBtn" class="recipe-ask-btn" type="button">${msi('mic')} Tell me what you have</button>
      </div>`;

    if (!rows.length) {
      const relax = [filters.diabetes && 'relax the diabetes limits', filters.fitness && 'relax the fitness target'].filter(Boolean).join(' or ');
      results.innerHTML = ask + `
        <div class="empty-state recipe-empty">
          <div class="empty-state-icon">${msi('search_off')}</div>
          <div>No ${page.noun}s match${state.ingredients.length ? ' those ingredients and filters' : ' your search and filters'}.</div>
          <div class="recipe-empty-hint">Try fewer filters or more ingredients (say "drop vegan"), clear the search${relax ? `, or ${relax}` : ''}.</div>
        </div>`;
    } else {
      const listClass = viewMode === 'list' ? ' recipe-list' : '';
      let body;
      if (state.ingredients.length && recipeSort === 'best') {
        // grouped by how close you are (ready / almost / need more); the page limit runs across the groups
        let budget = limit;
        const part = (title, hint, group, kind) => {
          const shown = group.slice(0, Math.max(0, budget));
          budget -= shown.length;
          return sectionHtml(title, hint, shown, kind, listClass, page, group.length);
        };
        body = part(page.ready, 'You have everything (salt, pepper, oil, water and ice are assumed).', ready, 'ready') +
               part('Almost there', 'Just 1 or 2 ingredients away.', almost, 'almost') +
               part('Need more ingredients', 'These use some of what you have.', more, 'more');
      } else {
        const kindOf = row => !state.ingredients.length ? 'plain' : row.missing.length === 0 ? 'ready' : row.missing.length <= 2 ? 'almost' : 'more';
        body = `<div class="recipe-grid${listClass}" role="list">${rows.slice(0, limit).map(row => cardHtml(row, kindOf(row), page)).join('')}</div>`;
      }
      const remaining = rows.length - Math.min(rows.length, limit);
      const loadMore = remaining > 0
        ? `<div class="load-more-wrap"><button id="${page.prefix}LoadMoreBtn" class="load-more-btn" type="button">Load More (${remaining} remaining)</button></div>`
        : '';
      results.innerHTML = ask + body + loadMore;
      const moreBtn = pageEl(page, 'LoadMoreBtn');
      if (moreBtn) moreBtn.onclick = () => { recipePage += 1; renderListPage(page); };
    }
    const askBtn = pageEl(page, 'AskBtn');
    // stopPropagation: otherwise this same click reaches the page's "click outside closes the panel"
    // handler right after the panel opens, and closes it again
    if (askBtn) askBtn.onclick = e => { e.stopPropagation(); $('recipeBtn').click(); };
  }

  // ---- one recipe ----
  async function renderRecipePage(id) {
    const wrap = $('recipePage');
    if (!wrap) return;
    wrap.innerHTML = '<div class="view-panel"><div class="skeleton-detail"><div class="skeleton-line skeleton-line-title" style="width:50%;height:24px;"></div><div class="skeleton-line" style="width:80%;"></div></div></div>';
    let recipe = null;
    try { await ensureIndex(); recipe = await loadRecipe(id); await votes.ready; } catch (e) { /* shown below */ }
    if (currentRoute.view !== 'recipe' || currentRoute.id !== id) return;
    if (!recipe) {
      wrap.innerHTML = '<div class="view-panel"><div class="empty-state"><div>That recipe couldn\'t be found.</div></div></div>';
      return;
    }
    document.title = `${recipe.name} – Akla`;

    // a drink belongs under the Drinks tab (highlight it, and Back falls back to it)
    const drink = isDrink(recipe);
    const backBtn = document.querySelector('#view-recipe .back-btn');
    if (backBtn) backBtn.dataset.back = drink ? 'drinks' : 'recipes';
    setActiveNavTab(drink ? 'drinks' : 'recipes');

    const terms = state.ingredients;
    const match = matchRecipe(recipe, terms);
    const stateOf = ing => match.have.includes(ing) ? 'have' : match.pantry.includes(ing) ? 'pantry' : 'missing';
    const items = (recipe.ingredients || []).map((ing, i) => {
      const label = escapeHtml((recipe.measures && recipe.measures[i]) || ing);
      const st = terms.length ? stateOf(ing) : 'plain';
      const icon = st === 'have' ? 'check_circle' : st === 'missing' ? 'radio_button_unchecked' : st === 'pantry' ? 'kitchen' : 'circle';
      const note = st === 'pantry' ? '<span class="recipe-ing-note">pantry</span>' : st === 'missing' ? '<span class="recipe-ing-note">need</span>' : '';
      return `<li class="recipe-ing is-${st}">${msi(icon)} <span>${label}</span> ${note}</li>`;
    }).join('');
    const summary = terms.length
      ? (match.missing.length ? `You have ${match.have.length} of ${match.have.length + match.missing.length}. Missing: ${match.missing.map(escapeHtml).join(', ')}.`
                             : 'You have everything for this one.')
      : 'Tell me what you have and I\'ll show what\'s missing.';
    const allergens = (recipe.allergens || []).map(a => `<span class="recipe-allergen">${msi('warning')} ${escapeHtml(a)}</span>`).join('');
    const tags = (recipe.tags || []).map(t => `<span class="recipe-tag">${escapeHtml(t)}</span>`).join('');
    const steps = (recipe.instructions || []).map(s => `<li>${escapeHtml(s)}</li>`).join('');

    // Calories and nutrition per serving (estimated from the ingredients unless set by hand)
    const nutritionBody = nutritionBodyHtml(recipe.calories && recipe.calories.value, recipe.nutrition);   // from ui-render.js
    const estimated = !(recipe.calories && recipe.calories.confidence >= 0.9);
    const nutritionHtml = nutritionBody ? `
      <div class="view-panel recipe-nutrition">
        <h3>${msi('nutrition')} Nutrition <span class="nutrition-note">per serving${estimated ? ' · estimated' : ''}</span></h3>
        ${nutritionBody}
      </div>` : '';

    // The recipe's picture (beside the title on wide screens, above it on phones); if the file is
    // missing the page simply carries on without it
    const image = recipe.images && recipe.images[0] && recipe.images[0].url;
    const imageHtml = image
      ? `<img class="recipe-hero-img" src="${escapeHtml(image)}" alt="${escapeHtml(recipe.name)}" onerror="this.closest('.recipe-hero').classList.remove('has-image'); this.remove();">`
      : '';

    wrap.innerHTML = `
      <div class="view-panel recipe-hero${image ? ' has-image' : ''}">
        ${imageHtml}
        <div class="recipe-hero-body">
          <h3 class="recipe-title">${msi(drink ? 'local_cafe' : 'menu_book')} ${escapeHtml(recipe.name)}</h3>
          <p class="recipe-desc">${escapeHtml(recipe.description || '')}</p>
          <div class="recipe-meta">
            <span>${msi('schedule')} Prep ${Number(recipe.prep_minutes) || 0} min</span>
            <span>${msi(drink ? 'local_cafe' : 'skillet')} ${drink ? 'Make' : 'Cook'} ${Number(recipe.cook_minutes) || 0} min</span>
            <span>${msi('timer')} Total ${(recipe.prep_minutes || 0) + (recipe.cook_minutes || 0)} min</span>
            <span>${msi('group')} ${Number(recipe.servings) || 0} serving${recipe.servings !== 1 ? 's' : ''}</span>
          </div>
          <div class="recipe-card-tags">${tags}</div>
          ${recipeHealthBadge(recipe) ? `<div class="detail-badges">${recipeHealthBadge(recipe)}</div>` : ''}
          ${votes.available ? `<div class="recipe-actions">${votes.buttonHtml(recipe.recipe_id, 'detail-vote-btn')}</div>` : ''}
          ${allergens ? `<div class="recipe-allergens"><span class="recipe-allergens-label">Contains:</span> ${allergens}</div>` : ''}
        </div>
      </div>
      ${recipeVideoHtml(recipe)}
      ${nutritionHtml}
      <div class="recipe-columns">
        <div class="view-panel">
          <h3>${msi('shopping_basket')} Ingredients</h3>
          <p class="recipe-summary">${summary}</p>
          <ul class="recipe-ingredients">${items}</ul>
        </div>
        <div class="view-panel">
          <h3>${msi('format_list_numbered')} Method</h3>
          <ol class="recipe-steps">${steps}</ol>
        </div>
      </div>`;
  }

  // ---- reading what you say ----
  function refresh() {
    if (pageOfRoute()) renderCurrentPage();
    else navigate('recipes');
  }

  // Returns false (nothing understood), true (applied) or 'cleared'
  async function applyRequest(text, options = {}) {
    await ensureIndex();
    const spec = parseRecipeQuery(text, vocab);
    const listening = () => panel && panel.isActive() ? ` · ${panel.hint}` : '';
    const say = (message, summary = '') => { panel.setStatus(message + listening()); panel.setSummary(summary); };

    if (spec.clear) {
      state = emptyState();
      save();
      say('Cleared. Tell me what you have.');
      refresh();
      return 'cleared';
    }

    // "drop garlic", "drop vegan", "drop the time limit"
    if (spec.removal) {
      const rem = spec.removal, dropped = [], missing = [];
      const dropFrom = (key, matches, label) => {
        const before = state[key].length;
        state[key] = state[key].filter(x => !matches(x));
        if (state[key].length < before) { dropped.push(label); return true; }
        return false;
      };
      rem.tags.forEach(t => {
        if (dropFrom('tags', x => x.toLowerCase() === t.toLowerCase(), t)) return;
        if (dropFrom('ingredients', x => voiceSameThing(t, x), t)) return;      // "drop tea" can mean the ingredient
        missing.push(t);
      });
      rem.allergens.forEach(a => {
        if (dropFrom('allergens', x => x.toLowerCase() === a.toLowerCase(), `no ${a}`)) return;
        if (dropFrom('ingredients', x => voiceSameThing(a, x), a)) return;      // "drop fish" can mean the ingredient
        missing.push(a);
      });
      if (rem.time) {
        if (state.maxMinutes != null) { state.maxMinutes = null; dropped.push('time limit'); } else missing.push('time limit');
      }
      if (rem.servings) {
        if (state.servings != null) { state.servings = null; dropped.push('servings'); } else missing.push('servings');
      }
      if (rem.calories) {
        if (state.maxCalories != null) { state.maxCalories = null; dropped.push('calorie limit'); } else missing.push('calorie limit');
      }
      rem.texts.forEach(phrase => {
        const hit = [
          dropFrom('ingredients', x => voiceSameThing(phrase, x), phrase),
          dropFrom('exclude', x => voiceSameThing(phrase, x), `no ${phrase}`),
          dropFrom('tags', x => voiceSameThing(phrase, x), phrase),
          dropFrom('allergens', x => voiceSameThing(phrase, x), `no ${phrase}`)
        ].some(Boolean);
        if (!hit) missing.push(phrase);
      });
      save();
      refresh();
      say(dropped.length ? `Dropped: ${[...new Set(dropped)].join(', ')}` : 'Nothing to drop for that.',
          missing.length ? `Not in your list: ${missing.join(', ')}` : '');
      if (rem.addText) return applyRequest(rem.addText, { additive: true });
      return dropped.length > 0;
    }

    const understood = spec.ingredients.length || spec.tags.length || spec.allergens.length || spec.exclude.length || spec.maxMinutes != null || spec.servings != null || spec.maxCalories != null;
    if (!understood) {
      say('I didn\'t catch any ingredients. Try "chicken, rice and garlic".',
          spec.unknown.length ? `No recipe uses: ${spec.unknown.join(', ')}` : '');
      return false;
    }

    // The first request of a session (or a typed one) starts fresh; "also ..." and later spoken ones add
    const adding = options.additive || spec.additive;
    if (!adding) state = emptyState();
    const addAll = (key, values) => values.forEach(v => { if (!state[key].some(x => x.toLowerCase() === v.toLowerCase())) state[key].push(v); });
    addAll('ingredients', spec.ingredients);
    addAll('tags', spec.tags);
    addAll('allergens', spec.allergens);
    addAll('exclude', spec.exclude);
    if (spec.maxMinutes != null) state.maxMinutes = spec.maxMinutes;
    if (spec.servings != null) state.servings = spec.servings;
    if (spec.maxCalories != null) state.maxCalories = spec.maxCalories;
    save();

    const foodHits = suggestRecipes(itemsOf(PAGES.recipes), activeFilters());
    const drinkHits = suggestRecipes(itemsOf(PAGES.drinks), activeFilters());
    const total = foodHits.rows.length, ready = foodHits.ready, drinkTotal = drinkHits.rows.length;
    const parts = [...spec.ingredients, ...spec.tags, ...spec.allergens.map(a => `no ${a}`), ...spec.exclude.map(e => `no ${e}`)];
    if (spec.maxMinutes != null) parts.push(`under ${minutesText(spec.maxMinutes)}`);
    if (spec.servings != null) parts.push(`serves ${spec.servings}+`);
    if (spec.maxCalories != null) parts.push(`under ${spec.maxCalories} kcal`);
    say(`${adding ? 'Added' : 'Got it'}: ${parts.join(', ')}`,
        [`${total} recipe idea${total !== 1 ? 's' : ''}${total ? `, ${ready.length} ready to cook` : ''}`,
         `${drinkTotal} drink${drinkTotal !== 1 ? 's' : ''}`,
         spec.unknown.length ? `No recipe uses: ${spec.unknown.join(', ')}` : ''].filter(Boolean).join(' · '));
    refresh();
    return true;
  }

  // ---- wiring ----
  ensureIndex().then(updateHeaderCounts).catch(() => { /* the header just keeps its placeholder */ });
  window.renderRecipesPage = () => renderListPage(PAGES.recipes);
  window.renderDrinksPage = () => renderListPage(PAGES.drinks);
  window.renderRecipePage = renderRecipePage;

  // Controls of both pages (they share one state: your ingredients and filters)
  Object.values(PAGES).forEach(page => {
    const clearBtn = pageEl(page, 'ClearBtn');
    if (clearBtn) clearBtn.onclick = () => { state = emptyState(); save(); renderListPage(page); };

    // Search text (name / ingredient / tag) filters the list as you type
    const searchBox = pageEl(page, 'SearchBox');
    if (searchBox) searchBox.oninput = () => { state.search = searchBox.value.trim(); save(); renderListPage(page); };

    const sortSelect = pageEl(page, 'SortSelect');
    if (sortSelect) sortSelect.onchange = () => {
      recipeSort = sortSelect.value;
      try { sessionStorage.setItem(SORT_KEY, recipeSort); } catch (e) { /* not saved */ }
      renderListPage(page);
    };
  });

  panel = createVoicePanel({
    btn: 'recipeBtn', popover: 'recipePopover', mic: 'recipeMicBtn', form: 'recipeForm', input: 'recipeText',
    status: 'recipeStatus', summary: 'recipeSummary', sound: 'recipeSoundBtn',
    listeningHint: 'Listening… tell me your ingredients, then "done" or "stop" when you\'re finished.',
    greetingFirst: 'Hi! Tell me which ingredients you have, and I\'ll suggest meals and drinks you can make with them. You can also add things like vegan, no nuts, or under thirty minutes. When you\'re finished, just say "done" or "stop".',
    greetingAgain: 'I\'m listening. Which ingredients do you have? Say "done" when you\'re finished.',
    greetedKey: 'akla_recipe_greeted',
    onRequest: applyRequest
  });
})();
