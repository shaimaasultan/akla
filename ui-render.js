// ui-render.js - Rendering engine for AKLA Global Menu Viewer
// Completely redesigned for new top-bar filter layout
// + Layout enhancements: thumbnails, grid/list toggle, sorting, pagination,
//   skeleton loading, image gallery, nutrition bars, star ratings, avatars,
//   dark mode, favorites, and hash-routed navigation (Dishes / Restaurants / Search
//   / dish page / restaurant page - see route() at the end of this file).

// Material Symbols icon names (see .msi in css/ui-modern.css). Using a single
// icon font instead of color emoji so buttons/badges actually respond to the
// theme's currentColor (hover/active states) instead of showing a fixed glyph.
const TAG_ICONS = {
  spicy: "local_fire_department",
  healthy: "nutrition",
  vegan: "eco",
  sweet: "cake",
  breakfast: "egg_alt",
  lunch: "lunch_dining",
  dinner: "dinner_dining",
  snacks: "cookie",
  drinks: "local_bar",
  soup: "ramen_dining",
  halal: "mosque",
  "high-protein": "fitness_center",
  fried: "fastfood",
  vegetarian: "grass",
  mediterranean: "tapas",
  asian: "rice_bowl",
  indian: "soup_kitchen",
  italian: "local_pizza"
};
const TAG_ICON_FALLBACK = "label";

// Wraps a Material Symbols icon name in the markup used to render it.
function msi(name, extraClass) {
  return `<span class="msi${extraClass ? ' ' + extraClass : ''}" aria-hidden="true">${name}</span>`;
}

const PAGE_SIZE = 12;

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// A URL that is safe to put in an href/src (already HTML-escaped): http(s) or relative only, so a data
// file can't smuggle in javascript: / data: links. Returns '' for anything else.
function safeUrl(url) {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw, location.href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  } catch (e) { return ''; }
  return escapeHtml(raw);
}

let currentSelectedDishId = null;
let allDishes = [];
let allFilters = {
  selectedTags: new Set(),
  selectedAllergens: new Set(),
  selectedNutrition: new Set(),
  selectedStyles: new Set(),
  maxPrice: 100,
  maxCalories: 2000,
  search: "",
  restaurantSearch: "",          // dishes: served at a restaurant whose name contains this
  restaurantNameSearch: "",      // Restaurants page: restaurant name contains this
  excludeIngredients: "",
  favoritesOnly: false
};

let viewMode = "grid";       // 'list' | 'grid' (grid suits the full-width pages)
let sortBy = "name";         // dishes: 'name' | 'price' | 'calories' | 'rating'
let restaurantSortBy = "name"; // restaurants: 'name' | 'rating' | 'dishes'
let favorites = new Set();   // dish_ids
let currentPage = 1;
let galleryIndex = 0;        // current image index in details gallery

// Appearance: accent-color picker (6 presets, matches the Akla design)
const ACCENT_PRESETS = [
  { label: 'Saffron', color: '#E8643C' },
  { label: 'Basil',   color: '#2E7D52' },
  { label: 'Chili',   color: '#C8102E' },
  { label: 'Ocean',   color: '#1E5BC6' },
  { label: 'Plum',    color: '#7B4BE0' },
  { label: 'Slate',   color: '#566273' }
];
let currentAccent = ACCENT_PRESETS[0].color;

// ============================================================
// Persistence helpers (localStorage)
// ============================================================
function loadPersistedState() {
  try {
    const favRaw = localStorage.getItem("akla_favorites");
    if (favRaw) favorites = new Set(JSON.parse(favRaw));
  } catch (e) { /* ignore */ }

  try {
    const vm = localStorage.getItem("akla_viewMode");
    if (vm === "grid" || vm === "list") viewMode = vm;
  } catch (e) { /* ignore */ }

  try {
    const theme = localStorage.getItem("akla_theme");
    if (theme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    }
  } catch (e) { /* ignore */ }

  try {
    const acc = localStorage.getItem("akla_accent");
    if (acc) applyAccent(acc);
  } catch (e) { /* ignore */ }

  tuneAccent(currentAccent);   // covers the default accent (nothing stored) too
}

// ============================================================
// Appearance popover: accent-color picker
// ============================================================
function applyAccent(color) {
  currentAccent = color;
  document.documentElement.style.setProperty('--accent', color);
  tuneAccent(color);
}

function setAccent(color) {
  applyAccent(color);
  try { localStorage.setItem("akla_accent", color); } catch (e) { /* ignore */ }
  renderAccentSwatches();
}

function renderAccentSwatches() {
  const grid = document.getElementById('accentSwatchGrid');
  if (!grid) return;
  grid.innerHTML = ACCENT_PRESETS.map(p => `
    <button type="button" class="accent-swatch${p.color === currentAccent ? ' active' : ''}"
      style="background:${p.color};" data-color="${p.color}"
      aria-label="${p.label}" title="${p.label}" aria-pressed="${p.color === currentAccent}"></button>
  `).join('');
  grid.querySelectorAll('.accent-swatch').forEach(btn => {
    btn.onclick = (e) => { e.stopPropagation(); setAccent(btn.dataset.color); };
  });
}

function syncModeSegmented() {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const lightBtn = document.getElementById('modeLightBtn');
  const darkBtn = document.getElementById('modeDarkBtn');
  if (lightBtn) lightBtn.classList.toggle('active', !isDark);
  if (darkBtn) darkBtn.classList.toggle('active', isDark);
}

function setDarkMode(isDark) {
  const currentlyDark = document.documentElement.getAttribute("data-theme") === "dark";
  if (isDark === currentlyDark) return;
  toggleDarkMode();
}

function persistFavorites() {
  try { localStorage.setItem("akla_favorites", JSON.stringify(Array.from(favorites))); } catch (e) {}
}

function persistViewMode() {
  try { localStorage.setItem("akla_viewMode", viewMode); } catch (e) {}
}

function toggleDarkMode() {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  if (isDark) {
    document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem("akla_theme", "light"); } catch (e) {}
  } else {
    document.documentElement.setAttribute("data-theme", "dark");
    try { localStorage.setItem("akla_theme", "dark"); } catch (e) {}
  }
  updateDarkModeButton();
}

function updateDarkModeButton() {
  const btn = document.getElementById("darkModeBtn");
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  if (btn) btn.innerHTML = isDark ? `${msi('light_mode')}<span class="hdr-label"> Light</span>` : `${msi('dark_mode')}<span class="hdr-label"> Dark</span>`;
  syncModeSegmented();
  tuneAccent(currentAccent);   // surfaces changed, so re-derive the readable accent shades
}

function toggleFavorite(dishId, btnEl) {
  if (favorites.has(dishId)) {
    favorites.delete(dishId);
  } else {
    favorites.add(dishId);
  }
  persistFavorites();
  if (btnEl) {
    btnEl.classList.toggle("active", favorites.has(dishId));
    btnEl.innerHTML = msi('favorite');
  }
  updateFavoritesToggleCount();
  // Re-render details favorite button if currently selected
  if (dishId === currentSelectedDishId) {
    const detailFavBtn = document.getElementById("detailFavBtn");
    if (detailFavBtn) {
      detailFavBtn.classList.toggle("active", favorites.has(dishId));
      detailFavBtn.innerHTML = `${msi('favorite')} ${favorites.has(dishId) ? 'Saved' : 'Save'}`;
    }
  }
  if (allFilters.favoritesOnly) renderDishList();
}

function updateFavoritesToggleCount() {
  const btn = document.getElementById("favoritesOnlyBtn");
  if (!btn) return;
  // The label and "(n)" show on wide screens; phones show just the heart with an n badge
  btn.innerHTML = `${msi('favorite')}<span class="hdr-label"> Favorites </span><span class="hdr-count${favorites.size ? '' : ' is-zero'}">${favorites.size}</span>`;
}

function toggleViewMode(mode) {
  viewMode = mode;
  persistViewMode();
  const listBtn = document.getElementById("viewListBtn");
  const gridBtn = document.getElementById("viewGridBtn");
  if (listBtn) listBtn.classList.toggle("active", mode === "list");
  if (gridBtn) gridBtn.classList.toggle("active", mode === "grid");
  currentPage = 1;
  // The toggle is shared by every list page, so redraw whichever one is showing
  if (currentRoute.view === 'restaurants') renderRestaurantsPage();
  else if (currentRoute.view === 'recipes') renderRecipesPage();
  else if (currentRoute.view === 'drinks') renderDrinksPage();
  else if (currentRoute.view === 'flyers') renderFlyersPage();
  else renderDishList();
}

function setSortBy(value) {
  sortBy = value;
  currentPage = 1;
  renderDishList();
}

function setRestaurantSortBy(value) {
  restaurantSortBy = value;
  renderRestaurantsPage();
}

function toggleFavoritesOnly() {
  allFilters.favoritesOnly = !allFilters.favoritesOnly;
  const btn = document.getElementById("favoritesOnlyBtn");
  if (btn) btn.classList.toggle("active", allFilters.favoritesOnly);
  currentPage = 1;
  renderDishList();
  updateActiveFilterChips();
}

