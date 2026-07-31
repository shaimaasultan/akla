async function loadJSON(path) {
  try {
    if (typeof path !== "string") {
      console.error("❌ loadJSON called with NON‑STRING:", path);
      throw new Error(`Invalid path: expected string, got ${typeof path}`);
    }

    // Prevent accidental [object Object] in URL
    const safePath = path.trim();
    //console.log("❌ loadJSON called with INVALID path:", safePath);

    // Cache‑buster (safe integer, no date formatting issues)
    const url = `${safePath}?v=${Date.now()}`;

    //console.log("Loading:", url);

    const res = await fetch(url, { cache: "no-store" });

    if (!res.ok) {
      throw new Error(`Failed to load ${safePath}: ${res.status} ${res.statusText}`);
    }

    const data = await res.json();

    //console.log(`Successfully loaded: ${safePath}`);
    return data;

  } catch (error) {
    console.error(`Error loading ${path}:`, error);
    throw error;
  }
}


// Load global dish index
async function loadDishIndex() {
  return loadJSON(`${ROOT}/dishes/global-dishes.json`);
}

// Load a single dish file
async function loadDish(dishId) {

  return loadJSON(`${ROOT}/dishes/${dishId}.json`);
}

// Load restaurant details
async function loadRestaurant(placeId) {
  return loadJSON(`${ROOT}/restaurants/${placeId}.json`);
}

// Alias for backwards compatibility
async function loadPlace(placeId) {
  return loadRestaurant(placeId);
}
