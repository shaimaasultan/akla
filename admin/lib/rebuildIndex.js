const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const DISH_DIR = path.join(REPO_ROOT, "data", "dishes");
const RESTAURANT_DIR = path.join(REPO_ROOT, "data", "restaurants");
const GLOBAL_DISHES_PATH = path.join(DISH_DIR, "global-dishes.json");
const DISH_TO_RESTAURANT_MAP_PATH = path.join(DISH_DIR, "dish-to-restaurant-map.json");
const RESTAURANT_TO_DISH_MAP_PATH = path.join(DISH_DIR, "restaurant-to-dish-map.json");

const NON_DISH_FILES = new Set(["Contract.json", "global-dishes.json"]);

function isDishFile(filename) {
  return filename.endsWith(".json") && !NON_DISH_FILES.has(filename) && !filename.includes("-map");
}

function readDishFiles() {
  if (!fs.existsSync(DISH_DIR)) return [];
  return fs.readdirSync(DISH_DIR)
    .filter(isDishFile)
    .map(f => JSON.parse(fs.readFileSync(path.join(DISH_DIR, f), "utf8")))
    .sort((a, b) => (a.dish_id || "").localeCompare(b.dish_id || "", undefined, { numeric: true }));
}

function listRestaurantIds() {
  if (!fs.existsSync(RESTAURANT_DIR)) return [];
  return fs.readdirSync(RESTAURANT_DIR)
    .filter(f => f.endsWith(".json"))
    .map(f => f.replace(/\.json$/, ""));
}

// Regenerates data/dishes/global-dishes.json, dish-to-restaurant-map.json and
// restaurant-to-dish-map.json from the per-dish JSON files. This is the one
// place that keeps the public site's dish list/index in sync with whatever
// the admin panel (or the auto-tagger) just wrote to disk.
function rebuildIndex() {
  const dishes = readDishFiles();

  const summaries = [];
  const allTags = new Set();
  const dishToRestaurants = {};
  const restaurantToDishes = {};

  for (const dish of dishes) {
    const restaurants = dish.restaurants || [];
    const prices = restaurants
      .map(r => (typeof r.price === "number" ? r.price : null))
      .filter(p => p != null);

    const tags = dish.tags || [];
    tags.forEach(t => allTags.add(t));

    summaries.push({
      dish_id: dish.dish_id,
      name: dish.name,
      tags,
      restaurants_count: restaurants.length,
      min_price: prices.length ? Math.min(...prices) : null,
      max_price: prices.length ? Math.max(...prices) : null,
      thumbnail: (dish.images && dish.images[0] && dish.images[0].url) || null
    });

    const placeIds = restaurants.map(r => r.place_id).filter(Boolean);
    dishToRestaurants[dish.dish_id] = placeIds;

    placeIds.forEach(placeId => {
      if (!restaurantToDishes[placeId]) restaurantToDishes[placeId] = [];
      restaurantToDishes[placeId].push(dish.dish_id);
    });
  }

  // Include restaurants that exist but currently serve no dishes, so the map
  // stays a complete index of data/restaurants/*.json, not just the ones referenced.
  for (const placeId of listRestaurantIds()) {
    if (!restaurantToDishes[placeId]) restaurantToDishes[placeId] = [];
  }

  const globalDishes = {
    dishes: summaries,
    tags: Array.from(allTags).sort()
  };

  const sortedDishMap = Object.fromEntries(
    Object.entries(dishToRestaurants).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
  );
  const sortedRestaurantMap = Object.fromEntries(
    Object.entries(restaurantToDishes).sort(([a], [b]) => a.localeCompare(b))
  );

  fs.writeFileSync(GLOBAL_DISHES_PATH, JSON.stringify(globalDishes, null, 2));
  fs.writeFileSync(DISH_TO_RESTAURANT_MAP_PATH, JSON.stringify(sortedDishMap, null, 2));
  fs.writeFileSync(RESTAURANT_TO_DISH_MAP_PATH, JSON.stringify(sortedRestaurantMap, null, 2));

  return { dishCount: summaries.length, tagCount: allTags.size };
}

// Ids arrive in URLs (/api/dishes/:id), so they must not be able to point outside the data folders
function checkId(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
    const err = new Error('Invalid id');
    err.status = 400;
    throw err;
  }
  return id;
}

function dishFilePath(dishId) {
  return path.join(DISH_DIR, `${checkId(dishId)}.json`);
}

function restaurantFilePath(placeId) {
  return path.join(RESTAURANT_DIR, `${checkId(placeId)}.json`);
}

module.exports = {
  rebuildIndex,
  readDishFiles,
  listRestaurantIds,
  isDishFile,
  dishFilePath,
  restaurantFilePath,
  DISH_DIR,
  RESTAURANT_DIR
};
