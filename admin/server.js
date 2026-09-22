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

const REPO_ROOT = path.resolve(__dirname, "..");
const IMAGES_DIR = path.join(REPO_ROOT, "images");
const TAG_RULES_PATH = path.join(__dirname, "lib", "tagRules.json");

const PORT = process.env.PORT || 4000;

const app = express();
app.use(express.json({ limit: "5mb" }));

// Admin UI (admin.html/admin.js/admin.css) takes priority, then fall back to
// the repo root so admin.html's links to ../css/ui-modern.css, ../images/*
// and ../ui.html all resolve — Express serves admin/ as its own web root, so
// without this fallback those "../" paths 404 and every shared CSS variable
// (colors, spacing, shadows) silently fails to apply.
app.use(express.static(__dirname));
app.use(express.static(REPO_ROOT));
app.get("/", (req, res) => res.redirect("/admin.html"));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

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
  const ext = EXT_BY_MIME[file.mimetype] || path.extname(file.originalname) || ".png";
  const filename = `${dishId}${ext}`;
  fs.writeFileSync(path.join(IMAGES_DIR, filename), file.buffer);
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

  const dishes = readDishFiles();
  const dish_id = nextDishId(dishes);
  const dish = dishFromRequestBody(req.body, null);
  dish.dish_id = dish_id;
  dish.collected_at = new Date().toISOString();

  if (req.file) {
    dish.images = [saveUploadedImage(dish_id, req.file)];
  } else {
    dish.images = dish.images || [];
  }

  autoTagDish(dish); // seed tags for a brand-new dish

  fs.writeFileSync(dishFilePath(dish_id), JSON.stringify(dish, null, 2));
  rebuildIndex();
  res.status(201).json(dish);
});

app.put("/api/dishes/:id", upload.single("image"), (req, res) => {
  const file = dishFilePath(req.params.id);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Dish not found" });

  const existing = JSON.parse(fs.readFileSync(file, "utf8"));
  const dish = dishFromRequestBody(req.body, existing);
  dish.dish_id = existing.dish_id;

  if (req.file) {
    dish.images = [saveUploadedImage(existing.dish_id, req.file)];
  }

  fs.writeFileSync(file, JSON.stringify(dish, null, 2));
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
      fs.writeFileSync(dishFilePath(dish.dish_id), JSON.stringify(clone, null, 2));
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

app.put("/api/tag-rules", (req, res) => {
  const body = req.body || {};
  if (!body.keywordTags || !body.classifierWords || !body.cuisineKeywords) {
    return res.status(400).json({ error: "Expected keywordTags, classifierWords and cuisineKeywords objects" });
  }
  fs.writeFileSync(TAG_RULES_PATH, JSON.stringify(body, null, 2));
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
const VOTE_ID = /^(dish|recipe)_[A-Za-z0-9_-]{1,60}$/;

function readVotes() {
  try {
    const votes = JSON.parse(fs.readFileSync(VOTES_PATH, "utf8"));
    return votes && typeof votes === "object" && !Array.isArray(votes) ? votes : {};
  } catch (e) {
    return {};
  }
}

function writeVotes(votes) {
  const tmp = VOTES_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(votes, null, 2));
  fs.renameSync(tmp, VOTES_PATH);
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
  const votes = readVotes();
  const count = Math.max(0, (Number(votes[id]) || 0) + delta);
  if (count > 0) votes[id] = count; else delete votes[id];
  writeVotes(votes);
  res.json({ id, count });
});

// ------------------------------------------------------------------

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Internal error" });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Akla admin panel running at http://localhost:${PORT}/admin.html`);
  console.log(`Dish data: ${DISH_DIR}`);
  console.log(`Restaurant data: ${RESTAURANT_DIR}`);
});
