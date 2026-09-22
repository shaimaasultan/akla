const fs = require("fs");
const path = require("path");
const { writeJsonAtomic } = require("../admin/lib/atomicWrite.js");

// Anchor all paths to this file's location, not the process cwd — this script
// is documented/run both from the repo root and from inside this folder.
const REPO_ROOT = path.resolve(__dirname, "..");
const DISH_DIR = path.join(REPO_ROOT, "data", "dishes");
const RESULTS_LOG = path.join(__dirname, "auto-tag-results.json");
const TAG_RULES_PATH = path.join(__dirname, "..", "admin", "lib", "tagRules.json");

// Keyword lists live in admin/lib/tagRules.json so the CLI and the admin
// server's Tag Rules editor share one source of truth.
const tagRules = JSON.parse(fs.readFileSync(TAG_RULES_PATH, "utf8"));
const { keywordTags, classifierWords, cuisineKeywords: CUISINE_KEYWORDS } = tagRules;

// ANSI color codes for console output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  red: '\x1b[31m',
  cyan: '\x1b[36m'
};

// Statistics tracking
const stats = {
  processed: 0,
  updated: 0,
  skipped: 0,
  errors: 0,
  newTags: {},
  errorLog: []
};

// Grams of protein at or above which a dish counts as "high-protein". Used only
// when the dish has a numeric nutritions.protein_g; otherwise keywords are the fallback.
const HIGH_PROTEIN_GRAMS = (tagRules.thresholds && tagRules.thresholds.highProteinGrams) || 25;

