const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");

const { autoTagDish } = require("../autoTagDishs/autoTagDishes.js");
const {
  rebuildIndex,
  readDishFiles,
  listRestaurantIds,
  dishFilePath,
  restaurantFilePath,
  DISH_DIR,
  RESTAURANT_DIR
} = require("./lib/rebuildIndex.js");
const { readHistory, appendRun } = require("./lib/history.js");
const { writeFileAtomic, writeJsonAtomic } = require("./lib/atomicWrite.js");
const { rebuildRecipeIndex, readRecipeFiles, recipeFilePath } = require("./lib/rebuildRecipeIndex.js");
const { estimateRecipe } = require("./lib/estimateRecipeNutrition.js");
const { rebuildFlyerIndex, validateFlyer, readFlyerFiles, flyerFilePath, nextFlyerId, dealIdPrefix,
        LOGO_RE, PAGE_RE, MAX_PAGES } = require("./lib/rebuildFlyerIndex.js");
const { moveToTrash, listTrash, trashFilePath, checkType: checkTrashType } = require("./lib/trash.js");
const { runBackup } = require("./lib/backup.js");

const REPO_ROOT = path.resolve(__dirname, "..");
const IMAGES_DIR = path.join(REPO_ROOT, "images");
const TAG_RULES_PATH = path.join(__dirname, "lib", "tagRules.json");

const PORT = process.env.PORT || 4000;

const app = express();
app.disable("x-powered-by"); // no reason to advertise "Express" (and its version) to every caller
app.use(express.json({ limit: "5mb" }));

// A few standard response headers that cost nothing here and rule out a couple of browser-side
// tricks: nosniff stops a served file being reinterpreted as a different type than it's served as,
// frame-ancestors stops this admin panel being embedded in another site's invisible iframe to trick
// a click, no-referrer keeps a local URL out of any outgoing request's Referer header, and frame-src
// means the browser itself will refuse to load an <iframe> pointed anywhere but our own origin or
// YouTube's privacy-enhanced domain (a recipe's video_url, see ui-recipes.js) — even if a bad value
// ever got past the code that builds that iframe's src, this is the backstop.
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Content-Security-Policy", "frame-ancestors 'none'; frame-src 'self' https://www.youtube-nocookie.com");
  res.set("X-Frame-Options", "DENY");
  res.set("Referrer-Policy", "no-referrer");
  next();
});

// Admin UI (admin.html/admin.js/admin.css) takes priority, then fall back to
// the repo root so admin.html's links to ../css/ui-modern.css, ../images/*
// and ../ui.html all resolve — Express serves admin/ as its own web root, so
// without this fallback those "../" paths 404 and every shared CSS variable
// (colors, spacing, shadows) silently fails to apply.
// dotfiles: "ignore" keeps .git/ (and any other dotfile, including data/.trash/ — every path
// segment is checked, not just the first) out of what gets served — without it the whole repo
// history is fetchable through the static server. backups/ isn't a dotfile, so it needs its own line.
app.use("/backups", (req, res) => res.status(404).end());
app.use(express.static(__dirname, { dotfiles: "ignore" }));
app.use(express.static(REPO_ROOT, { dotfiles: "ignore" }));
app.get("/", (req, res) => res.redirect("/admin.html"));

// The admin API has no login (see README > Security) — it's meant for one person on their own
// machine. Without this, any webpage open in the same browser while this server is running could
// submit a hidden form straight to these endpoints (no JS needed) and silently edit or delete
// dish data. A same-origin check is not real authentication, but it stops that drive-by case.
function sameOriginOnly(req, res, next) {
  const origin = req.get("origin") || req.get("referer");
  if (origin) {
    try {
      const host = new URL(origin).host;
      if (host !== req.get("host")) return res.status(403).json({ error: "Cross-origin request blocked" });
    } catch (e) {
      return res.status(403).json({ error: "Cross-origin request blocked" });
    }
  }
  next();
}
app.use((req, res, next) => {
  if (["POST", "PUT", "DELETE", "PATCH"].includes(req.method)) return sameOriginOnly(req, res, next);
  next();
});