// ============================================================
// Skeleton loading helpers
// ============================================================
function renderDishListSkeleton(count = 6) {
  const container = document.getElementById('dishesList');
  if (!container) return;
  container.classList.remove('dishes-grid');
  let html = '';
  for (let i = 0; i < count; i++) {
    html += `
      <div class="skeleton-item">
        <div class="skeleton-thumb"></div>
        <div class="skeleton-lines">
          <div class="skeleton-line skeleton-line-title"></div>
          <div class="skeleton-line skeleton-line-sub"></div>
        </div>
      </div>
    `;
  }
  container.innerHTML = html;
}

function renderDetailsSkeleton() {
  const container = document.getElementById('detailsContent');
  if (!container) return;
  container.innerHTML = `
    <div class="skeleton-detail">
      <div class="skeleton-line skeleton-line-title" style="width:60%;height:24px;"></div>
      <div class="skeleton-image"></div>
      <div class="skeleton-line" style="width:100%;"></div>
      <div class="skeleton-line" style="width:90%;"></div>
      <div class="skeleton-line" style="width:75%;"></div>
    </div>
  `;
}

// Initialize the app
async function initializeApp() {
  try {
    console.log('Starting app initialization...');
    loadPersistedState();
    renderDishListSkeleton();

    const index = await loadDishIndex();
    allDishes = [];

    for (const d of index.dishes) {
      const full = await loadDish(d.dish_id);
      full.restaurants_count = d.restaurants_count ?? 0;
      full.min_price = d.min_price ?? full.min_price;
      // Normalize calories: some files store calories as object {value: N, confidence: 0-1}
      if (full.calories && typeof full.calories === 'object' && full.calories.value != null) {
        const num = Number(full.calories.value);
        full.calories_confidence = full.calories.confidence ?? null;
        full.calories = isNaN(num) ? null : num;
      } else if (full.calories != null) {
        const num = Number(full.calories);
        full.calories = isNaN(num) ? null : num;
      } else {
        full.calories = null;
      }
      // Best available rating across its restaurants (for sorting)
      const ratings = (full.restaurants || []).map(r => r.restaurant_rating).filter(r => typeof r === 'number');
      full.best_rating = ratings.length ? Math.max(...ratings) : null;
      allDishes.push(full);
    }

    updateDarkModeButton();
    renderAccentSwatches();
    updateFavoritesToggleCount();
    const listBtn = document.getElementById("viewListBtn");
    const gridBtn = document.getElementById("viewGridBtn");
    if (listBtn) listBtn.classList.toggle("active", viewMode === "list");
    if (gridBtn) gridBtn.classList.toggle("active", viewMode === "grid");

    await votes.ready;   // the vote buttons and the Most voted sort need the totals
    await clearAllFilters();
    return true;
  } catch (error) {
    console.error("Failed to initialize app:", error);
    return false;
  }
}

// Initialize filter menu checkboxes
async function initializeFilterMenus() {
  try {
    const index = await loadDishIndex();

    // Define which tags belong to styles vs nutrition
    const STYLE_KEYWORDS = ['spicy', 'sweet', 'fried', 'healthy', 'grilled', 'steamed', 'baked',
                            'asian', 'italian', 'mediterranean', 'halal', 'indian', 'mexican',
                            'thai', 'japanese', 'vietnamese', 'american', 'middle-eastern'];
    const NUTRITION_KEYWORDS = ['vegan', 'vegetarian', 'high-protein', 'breakfast', 'lunch',
                                'dinner', 'snacks', 'soup', 'drinks'];

    // Collect all unique values
    const allTags = new Set();
    const allAllergens = new Set();
    const allNutrition = new Set();
    const allStyles = new Set();

    for (const dish of allDishes) {
      (dish.tags || []).forEach(t => {
        if (t) {
          allTags.add(t);
          // Categorize tags into styles and nutrition
          const lowerT = t.toLowerCase();
          if (STYLE_KEYWORDS.includes(lowerT)) {
            allStyles.add(t);
          }
          if (NUTRITION_KEYWORDS.includes(lowerT)) {
            allNutrition.add(t);
          }
        }
      });
      (dish.allergens || []).forEach(a => {
        const allergen = typeof a === 'string' ? a : (a.name || a.type || a.allergen || '');
        if (allergen) allAllergens.add(allergen);
      });
    }

    // Populate Tags menu
    populateFilterMenu('tags', Array.from(allTags).sort());

    // Populate Allergens menu
    populateFilterMenu('allergens', Array.from(allAllergens).sort());

    // Populate Nutrition menu (dynamic from dishes)
    populateFilterMenu('nutrition', Array.from(allNutrition).sort());

    // Populate Styles menu (dynamic from dishes)
    populateFilterMenu('styles', Array.from(allStyles).sort());
  } catch (error) {
    console.error('Error initializing filter menus:', error);
  }
}

function populateFilterMenu(type, items) {
  const menu = document.getElementById(`${type}-menu`);
  if (!menu) {
    console.warn(`Menu ${type}-menu not found in DOM`);
    return;
  }

  menu.innerHTML = '';

  items.forEach(item => {
    if (!item) return;

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip-picker-item';
    chip.dataset.filterType = type;
    chip.dataset.value = item;

    const iconName = TAG_ICONS[item.toLowerCase()] || TAG_ICON_FALLBACK;
    chip.innerHTML = `${msi(iconName)} ${escapeHtml(item)}`;
    chip.setAttribute('aria-pressed', 'false');

    chip.addEventListener('click', () => {
      const nowSelected = !chip.classList.contains('selected');
      chip.classList.toggle('selected', nowSelected);
      chip.setAttribute('aria-pressed', String(nowSelected));
      updateFilterSelection(type, item, nowSelected);
      renderDishList();
    });

    menu.appendChild(chip);
  });
}

function updateFilterSelection(type, item, checked) {
  const key = `selected${type.charAt(0).toUpperCase() + type.slice(1)}`;
  if (checked) {
    allFilters[key].add(item);
  } else {
    allFilters[key].delete(item);
  }
  updateFilterCounts();
  updateActiveFilterChips();
}

function updateFilterCounts() {
  const tagsCountEl = document.getElementById('tagsCount');
  const allergensCountEl = document.getElementById('allergensCount');
  const nutritionCountEl = document.getElementById('nutritionCount');
  const stylesCountEl = document.getElementById('stylesCount');

  if (tagsCountEl) tagsCountEl.textContent = allFilters.selectedTags.size > 0 ? allFilters.selectedTags.size : '';
  if (allergensCountEl) allergensCountEl.textContent = allFilters.selectedAllergens.size > 0 ? allFilters.selectedAllergens.size : '';
  if (nutritionCountEl) nutritionCountEl.textContent = allFilters.selectedNutrition.size > 0 ? allFilters.selectedNutrition.size : '';
  if (stylesCountEl) stylesCountEl.textContent = allFilters.selectedStyles.size > 0 ? allFilters.selectedStyles.size : '';
}

// ============================================================
// Diabetes-friendly mode: one site-wide toggle. While it is on, dishes, recipes and drinks are limited to
// those with at most maxCarbs g carbs and maxSugar g sugar (per dish / per serving); both limits can be
// edited. It is a standing setting kept in this browser, so Clear Filters leaves it alone (its chip or the
// toggle turns it off). Not medical advice: the values are estimates.
// ============================================================
const DIABETES_KEY = 'akla_diabetes';
const DIABETES_DEFAULTS = { on: false, maxCarbs: 45, maxSugar: 10 };
const clampLimit = (value, fallback, max) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
};
let diabetes = { ...DIABETES_DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(DIABETES_KEY));
  if (saved && typeof saved === 'object') diabetes = { ...DIABETES_DEFAULTS, ...saved };
} catch (e) { /* no saved setting */ }
diabetes.on = diabetes.on === true;
diabetes.maxCarbs = clampLimit(diabetes.maxCarbs, DIABETES_DEFAULTS.maxCarbs, 500);
diabetes.maxSugar = clampLimit(diabetes.maxSugar, DIABETES_DEFAULTS.maxSugar, 300);

// { maxCarbs, maxSugar } while the mode is on, otherwise null
function diabetesFilter() {
  return diabetes.on ? { maxCarbs: diabetes.maxCarbs, maxSugar: diabetes.maxSugar } : null;
}

function diabetesChipText() {
  return `Diabetes: carbs \u2264${diabetes.maxCarbs} g, sugar \u2264${diabetes.maxSugar} g`;
}

// A dish without carbs/sugar figures cannot be checked, so it does not pass
function dishMeetsDiabetes(dish) {
  const n = dish && dish.nutritions;
  if (!n || typeof n.carbs_g !== 'number' || typeof n.sugar_g !== 'number') return false;
  return n.carbs_g <= diabetes.maxCarbs && n.sugar_g <= diabetes.maxSugar;
}

function syncDiabetesBar() {
  const panel = document.getElementById('diabetesPanel');
  if (!panel) return;
  const toggle = document.getElementById('diabetesToggle');
  toggle.setAttribute('aria-checked', String(diabetes.on));
  toggle.classList.toggle('is-on', diabetes.on);
  panel.hidden = !diabetes.on;
  for (const [id, key] of [['diabetesCarbs', 'maxCarbs'], ['diabetesSugar', 'maxSugar']]) {
    const input = document.getElementById(id);
    if (input && document.activeElement !== input) input.value = diabetes[key];   // never rewrite a box being typed in
  }
}

