const fs = require("fs");
const path = require("path");

const DISH_DIR = "./data/dishes";
const RESULTS_LOG = "./auto-tag-results.json";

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

// Keyword lists
const SPICY_WORDS = ["chili", "chilli", "pepper", "jalapeno", "jalapeño", "harissa", "sriracha", "spicy", "hot", "cayenne", "wasabi", "ghost pepper"];
const SWEET_WORDS = ["sugar", "honey", "syrup", "chocolate", "caramel", "sweet", "dessert", "cake", "candy", "maple"];
const FRIED_WORDS = ["fried", "deep fried", "falafel", "tempura", "crispy", "oil", "breaded"];
const HEALTHY_WORDS = [
  "salad", "grilled", "steamed", "baked", "quinoa", "kale", "avocado", "brown rice", "whole grain",
  "light", "low fat", "low-carb", "high-protein", "lean", "fresh", "vegetable", "raw"
];
const VEGAN_WORDS = [
  "tofu", "tempeh", "seitan", "lentils", "beans", "chickpeas", "falafel", "vegan", "plant-based",
  "dairy-free", "egg-free", "vegetable", "nuts", "seeds", "hummus"
];
const HALAL_WORDS = ["halal", "zabihah", "zabiha"];
const SOUP_WORDS = ["soup", "broth", "pho", "ramen", "stew", "consomé"];
const DRINKS_WORDS = ["drink", "juice", "smoothie", "beverage", "cocktail", "tea", "coffee", "shake"];
const SNACKS_WORDS = ["snack", "appetizer", "starter", "chips", "nuts", "popcorn", "appetiser"];
const LUNCH_WORDS = ["lunch", "sandwich", "wrap", "bowl", "plate"];
const DINNER_WORDS = ["dinner", "entrée", "main", "entree"];

const BREAKFAST_WORDS = [
  "egg", "eggs", "pancake", "waffle", "toast", "omelette", "breakfast", "cereal", "oatmeal",
  "sausage", "bacon", "hash brown", "omelet", "french toast"
];
const HIGH_PROTEIN_WORDS = [
  "chicken", "beef", "turkey", "tuna", "salmon", "egg", "eggs", "protein", "high-protein",
  "greek yogurt", "lentils", "beans", "steak", "fish", "shrimp", "prawn"
];
const MEAT_WORDS = [
  "chicken", "beef", "lamb", "pork", "bacon", "ham", "sausage", "turkey", "veal", "shrimp",
  "prawn", "fish", "salmon", "tuna", "steak", "burger", "meat", "poultry"
];
const DAIRY_WORDS = [
  "milk", "cheese", "butter", "cream", "yogurt", "ghee", "mozzarella", "parmesan", "feta",
  "cheddar", "ricotta", "paneer"
];
const EGG_WORDS = ["egg", "eggs", "omelette", "mayonnaise", "mayo", "omelet"];
const PORK_WORDS = ["pork", "bacon", "ham", "pepperoni", "salami", "prosciutto"];
const ALCOHOL_WORDS = ["wine", "beer", "vodka", "rum", "whiskey", "brandy", "liqueur", "beer"];
const VEGETARIAN_WORDS = ["vegetarian", "veggie", "meatless", "no meat"];

const CUISINE_KEYWORDS = {
  "middle-eastern": [
    "shawarma", "falafel", "tahini", "hummus", "pita", "kebab", "tabbouleh", "fattoush", "zaatar",
    "sumac", "lebanese", "syrian", "israeli", "arab", "mediterranean", "gyro"
  ],
  "vietnamese": [
    "pho", "banh mi", "vermicelli", "nuoc cham", "lemongrass", "spring roll", "rice noodle",
    "vietnam", "hanoi", "saigon"
  ],
  "italian": [
    "pasta", "spaghetti", "lasagna", "risotto", "parmesan", "mozzarella", "basil", "marinara",
    "gnocchi", "pizza", "ravioli", "italy", "roman", "bolognese"
  ],
  "indian": [
    "curry", "masala", "tikka", "biryani", "naan", "dal", "paneer", "garam masala", "tandoori",
    "samosa", "chapati", "india", "bollywood", "spice"
  ],
  "japanese": [
    "ramen", "sushi", "tempura", "miso", "teriyaki", "udon", "soba", "katsu", "tonkatsu",
    "sashimi", "japan", "tokyo", "wasabi"
  ],
  "mexican": [
    "taco", "burrito", "quesadilla", "salsa", "guacamole", "enchilada", "chipotle", "jalapeno",
    "tortilla", "carne", "mexico", "spanish"
  ],
  "american": [
    "burger", "fries", "bbq", "pancake", "omelette", "hot dog", "fried chicken", "usa",
    "american", "diner"
  ],
  "mediterranean": [
    "olive oil", "feta", "tzatziki", "gyro", "grilled fish", "olives", "halloumi", "greece",
    "spain", "portugal"
  ],
  "asian": [
    "ginger", "soy", "sesame", "stir-fry", "wok", "rice", "noodle", "tofu", "lemongrass"
  ],
  "thai": [
    "thai", "pad", "tom", "basil", "coconut", "lemongrass", "fish sauce", "bangkok"
  ]
};