const ALLOWED_IMAGE_MIMES = new Set(Object.keys({ "image/png": 1, "image/jpeg": 1, "image/webp": 1, "image/gif": 1 }));
const upload = multer({
  storage: multer.memoryStorage(),
  // fileSize bounds the one image; fields/files/parts bound the rest of the form, so a request
  // with an absurd number of fields can't be used to run the server out of memory.
  limits: { fileSize: 8 * 1024 * 1024, fields: 30, files: 1, parts: 32 },
  fileFilter: (req, file, cb) => {
    // Only ever write a file with an extension we chose ourselves (see EXT_BY_MIME) — never one
    // taken from the uploaded file's own name, which the browser/attacker controls. Rejecting with
    // an error (rather than silently dropping the file) so the admin UI can tell the user why.
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      return cb(Object.assign(new Error("Unsupported image type — use PNG, JPEG, WEBP or GIF"), { status: 400 }));
    }
    cb(null, true);
  }
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

function normalizeCalories(calories) {
  if (calories && typeof calories === "object" && calories.value != null) {
    const num = Number(calories.value);
    return isNaN(num) ? null : num;
  }
  if (calories != null) {
    const num = Number(calories);
    return isNaN(num) ? null : num;
  }
  return null;
}

function toSummary(dish) {
  const restaurants = dish.restaurants || [];
  const prices = restaurants.map(r => r.price).filter(p => typeof p === "number");
  return {
    dish_id: dish.dish_id,
    name: dish.name,
    tags: dish.tags || [],
    allergens: dish.allergens || [],
    calories: normalizeCalories(dish.calories),
    restaurants_count: restaurants.length,
    min_price: prices.length ? Math.min(...prices) : null,
    max_price: prices.length ? Math.max(...prices) : null,
    thumbnail: (dish.images && dish.images[0] && dish.images[0].url) || null
  };
}

function nextDishId(dishes) {
  let max = 0;
  for (const d of dishes) {
    const m = /^dish_(\d+)$/.exec(d.dish_id || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `dish_${String(max + 1).padStart(3, "0")}`;
}

const EXT_BY_MIME = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif"
};

function saveUploadedImage(dishId, file) {
  // fileFilter above already rejects anything not in EXT_BY_MIME, so this is always a known type —
  // never fall back to the client-supplied original filename's extension.
  const ext = EXT_BY_MIME[file.mimetype];
  const filename = `${dishId}${ext}`;
  writeFileAtomic(path.join(IMAGES_DIR, filename), file.buffer);
  return {
    url: `./images/${filename}`,
    source: "local",
    confidence: 1
  };
}

// JSON fields arrive as stringified form fields when the request is
// multipart/form-data (so an image can ride along in the same submit).
function parseJsonField(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function dishFromRequestBody(body, existing) {
  const dish = existing ? { ...existing } : {};
  if (body.name != null) dish.name = body.name;
  if (body.description != null) dish.description = body.description;
  dish.ingredients = parseJsonField(body.ingredients, dish.ingredients || []);
  dish.allergens = parseJsonField(body.allergens, dish.allergens || []);
  dish.tags = parseJsonField(body.tags, dish.tags || []);
  dish.restaurants = parseJsonField(body.restaurants, dish.restaurants || []);
  const nutritions = parseJsonField(body.nutritions, dish.nutritions || {});
  dish.nutritions = nutritions;
  if (body.calories_value != null || body.calories_confidence != null) {
    dish.calories = {
      value: body.calories_value != null && body.calories_value !== "" ? Number(body.calories_value) : null,
      confidence: body.calories_confidence != null && body.calories_confidence !== "" ? Number(body.calories_confidence) : 1
    };
  } else if (!dish.calories) {
    dish.calories = { value: null, confidence: 0 };
  }
  return dish;
}

// dishFromRequestBody trusts whatever JSON the ingredients/allergens/tags/restaurants/nutritions
// fields parse to. This checks the *result* is the shape the rest of the app (and the public site
// reading these same files) assumes, with size limits — so a malformed request 400s up front instead
// of writing a dish file that later throws wherever something expects an array and finds a string.
const MAX_LIST_ITEMS = 100, MAX_ITEM_LENGTH = 200, MAX_RESTAURANTS = 50;
function isStringArray(value, maxItems = MAX_LIST_ITEMS, maxLen = MAX_ITEM_LENGTH) {
  return Array.isArray(value) && value.length <= maxItems &&
    value.every(v => typeof v === "string" && v.length <= maxLen);
}
function validateDishShape(dish) {
  if (dish.name != null && (typeof dish.name !== "string" || !dish.name.trim() || dish.name.length > 200)) {
    return "name must be a non-empty string up to 200 characters";
  }
  if (dish.description != null && (typeof dish.description !== "string" || dish.description.length > 4000)) {
    return "description must be a string up to 4000 characters";
  }
  if (!isStringArray(dish.ingredients)) return "ingredients must be an array of short strings";
  if (!isStringArray(dish.allergens)) return "allergens must be an array of short strings";
  if (!isStringArray(dish.tags)) return "tags must be an array of short strings";
  if (!Array.isArray(dish.restaurants) || dish.restaurants.length > MAX_RESTAURANTS ||
      !dish.restaurants.every(r => r && typeof r === "object" && !Array.isArray(r) &&
        (r.place_id == null || typeof r.place_id === "string") &&
        (r.price == null || typeof r.price === "number"))) {
    return "restaurants must be an array of { place_id, price } objects";
  }
  if (dish.nutritions == null || typeof dish.nutritions !== "object" || Array.isArray(dish.nutritions) ||
      Object.values(dish.nutritions).some(v => v != null && typeof v !== "number")) {
    return "nutritions must be an object of numeric values";
  }
  return null;
}

// ------------------------------------------------------------------
// Dishes
// ------------------------------------------------------------------

app.get("/api/dishes", (req, res) => {
  res.json(readDishFiles().map(toSummary));
});

app.get("/api/dishes/:id", (req, res) => {
  const file = dishFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Dish not found" });
  res.json(JSON.parse(fs.readFileSync(file, "utf8")));
});

app.post("/api/dishes", upload.single("image"), (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: "name is required" });

  const dish = dishFromRequestBody(req.body, null);
  const shapeError = validateDishShape(dish);
  if (shapeError) return res.status(400).json({ error: shapeError });

  const dishes = readDishFiles();
  const dish_id = nextDishId(dishes);
  dish.dish_id = dish_id;
  dish.collected_at = new Date().toISOString();

  if (req.file) {
    dish.images = [saveUploadedImage(dish_id, req.file)];
  } else {
    dish.images = dish.images || [];
  }

  autoTagDish(dish); // seed tags for a brand-new dish

  writeJsonAtomic(dishFilePath(dish_id), dish);
  rebuildIndex();
  res.status(201).json(dish);
});

app.put("/api/dishes/:id", upload.single("image"), (req, res) => {
  const file = dishFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Dish not found" });

  const existing = JSON.parse(fs.readFileSync(file, "utf8"));
  const dish = dishFromRequestBody(req.body, existing);
  dish.dish_id = existing.dish_id;
  const shapeError = validateDishShape(dish);
  if (shapeError) return res.status(400).json({ error: shapeError });

  if (req.file) {
    dish.images = [saveUploadedImage(existing.dish_id, req.file)];
  }

  writeJsonAtomic(file, dish);
  rebuildIndex();
  res.json(dish);
});

app.delete("/api/dishes/:id", (req, res) => {
  const file = dishFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Dish not found" });
  moveToTrash("dishes", file); // recoverable from the admin panel's Trash tab, not erased outright
  rebuildIndex();
  res.json({ ok: true });
});

// ------------------------------------------------------------------
// Recipes and drinks (a drink is a recipe tagged "drinks" — see data/recipes/Contract.json)
// ------------------------------------------------------------------

function nextRecipeId(recipes) {
  let max = 0;
  for (const r of recipes) {
    const m = /^recipe_(\d+)$/.exec(r.recipe_id || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `recipe_${String(max + 1).padStart(3, "0")}`;
}

function toRecipeSummary(r) {
  return {
    recipe_id: r.recipe_id,
    name: r.name,
    tags: r.tags || [],
    allergens: r.allergens || [],
    servings: r.servings ?? null,
    total_minutes: (r.prep_minutes || 0) + (r.cook_minutes || 0),
    calories: (r.calories && r.calories.value) ?? null,
    thumbnail: (r.images && r.images[0] && r.images[0].url) || null,
    has_video: !!r.video_url,
    is_drink: (r.tags || []).includes("drinks")
  };
}

function recipeFromRequestBody(body, existing) {
  const recipe = existing ? { ...existing } : {};
  if (body.name != null) recipe.name = body.name;
  if (body.description != null) recipe.description = body.description || null;
  recipe.ingredients = parseJsonField(body.ingredients, recipe.ingredients || []);
  recipe.measures = parseJsonField(body.measures, recipe.measures || []);
  recipe.allergens = parseJsonField(body.allergens, recipe.allergens || []);
  recipe.tags = parseJsonField(body.tags, recipe.tags || []);
  recipe.instructions = parseJsonField(body.instructions, recipe.instructions || []);
  if (body.prep_minutes != null) recipe.prep_minutes = body.prep_minutes === "" ? null : Number(body.prep_minutes);
  if (body.cook_minutes != null) recipe.cook_minutes = body.cook_minutes === "" ? null : Number(body.cook_minutes);
  if (body.servings != null) recipe.servings = body.servings === "" ? null : Number(body.servings);
  recipe.nutrition = parseJsonField(body.nutrition, recipe.nutrition || {});
  if (body.calories_value != null || body.calories_confidence != null) {
    recipe.calories = {
      value: body.calories_value != null && body.calories_value !== "" ? Number(body.calories_value) : null,
      confidence: body.calories_confidence != null && body.calories_confidence !== "" ? Number(body.calories_confidence) : 0.7
    };
  } else if (!recipe.calories) {
    recipe.calories = { value: null, confidence: 0 };
  }
  if (body.video_url != null) recipe.video_url = body.video_url.trim() || undefined; // "" -> omit the field entirely
  return recipe;
}

function validateRecipeShape(recipe) {
  if (recipe.name != null && (typeof recipe.name !== "string" || !recipe.name.trim() || recipe.name.length > 200)) {
    return "name must be a non-empty string up to 200 characters";
  }
  if (recipe.description != null && (typeof recipe.description !== "string" || recipe.description.length > 4000)) {
    return "description must be a string up to 4000 characters";
  }
  if (!isStringArray(recipe.ingredients)) return "ingredients must be an array of short strings";
  if (!isStringArray(recipe.measures, MAX_LIST_ITEMS, 300)) return "measures must be an array of short strings";
  if (recipe.measures.length !== recipe.ingredients.length) return "measures must have one entry per ingredient, in the same order";
  if (!isStringArray(recipe.allergens)) return "allergens must be an array of short strings";
  if (!isStringArray(recipe.tags)) return "tags must be an array of short strings";
  if (!isStringArray(recipe.instructions, 100, 2000)) return "instructions must be an array of steps (up to 2000 characters each)";
  for (const [key, val] of [["prep_minutes", recipe.prep_minutes], ["cook_minutes", recipe.cook_minutes], ["servings", recipe.servings]]) {
    if (val != null && (typeof val !== "number" || isNaN(val) || val < 0)) return `${key} must be a non-negative number`;
  }
  if (recipe.nutrition == null || typeof recipe.nutrition !== "object" || Array.isArray(recipe.nutrition) ||
      Object.values(recipe.nutrition).some(v => v != null && typeof v !== "number")) {
    return "nutrition must be an object of numeric values";
  }
  if (recipe.video_url != null && (typeof recipe.video_url !== "string" || recipe.video_url.length > 500)) {
    return "video_url must be a string up to 500 characters";
  }
  return null;
}

// A recipe saved without real numbers set by hand (calories.confidence >= 0.9, same rule the CLI
// estimator uses) gets its calories/nutrition estimated from its own ingredients + measures right
// here, so the admin form doesn't need a separate "recalculate" step.
function autoEstimateRecipeNutrition(recipe) {
  if (recipe.calories && recipe.calories.confidence >= 0.9) return;
  if (!(recipe.ingredients || []).length) return;
  const est = estimateRecipe(recipe);
  recipe.calories = { value: est.calories, confidence: 0.7 };
  recipe.nutrition = est.nutrition;
}

app.get("/api/recipes", (req, res) => {
  res.json(readRecipeFiles().map(toRecipeSummary));
});

app.get("/api/recipes/:id", (req, res) => {
  const file = recipeFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Recipe not found" });
  res.json(JSON.parse(fs.readFileSync(file, "utf8")));
});

app.post("/api/recipes", upload.single("image"), (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: "name is required" });

  const recipe = recipeFromRequestBody(req.body, null);
  const shapeError = validateRecipeShape(recipe);
  if (shapeError) return res.status(400).json({ error: shapeError });

  const recipe_id = nextRecipeId(readRecipeFiles());
  recipe.recipe_id = recipe_id;
  recipe.collected_at = new Date().toISOString();
  autoEstimateRecipeNutrition(recipe);

  if (req.file) {
    recipe.images = [saveUploadedImage(recipe_id, req.file)];
  } else {
    recipe.images = recipe.images || [];
  }

  writeJsonAtomic(recipeFilePath(recipe_id), recipe, { trailingNewline: true });
  rebuildRecipeIndex();
  res.status(201).json(recipe);
});

app.put("/api/recipes/:id", upload.single("image"), (req, res) => {
  const file = recipeFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Recipe not found" });

  const existing = JSON.parse(fs.readFileSync(file, "utf8"));
  const recipe = recipeFromRequestBody(req.body, existing);
  recipe.recipe_id = existing.recipe_id;
  const shapeError = validateRecipeShape(recipe);
  if (shapeError) return res.status(400).json({ error: shapeError });
  autoEstimateRecipeNutrition(recipe);

  if (req.file) {
    recipe.images = [saveUploadedImage(existing.recipe_id, req.file)];
  }

  writeJsonAtomic(file, recipe, { trailingNewline: true });
  rebuildRecipeIndex();
  res.json(recipe);
});

app.delete("/api/recipes/:id", (req, res) => {
  const file = recipeFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Recipe not found" });
  moveToTrash("recipes", file);
  rebuildRecipeIndex();
  res.json({ ok: true });
});

// ------------------------------------------------------------------
// Restaurants (also used read-only for the dish form's "served at" picker)
// ------------------------------------------------------------------

app.get("/api/restaurants", (req, res) => {
  const restaurants = listRestaurantIds().map(id =>
    JSON.parse(fs.readFileSync(restaurantFilePath(id), "utf8"))
  );
  res.json(restaurants);
});

app.get("/api/restaurants/:id", (req, res) => {
  const file = restaurantFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Restaurant not found" });
  res.json(JSON.parse(fs.readFileSync(file, "utf8")));
});

// Restaurants added by hand (as opposed to the ones collected from Google Places) get an id in
// this form, so it can never collide with a real place_id.
function nextRestaurantId(ids) {
  let max = 0;
  for (const id of ids) {
    const m = /^local_(\d+)$/.exec(id || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `local_${String(max + 1).padStart(3, "0")}`;
}

function isHttpUrlOrNull(value) {
  if (value == null) return true;
  if (typeof value !== "string" || value.length > 500) return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch (e) {
    return false;
  }
}

function restaurantFromRequestBody(body, existing) {
  const r = existing ? { ...existing } : {};
  if (body.name != null) r.name = body.name;
  if (body.website != null) r.website = body.website.trim() || null;
  if (body.menu_url != null) r.menu_url = body.menu_url.trim() || null;
  if (body.google_maps_url != null) r.google_maps_url = body.google_maps_url.trim() || null;
  if (body.phone != null) r.phone = body.phone.trim() || null;
  if (body.address != null) r.address = body.address.trim() || null;
  if (body.rating != null) r.rating = body.rating === "" ? null : Number(body.rating);
  if (body.weekday_text != null) {
    const weekday = parseJsonField(body.weekday_text, []);
    r.opening_hours = weekday.length ? { weekday_text: weekday } : null;
  }
  if (!existing) r.source = "manual";
  return r;
}

function validateRestaurantShape(r) {
  if (r.name == null || typeof r.name !== "string" || !r.name.trim() || r.name.length > 200) {
    return "name must be a non-empty string up to 200 characters";
  }
  if (!isHttpUrlOrNull(r.website)) return "website must be a valid http(s) URL";
  if (!isHttpUrlOrNull(r.menu_url)) return "menu_url must be a valid http(s) URL";
  if (!isHttpUrlOrNull(r.google_maps_url)) return "google_maps_url must be a valid http(s) URL";
  if (r.phone != null && (typeof r.phone !== "string" || r.phone.length > 50)) return "phone must be a short string";
  if (r.address != null && (typeof r.address !== "string" || r.address.length > 300)) return "address must be a string up to 300 characters";
  if (r.rating != null && (typeof r.rating !== "number" || isNaN(r.rating) || r.rating < 0 || r.rating > 5)) {
    return "rating must be a number from 0 to 5";
  }
  if (r.opening_hours != null) {
    if (typeof r.opening_hours !== "object" || Array.isArray(r.opening_hours)) return "opening_hours must be an object";
    if (!isStringArray(r.opening_hours.weekday_text, 14, 100)) return "opening_hours.weekday_text must be an array of short strings";
  }
  return null;
}

app.post("/api/restaurants", (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: "name is required" });

  const restaurant = restaurantFromRequestBody(req.body, null);
  const shapeError = validateRestaurantShape(restaurant);
  if (shapeError) return res.status(400).json({ error: shapeError });

  const place_id = nextRestaurantId(listRestaurantIds());
  restaurant.place_id = place_id;
  restaurant.collected_at = new Date().toISOString();

  writeJsonAtomic(restaurantFilePath(place_id), restaurant);
  rebuildIndex();
  res.status(201).json(restaurant);
});

app.put("/api/restaurants/:id", (req, res) => {
  const file = restaurantFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Restaurant not found" });

  const existing = JSON.parse(fs.readFileSync(file, "utf8"));
  const restaurant = restaurantFromRequestBody(req.body, existing);
  restaurant.place_id = existing.place_id;
  const shapeError = validateRestaurantShape(restaurant);
  if (shapeError) return res.status(400).json({ error: shapeError });

  writeJsonAtomic(file, restaurant);
  rebuildIndex();
  res.json(restaurant);
});

app.delete("/api/restaurants/:id", (req, res) => {
  const file = restaurantFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Restaurant not found" });
  moveToTrash("restaurants", file);
  rebuildIndex();
  res.json({ ok: true });
});

// ------------------------------------------------------------------
// Flyers (data/flyers/flyer_NNN.json — the public site's Flyers & Deals tab; see data/flyers/Contract.json)
// ------------------------------------------------------------------

const MAX_DEALS_PER_FLYER = 200;

function toFlyerSummary(f) {
  return {
    flyer_id: f.flyer_id, store: f.store, title: f.title,
    valid_from: f.valid_from || null, valid_to: f.valid_to || null,
    sample: f.sample === true, deals_count: (f.deals || []).length
  };
}

// The request body is never spread into the file: every field is picked out, trimmed, length-capped and
// coerced here, so nothing unexpected (or oversized) can end up in data/flyers.
const cleanText = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const cleanNumber = v => (v === "" || v == null ? null : Number(v));
const cleanList = (v, maxItems, maxLen) => (Array.isArray(v) ? v : []).filter(x => typeof x === "string")
  .map(x => x.trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems);

function flyerFromRequestBody(body, flyerId, existing) {
  const b = body && typeof body === "object" ? body : {};
  const store = b.store && typeof b.store === "object" ? b.store : {};
  const prefix = dealIdPrefix(flyerId);
  const idRe = new RegExp("^" + prefix + "_d\\d+$");
  const rawDeals = Array.isArray(b.deals) ? b.deals.slice(0, MAX_DEALS_PER_FLYER) : [];

  // A deal keeps its id when it has a valid, unused one (so links to it keep working); new deals get the next
  // number after every id this flyer has used, including deals removed in this very save, so a deleted deal's
  // id is never handed to a different deal.
  let max = 0;
  ((existing && existing.deals) || []).forEach(d => {
    if (d && idRe.test(d.deal_id || "")) max = Math.max(max, parseInt(d.deal_id.split("_d")[1], 10));
  });
  const seen = new Set();
  rawDeals.forEach(d => {
    const id = d && typeof d.deal_id === "string" ? d.deal_id : "";
    if (idRe.test(id) && !seen.has(id)) { seen.add(id); max = Math.max(max, parseInt(id.split("_d")[1], 10)); }
  });
  const taken = new Set();

  const deals = rawDeals.map(d => {
    const x = d && typeof d === "object" ? d : {};
    let id = typeof x.deal_id === "string" && idRe.test(x.deal_id) && !taken.has(x.deal_id) ? x.deal_id : null;
    if (!id) { max += 1; id = prefix + "_d" + String(max).padStart(2, "0"); }
    taken.add(id);
    const n = x.nutrition && typeof x.nutrition === "object" ? x.nutrition : null;
    const nutrition = n ? {
      serving: cleanText(n.serving, 100),
      calories: cleanNumber(n.calories), carbs_g: cleanNumber(n.carbs_g), sugar_g: cleanNumber(n.sugar_g),
      protein_g: cleanNumber(n.protein_g), fat_g: cleanNumber(n.fat_g)
    } : null;
    return {
      deal_id: id,
      name: cleanText(x.name, 200) || "",
      brand: cleanText(x.brand, 100),
      description: cleanText(x.description, 1000),
      category: x.category,
      tags: cleanList(x.tags, 20, 50),
      size: cleanText(x.size, 100),
      price: cleanNumber(x.price),
      price_unit: x.price_unit,
      regular_price: cleanNumber(x.regular_price),
      allergens: cleanList(x.allergens, 20, 50),
      nutrition: nutrition && Object.values(nutrition).some(v => v != null) ? nutrition : null
    };
  });

  // The logo and the flyer's page images are set by the upload endpoints below; a plain save may keep, drop or
  // reorder them but can only name files in the two upload folders. A save that doesn't mention them (an older
  // client, a script) leaves them exactly as they were.
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const logo = has(store, "logo")
    ? (typeof store.logo === "string" && LOGO_RE.test(store.logo) ? store.logo : null)
    : ((existing && existing.store && existing.store.logo) || null);
  const pages = has(b, "pages")
    ? [...new Set((Array.isArray(b.pages) ? b.pages : []).filter(p => typeof p === "string" && PAGE_RE.test(p)))].slice(0, MAX_PAGES)
    : ((existing && existing.pages) || []);

  return {
    flyer_id: flyerId,
    store: { name: cleanText(store.name, 200) || "", website: cleanText(store.website, 500), flyer_url: cleanText(store.flyer_url, 500), logo },
    title: cleanText(b.title, 200) || "Flyer",
    valid_from: cleanText(b.valid_from, 10),
    valid_to: cleanText(b.valid_to, 10),
    sample: b.sample === true,
    pages,
    deals
  };
}

// null when fine, otherwise a message for the admin form (the same checks the index builder runs on every flyer file)
function flyerShapeError(flyer, body) {
  if (Array.isArray(body && body.deals) && body.deals.length > MAX_DEALS_PER_FLYER) {
    return "A flyer can have at most " + MAX_DEALS_PER_FLYER + " deals";
  }
  const problems = validateFlyer(flyer, flyer.flyer_id);
  return problems.length ? problems.map(p => p.replace(/^[^:]*: /, "")).join("; ") : null;
}

// The site's index is rebuilt from every flyer file, so it throws if some *other* hand-edited flyer is
// malformed. The write itself already succeeded, so say exactly that instead of a bare 500.
function rebuildFlyersOrExplain(res) {
  try {
    rebuildFlyerIndex();
    return true;
  } catch (e) {
    res.status(422).json({ error: "Saved, but the site's flyer index couldn't be rebuilt: " + String(e.message).replace(/\s+/g, " ") });
    return false;
  }
}

app.get("/api/flyers", (req, res) => {
  res.json(readFlyerFiles().map(({ flyer }) => toFlyerSummary(flyer)));
});

app.get("/api/flyers/:id", (req, res) => {
  const file = flyerFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Flyer not found" });
  res.json(JSON.parse(fs.readFileSync(file, "utf8")));
});

app.post("/api/flyers", (req, res) => {
  const flyerId = nextFlyerId(readFlyerFiles().map(f => f.flyer.flyer_id));
  const flyer = flyerFromRequestBody(req.body, flyerId);
  const shapeError = flyerShapeError(flyer, req.body);
  if (shapeError) return res.status(400).json({ error: shapeError });

  writeJsonAtomic(flyerFilePath(flyerId), flyer, { trailingNewline: true });
  if (!rebuildFlyersOrExplain(res)) return;
  res.status(201).json(flyer);
});

app.put("/api/flyers/:id", (req, res) => {
  const file = flyerFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Flyer not found" });
  const flyer = flyerFromRequestBody(req.body, req.params.id, JSON.parse(fs.readFileSync(file, "utf8")));
  const shapeError = flyerShapeError(flyer, req.body);
  if (shapeError) return res.status(400).json({ error: shapeError });

  writeJsonAtomic(file, flyer, { trailingNewline: true });
  if (!rebuildFlyersOrExplain(res)) return;
  res.json(flyer);
});

// ---- store logo and flyer page images (files stay on this machine: images/stores and images/flyers are git-ignored) ----

// The upload filter above trusts the browser's declared type; for these two endpoints also check the file's
// own first bytes really are that image type, so a renamed non-image can't be saved under an image name.
function imageMatchesType(buf, mime) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mime === "image/png") return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === "image/gif") return buf.subarray(0, 4).toString("latin1") === "GIF8";
  if (mime === "image/webp") return buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP";
  return false;
}