// Switch it on/off or change a limit: save it and redraw whichever list is showing
function setDiabetes(patch) {
  if ('on' in patch) diabetes.on = patch.on === true;
  if ('maxCarbs' in patch) diabetes.maxCarbs = clampLimit(patch.maxCarbs, diabetes.maxCarbs, 500);
  if ('maxSugar' in patch) diabetes.maxSugar = clampLimit(patch.maxSugar, diabetes.maxSugar, 300);
  try { localStorage.setItem(DIABETES_KEY, JSON.stringify(diabetes)); } catch (e) { /* not saved */ }
  syncDiabetesBar();
  // ui-fitness.js: keeps the shared bar's accent tint in step with both toggles (loads after this
  // file, but setDiabetes only ever runs from a click, well after every script has loaded)
  if (typeof syncHealthBarShell === 'function') syncHealthBarShell();
  currentPage = 1;
  const view = currentRoute.view;
  if (view === 'dishes' || view === 'search') { renderDishList(); updateActiveFilterChips(); }
  else if (view === 'recipes') renderRecipesPage();
  else if (view === 'drinks') renderDrinksPage();
  else if (view === 'flyers') renderFlyersPage();
  if (typeof updateRecipeHeaderCounts === 'function') updateRecipeHeaderCounts();
}

// The bar (Diabetes-friendly + Fitness-friendly, one toggle row) is one element moved into the list
// page that is showing (Dishes, Search & Filter, Recipes, Drinks)
function placeHealthBar(view) {
  const bar = document.getElementById('healthBar');
  if (!bar) return;
  const slot = document.getElementById('healthSlot-' + view);
  bar.hidden = !slot;
  if (slot && bar.parentElement !== slot) slot.appendChild(bar);
}

function wireDiabetesBar() {
  const toggle = document.getElementById('diabetesToggle');
  if (!toggle) return;
  toggle.addEventListener('click', () => setDiabetes({ on: !diabetes.on }));
  for (const [id, key] of [['diabetesCarbs', 'maxCarbs'], ['diabetesSugar', 'maxSugar']]) {
    const input = document.getElementById(id);
    if (!input) continue;
    input.addEventListener('input', () => { if (input.value !== '') setDiabetes({ [key]: input.value }); });
    input.addEventListener('blur', () => { input.value = diabetes[key]; });                        // empty / invalid: show the value in use
  }
  syncDiabetesBar();
}

// Any dish filter (chips, sliders, search boxes, favorites) currently narrowing the lists?
function hasActiveDishFilters() {
  return allFilters.favoritesOnly ||
    allFilters.maxPrice < 100 || allFilters.maxCalories < 2000 ||
    allFilters.selectedTags.size > 0 || allFilters.selectedAllergens.size > 0 ||
    allFilters.selectedNutrition.size > 0 || allFilters.selectedStyles.size > 0 ||
    !!(allFilters.search || allFilters.restaurantSearch || allFilters.excludeIngredients);
}

// The three "Clear Filters" buttons look muted and can't be clicked when there is nothing to
// clear, and turn accent-coloured (has-filters) when there is.
function updateClearButtons() {
  const states = {
    refreshBtn: hasActiveDishFilters(),
    searchClearBtn: hasActiveDishFilters(),
    restaurantClearBtn: !!allFilters.restaurantNameSearch
  };
  Object.entries(states).forEach(([id, active]) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.disabled = !active;
    btn.classList.toggle('has-filters', active);
  });
}