function detectCuisine(name, ingredients) {
  const text = (name + " " + ingredients.join(" ")).toLowerCase();

  for (const [cuisine, words] of Object.entries(CUISINE_KEYWORDS)) {
    if (words.some(w => text.includes(w))) {
      return cuisine;
    }
  }

  return null;
}


function hasAny(words, ingredients) {
  return ingredients.some(i => words.some(w => i.includes(w)));
}

function isVegan(ingredients) {
  if (hasAny(MEAT_WORDS, ingredients)) return false;
  if (hasAny(DAIRY_WORDS, ingredients)) return false;
  if (hasAny(EGG_WORDS, ingredients)) return false;
  return true;
}

function isVegetarian(ingredients) {
  if (hasAny(MEAT_WORDS, ingredients)) return false;
  return true;
}

function isHalal(ingredients, tags, name) {
  const allText = [...ingredients, ...(tags || []), name || ""].join(" ");
  const lower = allText.toLowerCase();

  // Explicit halal mention wins
  if (lower.includes("halal") || lower.includes("zabihah")) return true;

  // If pork or alcohol present → not halal
  if (hasAny(PORK_WORDS, ingredients)) return false;
  if (hasAny(ALCOHOL_WORDS, ingredients)) return false;

  // If meat present but no pork/alcohol → "likely halal" only if explicitly tagged later
  return false; // keep conservative unless explicitly marked
}

function isSoup(ingredients, name) {
  const text = (name || "") + " " + ingredients.join(" ");
  const lower = text.toLowerCase();
  return ["soup", "broth", "pho", "ramen", "stew"].some(w => lower.includes(w));
}

function isBreakfast(ingredients, name, tags) {
  const text = (name || "") + " " + ingredients.join(" ") + " " + (tags || []).join(" ");
  const lower = text.toLowerCase();
  const breakfastWords = [
    "breakfast", "pancake", "waffle", "toast", "omelette",
    "cereal", "oatmeal", "hash brown"
  ];
  if (breakfastWords.some(w => lower.includes(w))) return true;
  if (hasAny(EGG_WORDS, ingredients) && lower.includes("morning")) return true;
  return false;
}

function isHighProtein(ingredients) {
  // Heuristic: if it has meat/eggs/beans/lentils, call it high-protein
  const PROTEIN_WORDS = [
    "chicken", "beef", "lamb", "turkey", "fish", "salmon", "tuna",
    "egg", "eggs", "lentils", "beans", "chickpeas", "tofu", "tempeh",
    "shrimp", "prawn", "steak", "protein", "greek yogurt"
  ];
  return hasAny(PROTEIN_WORDS, ingredients);
}


function containsAny(textArray, keywords) {
  return textArray.some(t =>
    keywords.some(k => t.toLowerCase().includes(k))
  );
}

function autoTagDish(dish) {
  const ingredients = (dish.ingredients || []).map(i => i.toLowerCase());
  const tags = new Set(dish.tags || []);
  const name = (dish.name || "").toLowerCase();

  // Cuisine detection
  const cuisine = detectCuisine(dish.name || "", ingredients);
  if (cuisine) tags.add(cuisine);

  // Basic keyword matching
  if (containsAny(ingredients, SPICY_WORDS)) tags.add("spicy");
  if (containsAny(ingredients, SWEET_WORDS)) tags.add("sweet");
  if (containsAny(ingredients, FRIED_WORDS)) tags.add("fried");
  if (containsAny(ingredients, HEALTHY_WORDS)) tags.add("healthy");
  if (containsAny(ingredients, VEGAN_WORDS)) tags.add("vegan");
  if (containsAny(ingredients, HALAL_WORDS)) tags.add("halal");
  if (containsAny(ingredients, SOUP_WORDS)) tags.add("soup");
  if (containsAny(ingredients, BREAKFAST_WORDS)) tags.add("breakfast");
  if (containsAny(ingredients, HIGH_PROTEIN_WORDS)) tags.add("high-protein");
  if (containsAny(ingredients, DRINKS_WORDS)) tags.add("drinks");
  if (containsAny(ingredients, SNACKS_WORDS)) tags.add("snacks");
  if (containsAny(ingredients, LUNCH_WORDS)) tags.add("lunch");
  if (containsAny(ingredients, DINNER_WORDS)) tags.add("dinner");
  if (containsAny(ingredients, VEGETARIAN_WORDS)) tags.add("vegetarian");

  // Smart detection functions
  if (isVegan(ingredients)) tags.add("vegan");
  if (isHalal(ingredients, dish.tags, dish.name)) tags.add("halal");
  if (isSoup(ingredients, dish.name)) tags.add("soup");
  if (isBreakfast(ingredients, dish.name, dish.tags)) tags.add("breakfast");
  if (isHighProtein(ingredients)) tags.add("high-protein");
  if (isVegetarian(ingredients)) tags.add("vegetarian");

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

          fs.writeFileSync(fullPath, JSON.stringify(updated, null, 2));
          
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

  fs.writeFileSync(RESULTS_LOG, JSON.stringify(results, null, 2));
  console.log(`${colors.cyan}Results saved to: ${RESULTS_LOG}${colors.reset}`);
}

// Run if executed directly
if (require.main === module) {
  processAllDishes();
}

// Export for use as a module
module.exports = { autoTagDish, processAllDishes };