const FLYER_IMAGE_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const flyerPagesUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 12, fields: 5, parts: 20 },
  fileFilter: (req, file, cb) => {
    if (!FLYER_IMAGE_EXT[file.mimetype]) {
      return cb(Object.assign(new Error("Unsupported image type — use PNG, JPEG, WEBP or GIF"), { status: 400 }));
    }
    cb(null, true);
  }
});

function readFlyerOr404(req, res) {
  const file = flyerFilePath(req.params.id);
  if (!fs.existsSync(file)) { res.status(404).json({ error: "Flyer not found" }); return null; }
  return { file, flyer: JSON.parse(fs.readFileSync(file, "utf8")) };
}

app.post("/api/flyers/:id/logo", upload.single("image"), (req, res) => {
  const found = readFlyerOr404(req, res);
  if (!found) return;
  if (!req.file) return res.status(400).json({ error: "Choose an image to upload" });
  if (!imageMatchesType(req.file.buffer, req.file.mimetype)) return res.status(400).json({ error: "That file isn't a valid image" });

  const { file, flyer } = found;
  const rel = `./images/stores/${flyer.flyer_id}.${FLYER_IMAGE_EXT[req.file.mimetype]}`;
  fs.mkdirSync(path.join(IMAGES_DIR, "stores"), { recursive: true });
  writeFileAtomic(path.join(IMAGES_DIR, "stores", path.basename(rel)), req.file.buffer);
  // a logo re-uploaded as a different image type would otherwise leave the old file behind
  const old = flyer.store && flyer.store.logo;
  if (old && old !== rel && LOGO_RE.test(old)) { try { fs.unlinkSync(path.join(IMAGES_DIR, "stores", path.basename(old))); } catch (e) { /* already gone */ } }

  flyer.store.logo = rel;
  writeJsonAtomic(file, flyer, { trailingNewline: true });
  if (!rebuildFlyersOrExplain(res)) return;
  res.json(flyer);
});