function updateActiveFilterChips() {
  updateClearButtons();
  const container = document.getElementById('activeFilters');
  if (!container) return;

  container.innerHTML = '';

  let hasFilters = false;

  // The Restaurants page has its own single filter; the dish filters don't apply there
  if (currentRoute.view === 'restaurants') {
    if (allFilters.restaurantNameSearch) {
      container.appendChild(createFilterChip(`${msi('storefront')} "${escapeHtml(allFilters.restaurantNameSearch)}"`, () => {
        allFilters.restaurantNameSearch = '';
        const box = document.getElementById('restaurantNameSearchBox');
        if (box) box.value = '';
        renderRestaurantsPage();
        updateActiveFilterChips();
      }));
    } else {
      container.innerHTML = '<span class="no-filters-text">No filters applied</span>';
    }
    return;
  }

  // Favorites-only chip
  if (allFilters.favoritesOnly) {
    hasFilters = true;
    const chip = createFilterChip(`${msi('favorite')} Favorites only`, () => {
      allFilters.favoritesOnly = false;
      const btn = document.getElementById('favoritesOnlyBtn');
      if (btn) btn.classList.remove('active');
      renderDishList();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  }

  // Add price filter chip if not at max
  if (allFilters.maxPrice < 100) {
    hasFilters = true;
    const chip = createFilterChip(`${msi('payments')} Max $${allFilters.maxPrice}`, () => {
      const slider = document.getElementById('priceSlider');
      const priceValue = document.getElementById('priceValue');
      if (slider) slider.value = 100;
      if (priceValue) priceValue.textContent = '$100';
      allFilters.maxPrice = 100;
      renderDishList();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  }

  // Add calories chip if not at max
  if (allFilters.maxCalories < 2000) {
    hasFilters = true;
    const chip = createFilterChip(`${msi('local_fire_department')} Max Cals ${allFilters.maxCalories} kcal`, () => {
      const slider = document.getElementById('calorieSlider');
      const calValue = document.getElementById('calorieValue');
      if (slider) slider.value = 2000;
      if (calValue) calValue.textContent = '2000 kcal';
      allFilters.maxCalories = 2000;
      renderDishList();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  }

  // Add tag chips
  allFilters.selectedTags.forEach(tag => {
    hasFilters = true;
    const chip = createFilterChip(`${msi(TAG_ICONS[tag.toLowerCase()] || TAG_ICON_FALLBACK)} ${escapeHtml(tag)}`, () => {
      allFilters.selectedTags.delete(tag);
      const item = document.querySelector(`#tags-menu .chip-picker-item[data-value="${CSS.escape(tag)}"]`);
      if (item) { item.classList.remove('selected'); item.setAttribute('aria-pressed', 'false'); }
      renderDishList();
      updateFilterCounts();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  });

  // Add allergen chips
  allFilters.selectedAllergens.forEach(allergen => {
    hasFilters = true;
    const chip = createFilterChip(`${msi('warning')} ${allergen}`, () => {
      allFilters.selectedAllergens.delete(allergen);
      const item = document.querySelector(`#allergens-menu .chip-picker-item[data-value="${allergen}"]`);
      if (item) { item.classList.remove('selected'); item.setAttribute('aria-pressed', 'false'); }
      renderDishList();
      updateFilterCounts();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  });

  // Add nutrition chips
  allFilters.selectedNutrition.forEach(nutrition => {
    hasFilters = true;
    const chip = createFilterChip(`${msi('nutrition')} ${nutrition}`, () => {
      allFilters.selectedNutrition.delete(nutrition);
      const item = document.querySelector(`#nutrition-menu .chip-picker-item[data-value="${nutrition}"]`);
      if (item) { item.classList.remove('selected'); item.setAttribute('aria-pressed', 'false'); }
      renderDishList();
      updateFilterCounts();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  });

  // Add styles chips
  allFilters.selectedStyles.forEach(style => {
    hasFilters = true;
    const chip = createFilterChip(`${msi('palette')} ${style}`, () => {
      allFilters.selectedStyles.delete(style);
      const item = document.querySelector(`#styles-menu .chip-picker-item[data-value="${style}"]`);
      if (item) { item.classList.remove('selected'); item.setAttribute('aria-pressed', 'false'); }
      renderDishList();
      updateFilterCounts();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  });

  // Add search chip
  if (allFilters.search) {
    hasFilters = true;
    const chip = createFilterChip(`${msi('search')} "${escapeHtml(allFilters.search)}"`, () => {
      allFilters.search = '';
      const searchBox = document.getElementById('searchBox');
      if (searchBox) searchBox.value = '';
      renderDishList();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  }

  // Add restaurant search chip
  if (allFilters.restaurantSearch) {
    hasFilters = true;
    const chip = createFilterChip(`${msi('storefront')} "${escapeHtml(allFilters.restaurantSearch)}"`, () => {
      allFilters.restaurantSearch = '';
      const restaurantSearchBox = document.getElementById('restaurantSearchBox');
      if (restaurantSearchBox) restaurantSearchBox.value = '';
      renderDishList();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  }

  // Add excluded ingredients chip
  if (allFilters.excludeIngredients) {
    hasFilters = true;
    const chip = createFilterChip(`${msi('block')} Exclude: ${escapeHtml(allFilters.excludeIngredients)}`, () => {
      allFilters.excludeIngredients = '';
      const box = document.getElementById('excludeIngredientsBox');
      if (box) box.value = '';
      renderDishList();
      updateActiveFilterChips();
    });
    container.appendChild(chip);
  }

  // Diabetes-friendly mode: its chip switches the mode off (Clear Filters leaves it alone)
  if (diabetes.on) {
    hasFilters = true;
    container.appendChild(createFilterChip(`${msi('glucose')} ${diabetesChipText()}`, () => setDiabetes({ on: false })));
  }

  // Fitness-friendly mode: same as above, once a target has been calculated
  if (fitnessFilter()) {
    hasFilters = true;
    container.appendChild(createFilterChip(`${msi('fitness_center')} ${fitnessChipText()}`, () => setFitness({ on: false })));
  }

  if (!hasFilters) {
    container.innerHTML = '<span class="no-filters-text">No filters applied</span>';
  }
}

function createFilterChip(text, onClose) {
  const chip = document.createElement('div');
  chip.className = 'filter-chip';
  chip.innerHTML = `${text} <span class="filter-chip-close">×</span>`;
  chip.querySelector('.filter-chip-close').addEventListener('click', onClose);
  return chip;
}

// Generate a deterministic background color + initials for a restaurant name
function initialsAvatar(name) {
  const safe = (name || '?').trim();
  const initials = safe.split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?';
  let hash = 0;
  for (let i = 0; i < safe.length; i++) hash = (hash * 31 + safe.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  // L 0.5 keeps the white initials at >= 4.5:1 for every hue (0.6 was 3.6-4.2:1)
  return `<div class="restaurant-avatar" style="background: oklch(0.5 0.12 ${hue});">${initials}</div>`;
}

// Render a star-rating string (full/half/empty) for a numeric rating out of 5
function renderStars(rating) {
  if (rating == null || isNaN(rating)) return '<span class="star-rating star-rating-empty">No rating</span>';
  const full = Math.floor(rating);
  const half = (rating - full) >= 0.5;
  let stars = '';
  for (let i = 0; i < 5; i++) {
    if (i < full) stars += '★';
    else if (i === full && half) stars += '⯨';
    else stars += '☆';
  }
  return `<span class="star-rating" title="${rating.toFixed(1)} / 5">${stars} <span class="star-rating-value">${rating.toFixed(1)}</span></span>`;
}

// Small badge shown on a dish card or its own page when Diabetes-friendly and/or Fitness-friendly
// are on and this dish meets whichever of them is currently active. Shown wherever a dish card
// appears, including places the site doesn't already filter by these modes (a restaurant's own
// menu, a dish reached from Favorites or a direct link) — that's the point of it. No badge at all
// when neither mode is on, and none when the dish fails one of them: this affirms, it doesn't warn.
function dishHealthBadge(dish) {
  const dOn = diabetes.on, fOn = !!fitnessFilter();
  if (!dOn && !fOn) return '';
  if (dOn && !dishMeetsDiabetes(dish)) return '';
  if (fOn && !dishMeetsFitness(dish)) return '';
  const parts = [];
  if (dOn) parts.push(`carbs ≤${diabetes.maxCarbs} g, sugar ≤${diabetes.maxSugar} g`);
  if (fOn) parts.push(`≤${fitness.perMeal} kcal/meal`);
  return `<span class="limits-badge" title="Meets: ${escapeHtml(parts.join(' and '))}">${msi('check_circle')} Within your limits</span>`;
}

// Sort the given dish array in-place-safe (returns new array) according to sortBy
function sortDishes(dishes) {
  const arr = dishes.slice();
  switch (sortBy) {
    case 'price':
      arr.sort((a, b) => (a.min_price ?? Infinity) - (b.min_price ?? Infinity));
      break;
    case 'calories':
      arr.sort((a, b) => (a.calories ?? Infinity) - (b.calories ?? Infinity));
      break;
    case 'rating':
      arr.sort((a, b) => (b.best_rating ?? -1) - (a.best_rating ?? -1));
      break;
    case 'votes':
      arr.sort((a, b) => votes.count(b.dish_id) - votes.count(a.dish_id) || a.name.localeCompare(b.name));
      break;
    case 'name':
    default:
      arr.sort((a, b) => a.name.localeCompare(b.name));
      break;
  }
  return arr;
}

// Builds one dish card (used by the Dishes list, the Search results and a
// restaurant's menu). opts.price overrides the shown price (e.g. this
// restaurant's price); opts.hideRestaurantLink drops the "at <restaurant>" link.
function buildDishCard(dish, opts = {}) {
  const item = document.createElement('div');
  item.className = 'dish-item';
  item.setAttribute('role', 'listitem');
  item.tabIndex = 0;

  const tags = (dish.tags || [])
    .slice(0, 2)
    .map(t => msi(TAG_ICONS[t.toLowerCase()] || TAG_ICON_FALLBACK))
    .join('');

  const thumbUrl = (dish.images && dish.images.length > 0) ? dish.images[0].url : null;
  // Fallback icon is drawn via CSS ::before (see .dish-thumb-fallback) so the
  // inline onerror handler doesn't need to embed HTML inside an attribute string.
  const thumbHtml = thumbUrl
    ? `<img class="dish-thumb" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(dish.name)}" loading="lazy" decoding="async" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'dish-thumb dish-thumb-fallback'}))">`
    : `<div class="dish-thumb dish-thumb-fallback"></div>`;

  const isFav = favorites.has(dish.dish_id);
  const price = opts.price != null ? opts.price : dish.min_price;

  // Small link straight to the (cheapest) restaurant serving this dish
  const serving = (dish.restaurants || []).filter(r => r.place_id);
  let restaurantHtml = '';
  if (serving.length > 0 && !opts.hideRestaurantLink) {
    const cheapest = serving.slice().sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))[0];
    const more = serving.length - 1;
    restaurantHtml = `
        <div class="dish-restaurant">
          <a class="dish-restaurant-link" href="#/restaurant/${encodeURIComponent(cheapest.place_id)}" title="Go to ${escapeHtml(cheapest.restaurant_name)}">${msi('storefront')} ${escapeHtml(cheapest.restaurant_name)}</a>${more > 0 ? ` <span class="dish-restaurant-more">+${more} more</span>` : ''}
        </div>`;
  }

  // The link already conveys the restaurant count, so the meta line is just calories then
  const metaText = restaurantHtml
    ? (dish.calories != null ? `${dish.calories} kcal` : '')
    : `${dish.restaurants_count} restaurant${dish.restaurants_count !== 1 ? 's' : ''}${dish.calories != null ? ` · ${dish.calories} kcal` : ''}`;

  item.innerHTML = `
    ${thumbHtml}
    <div class="dish-item-body">
      <div class="dish-name">${tags} ${escapeHtml(dish.name)}</div>
      <div class="dish-price">$${price ? Number(price).toFixed(2) : 'N/A'} CAD</div>${restaurantHtml}
      ${metaText ? `<div class="dish-tags">${metaText}</div>` : ''}
      ${dishHealthBadge(dish) ? `<div class="dish-badges">${dishHealthBadge(dish)}</div>` : ''}
      ${votes.buttonHtml(dish.dish_id) ? `<div class="dish-vote-row">${votes.buttonHtml(dish.dish_id)}</div>` : ''}
    </div>
    <button class="favorite-btn ${isFav ? 'active' : ''}" type="button" aria-label="Toggle favorite" title="Save to favorites">${msi('favorite')}</button>
  `;

  const open = () => navigate('dish/' + encodeURIComponent(dish.dish_id));
  item.addEventListener('click', (e) => {
    if (e.target.closest('.favorite-btn, .vote-btn, .dish-restaurant-link')) return;
    open();
  });
  item.addEventListener('keydown', (e) => {
    if (e.target === item && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); }
  });

  const favBtn = item.querySelector('.favorite-btn');
  favBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFavorite(dish.dish_id, favBtn);
  });

  return item;
}

// Which list the current view renders into: the Search view has its own results area
function activeListContainerId() {
  return currentRoute.view === 'search' ? 'searchResults' : 'dishesList';
}

// Render Dish List (Dishes view, or the results area of the Search view)
async function renderDishList() {
  const inSearch = currentRoute.view === 'search';
  const container = document.getElementById(activeListContainerId());
  if (!container) {
    console.error('dish list container not found');
    return;
  }

  // Update filters from UI
  const searchBox = document.getElementById('searchBox');
  const priceSlider = document.getElementById('priceSlider');
  const restaurantSearchBox = document.getElementById('restaurantSearchBox');
  const excludeBox = document.getElementById('excludeIngredientsBox');
  const calorieSlider = document.getElementById('calorieSlider');

  allFilters.search = (searchBox?.value || '').toLowerCase();
  allFilters.maxPrice = parseFloat(priceSlider?.value || 100);
  allFilters.restaurantSearch = (restaurantSearchBox?.value || '').toLowerCase();
  allFilters.excludeIngredients = (excludeBox?.value || '').toLowerCase();
  allFilters.maxCalories = parseInt(calorieSlider?.value || allFilters.maxCalories, 10);

  // Search & Filter view: starts with every dish listed, and narrows as the user
  // types or sets filters (no empty "type to search" state).
  const searchCountEl = document.getElementById('searchResultsCount');

  // Apply all filters
  let filtered = allDishes.filter(dish => {
    // Favorites filter
    if (allFilters.favoritesOnly && !favorites.has(dish.dish_id)) {
      return false;
    }

    // Diabetes-friendly mode (standing setting, see above)
    if (diabetes.on && !dishMeetsDiabetes(dish)) return false;

    // Fitness-friendly mode (standing setting, see ui-fitness.js)
    if (fitness.on && fitness.calculated && !dishMeetsFitness(dish)) return false;

    // Search filter
    if (allFilters.search && !dish.name.toLowerCase().includes(allFilters.search)
    && !(dish.description && dish.description.toLowerCase().includes(allFilters.search))
    && !((dish.ingredients || []).some(i => i.toLowerCase().includes(allFilters.search)))
    && !((dish.tags || []).some(t => t.toLowerCase().includes(allFilters.search)))) {
      return false;
    }

    // Restaurant name filter
    if (allFilters.restaurantSearch) {
      const dishRestaurants = (dish.restaurants || []).map(r => (r.restaurant_name || '').toLowerCase());
      const hasMatchingRestaurant = dishRestaurants.some(name => name.includes(allFilters.restaurantSearch));
      if (!hasMatchingRestaurant) return false;
    }

    // Tag filter (include selected tags)
    if (allFilters.selectedTags.size > 0) {
      const dishTags = (dish.tags || []).map(t => t.toLowerCase());
      const hasSelectedTag = Array.from(allFilters.selectedTags).some(t =>
        dishTags.includes(t.toLowerCase())
      );
      if (!hasSelectedTag) return false;
    }

    // Price filter
    if (!isNaN(allFilters.maxPrice) && dish.min_price > allFilters.maxPrice) {
      return false;
    }

    // Calories filter
    if (!isNaN(allFilters.maxCalories) && dish.calories != null && dish.calories > allFilters.maxCalories) {
      return false;
    }

    // Style tag filtering (OR across selected styles)
    if (allFilters.selectedStyles.size > 0) {
      const dishTags = (dish.tags || []).map(t => t.toLowerCase());
      const hasSelectedStyle = Array.from(allFilters.selectedStyles).some(style =>
        dishTags.includes(style.toLowerCase())
      );
      if (!hasSelectedStyle) return false;
    }

    // Nutrition filter (OR across selected): its options ("vegan", "high-protein", "dinner", ...)
    // are built from the dishes' tags, so that is what they are matched against
    if (allFilters.selectedNutrition.size > 0) {
      const dishNutrition = [...(dish.tags || []), ...(Array.isArray(dish.nutrition) ? dish.nutrition : [])]
        .map(t => String(t).toLowerCase());
      const hasSelectedNutrition = Array.from(allFilters.selectedNutrition)
        .some(n => dishNutrition.includes(n.toLowerCase()));
      if (!hasSelectedNutrition) return false;
    }

    // Allergen filter (exclude selected allergens)
    if (allFilters.selectedAllergens.size > 0) {
      const dishAllergens = (dish.allergens || []).map(a => {
        if (typeof a === 'string') return a.toLowerCase();
        if (a.name) return a.name.toLowerCase();
        if (a.type) return a.type.toLowerCase();
        if (a.allergen) return a.allergen.toLowerCase();
        return '';
      });

      const hasExcludedAllergen = Array.from(allFilters.selectedAllergens).some(allergen =>
        dishAllergens.includes(allergen.toLowerCase())
      );
      if (hasExcludedAllergen) return false;
    }

    // Excluded ingredients
    if (allFilters.excludeIngredients) {
      const excluded = allFilters.excludeIngredients.split(',')
        .map(s => s.trim())
        .filter(s => s.length > 0);

      const dishIngredients = (dish.ingredients || []).map(i => i.toLowerCase());
      const hasExcludedIngredient = excluded.some(ing =>
        dishIngredients.includes(ing)
      );
      const dishAllergens = (dish.allergens || []).map(a => {
        if (typeof a === 'string') return a.toLowerCase();
        if (a.name) return a.name.toLowerCase();
        if (a.type) return a.type.toLowerCase();
        if (a.allergen) return a.allergen.toLowerCase();
        return '';
      });
      const hasExcludedAllergen = excluded.some(allergen =>
        dishAllergens.includes(allergen.toLowerCase())
      );
      if (hasExcludedAllergen || hasExcludedIngredient) return false;
    }

    return true;
  });

  filtered = sortDishes(filtered);

  // Render dishes
  container.innerHTML = '';
  container.classList.toggle('dishes-grid', viewMode === 'grid');
  if (searchCountEl) {
    searchCountEl.textContent = !inSearch ? ''
      : filtered.length === allDishes.length
        ? `${filtered.length} dish${filtered.length !== 1 ? 'es' : ''}`
        : `${filtered.length} of ${allDishes.length} dishes`;
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${msi('sentiment_dissatisfied')}</div>
        <div>${inSearch ? 'No dishes match your search and filters' : 'No dishes match your filters'}</div>
      </div>
    `;
    updateStatusCounts(0, allDishes.length, 0);
    return;
  }

  // Pagination ("load more" / infinite-scroll style)
  if (currentPage < 1) currentPage = 1;
  const visibleCount = Math.min(filtered.length, currentPage * PAGE_SIZE);
  const visible = filtered.slice(0, visibleCount);

  visible.forEach(dish => {
    const card = buildDishCard(dish);
    if (dish.dish_id === currentSelectedDishId) card.classList.add('selected');
    container.appendChild(card);
  });

  // "Load more" control for pagination / infinite scroll
  if (visibleCount < filtered.length) {
    const loadMoreWrap = document.createElement('div');
    loadMoreWrap.className = 'load-more-wrap';
    // No id here: the Dishes list and the Search results can both show one, and a
    // shared id made getElementById wire the handler to the wrong (hidden) button.
    loadMoreWrap.innerHTML = `<button class="load-more-btn" type="button">Load More (${filtered.length - visibleCount} remaining)</button>`;
    container.appendChild(loadMoreWrap);
    loadMoreWrap.querySelector('.load-more-btn').addEventListener('click', () => {
      currentPage += 1;
      renderDishList();
    });
  }

  // Update counts
  updateStatusCounts(filtered.length, allDishes.length);
}

// Opening a dish is now navigation: the router (route()) renders the dish page.
function selectDish(dishId) {
  navigate('dish/' + encodeURIComponent(dishId));
}

// A "generic" image is a representative stock photo of the dish type, not a photo of this
// specific restaurant's actual plate — shown so the note travels with the image everywhere
// it's used (dish detail gallery), not just in a doc.
function genericImageNote(img) {
  return img && img.source === 'generic'
    ? `<div class="image-generic-note">Generic photo for illustration — not an actual photo from this restaurant.</div>`
    : '';
}

// Build an image gallery / carousel for a dish's image list
function renderGallery(dish) {
  const images = (dish.images || []).filter(img => img && img.url);
  if (images.length === 0) return '';

  if (images.length === 1) {
    return `
      <div class="detail-section">
        <div class="detail-section-title">Photo</div>
        <img src="${safeUrl(images[0].url)}" alt="${escapeHtml(dish.name)}" class="small-image-box" loading="lazy" decoding="async" onerror="this.style.display='none'">
        ${genericImageNote(images[0])}
      </div>
    `;
  }

  const dots = images.map((_, i) => `<span class="gallery-dot ${i === galleryIndex ? 'active' : ''}" data-index="${i}"></span>`).join('');

  return `
    <div class="detail-section">
      <div class="detail-section-title">Photos (${galleryIndex + 1}/${images.length})</div>
      <div class="gallery-wrap">
        <button class="gallery-nav gallery-prev" type="button" aria-label="Previous photo">‹</button>
        <img src="${safeUrl(images[galleryIndex].url)}" alt="${escapeHtml(dish.name)}" class="small-image-box gallery-image" loading="lazy" decoding="async" onerror="this.style.display='none'">
        <button class="gallery-nav gallery-next" type="button" aria-label="Next photo">›</button>
      </div>
      <div class="gallery-dots">${dots}</div>
      ${genericImageNote(images[galleryIndex])}
    </div>
  `;
}

function wireGalleryControls(dish) {
  const images = (dish.images || []).filter(img => img && img.url);
  if (images.length <= 1) return;

  const container = document.getElementById('detailsContent');
  if (!container) return;

  const prevBtn = container.querySelector('.gallery-prev');
  const nextBtn = container.querySelector('.gallery-next');
  if (prevBtn) prevBtn.addEventListener('click', () => {
    galleryIndex = (galleryIndex - 1 + images.length) % images.length;
    renderDishDetails(dish.dish_id);
  });
  if (nextBtn) nextBtn.addEventListener('click', () => {
    galleryIndex = (galleryIndex + 1) % images.length;
    renderDishDetails(dish.dish_id);
  });
  container.querySelectorAll('.gallery-dot').forEach(dot => {
    dot.addEventListener('click', () => {
      galleryIndex = parseInt(dot.dataset.index, 10);
      renderDishDetails(dish.dish_id);
    });
  });
}

// Calories + nutrition, shared by the dish page and the recipe page: four cards (kcal, protein,
// carbs, fat) and a line for fiber / sugar / sodium. `nutrition` = { protein_g, carbs_g, fat_g,
// fiber_g, sugar_g, sodium_mg }. (The old bar chart scaled every bar to the biggest number, which
// was sodium in mg, so protein and fat looked like slivers.)
function nutritionBodyHtml(kcal, nutrition) {
  const n = nutrition && typeof nutrition === 'object' ? nutrition : null;
  if (kcal == null || !n) return '';
  const has = v => typeof v === 'number' && !isNaN(v);
  const card = (value, label) =>
    `<div class="nutritions-card"><span class="nutritions-value">${escapeHtml(value)}</span><span class="nutritions-label">${label}</span></div>`;
  const cards = [card(Number(kcal) || 0, 'kcal')];
  if (has(n.protein_g)) cards.push(card(n.protein_g + ' g', 'protein'));
  if (has(n.carbs_g)) cards.push(card(n.carbs_g + ' g', 'carbs'));
  if (has(n.fat_g)) cards.push(card(n.fat_g + ' g', 'fat'));
  const extras = [['Fiber', n.fiber_g, 'g'], ['Sugar', n.sugar_g, 'g'], ['Sodium', n.sodium_mg, 'mg']]
    .filter(([, v]) => has(v))
    .map(([label, v, unit]) => `<li><span>${label}</span><strong>${v} ${unit}</strong></li>`).join('');
  return `
    <div class="nutrition-grid">${cards.join('')}</div>
    ${extras ? `<ul class="nutrition-list">${extras}</ul>` : ''}`;
}

// Render Dish Details (Center Panel)
async function renderDishDetails(dishId) {
  const container = document.getElementById('detailsContent');
  if (!container) return;

  renderDetailsSkeleton();

  try {
    const dish = await loadDish(dishId);
    await votes.ready;
    if (currentSelectedDishId !== dishId) return; // user already navigated away
    document.title = `${dish.name} – Akla`;

    let html = '';

    const isFav = favorites.has(dishId);
    // calories arrives as {value, confidence} from the dish file, or as a plain number from the list
    const cal = dish.calories && typeof dish.calories === 'object'
      ? dish.calories : { value: dish.calories, confidence: dish.calories_confidence };
    const healthBadge = dishHealthBadge({ ...dish, calories: cal.value });
    html += `
      <div class="detail-section detail-header-row">
        <div class="card-header">${escapeHtml(dish.name)}</div>
        <div class="detail-actions">
          ${votes.buttonHtml(dishId, 'detail-vote-btn')}
          <button id="detailFavBtn" class="favorite-btn detail-favorite-btn ${isFav ? 'active' : ''}" type="button">${msi('favorite')} ${isFav ? 'Saved' : 'Save'}</button>
        </div>
      </div>
      ${healthBadge ? `<div class="detail-badges">${healthBadge}</div>` : ''}
    `;

    // Description
    if (dish.description) {
      html += `
        <div class="detail-section">
          <div class="detail-section-title">Description</div>
          <div class="detail-item">${escapeHtml(dish.description)}</div>
        </div>
      `;
    }

    // Image gallery
    html += renderGallery(dish);

    // Ingredients
    if (dish.ingredients && dish.ingredients.length > 0) {
      html += `
        <div class="detail-section">
          <div class="detail-section-title">Ingredients</div>
          <div class="ingredient-list">
            ${dish.ingredients.map(ing => `<span class="tag-badge">${escapeHtml(ing)}</span>`).join(' | ')}
          </div>
        </div>
      `;
    }

    // Allergens
    if (dish.allergens && dish.allergens.length > 0) {
      html += `
        <div class="detail-section">
          <div class="detail-section-title">${msi('warning')} Allergens</div>
          <div class="allergen-list">
            ${dish.allergens.map(a => {
              const name = typeof a === 'string' ? a : (a.name || a.type || a.allergen || 'Unknown');
              return `<span class="tag-badge allergen">${escapeHtml(name)}</span>`;
            }).join('')}
          </div>
        </div>
      `;
    }

    // Tags
    if (dish.tags && dish.tags.length > 0) {
      html += `
        <div class="detail-section">
          <div class="detail-section-title">Tags</div>
          <div class="tag-list">
            ${dish.tags.map(tag => `<span class="tag-badge">${msi(TAG_ICONS[tag.toLowerCase()] || TAG_ICON_FALLBACK)} ${escapeHtml(tag)}</span>`).join('')}
          </div>
        </div>
      `;
    }

    // Nutrition Info: calories + macros (a confidence below 0.9 means the numbers are estimates)
    const nutritionBody = nutritionBodyHtml(cal.value, dish.nutritions);
    if (nutritionBody) {
      const estimated = !(cal.confidence >= 0.9);
      html += `
        <div class="detail-section">
          <div class="detail-section-title">Nutrition <span class="nutrition-note">per dish${estimated ? ' \u00b7 estimated' : ''}</span></div>
          ${nutritionBody}
        </div>
      `;
    }

    container.innerHTML = html;

    // Wire up interactive bits
    wireGalleryControls(dish);
    const detailFavBtn = document.getElementById('detailFavBtn');
    if (detailFavBtn) {
      detailFavBtn.addEventListener('click', () => toggleFavorite(dishId, null));
    }
  } catch (error) {
    console.error("Error rendering dish details:", error);
    container.innerHTML = '<div class="empty-state"><div>Error loading dish details</div></div>';
  }
}

// Render Restaurants (Right Panel)
async function renderRestaurants(dishId) {
  const container = document.getElementById('restaurantsList');
  if (!container) return;

  container.innerHTML = `
    <div class="skeleton-item">
      <div class="skeleton-thumb" style="border-radius:50%;"></div>
      <div class="skeleton-lines">
        <div class="skeleton-line skeleton-line-title"></div>
        <div class="skeleton-line skeleton-line-sub"></div>
      </div>
    </div>
  `;

  try {
    const dish = await loadDish(dishId);
    if (currentSelectedDishId !== dishId) return; // user already navigated away
    const restaurants = dish.restaurants || [];

    if (restaurants.length === 0) {
      container.innerHTML = '<div class="empty-state"><div>No restaurants available</div></div>';
      return;
    }

    container.innerHTML = '';

    for (const r of restaurants) {
      try {
        const restaurant = await loadRestaurant(r.place_id);
        if (currentSelectedDishId !== dishId) return; // user already navigated away

        const card = document.createElement('div');
        card.className = 'restaurant-card';

        const rating = (typeof restaurant.rating === 'number') ? restaurant.rating : r.restaurant_rating;

        let html = `
          <div class="restaurant-card-header">
            ${initialsAvatar(restaurant.name || r.restaurant_name)}
            <div>
              <div class="restaurant-name"><a class="restaurant-name-link" href="#/restaurant/${encodeURIComponent(r.place_id)}" title="View this restaurant">${escapeHtml(restaurant.name || r.restaurant_name)}</a></div>
              ${renderStars(rating)}
            </div>
          </div>
        `;

        // Website link
        if (restaurant.website) {
          html += `
            <div class="restaurant-section">
              <div class="restaurant-section-title">Website</div>
              <a href="${safeUrl(restaurant.website)}" target="_blank" rel="noopener" class="restaurant-link">${msi('language')} Visit Website</a>
            </div>
          `;
        }

        // Phone number
        if (restaurant.phone) {
          html += `
            <div class="restaurant-section">
              <div class="restaurant-section-title">Phone</div>
              <a href="tel:${escapeHtml(restaurant.phone)}" class="restaurant-link">${msi('call')} ${escapeHtml(restaurant.phone)}</a>
            </div>
          `;
        }

        // Location/Maps
        if (restaurant.address) {
          html += `
            <div class="restaurant-section">
              <div class="restaurant-section-title">Location</div>
              <a href="https://maps.google.com/?q=${encodeURIComponent(restaurant.address)}" target="_blank" rel="noopener" class="restaurant-link">${msi('location_on')} ${escapeHtml(restaurant.address)}</a>
            </div>
          `;
        }

        // Price for this dish
        if (r.price) {
          html += `<div class="price-range">${msi('payments')} $${r.price.toFixed(2)}</div>`;
        }

        card.innerHTML = html;
        container.appendChild(card);
      } catch (err) {
        console.error(`Failed to load restaurant ${r.place_id}:`, err);
      }
    }
  } catch (error) {
    console.error("Error rendering restaurants:", error);
    container.innerHTML = '<div class="empty-state"><div>Error loading restaurants</div></div>';
  }
}

// Update status counts in header
function updateStatusCounts(shown = 0, total = 0, restaurants = 0) {
  const dishCountEl = document.getElementById('dishCount');
  const totalDishesEl = document.getElementById('totalDishes');
  const restaurantCountEl = document.getElementById('restaurantCount');

  if (dishCountEl) dishCountEl.textContent = shown;
  if (totalDishesEl) totalDishesEl.textContent = total;

  if (restaurants === 0 && shown > 0) {
    // Count unique restaurants from filtered dishes
    const uniqueRestaurants = new Set();
    allDishes.forEach(dish => {
      (dish.restaurants || []).forEach(r => {
        if (r.place_id) uniqueRestaurants.add(r.place_id);
      });
    });
    restaurants = uniqueRestaurants.size;
  }

  if (restaurantCountEl) restaurantCountEl.textContent = restaurants;
}

function applyTimeBasedAutoFilter() {
  try {
    if (allFilters.selectedTags.size > 0) return;
    const hour = new Date().getHours();
    let suggested = null;
    if (hour >= 5 && hour < 12) suggested = 'breakfast';
    else if (hour >= 12 && hour < 17) suggested = '';
    else suggested = 'dinner';
    if (!suggested) return;
    allFilters.selectedTags.add(suggested);
    const item = document.querySelector(`#tags-menu .chip-picker-item[data-value="${suggested}"]`);
    if (item) { item.classList.add('selected'); item.setAttribute('aria-pressed', 'true'); }
    updateFilterCounts();
    updateActiveFilterChips();
  } catch (e) {
    console.warn('Auto-filter failed:', e);
  }
}

async function clearAllFilters() {
  // Clear filter state
  allFilters.selectedTags.clear();
  allFilters.selectedAllergens.clear();
  allFilters.selectedNutrition.clear();
  allFilters.selectedStyles.clear();
  allFilters.maxPrice = 100;
  allFilters.maxCalories = 2000;
  allFilters.search = '';
  allFilters.restaurantSearch = '';
  allFilters.excludeIngredients = '';
  allFilters.favoritesOnly = false;
  // (the Restaurants page's own name filter is cleared from its chip / search box)
  currentSelectedDishId = null;
  currentPage = 1;

  // Reset UI controls
  document.querySelectorAll('.chip-picker-item.selected').forEach(item => {
    item.classList.remove('selected');
    item.setAttribute('aria-pressed', 'false');
  });
  const priceSlider = document.getElementById('priceSlider');
  const calorieSlider = document.getElementById('calorieSlider');
  const searchBox = document.getElementById('searchBox');
  const restaurantSearchBox = document.getElementById('restaurantSearchBox');
  const excludeBox = document.getElementById('excludeIngredientsBox');
  const favBtn = document.getElementById('favoritesOnlyBtn');
  if (priceSlider) priceSlider.value = 100;
  if (calorieSlider) calorieSlider.value = 2000;
  const priceLabel = document.getElementById('priceValue');
  const calorieLabel = document.getElementById('calorieValue');
  if (priceLabel) priceLabel.textContent = '$100';
  if (calorieLabel) calorieLabel.textContent = '2000 kcal';
  const prepareCountEl = document.getElementById('prepareCount');
  if (prepareCountEl) prepareCountEl.textContent = '';
  if (searchBox) searchBox.value = '';
  if (restaurantSearchBox) restaurantSearchBox.value = '';
  if (excludeBox) excludeBox.value = '';
  if (favBtn) favBtn.classList.remove('active');
  updateFilterCounts();
  updateActiveFilterChips();
  await renderDishList();
}

// ============================================================
// Restaurants: the Restaurants view and a single restaurant's page
// ============================================================
const restaurantInfoCache = {};

// Prefer the restaurant's own JSON; fall back to the copy embedded in a dish record
async function getRestaurantInfo(placeId) {
  if (restaurantInfoCache[placeId]) return restaurantInfoCache[placeId];
  let info = null;
  try { info = await loadRestaurant(placeId); } catch (e) { /* fall back below */ }
  if (!info) {
    for (const d of allDishes) {
      const r = (d.restaurants || []).find(x => x.place_id === placeId);
      if (r) {
        info = {
          place_id: placeId, name: r.restaurant_name, rating: r.restaurant_rating,
          address: r.restaurant_address, phone: r.restaurant_phone, website: r.restaurant_website
        };
        break;
      }
    }
  }
  if (info) restaurantInfoCache[placeId] = info;
  return info;
}

function dishesForRestaurant(placeId) {
  return allDishes.filter(d => (d.restaurants || []).some(r => r.place_id === placeId));
}

async function renderRestaurantsPage() {
  const grid = document.getElementById('restaurantsGrid');
  if (!grid) return;

  // Only restaurants that actually serve a loaded dish, with how many
  const counts = {};
  allDishes.forEach(d => (d.restaurants || []).forEach(r => {
    if (r.place_id) counts[r.place_id] = (counts[r.place_id] || 0) + 1;
  }));

  const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
  const sorters = {
    name: byName,
    rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || byName(a, b),   // unrated last
    dishes: (a, b) => (counts[b.place_id] || 0) - (counts[a.place_id] || 0) || byName(a, b)
  };
  const allInfos = (await Promise.all(Object.keys(counts).map(getRestaurantInfo)))
    .filter(Boolean)
    .sort(sorters[restaurantSortBy] || byName);
  if (currentRoute.view !== 'restaurants') return; // user already navigated away

  const nameQuery = allFilters.restaurantNameSearch;
  const infos = nameQuery
    ? allInfos.filter(r => (r.name || '').toLowerCase().includes(nameQuery))
    : allInfos;

  // Same list/grid preference as the dish lists
  grid.classList.toggle('restaurants-list', viewMode === 'list');
  const countEl = document.getElementById('restaurantResultsCount');
  if (countEl) {
    countEl.textContent = nameQuery
      ? `${infos.length} of ${allInfos.length} restaurant${allInfos.length !== 1 ? 's' : ''}`
      : `${infos.length} restaurant${infos.length !== 1 ? 's' : ''}`;
  }

  if (infos.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${msi('storefront')}</div>
        <div>${nameQuery ? 'No restaurants match your search' : 'No restaurants available'}</div>
      </div>`;
    return;
  }

  grid.innerHTML = infos.map(r => {
    const n = counts[r.place_id];
    return `
      <a class="restaurant-tile" role="listitem" href="#/restaurant/${encodeURIComponent(r.place_id)}">
        ${initialsAvatar(r.name)}
        <div class="restaurant-tile-body">
          <div class="restaurant-name">${escapeHtml(r.name)}</div>
          ${renderStars(r.rating)}
          ${r.address ? `<div class="restaurant-tile-meta">${msi('location_on')} ${escapeHtml(r.address)}</div>` : ''}
          <div class="restaurant-tile-meta">${msi('restaurant')} ${n} dish${n !== 1 ? 'es' : ''}</div>
        </div>
        ${msi('chevron_right', 'restaurant-tile-chevron')}
      </a>`;
  }).join('');
}

async function renderRestaurantPage(placeId) {
  const wrap = document.getElementById('restaurantPage');
  if (!wrap) return;

  wrap.innerHTML = `
    <div class="view-panel">
      <div class="skeleton-detail">
        <div class="skeleton-line skeleton-line-title" style="width:50%;height:24px;"></div>
        <div class="skeleton-line" style="width:80%;"></div>
        <div class="skeleton-line" style="width:60%;"></div>
      </div>
    </div>`;

  const info = await getRestaurantInfo(placeId);
  if (currentRoute.view !== 'restaurant' || currentRoute.id !== placeId) return; // navigated away

  if (!info) {
    wrap.innerHTML = `
      <div class="view-panel">
        <div class="empty-state">
          <div class="empty-state-icon">${msi('sentiment_dissatisfied')}</div>
          <div>Restaurant not found</div>
        </div>
      </div>`;
    return;
  }

  document.title = `${info.name} – Akla`;

  const dishes = dishesForRestaurant(placeId).sort((a, b) => a.name.localeCompare(b.name));
  const hours = (info.opening_hours && Array.isArray(info.opening_hours.weekday_text)) ? info.opening_hours.weekday_text : [];

  const links = [];
  if (info.website) links.push(`<a href="${safeUrl(info.website)}" target="_blank" rel="noopener" class="restaurant-link">${msi('language')} Website</a>`);
  if (info.menu_url) links.push(`<a href="${safeUrl(info.menu_url)}" target="_blank" rel="noopener" class="restaurant-link">${msi('menu_book')} Full menu</a>`);
  if (info.phone) links.push(`<a href="tel:${escapeHtml(info.phone)}" class="restaurant-link">${msi('call')} ${escapeHtml(info.phone)}</a>`);
  if (info.address) links.push(`<a href="https://maps.google.com/?q=${encodeURIComponent(info.address)}" target="_blank" rel="noopener" class="restaurant-link">${msi('location_on')} ${escapeHtml(info.address)}</a>`);

  wrap.innerHTML = `
    <div class="view-panel restaurant-hero">
      ${initialsAvatar(info.name)}
      <div class="restaurant-hero-body">
        <h2 class="restaurant-hero-name">${escapeHtml(info.name)}</h2>
        ${renderStars(info.rating)}
        <div class="restaurant-hero-links">${links.join('')}</div>
      </div>
    </div>
    ${hours.length ? `
    <div class="view-panel">
      <h3>${msi('schedule')} Opening hours</h3>
      <ul class="hours-list">${hours.map(h => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
    </div>` : ''}
    <div class="view-panel">
      <h3>${msi('restaurant')} Menu · ${dishes.length} dish${dishes.length !== 1 ? 'es' : ''}</h3>
      <div id="restaurantDishes" role="list"></div>
    </div>`;

  const list = wrap.querySelector('#restaurantDishes');
  list.classList.toggle('dishes-grid', viewMode === 'grid');
  dishes.forEach(d => {
    const rec = (d.restaurants || []).find(r => r.place_id === placeId);
    list.appendChild(buildDishCard(d, { price: rec ? rec.price : null, hideRestaurantLink: true }));
  });
}

// ============================================================
// Navigation: one full-width view at a time, driven by the URL hash
//   #/dishes            dish cards + filters        (default)
//   #/search            search boxes + live results
//   #/restaurants       every restaurant as a card
//   #/restaurant/<id>   one restaurant and its dishes
//   #/dish/<id>         full dish page + where to eat
//   #/flyers            food & drink deals from store flyers
//   #/deal/<id>         one flyer deal
//   #/flyer/<id>        one store flyer's pages
// Hash routes keep Back, refresh and shared links working with no server support.
// ============================================================
const VALID_VIEWS = ['dishes', 'search', 'restaurants', 'restaurant', 'dish', 'recipes', 'recipe', 'drinks', 'flyers', 'deal', 'flyer'];
const PAGE_TITLES = {
  dishes: 'Dishes – Akla', search: 'Search & Filter – Akla', restaurants: 'Restaurants – Akla',
  restaurant: 'Restaurant – Akla', dish: 'Dish – Akla',
  recipes: 'Recipe ideas – Akla', recipe: 'Recipe – Akla', drinks: 'Drinks – Akla',
  flyers: 'Flyers & Deals – Akla', deal: 'Deal – Akla', flyer: 'Flyer – Akla'
};
let currentRoute = { view: 'dishes', id: null };
let routerStarted = false;
let navigatedInApp = false;   // once true, history.back() stays inside the app
const savedScroll = {};       // scroll position per route, restored when returning to a list view

function parseRoute() {
  const parts = (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
  const view = VALID_VIEWS.includes(parts[0]) ? parts[0] : 'dishes';
  let id = null;
  if (parts[1]) {
    try { id = decodeURIComponent(parts[1]); } catch (e) { id = parts[1]; }
  }
  return { view, id };
}

function routeKey(r) { return `${r.view}/${r.id || ''}`; }

function navigate(path) { location.hash = '#/' + path; }

function goBack(fallbackView) {
  if (navigatedInApp) history.back();
  else navigate(fallbackView);
}

// The List/Grid toggle and the dish Sort dropdown are single elements shared by the list
// pages; this moves them to the page being shown (one instance, so the choice carries over).
//   Dishes      : [Clear Filters]  ........  [List|Grid] [Sort]
//   Search      : count ........ [List|Grid] [Sort] [Clear Filters]
//   Restaurants : count ........ [List|Grid] [Restaurant sort] [Clear Filters]   (its own sort options)
//   Recipes     : count ........ [List|Grid] [Recipe sort] [Clear Filters]       (its own sort options)
function placeViewControls(view) {
  const group = document.getElementById('viewSortControls');   // holds the toggle + dish sort
  const toggle = document.getElementById('viewToggle');
  const dishesRow = document.getElementById('dishControls');
  const searchSlot = document.getElementById('searchToolsSlot');
  const restaurantSlot = document.getElementById('restaurantToolsSlot');
  const recipeSlot = document.getElementById('recipeToolsSlot');
  const drinkSlot = document.getElementById('drinkToolsSlot');
  const flyerSlot = document.getElementById('flyerToolsSlot');
  if (!group || !toggle || !dishesRow || !searchSlot || !restaurantSlot) return;

  if (view === 'restaurants') {
    if (toggle.parentElement !== restaurantSlot) restaurantSlot.prepend(toggle);
    return;
  }
  if (view === 'recipes') {
    if (recipeSlot && toggle.parentElement !== recipeSlot) recipeSlot.prepend(toggle);
    return;
  }
  if (view === 'drinks') {
    if (drinkSlot && toggle.parentElement !== drinkSlot) drinkSlot.prepend(toggle);
    return;
  }
  if (view === 'flyers') {
    if (flyerSlot && toggle.parentElement !== flyerSlot) flyerSlot.prepend(toggle);
    return;
  }
  if (view === 'dishes' || view === 'search') {
    if (toggle.parentElement !== group) group.prepend(toggle);
    if (view === 'dishes' && group.parentElement !== dishesRow) dishesRow.appendChild(group);
    if (view === 'search' && group.parentElement !== searchSlot) searchSlot.prepend(group);
  }
}

// Highlight one tab of the main navigation
function setActiveNavTab(navKey) {
  document.querySelectorAll('#mainNav .nav-tab').forEach(tab => {
    const active = tab.dataset.route === navKey;
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
}

async function route() {
  savedScroll[routeKey(currentRoute)] = window.scrollY;
  const previousView = currentRoute.view;
  currentRoute = parseRoute();
  const { view, id } = currentRoute;

  if ((view === 'dish' || view === 'restaurant' || view === 'deal' || view === 'flyer') && !id) {
    navigate(view === 'dish' ? 'dishes' : (view === 'deal' || view === 'flyer') ? 'flyers' : 'restaurants');
    return;
  }

  // Leaving a recipe/drink page: hiding its section (below) doesn't stop a playing embedded video —
  // the iframe is still there, just invisible — so remove it outright. Switching straight to another
  // recipe's page is already handled by renderRecipePage starting with a fresh skeleton every time.
  if (previousView === 'recipe' && view !== 'recipe') {
    const recipePage = document.getElementById('recipePage');
    if (recipePage) recipePage.querySelectorAll('iframe').forEach(f => f.remove());
  }

  document.querySelectorAll('#main > .view').forEach(section => {
    section.hidden = section.id !== `view-${view}`;
  });

  // A dish page belongs under "Dishes", a restaurant page under "Restaurants"
  // (a recipe page starts under "Recipes"; ui-recipes.js moves it to "Drinks" for a drink once it has loaded)
  setActiveNavTab(view === 'dish' ? 'dishes' : view === 'restaurant' ? 'restaurants' : view === 'recipe' ? 'recipes' : (view === 'deal' || view === 'flyer') ? 'flyers' : view);

  // The chips bar belongs to the list pages (dish filters on Dishes / Search & Filter, the name
  // filter on Restaurants); the price/calorie sliders only make sense for dish lists
  const isDishList = view === 'dishes' || view === 'search';
  const hasChips = isDishList || view === 'restaurants';
  const chips = document.getElementById('activeFiltersContainer');
  if (chips) {
    chips.hidden = !hasChips;
    // Same bar, moved beside the heading of whichever list view is showing
    const slot = hasChips ? document.getElementById('filtersSlot-' + view) : null;
    if (slot && chips.parentElement !== slot) slot.appendChild(chips);
    if (hasChips) updateActiveFilterChips();
  }
  document.getElementById('mainNav').classList.toggle('show-filters', isDishList);
  placeHealthBar(view);
  placeViewControls(view);

  document.title = PAGE_TITLES[view] || 'Akla';

  if (view === 'dishes' || view === 'search') {
    await renderDishList();
  } else if (view === 'restaurants') {
    await renderRestaurantsPage();
  } else if (view === 'restaurant') {
    await renderRestaurantPage(id);
  } else if (view === 'recipes') {
    await renderRecipesPage();          // ui-recipes.js
  } else if (view === 'drinks') {
    await renderDrinksPage();           // ui-recipes.js
  } else if (view === 'recipe') {
    await renderRecipePage(id);         // ui-recipes.js
  } else if (view === 'flyers') {
    await renderFlyersPage();           // ui-flyers.js
  } else if (view === 'deal') {
    await renderDealPage(id);           // ui-flyers.js
  } else if (view === 'flyer') {
    await renderFlyerPage(id);          // ui-flyers.js
  } else if (view === 'dish') {
    currentSelectedDishId = id;
    galleryIndex = 0;
    renderDishDetails(id);
    renderRestaurants(id);
  }

  const isListView = view === 'dishes' || view === 'search' || view === 'restaurants' || view === 'recipes' || view === 'drinks' || view === 'flyers';
  // 'instant': the page has scroll-behavior: smooth, which would animate every page change
  window.scrollTo({ top: isListView ? (savedScroll[routeKey(currentRoute)] || 0) : 0, left: 0, behavior: 'instant' });

  if (view === 'search') {
    const box = document.getElementById('searchBox');
    if (box && !box.value) box.focus({ preventScroll: true });
  }
}

function startRouter() {
  if (routerStarted) return;
  routerStarted = true;
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('hashchange', () => {
    navigatedInApp = true;
    route();
  });
  route();
}

// ============================================================
// Price / calorie sliders: on wide screens they sit in the nav bar next to the
// tabs (shown on the Dishes and Search & Filter views); on narrower screens they
// stay inside the Search & Filter panel next to Prepare, so the pinned nav
// doesn't eat a phone's screen. It is the same element moved (not copied), so
// the ids, slider values and handlers all carry over.
// ============================================================
const WIDE_NAV_QUERY = window.matchMedia('(min-width: 1220px)');

function placeFilterSliders() {
  const sliders = document.querySelector('.price-filter-container');
  const navSlot = document.getElementById('navFilters');
  const panelSlot = document.getElementById('toolbar');
  if (!sliders || !navSlot || !panelSlot) return;
  const target = WIDE_NAV_QUERY.matches ? navSlot : panelSlot;
  if (sliders.parentElement !== target) target.appendChild(sliders);
}

placeFilterSliders();
WIDE_NAV_QUERY.addEventListener('change', placeFilterSliders);
window.addEventListener('resize', placeFilterSliders);   // fallback; the function is idempotent

// Phones and tablets: the Prepare button joins the search boxes (beside "Exclude ingredients")
// instead of sitting on a row of its own. Wide screens keep it in the toolbar row with the sliders.
// Same element moved, so its id and click handler carry over.
const COMPACT_QUERY = window.matchMedia('(max-width: 1024px)');

function placePrepareButton() {
  const btn = document.getElementById('prepareBtn');
  const boxes = document.getElementById('searchControls');
  const toolbar = document.getElementById('toolbar');
  if (!btn || !boxes || !toolbar) return;
  if (COMPACT_QUERY.matches) {
    if (btn.parentElement !== boxes) boxes.appendChild(btn);
  } else if (btn.parentElement !== toolbar) {
    toolbar.prepend(btn);
  }
}

placePrepareButton();
COMPACT_QUERY.addEventListener('change', placePrepareButton);
window.addEventListener('resize', placePrepareButton);

// The diabetes toggle bar (markup in ui.html)
wireDiabetesBar();
