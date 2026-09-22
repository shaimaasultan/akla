const fs = require("fs");
const path = require("path");
const { writeJsonAtomic } = require("./atomicWrite.js");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const RECIPE_DIR = path.join(REPO_ROOT, "data", "recipes");
const GLOBAL_RECIPES_PATH = path.join(RECIPE_DIR, "global-recipes.json");

// Ids arrive in URLs (/api/recipes/:id), so they must not be able to point outside data/recipes
function checkRecipeId(id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
    const err = new Error("Invalid id");
    err.status = 400;
    throw err;
  }
  return id;
}

function recipeFilePath(recipeId) {
  return path.join(RECIPE_DIR, `${checkRecipeId(recipeId)}.json`);
}

const NON_RECIPE_FILES = new Set(["Contract.json", "global-recipes.json"]);

function readRecipeFiles() {
  if (!fs.existsSync(RECIPE_DIR)) return [];
  return fs.readdirSync(RECIPE_DIR)
    .filter(f => f.endsWith(".json") && !NON_RECIPE_FILES.has(f))
    .map(f => JSON.parse(fs.readFileSync(path.join(RECIPE_DIR, f), "utf8")))
    .sort((a, b) => (a.recipe_id || "").localeCompare(b.recipe_id || "", undefined, { numeric: true }));
}

// Regenerates data/recipes/global-recipes.json from the per-recipe JSON files. The public site
// matches the ingredients you have against this index (so it loads one file, not all of them);
// a recipe's steps and measures are loaded from its own file when you open it.
function rebuildRecipeIndex() {
  const recipes = readRecipeFiles();
  const tags = new Set();
  const allergens = new Set();

  const summaries = recipes.map(r => {
    (r.tags || []).forEach(t => tags.add(t));
    (r.allergens || []).forEach(a => allergens.add(a));
    return {
      recipe_id: r.recipe_id,
      name: r.name,
      description: r.description || null,
      ingredients: r.ingredients || [],
      allergens: r.allergens || [],
      tags: r.tags || [],
      prep_minutes: r.prep_minutes ?? null,
      cook_minutes: r.cook_minutes ?? null,
      total_minutes: (r.prep_minutes || 0) + (r.cook_minutes || 0),
      servings: r.servings ?? null,
      calories: (r.calories && r.calories.value) ?? null,          // per serving
      nutrition: r.nutrition || null,                              // per serving
      thumbnail: (r.images && r.images[0] && r.images[0].url) || null,
      video_url: r.video_url || null                               // for the card's "Video" tag; the full page loads its own file anyway
    };
  });

  const index = {
    recipes: summaries,
    tags: Array.from(tags).sort(),
    allergens: Array.from(allergens).sort()
  };
  writeJsonAtomic(GLOBAL_RECIPES_PATH, index, { trailingNewline: true });
  return { recipes: summaries.length, tags: index.tags.length };
}

module.exports = { rebuildRecipeIndex, readRecipeFiles, recipeFilePath, RECIPE_DIR };

// `node admin/lib/rebuildRecipeIndex.js` (or `npm run rebuild-recipes`) rebuilds it from the command line
if (require.main === module) {
  const result = rebuildRecipeIndex();
  console.log(`Rebuilt data/recipes/global-recipes.json: ${result.recipes} recipes, ${result.tags} tags`);
}