// Whole-word (and simple plural) matching. Plain substring matching produced
// false positives such as "tom" in "tomato", "tea" in "steak", "oil" in "olive oil".
const wordRegexCache = new Map();
function hasWord(text, word) {
  let re = wordRegexCache.get(word);
  if (!re) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?:s|es)?(?![\\p{L}\\p{N}])`, "iu");
    wordRegexCache.set(word, re);
  }
  return re.test(text);
}

// A cuisine is chosen by how many of its keywords match, with the dish name
// weighted heavily. Ingredients alone need at least two distinct hits, so a
// single shared ingredient (e.g. tahini in a buddha bowl) isn't enough.
function detectCuisine(name, ingredients) {
  const nameText = (name || "").toLowerCase();
  let best = null;
  let bestScore = 0;

  for (const [cuisine, words] of Object.entries(CUISINE_KEYWORDS)) {
    const nameHits = words.filter(w => hasWord(nameText, w)).length;
    const ingredientHits = words.filter(w => ingredients.some(i => hasWord(i, w))).length;
    if (nameHits === 0 && ingredientHits < 2) continue;

    const score = nameHits * 3 + ingredientHits;
    if (score > bestScore) {
      best = cuisine;
      bestScore = score;
    }
  }

  return best;
}


function hasAny(words, ingredients) {
  return ingredients.some(i => words.some(w => hasWord(i, w)));
}

function isVegan(ingredients) {
  if (hasAny(classifierWords.meat, ingredients)) return false;
  if (hasAny(classifierWords.dairy, ingredients)) return false;
  if (hasAny(classifierWords.egg, ingredients)) return false;
  return true;
}

function isVegetarian(ingredients) {
  if (hasAny(classifierWords.meat, ingredients)) return false;
  return true;
}

function isHalal(ingredients, tags, name) {
  const allText = [...ingredients, ...(tags || []), name || ""].join(" ");
  const lower = allText.toLowerCase();

  // Explicit halal mention wins
  if (classifierWords.halalDetect.some(w => hasWord(lower, w))) return true;

  // If pork or alcohol present → not halal
  if (hasAny(classifierWords.pork, ingredients)) return false;
  if (hasAny(classifierWords.alcohol, ingredients)) return false;

  // If meat present but no pork/alcohol → "likely halal" only if explicitly tagged later
  return false; // keep conservative unless explicitly marked
}

function isSoup(ingredients, name) {
  const text = (name || "") + " " + ingredients.join(" ");
  const lower = text.toLowerCase();
  return classifierWords.soupDetect.some(w => hasWord(lower, w));
}

function isBreakfast(ingredients, name, tags) {
  const text = (name || "") + " " + ingredients.join(" ") + " " + (tags || []).join(" ");
  const lower = text.toLowerCase();
  if (classifierWords.breakfastDetect.some(w => hasWord(lower, w))) return true;
  if (hasAny(classifierWords.egg, ingredients) && hasWord(lower, "morning")) return true;
  return false;
}

function proteinGrams(dish) {
  const p = dish.nutritions && dish.nutritions.protein_g;
  return typeof p === "number" ? p : null;
}

// Fallback heuristic, used only when the dish has no protein_g figure.
function isHighProtein(ingredients) {
  return hasAny(classifierWords.highProteinDetect, ingredients);
}


function containsAny(textArray, keywords) {
  return textArray.some(t => keywords.some(k => hasWord(t, k)));
}

function autoTagDish(dish) {
  const ingredients = (dish.ingredients || []).map(i => i.toLowerCase());
  const tags = new Set(dish.tags || []);
  const name = (dish.name || "").toLowerCase();

  // Cuisine detection
  const cuisine = detectCuisine(dish.name || "", ingredients);
  if (cuisine) tags.add(cuisine);

  const protein = proteinGrams(dish);

  // Basic keyword matching ("high-protein" is decided from nutrition data below when available)
  for (const [tag, words] of Object.entries(keywordTags)) {
    if (tag === "high-protein" && protein !== null) continue;
    if (containsAny(ingredients, words)) tags.add(tag);
  }

  // Smart detection functions
  if (isVegan(ingredients)) tags.add("vegan");
  if (isHalal(ingredients, dish.tags, dish.name)) tags.add("halal");
  if (isSoup(ingredients, dish.name)) tags.add("soup");
  if (isBreakfast(ingredients, dish.name, dish.tags)) tags.add("breakfast");
  if (isVegetarian(ingredients)) tags.add("vegetarian");

  // High-protein follows the numbers when we have them (and is kept in sync
  // both ways, so editing a dish's protein also corrects a stale tag).
  if (protein !== null) {
    if (protein >= HIGH_PROTEIN_GRAMS) tags.add("high-protein");
    else tags.delete("high-protein");
  } else if (isHighProtein(ingredients)) {
    tags.add("high-protein");
  }

  // Remove conflicting tags
  tags.delete("vegan"); // Vegan will be re-added if true
  if (isVegan(ingredients)) {
    tags.add("vegan");
    tags.delete("meat"); // Remove meat tag if vegan
  }

  // Ensure no invalid tags
  const validTags = Array.from(tags);
  dish.tags = validTags.sort();

  return dish;
}


function processAllDishes() {
  console.log(`\n${colors.bright}${colors.cyan}🍽️  AKLA Auto-Tagging System${colors.reset}`);
  console.log(`${colors.cyan}${'='.repeat(50)}${colors.reset}\n`);

  const startTime = Date.now();

  try {
    if (!fs.existsSync(DISH_DIR)) {
      throw new Error(`Dish directory not found: ${DISH_DIR}`);
    }

    const files = fs.readdirSync(DISH_DIR)
      .filter(f => f.endsWith(".json") && f !== "Contract.json" && !f.includes("-map") && f !== "global-dishes.json");

    if (files.length === 0) {
      console.log(`${colors.yellow}⚠️  No dish files found in ${DISH_DIR}${colors.reset}`);
      return;
    }

    console.log(`${colors.bright}Found ${files.length} dish files to process${colors.reset}\n`);

    files.forEach(file => {
      try {
        const fullPath = path.join(DISH_DIR, file);
        const rawData = fs.readFileSync(fullPath, "utf8");
        const data = JSON.parse(rawData);

        stats.processed++;

        // Validate required fields
        if (!data.dish_id || !data.name) {
          throw new Error(`Missing required fields (dish_id or name)`);
        }

        const oldTags = [...(data.tags || [])];
        const updated = autoTagDish(data);
        const newTags = updated.tags || [];

        // Check if tags were added
        const addedTags = newTags.filter(t => !oldTags.includes(t));
        const removedTags = oldTags.filter(t => !newTags.includes(t));

        if (addedTags.length > 0 || removedTags.length > 0) {
          stats.updated++;

          // Log added/removed tags
          if (addedTags.length > 0) {
            addedTags.forEach(tag => {
              stats.newTags[tag] = (stats.newTags[tag] || 0) + 1;
            });
          }

          writeJsonAtomic(fullPath, updated);

          console.log(`${colors.green}✓${colors.reset} ${file}`);
          if (addedTags.length > 0) {
            console.log(`  ${colors.bright}Added:${colors.reset} ${addedTags.join(", ")}`);
          }
          if (removedTags.length > 0) {
            console.log(`  ${colors.yellow}Removed:${colors.reset} ${removedTags.join(", ")}`);
          }
        } else {
          stats.skipped++;
          console.log(`${colors.cyan}−${colors.reset} ${file} (no changes)`);
        }
      } catch (error) {
        stats.errors++;
        const errorMsg = `${file}: ${error.message}`;
        stats.errorLog.push(errorMsg);
        console.log(`${colors.red}✗${colors.reset} ${errorMsg}`);
      }
    });

  } catch (error) {
    console.error(`${colors.red}${colors.bright}Fatal Error:${colors.reset} ${error.message}`);
    process.exit(1);
  }

  // Print summary
  printSummary(startTime);

  // Save results to log file
  saveResults();
}

function printSummary(startTime) {
  const duration = Date.now() - startTime;

  console.log(`\n${colors.cyan}${'='.repeat(50)}${colors.reset}`);
  console.log(`${colors.bright}Summary Report${colors.reset}`);
  console.log(`${colors.cyan}${'='.repeat(50)}${colors.reset}\n`);

  console.log(`${colors.bright}Statistics:${colors.reset}`);
  console.log(`  Total Processed:  ${stats.processed}`);
  console.log(`  ${colors.green}Updated:${colors.reset}        ${stats.updated}`);
  console.log(`  ${colors.cyan}Unchanged:${colors.reset}      ${stats.skipped}`);
  if (stats.errors > 0) {
    console.log(`  ${colors.red}Errors:${colors.reset}         ${stats.errors}`);
  }

  if (Object.keys(stats.newTags).length > 0) {
    console.log(`\n${colors.bright}Tags Applied (Total):${colors.reset}`);
    Object.entries(stats.newTags)
      .sort((a, b) => b[1] - a[1])
      .forEach(([tag, count]) => {
        console.log(`  • ${tag}: ${count}`);
      });
  }

  console.log(`\n${colors.cyan}Time: ${duration}ms${colors.reset}`);
  console.log(`${colors.green}${colors.bright}✓ Auto-tagging complete!${colors.reset}\n`);
}

function saveResults() {
  const results = {
    timestamp: new Date().toISOString(),
    duration: Date.now(),
    stats: {
      processed: stats.processed,
      updated: stats.updated,
      skipped: stats.skipped,
      errors: stats.errors
    },
    tagsApplied: stats.newTags,
    errors: stats.errorLog.length > 0 ? stats.errorLog : null
  };

  writeJsonAtomic(RESULTS_LOG, results);
  console.log(`${colors.cyan}Results saved to: ${RESULTS_LOG}${colors.reset}`);
}

// Run if executed directly
if (require.main === module) {
  processAllDishes();
}

// Export for use as a module
module.exports = { autoTagDish, processAllDishes, DISH_DIR, TAG_RULES_PATH };