app.post("/api/flyers/:id/pages", flyerPagesUpload.array("images", 12), (req, res) => {
  const found = readFlyerOr404(req, res);
  if (!found) return;
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: "Choose at least one image to upload" });
  const { file, flyer } = found;
  flyer.pages = flyer.pages || [];
  if (flyer.pages.length + files.length > MAX_PAGES) {
    return res.status(400).json({ error: `A flyer can have at most ${MAX_PAGES} pages (it has ${flyer.pages.length})` });
  }
  if (files.some(f => !imageMatchesType(f.buffer, f.mimetype))) return res.status(400).json({ error: "One of those files isn't a valid image" });

  fs.mkdirSync(path.join(IMAGES_DIR, "flyers"), { recursive: true });
  // page numbers keep counting up and never reuse a name, even one whose page was removed from the list
  let n = 0;
  for (const f of fs.readdirSync(path.join(IMAGES_DIR, "flyers"))) {
    const m = new RegExp("^" + flyer.flyer_id + "_p(\\d+)\\.").exec(f);
    if (m) n = Math.max(n, parseInt(m[1], 10));
  }
  for (const f of flyer.pages) { const m = /_p(\d+)\./.exec(f); if (m) n = Math.max(n, parseInt(m[1], 10)); }
  for (const f of files) {
    n += 1;
    const name = `${flyer.flyer_id}_p${String(n).padStart(2, "0")}.${FLYER_IMAGE_EXT[f.mimetype]}`;
    writeFileAtomic(path.join(IMAGES_DIR, "flyers", name), f.buffer);
    flyer.pages.push(`./images/flyers/${name}`);
  }
  writeJsonAtomic(file, flyer, { trailingNewline: true });
  if (!rebuildFlyersOrExplain(res)) return;
  res.status(201).json(flyer);
});

