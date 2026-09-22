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
// dotfiles: "ignore" keeps .git/ (and any other dotfile) out of what gets served —
// without it the whole repo history is fetchable through the static server.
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
function isStringArray(value, maxItems = MAX_LIST_ITEMS) {
  return Array.isArray(value) && value.length <= maxItems &&
    value.every(v => typeof v === "string" && v.length <= MAX_ITEM_LENGTH);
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
  fs.unlinkSync(file);
  rebuildIndex();
  res.json({ ok: true });
});

// ------------------------------------------------------------------
// Restaurants (read-only — for the dish form's "served at" picker)
// ------------------------------------------------------------------

app.get("/api/restaurants", (req, res) => {
  const restaurants = listRestaurantIds().map(id =>
    JSON.parse(fs.readFileSync(restaurantFilePath(id), "utf8"))
  );
  res.json(restaurants);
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