app.delete("/api/flyers/:id", (req, res) => {
  const file = flyerFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Flyer not found" });
  moveToTrash("flyers", file);
  if (!rebuildFlyersOrExplain(res)) return;
  res.json({ ok: true });
});

// ------------------------------------------------------------------
// Auto-tag preview / apply
// ------------------------------------------------------------------

function resolveTargetDishes(body) {
  const all = readDishFiles();
  if (body && Array.isArray(body.dishIds)) {
    const wanted = new Set(body.dishIds);
    return all.filter(d => wanted.has(d.dish_id));
  }
  return all;
}

function diffTags(before, after) {
  const added = after.filter(t => !before.includes(t));
  const removed = before.filter(t => !after.includes(t));
  return { added, removed };
}

app.post("/api/autotag/preview", (req, res) => {
  const targets = resolveTargetDishes(req.body);
  const results = targets.map(dish => {
    const before = [...(dish.tags || [])];
    const clone = JSON.parse(JSON.stringify(dish));
    autoTagDish(clone);
    const after = clone.tags || [];
    return { dish_id: dish.dish_id, name: dish.name, before, after, ...diffTags(before, after) };
  });
  res.json(results);
});

app.post("/api/autotag/apply", (req, res) => {
  const targets = resolveTargetDishes(req.body);
  const results = [];
  const tagsApplied = {};
  let updated = 0;

  for (const dish of targets) {
    const before = [...(dish.tags || [])];
    const clone = JSON.parse(JSON.stringify(dish));
    autoTagDish(clone);
    const after = clone.tags || [];
    const { added, removed } = diffTags(before, after);

    if (added.length || removed.length) {
      updated++;
      added.forEach(t => { tagsApplied[t] = (tagsApplied[t] || 0) + 1; });
      writeJsonAtomic(dishFilePath(dish.dish_id), clone);
    }
    results.push({ dish_id: dish.dish_id, name: dish.name, before, after, added, removed });
  }

  rebuildIndex();

  const historyEntry = appendRun({
    processed: targets.length,
    updated,
    skipped: targets.length - updated,
    tagsApplied
  });

  res.json({ results, run: historyEntry[historyEntry.length - 1] });
});

// ------------------------------------------------------------------
// Tag rules
// ------------------------------------------------------------------

app.get("/api/tag-rules", (req, res) => {
  res.json(JSON.parse(fs.readFileSync(TAG_RULES_PATH, "utf8")));
});

// The auto-tagger (autoTagDishes.js) reads specific classifierWords keys (meat, dairy, egg, pork,
// alcohol, halalDetect, soupDetect, breakfastDetect, highProteinDetect) straight off the object and
// calls .some()/.every() on them with no guard — a missing key or a non-array value throws and takes
// the whole auto-tag run down with it. Keeping this in step with what that file actually reads is
// more important here than being generic, so a bad save from the Tag Rules editor can't do that.
const REQUIRED_CLASSIFIER_WORDS = ["meat", "dairy", "egg", "pork", "alcohol", "halalDetect", "soupDetect", "breakfastDetect", "highProteinDetect"];
const MAX_GROUPS = 300;      // tags / cuisines
const MAX_WORDS_PER_GROUP = 300;
const MAX_WORD_LENGTH = 100;

// A { groupName: [word, word, ...] } object, within sane size limits, every value a non-empty string.
function isWordGroupsObject(value, { requiredKeys = [] } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length > MAX_GROUPS) return false;
  for (const key of requiredKeys) if (!Array.isArray(value[key])) return false;
  return keys.every(key => {
    const words = value[key];
    return Array.isArray(words) && words.length <= MAX_WORDS_PER_GROUP &&
      words.every(w => typeof w === "string" && w.length > 0 && w.length <= MAX_WORD_LENGTH);
  });
}

function validateTagRules(body) {
  if (!isWordGroupsObject(body.keywordTags)) return "keywordTags must be an object of tag -> array of short keyword strings";
  if (!isWordGroupsObject(body.classifierWords, { requiredKeys: REQUIRED_CLASSIFIER_WORDS })) {
    return `classifierWords must be an object of keyword lists including: ${REQUIRED_CLASSIFIER_WORDS.join(", ")}`;
  }
  if (!isWordGroupsObject(body.cuisineKeywords)) return "cuisineKeywords must be an object of cuisine -> array of short keyword strings";
  if (body.thresholds != null) {
    if (typeof body.thresholds !== "object" || Array.isArray(body.thresholds)) return "thresholds must be an object";
    if (body.thresholds.highProteinGrams != null && typeof body.thresholds.highProteinGrams !== "number") {
      return "thresholds.highProteinGrams must be a number";
    }
  }
  return null;
}

app.put("/api/tag-rules", (req, res) => {
  const body = req.body || {};
  const error = validateTagRules(body);
  if (error) return res.status(400).json({ error });
  writeJsonAtomic(TAG_RULES_PATH, body);
  res.json(body);
});

// ------------------------------------------------------------------
// Run history
// ------------------------------------------------------------------

app.get("/api/history", (req, res) => {
  res.json(readHistory().slice().reverse());
});

// ------------------------------------------------------------------
// Votes (thumbs-up counts for dishes, recipes and drinks)
// ------------------------------------------------------------------
// One shared file: { "<dish_id or recipe_id>": count }. The public site remembers
// which items a browser has voted for and sends +1 / -1, so one browser gives one vote.

const VOTES_PATH = path.join(REPO_ROOT, "data", "votes.json");
const RECIPE_DIR = path.join(REPO_ROOT, "data", "recipes");
const VOTE_ID = /^(dish|recipe)_[A-Za-z0-9_-]{1,60}$/;

// A vote is only accepted for a dish or recipe that actually exists, so votes.json can't be used
// to stash arbitrary junk entries and "Most voted" never has to skip over ids nothing points to.
function voteTargetExists(id) {
  if (id.startsWith("dish_")) return fs.existsSync(dishFilePath(id));
  if (id.startsWith("recipe_")) return fs.existsSync(path.join(RECIPE_DIR, `${id}.json`));
  return false;
}

function readVotes() {
  try {
    const votes = JSON.parse(fs.readFileSync(VOTES_PATH, "utf8"));
    return votes && typeof votes === "object" && !Array.isArray(votes) ? votes : {};
  } catch (e) {
    return {};
  }
}

function writeVotes(votes) {
  writeJsonAtomic(VOTES_PATH, votes);
}

app.get("/api/votes", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(readVotes());
});

// body: { delta: 1 | -1 } -> { id, count }
app.post("/api/votes/:id", (req, res) => {
  const id = req.params.id;
  const delta = req.body && req.body.delta;
  if (!VOTE_ID.test(id)) return res.status(400).json({ error: "Bad id" });
  if (delta !== 1 && delta !== -1) return res.status(400).json({ error: "delta must be 1 or -1" });
  if (!voteTargetExists(id)) return res.status(404).json({ error: "No such dish or recipe" });
  const votes = readVotes();
  const count = Math.max(0, (Number(votes[id]) || 0) + delta);
  if (count > 0) votes[id] = count; else delete votes[id];
  writeVotes(votes);
  res.json({ id, count });
});

// ------------------------------------------------------------------
// Trash — a deleted dish/recipe/restaurant lands here instead of being erased outright (see
// moveToTrash in the dish/recipe/restaurant DELETE routes above and admin/lib/trash.js)
// ------------------------------------------------------------------

app.get("/api/trash", (req, res) => {
  res.json(listTrash());
});

const TRASH_ID_FIELD = { dishes: "dish_id", recipes: "recipe_id", restaurants: "place_id", flyers: "flyer_id" };
const TRASH_SINGULAR = { dishes: "dish", recipes: "recipe", restaurants: "restaurant", flyers: "flyer" };
function realFilePathFor(type, id) {
  if (type === "dishes") return dishFilePath(id);
  if (type === "recipes") return recipeFilePath(id);
  if (type === "flyers") return flyerFilePath(id);
  return restaurantFilePath(id);
}
function rebuildIndexFor(type) {
  if (type === "recipes") rebuildRecipeIndex();
  else if (type === "flyers") rebuildFlyerIndex();
  else rebuildIndex();
}

app.post("/api/trash/:type/:filename/restore", (req, res) => {
  const type = checkTrashType(req.params.type);
  const file = trashFilePath(type, req.params.filename);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Not in trash" });

  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const id = data[TRASH_ID_FIELD[type]];
  if (!id) return res.status(400).json({ error: "Trashed file is missing its id" });
  const dest = realFilePathFor(type, id);
  if (fs.existsSync(dest)) {
    return res.status(409).json({ error: `A ${TRASH_SINGULAR[type]} with this id already exists — delete or rename it first` });
  }

  fs.renameSync(file, dest);
  rebuildIndexFor(type);
  res.json({ ok: true, type, id });
});

// Permanently removes one item from the trash (as opposed to DELETE /api/<type>/:id, which moves
// it into the trash in the first place)
app.delete("/api/trash/:type/:filename", (req, res) => {
  const type = checkTrashType(req.params.type);
  const file = trashFilePath(type, req.params.filename);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Not in trash" });
  fs.unlinkSync(file);
  res.json({ ok: true });
});

// ------------------------------------------------------------------
// Backup (data/ + images/ -> backups/<timestamp>/, pruned to the last 10 — see admin/lib/backup.js)
// ------------------------------------------------------------------

app.post("/api/backup", (req, res) => {
  res.json(runBackup());
});

// ------------------------------------------------------------------

app.use((err, req, res, next) => {
  console.error(err);
  // A Multer limit (file too big, too many fields, ...) is a client mistake, not a server fault
  const status = err.status || (err.name === "MulterError" ? 400 : 500);
  // A 4xx here is one of our own checks (bad id, bad upload, bad tag rules, ...) explaining itself
  // to the user; a 500 is unexpected, and its message (a stack trace's first line, a file path from
  // a filesystem error, ...) is for this console, not the response — this is only run on your own
  // machine, but there's no reason to hand a caller more than "something went wrong" for those.
  res.status(status).json({ error: status < 500 ? (err.message || "Bad request") : "Internal error" });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Akla admin panel running at http://localhost:${PORT}/admin.html`);
  console.log(`Dish data: ${DISH_DIR}`);
  console.log(`Restaurant data: ${RESTAURANT_DIR}`);
});
