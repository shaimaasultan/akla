// admin.js - Akla admin panel: dishes table, auto-tag runner, tag rules editor,
// run history, and the shared new/edit dish form.

// ------------------------------------------------------------------
// Small shared helpers
// ------------------------------------------------------------------

function msi(name) {
  return `<span class="msi" aria-hidden="true">${name}</span>`;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function numOrNull(value) {
  return value === '' || value == null ? null : Number(value);
}

// Dish JSON stores image URLs relative to the repo root (e.g. "./images/x.jpg"),
// but admin.html is served from /admin/ — the server also exposes /images so
// this just needs to rewrite the leading "./" into an absolute path. Only http(s) or a relative
// path is allowed through (same rule as the public site's safeUrl in ui-render.js), and the result
// still needs escapeHtml wherever it's put into an HTML string rather than a .src property.
function resolveImageUrl(url) {
  const raw = (url || '').replace(/^\.\//, '/');
  if (!raw) return '';
  try {
    const u = new URL(raw, location.href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  } catch (e) { return ''; }
  return raw;
}

async function api(path, options = {}) {
  const res = await fetch(path, options);
  let body = null;
  try { body = await res.json(); } catch { /* no body */ }
  if (!res.ok) throw new Error((body && body.error) || `Request failed (${res.status})`);
  return body;
}

async function apiJson(path, method, payload) {
  return api(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

let toastTimer = null;
function showToast(message, isError) {
  const el = document.getElementById('adminToast');
  el.textContent = message;
  el.className = 'admin-toast' + (isError ? ' error' : '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// ------------------------------------------------------------------
// Chip input component (ingredients / allergens / tags / tag-rule keywords)
// ------------------------------------------------------------------

function initChipInput(containerEl, initialItems) {
  const state = { items: [...(initialItems || [])] };
  const inputEl = document.createElement('input');
  inputEl.type = 'text';
  inputEl.placeholder = containerEl.dataset.placeholder || 'Add and press Enter';

  function render() {
    containerEl.innerHTML = '';
    state.items.forEach((item, idx) => {
      const chip = document.createElement('span');
      chip.className = 'admin-chip';
      const label = document.createElement('span');
      label.textContent = item;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.innerHTML = msi('close');
      removeBtn.setAttribute('aria-label', `Remove ${item}`);
      removeBtn.addEventListener('click', () => {
        state.items.splice(idx, 1);
        render();
      });
      chip.appendChild(label);
      chip.appendChild(removeBtn);
      containerEl.appendChild(chip);
    });
    containerEl.appendChild(inputEl);
  }

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const value = inputEl.value.trim();
      if (value && !state.items.includes(value)) {
        state.items.push(value);
        inputEl.value = '';
        render();
        inputEl.focus();
      }
    } else if (e.key === 'Backspace' && !inputEl.value && state.items.length) {
      state.items.pop();
      render();
    }
  });

  render();
  return {
    getValues: () => [...state.items],
    setValues: (items) => { state.items = [...items]; render(); }
  };
}

// ------------------------------------------------------------------
// Shared state
// ------------------------------------------------------------------

let dishesCache = [];
let restaurantsCache = [];
let recipesCache = [];
let flyersCache = [];
let selectedDishIds = new Set();
let tagRulesCache = null;
let tagRuleChipInputs = {};
let lastPreviewBody = null;

// dish-form chip inputs (re-created each time the form opens)
let ingredientsChip, allergensChip, tagsChip;
// recipe-form chip inputs (re-created each time the form opens)
let recipeAllergensChip, recipeTagsChip;

// ------------------------------------------------------------------
// Tab switching
// ------------------------------------------------------------------

const tabButtons = document.querySelectorAll('.admin-tab');
const panels = {
  dishes: document.getElementById('tab-dishes'),
  recipes: document.getElementById('tab-recipes'),
  restaurants: document.getElementById('tab-restaurants'),
  flyers: document.getElementById('tab-flyers'),
  autotag: document.getElementById('tab-autotag'),
  tagrules: document.getElementById('tab-tagrules'),
  history: document.getElementById('tab-history'),
  trash: document.getElementById('tab-trash'),
  dishform: document.getElementById('tab-dishform'),
  recipeform: document.getElementById('tab-recipeform'),
  restaurantform: document.getElementById('tab-restaurantform'),
  flyerform: document.getElementById('tab-flyerform')
};

function switchTab(name) {
  tabButtons.forEach(t => {
    const active = t.dataset.tab === name;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  Object.entries(panels).forEach(([key, el]) => { el.hidden = key !== name; });

  if (name === 'history') loadHistory();
  if (name === 'tagrules' && !tagRulesCache) loadTagRules();
  if (name === 'recipes' && !recipesCache.length) loadRecipes();
  if (name === 'restaurants') renderRestaurantsTable();
  if (name === 'flyers') loadFlyers().catch(err => showToast(err.message, true));
  if (name === 'trash') loadTrash();
}

tabButtons.forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));

// ------------------------------------------------------------------
// Dishes table
// ------------------------------------------------------------------

const dishSearchBox = document.getElementById('dishSearchBox');
const filterUntagged = document.getElementById('filterUntagged');
const filterNoImage = document.getElementById('filterNoImage');
const filterNoRestaurants = document.getElementById('filterNoRestaurants');
const dishesTableBody = document.getElementById('dishesTableBody');
const selectAllDishes = document.getElementById('selectAllDishes');
const autotagSelectedBtn = document.getElementById('autotagSelectedBtn');
const selectedCount = document.getElementById('selectedCount');
const autotagSelectedCount = document.getElementById('autotagSelectedCount');
const previewSelectedBtn = document.getElementById('previewSelectedBtn');

async function loadDishes() {
  dishesCache = await api('/api/dishes');
  renderDishesTable();
}

function getFilteredDishes() {
  const q = dishSearchBox.value.trim().toLowerCase();
  return dishesCache.filter(d => {
    if (q && !d.name.toLowerCase().includes(q)) return false;
    if (filterUntagged.checked && d.tags.length > 0) return false;
    if (filterNoImage.checked && d.thumbnail) return false;
    if (filterNoRestaurants.checked && d.restaurants_count > 0) return false;
    return true;
  });
}

function priceLabel(d) {
  if (d.min_price == null) return '—';
  if (d.min_price === d.max_price) return `$${d.min_price.toFixed(2)}`;
  return `$${d.min_price.toFixed(2)}–$${d.max_price.toFixed(2)}`;
}

function renderDishesTable() {
  const rows = getFilteredDishes();
  dishesTableBody.innerHTML = '';

  if (rows.length === 0) {
    dishesTableBody.innerHTML = '<tr><td colspan="9" class="admin-table-empty">No dishes match.</td></tr>';
    return;
  }

  rows.forEach(d => {
    const tr = document.createElement('tr');
    if (d.tags.length === 0 || !d.thumbnail || d.restaurants_count === 0) {
      tr.classList.add('admin-flag-row');
    }

    const tagsHtml = d.tags.length
      ? d.tags.map(t => `<span class="admin-tag-chip">${escapeHtml(t)}</span>`).join('')
      : '<span class="admin-diff-none">none</span>';
    const allergensHtml = d.allergens.length
      ? d.allergens.map(a => `<span class="admin-tag-chip allergen">${escapeHtml(a)}</span>`).join('')
      : '—';
    const thumbHtml = d.thumbnail
      ? `<img class="admin-thumb" src="${escapeHtml(resolveImageUrl(d.thumbnail))}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'admin-thumb-fallback'}))">`
      : `<div class="admin-thumb-fallback">${msi('restaurant')}</div>`;

    tr.innerHTML = `
      <td><input type="checkbox" class="dish-row-check" data-id="${d.dish_id}" ${selectedDishIds.has(d.dish_id) ? 'checked' : ''}></td>
      <td>${thumbHtml}</td>
      <td class="admin-name-cell">${escapeHtml(d.name)}</td>
      <td><div class="admin-tag-chips">${tagsHtml}</div></td>
      <td><div class="admin-tag-chips">${allergensHtml}</div></td>
      <td>${d.calories != null ? d.calories + ' kcal' : '—'}</td>
      <td>${d.restaurants_count}</td>
      <td>${priceLabel(d)}</td>
      <td>
        <div class="admin-row-actions">
          <button class="admin-btn admin-btn-icon" data-action="retag" data-id="${d.dish_id}" title="Re-tag this dish" type="button">${msi('sell')}</button>
          <button class="admin-btn admin-btn-icon" data-action="edit" data-id="${d.dish_id}" title="Edit" type="button">${msi('edit')}</button>
          <button class="admin-btn admin-btn-icon admin-btn-danger" data-action="delete" data-id="${d.dish_id}" title="Delete" type="button">${msi('delete')}</button>
        </div>
      </td>
    `;
    dishesTableBody.appendChild(tr);
  });
}

function updateSelectionUI() {
  const n = selectedDishIds.size;
  selectedCount.textContent = n;
  autotagSelectedCount.textContent = n;
  autotagSelectedBtn.disabled = n === 0;
  previewSelectedBtn.disabled = n === 0;
}

[dishSearchBox].forEach(el => el.addEventListener('input', renderDishesTable));
[filterUntagged, filterNoImage, filterNoRestaurants].forEach(el => el.addEventListener('change', renderDishesTable));

selectAllDishes.addEventListener('change', () => {
  const rows = getFilteredDishes();
  rows.forEach(d => {
    if (selectAllDishes.checked) selectedDishIds.add(d.dish_id);
    else selectedDishIds.delete(d.dish_id);
  });
  renderDishesTable();
  updateSelectionUI();
});

dishesTableBody.addEventListener('change', (e) => {
  if (!e.target.classList.contains('dish-row-check')) return;
  const id = e.target.dataset.id;
  if (e.target.checked) selectedDishIds.add(id);
  else selectedDishIds.delete(id);
  updateSelectionUI();
});

dishesTableBody.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;

  try {
    if (action === 'edit') {
      const dish = await api(`/api/dishes/${id}`);
      openDishForm('edit', dish);
    } else if (action === 'delete') {
      const dish = dishesCache.find(d => d.dish_id === id);
      if (!confirm(`Delete "${dish ? dish.name : id}"? You can restore it from the Trash tab.`)) return;
      await api(`/api/dishes/${id}`, { method: 'DELETE' });
      selectedDishIds.delete(id);
      showToast('Dish deleted');
      await loadDishes();
      updateSelectionUI();
    } else if (action === 'retag') {
      const result = await apiJson('/api/autotag/apply', 'POST', { dishIds: [id] });
      const r = result.results[0];
      if (r.added.length || r.removed.length) {
        showToast(`${r.name}: +${r.added.join(', ') || 'none'} / -${r.removed.join(', ') || 'none'}`);
      } else {
        showToast(`${r.name}: no tag changes needed`);
      }
      await loadDishes();
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('autotagSelectedBtn').addEventListener('click', () => switchTab('autotag'));
document.getElementById('newDishBtn').addEventListener('click', () => openDishForm('create', null));

// ------------------------------------------------------------------
// Recipes & Drinks table (a drink is a recipe tagged "drinks")
// ------------------------------------------------------------------

const recipeSearchBox = document.getElementById('recipeSearchBox');
const recipeKindFilter = document.getElementById('recipeKindFilter');
const filterNoRecipeVideo = document.getElementById('filterNoRecipeVideo');
const recipesTableBody = document.getElementById('recipesTableBody');

async function loadRecipes() {
  recipesCache = await api('/api/recipes');
  renderRecipesTable();
}

function getFilteredRecipes() {
  const q = recipeSearchBox.value.trim().toLowerCase();
  const kind = recipeKindFilter.value;
  return recipesCache.filter(r => {
    if (q && !r.name.toLowerCase().includes(q)) return false;
    if (kind === 'food' && r.is_drink) return false;
    if (kind === 'drinks' && !r.is_drink) return false;
    if (filterNoRecipeVideo.checked && r.has_video) return false;
    return true;
  });
}

function renderRecipesTable() {
  const rows = getFilteredRecipes();
  recipesTableBody.innerHTML = '';

  if (rows.length === 0) {
    recipesTableBody.innerHTML = '<tr><td colspan="9" class="admin-table-empty">No recipes match.</td></tr>';
    return;
  }

  rows.forEach(r => {
    const tr = document.createElement('tr');
    const tagsHtml = r.tags.length
      ? r.tags.map(t => `<span class="admin-tag-chip">${escapeHtml(t)}</span>`).join('')
      : '<span class="admin-diff-none">none</span>';
    const thumbHtml = r.thumbnail
      ? `<img class="admin-thumb" src="${escapeHtml(resolveImageUrl(r.thumbnail))}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'admin-thumb-fallback'}))">`
      : `<div class="admin-thumb-fallback">${msi(r.is_drink ? 'local_cafe' : 'menu_book')}</div>`;

    tr.innerHTML = `
      <td>${thumbHtml}</td>
      <td class="admin-name-cell">${escapeHtml(r.name)}</td>
      <td>${msi(r.is_drink ? 'local_cafe' : 'menu_book')} ${r.is_drink ? 'Drink' : 'Recipe'}</td>
      <td><div class="admin-tag-chips">${tagsHtml}</div></td>
      <td>${r.calories != null ? r.calories + ' kcal' : '—'}</td>
      <td>${r.servings ?? '—'}</td>
      <td>${r.total_minutes} min</td>
      <td>${r.has_video ? msi('check_circle') : '—'}</td>
      <td>
        <div class="admin-row-actions">
          <button class="admin-btn admin-btn-icon" data-action="edit" data-id="${r.recipe_id}" title="Edit" type="button">${msi('edit')}</button>
          <button class="admin-btn admin-btn-icon admin-btn-danger" data-action="delete" data-id="${r.recipe_id}" title="Delete" type="button">${msi('delete')}</button>
        </div>
      </td>
    `;
    recipesTableBody.appendChild(tr);
  });
}

recipeSearchBox.addEventListener('input', renderRecipesTable);
recipeKindFilter.addEventListener('change', renderRecipesTable);
filterNoRecipeVideo.addEventListener('change', renderRecipesTable);

recipesTableBody.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;

  try {
    if (action === 'edit') {
      const recipe = await api(`/api/recipes/${id}`);
      openRecipeForm('edit', recipe);
    } else if (action === 'delete') {
      const recipe = recipesCache.find(r => r.recipe_id === id);
      if (!confirm(`Delete "${recipe ? recipe.name : id}"? You can restore it from the Trash tab.`)) return;
      await api(`/api/recipes/${id}`, { method: 'DELETE' });
      showToast('Recipe deleted');
      await loadRecipes();
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('newRecipeBtn').addEventListener('click', () => openRecipeForm('create', null));

// ------------------------------------------------------------------
// New / Edit Recipe form
// ------------------------------------------------------------------

const recipeForm = document.getElementById('recipeForm');
const rFormMode = document.getElementById('rFormMode');
const rFormId = document.getElementById('rFormId');
const recipeFormTabLabel = document.getElementById('recipeFormTabLabel');
const recipeFormPanelTitle = document.getElementById('recipeFormPanelTitle');
const recipeFormSubmitLabel = document.getElementById('recipeFormSubmitLabel');
const rName = document.getElementById('rName');
const rDescription = document.getElementById('rDescription');
const rIsDrink = document.getElementById('rIsDrink');
const rIngredientRowsEl = document.getElementById('rIngredientRows');
const rAllergensEl = document.getElementById('rAllergens');
const rTagsEl = document.getElementById('rTags');
const rPrepMinutes = document.getElementById('rPrepMinutes');
const rCookMinutes = document.getElementById('rCookMinutes');
const rServings = document.getElementById('rServings');
const rCaloriesValue = document.getElementById('rCaloriesValue');
const rCaloriesConfidence = document.getElementById('rCaloriesConfidence');
const rProtein = document.getElementById('rProtein');
const rCarbs = document.getElementById('rCarbs');
const rFat = document.getElementById('rFat');
const rFiber = document.getElementById('rFiber');
const rSugar = document.getElementById('rSugar');
const rSodium = document.getElementById('rSodium');
const rInstructions = document.getElementById('rInstructions');
const rVideoUrl = document.getElementById('rVideoUrl');
const rImage = document.getElementById('rImage');
const rImagePreview = document.getElementById('rImagePreview');

function addIngredientRow(ingredient, measure) {
  const row = document.createElement('div');
  row.className = 'admin-kv-row';

  const ingredientInput = document.createElement('input');
  ingredientInput.type = 'text';
  ingredientInput.placeholder = 'Ingredient (e.g. chicken breast)';
  ingredientInput.value = ingredient || '';

  const measureInput = document.createElement('input');
  measureInput.type = 'text';
  measureInput.placeholder = 'Measure (e.g. 300 g chicken breast, diced)';
  measureInput.value = measure || '';

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'admin-btn admin-btn-icon';
  removeBtn.innerHTML = msi('close');
  removeBtn.addEventListener('click', () => row.remove());

  row.appendChild(ingredientInput);
  row.appendChild(measureInput);
  row.appendChild(removeBtn);
  rIngredientRowsEl.appendChild(row);
}

// Rows with no ingredient are skipped; a measure left blank falls back to its ingredient name.
function getIngredientsAndMeasuresFromForm() {
  const ingredients = [], measures = [];
  Array.from(rIngredientRowsEl.children).forEach(row => {
    const [ingredientInput, measureInput] = row.querySelectorAll('input');
    const ingredient = ingredientInput.value.trim();
    if (!ingredient) return;
    ingredients.push(ingredient);
    measures.push(measureInput.value.trim() || ingredient);
  });
  return { ingredients, measures };
}

function openRecipeForm(mode, recipe) {
  rFormMode.value = mode;
  rFormId.value = recipe ? recipe.recipe_id : '';
  recipeFormTabLabel.textContent = mode === 'create' ? 'New Recipe' : `Edit: ${recipe.name}`;
  recipeFormPanelTitle.textContent = recipeFormTabLabel.textContent;
  recipeFormSubmitLabel.textContent = mode === 'create' ? 'Create Recipe' : 'Save Changes';

  rName.value = (recipe && recipe.name) || '';
  rDescription.value = (recipe && recipe.description) || '';

  // The "drinks" tag drives the Recipes/Drinks split on the public site; the checkbox is just a
  // friendlier way to set it than typing the tag by hand, so it's kept out of the tags chip itself.
  const tags = (recipe && recipe.tags) || [];
  rIsDrink.checked = tags.includes('drinks');
  recipeTagsChip = initChipInput(rTagsEl, tags.filter(t => t !== 'drinks'));
  recipeAllergensChip = initChipInput(rAllergensEl, (recipe && recipe.allergens) || []);

  rIngredientRowsEl.innerHTML = '';
  const ingredients = (recipe && recipe.ingredients) || [];
  const measures = (recipe && recipe.measures) || [];
  if (ingredients.length) ingredients.forEach((ing, i) => addIngredientRow(ing, measures[i]));
  else addIngredientRow('', '');

  rPrepMinutes.value = (recipe && recipe.prep_minutes) ?? '';
  rCookMinutes.value = (recipe && recipe.cook_minutes) ?? '';
  rServings.value = (recipe && recipe.servings) ?? '';

  const cal = recipe && recipe.calories;
  rCaloriesValue.value = cal && cal.value != null ? cal.value : '';
  rCaloriesConfidence.value = cal && cal.confidence != null ? cal.confidence : 0.7;

  const n = (recipe && recipe.nutrition) || {};
  rProtein.value = n.protein_g ?? '';
  rCarbs.value = n.carbs_g ?? '';
  rFat.value = n.fat_g ?? '';
  rFiber.value = n.fiber_g ?? '';
  rSugar.value = n.sugar_g ?? '';
  rSodium.value = n.sodium_mg ?? '';

  rInstructions.value = ((recipe && recipe.instructions) || []).join('\n');
  rVideoUrl.value = (recipe && recipe.video_url) || '';

  rImage.value = '';
  const currentImage = recipe && recipe.images && recipe.images[0] && recipe.images[0].url;
  if (currentImage) {
    rImagePreview.src = resolveImageUrl(currentImage);
    rImagePreview.hidden = false;
  } else {
    rImagePreview.hidden = true;
  }

  switchTab('recipeform');
}

document.getElementById('addIngredientRowBtn').addEventListener('click', () => addIngredientRow());
document.getElementById('recipeFormCancelBtn').addEventListener('click', () => switchTab('recipes'));

recipeForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const { ingredients, measures } = getIngredientsAndMeasuresFromForm();
  const tags = recipeTagsChip.getValues().filter(t => t !== 'drinks');
  if (rIsDrink.checked) tags.push('drinks');

  const fd = new FormData();
  fd.append('name', rName.value);
  fd.append('description', rDescription.value);
  fd.append('ingredients', JSON.stringify(ingredients));
  fd.append('measures', JSON.stringify(measures));
  fd.append('allergens', JSON.stringify(recipeAllergensChip.getValues()));
  fd.append('tags', JSON.stringify(tags));
  fd.append('instructions', JSON.stringify(rInstructions.value.split('\n').map(s => s.trim()).filter(Boolean)));
  fd.append('prep_minutes', rPrepMinutes.value);
  fd.append('cook_minutes', rCookMinutes.value);
  fd.append('servings', rServings.value);
  fd.append('nutrition', JSON.stringify({
    protein_g: numOrNull(rProtein.value),
    carbs_g: numOrNull(rCarbs.value),
    fat_g: numOrNull(rFat.value),
    fiber_g: numOrNull(rFiber.value),
    sugar_g: numOrNull(rSugar.value),
    sodium_mg: numOrNull(rSodium.value)
  }));
  fd.append('calories_value', rCaloriesValue.value);
  fd.append('calories_confidence', rCaloriesConfidence.value);
  fd.append('video_url', rVideoUrl.value.trim());
  if (rImage.files[0]) fd.append('image', rImage.files[0]);

  const mode = rFormMode.value;
  const id = rFormId.value;
  const url = mode === 'create' ? '/api/recipes' : `/api/recipes/${id}`;
  const method = mode === 'create' ? 'POST' : 'PUT';

  try {
    await api(url, { method, body: fd });
    showToast(mode === 'create' ? 'Recipe created' : 'Recipe saved');
    await loadRecipes();
    switchTab('recipes');
  } catch (err) {
    showToast(err.message, true);
  }
});

// ------------------------------------------------------------------
// Restaurants table
// ------------------------------------------------------------------

const restaurantSearchBox = document.getElementById('restaurantSearchBox');
const restaurantsTableBody = document.getElementById('restaurantsTableBody');

async function loadRestaurants() {
  restaurantsCache = await api('/api/restaurants');
  renderRestaurantsTable();
}

function getFilteredRestaurants() {
  const q = restaurantSearchBox.value.trim().toLowerCase();
  return restaurantsCache.filter(r => !q || r.name.toLowerCase().includes(q));
}

function renderRestaurantsTable() {
  const rows = getFilteredRestaurants();
  restaurantsTableBody.innerHTML = '';

  if (rows.length === 0) {
    restaurantsTableBody.innerHTML = '<tr><td colspan="6" class="admin-table-empty">No restaurants match.</td></tr>';
    return;
  }

  rows.forEach(r => {
    const tr = document.createElement('tr');
    const websiteHtml = r.website
      ? `<a href="${escapeHtml(resolveImageUrl(r.website))}" target="_blank" rel="noopener">${msi('open_in_new')}</a>`
      : '—';
    tr.innerHTML = `
      <td class="admin-name-cell">${escapeHtml(r.name)}</td>
      <td>${escapeHtml(r.address || '—')}</td>
      <td>${escapeHtml(r.phone || '—')}</td>
      <td>${r.rating != null ? r.rating : '—'}</td>
      <td>${websiteHtml}</td>
      <td>
        <div class="admin-row-actions">
          <button class="admin-btn admin-btn-icon" data-action="edit" data-id="${r.place_id}" title="Edit" type="button">${msi('edit')}</button>
          <button class="admin-btn admin-btn-icon admin-btn-danger" data-action="delete" data-id="${r.place_id}" title="Delete" type="button">${msi('delete')}</button>
        </div>
      </td>
    `;
    restaurantsTableBody.appendChild(tr);
  });
}

restaurantSearchBox.addEventListener('input', renderRestaurantsTable);

restaurantsTableBody.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;

  try {
    if (action === 'edit') {
      const restaurant = await api(`/api/restaurants/${id}`);
      openRestaurantForm('edit', restaurant);
    } else if (action === 'delete') {
      const restaurant = restaurantsCache.find(r => r.place_id === id);
      if (!confirm(`Delete "${restaurant ? restaurant.name : id}"? Any dish still listing it as served here will keep showing it until edited. You can restore it from the Trash tab.`)) return;
      await api(`/api/restaurants/${id}`, { method: 'DELETE' });
      showToast('Restaurant deleted');
      await loadRestaurants();
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('newRestaurantBtn').addEventListener('click', () => openRestaurantForm('create', null));

// ------------------------------------------------------------------
// New / Edit Restaurant form
// ------------------------------------------------------------------

const restaurantForm = document.getElementById('restaurantForm');
const resFormMode = document.getElementById('resFormMode');
const resFormId = document.getElementById('resFormId');
const restaurantFormTabLabel = document.getElementById('restaurantFormTabLabel');
const restaurantFormPanelTitle = document.getElementById('restaurantFormPanelTitle');
const restaurantFormSubmitLabel = document.getElementById('restaurantFormSubmitLabel');
const resName = document.getElementById('resName');
const resRating = document.getElementById('resRating');
const resAddress = document.getElementById('resAddress');
const resPhone = document.getElementById('resPhone');
const resWebsite = document.getElementById('resWebsite');
const resMenuUrl = document.getElementById('resMenuUrl');
const resMapsUrl = document.getElementById('resMapsUrl');
const resHours = document.getElementById('resHours');

function openRestaurantForm(mode, restaurant) {
  resFormMode.value = mode;
  resFormId.value = restaurant ? restaurant.place_id : '';
  restaurantFormTabLabel.textContent = mode === 'create' ? 'New Restaurant' : `Edit: ${restaurant.name}`;
  restaurantFormPanelTitle.textContent = restaurantFormTabLabel.textContent;
  restaurantFormSubmitLabel.textContent = mode === 'create' ? 'Create Restaurant' : 'Save Changes';

  resName.value = (restaurant && restaurant.name) || '';
  resRating.value = (restaurant && restaurant.rating) ?? '';
  resAddress.value = (restaurant && restaurant.address) || '';
  resPhone.value = (restaurant && restaurant.phone) || '';
  resWebsite.value = (restaurant && restaurant.website) || '';
  resMenuUrl.value = (restaurant && restaurant.menu_url) || '';
  resMapsUrl.value = (restaurant && restaurant.google_maps_url) || '';
  resHours.value = ((restaurant && restaurant.opening_hours && restaurant.opening_hours.weekday_text) || []).join('\n');

  switchTab('restaurantform');
}

document.getElementById('restaurantFormCancelBtn').addEventListener('click', () => switchTab('restaurants'));

restaurantForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const payload = {
    name: resName.value,
    rating: resRating.value,
    address: resAddress.value,
    phone: resPhone.value,
    website: resWebsite.value,
    menu_url: resMenuUrl.value,
    google_maps_url: resMapsUrl.value,
    weekday_text: resHours.value.split('\n').map(s => s.trim()).filter(Boolean)
  };

  const mode = resFormMode.value;
  const id = resFormId.value;
  const url = mode === 'create' ? '/api/restaurants' : `/api/restaurants/${id}`;
  const method = mode === 'create' ? 'POST' : 'PUT';

  try {
    await apiJson(url, method, payload);
    showToast(mode === 'create' ? 'Restaurant created' : 'Restaurant saved');
    await loadRestaurants();
    switchTab('restaurants');
  } catch (err) {
    showToast(err.message, true);
  }
});

// ------------------------------------------------------------------
// Flyers table (data/flyers — the public site's Flyers & Deals tab)
// ------------------------------------------------------------------

const flyerSearchBox = document.getElementById('flyerSearchBox');
const flyersTableBody = document.getElementById('flyersTableBody');

async function loadFlyers() {
  flyersCache = await api('/api/flyers');
  renderFlyersTable();
}

function getFilteredFlyers() {
  const q = flyerSearchBox.value.trim().toLowerCase();
  return flyersCache.filter(f => !q || `${f.store.name} ${f.title}`.toLowerCase().includes(q));
}

function flyerValidText(f) {
  if (f.valid_from && f.valid_to) return `${f.valid_from} to ${f.valid_to}`;
  if (f.valid_to) return `Until ${f.valid_to}`;
  if (f.valid_from) return `From ${f.valid_from}`;
  return 'No end date';
}

function renderFlyersTable() {
  const rows = getFilteredFlyers();
  flyersTableBody.innerHTML = '';

  if (rows.length === 0) {
    flyersTableBody.innerHTML = `<tr><td colspan="6" class="admin-table-empty">${flyersCache.length ? 'No flyers match.' : 'No flyers yet. Click "New Flyer" to add one.'}</td></tr>`;
    return;
  }

  const today = new Date().toLocaleDateString('en-CA');   // YYYY-MM-DD, this machine's own date
  rows.forEach(f => {
    const tr = document.createElement('tr');
    const expired = f.valid_to && f.valid_to < today;
    tr.innerHTML = `
      <td class="admin-name-cell">${escapeHtml(f.store.name)}</td>
      <td>${escapeHtml(f.title)}</td>
      <td>${escapeHtml(flyerValidText(f))}${expired ? ' <span class="admin-tag-chip allergen" title="Hidden from the public site">Expired</span>' : ''}</td>
      <td>${f.deals_count}</td>
      <td><span class="admin-tag-chip">${f.sample ? 'Sample' : 'Real'}</span></td>
      <td>
        <div class="admin-row-actions">
          <button class="admin-btn admin-btn-icon" data-action="edit" data-id="${escapeHtml(f.flyer_id)}" title="Edit" type="button">${msi('edit')}</button>
          <button class="admin-btn admin-btn-icon admin-btn-danger" data-action="delete" data-id="${escapeHtml(f.flyer_id)}" title="Delete" type="button">${msi('delete')}</button>
        </div>
      </td>
    `;
    flyersTableBody.appendChild(tr);
  });
}

flyerSearchBox.addEventListener('input', renderFlyersTable);

flyersTableBody.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;

  try {
    if (btn.dataset.action === 'edit') {
      openFlyerForm('edit', await api(`/api/flyers/${id}`));
    } else if (btn.dataset.action === 'delete') {
      const f = flyersCache.find(x => x.flyer_id === id);
      const label = f ? `${f.store.name} - ${f.title}` : id;
      if (!confirm(`Delete the flyer "${label}"${f ? ` and its ${f.deals_count} deal${f.deals_count === 1 ? '' : 's'}` : ''}? You can restore it from the Trash tab.`)) return;
      await api(`/api/flyers/${id}`, { method: 'DELETE' });
      showToast('Flyer deleted');
      await loadFlyers();
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('newFlyerBtn').addEventListener('click', () => openFlyerForm('create', null));

// ------------------------------------------------------------------
// New / Edit Flyer form (the store details plus an editable list of deals)
// ------------------------------------------------------------------

const flyerForm = document.getElementById('flyerForm');
const flFormMode = document.getElementById('flFormMode');
const flFormId = document.getElementById('flFormId');
const flyerFormTabLabel = document.getElementById('flyerFormTabLabel');
const flyerFormPanelTitle = document.getElementById('flyerFormPanelTitle');
const flyerFormSubmitLabel = document.getElementById('flyerFormSubmitLabel');
const flStoreName = document.getElementById('flStoreName');
const flTitle = document.getElementById('flTitle');
const flWebsite = document.getElementById('flWebsite');
const flFlyerUrl = document.getElementById('flFlyerUrl');
const flValidFrom = document.getElementById('flValidFrom');
const flValidTo = document.getElementById('flValidTo');
const flSample = document.getElementById('flSample');
const flDealRows = document.getElementById('flDealRows');
const flLogoFile = document.getElementById('flLogoFile');
const flLogoPreview = document.getElementById('flLogoPreview');
const flLogoRemoveBtn = document.getElementById('flLogoRemoveBtn');
const flPagesFile = document.getElementById('flPagesFile');
const flPageList = document.getElementById('flPageList');

// What the form currently says about the logo and the page order. New uploads are sent after the save
// (a flyer has no id until it exists), and are added after these.
let flLogo = null;
let flPages = [];

function renderFlyerMedia() {
  const logoUrl = flLogo && resolveImageUrl(flLogo);
  flLogoPreview.hidden = !logoUrl;
  if (logoUrl) flLogoPreview.src = logoUrl;
  flLogoRemoveBtn.hidden = !flLogo;

  flPageList.innerHTML = '';
  flPages.forEach((p, i) => {
    const item = document.createElement('div');
    item.className = 'admin-page-item';
    item.innerHTML = `
      <img src="${escapeHtml(resolveImageUrl(p))}" alt="Flyer page ${i + 1}">
      <div class="admin-page-item-bar">
        <span>Page ${i + 1}</span>
        <button type="button" class="admin-btn admin-btn-icon" data-move="-1" title="Move earlier" ${i === 0 ? 'disabled' : ''}>${msi('arrow_back')}</button>
        <button type="button" class="admin-btn admin-btn-icon" data-move="1" title="Move later" ${i === flPages.length - 1 ? 'disabled' : ''}>${msi('arrow_forward')}</button>
        <button type="button" class="admin-btn admin-btn-icon admin-btn-danger" data-remove title="Remove this page">${msi('close')}</button>
      </div>`;
    item.querySelector('[data-remove]').addEventListener('click', () => { flPages.splice(i, 1); renderFlyerMedia(); });
    item.querySelectorAll('[data-move]').forEach(btn => btn.addEventListener('click', () => {
      const j = i + Number(btn.dataset.move);
      [flPages[i], flPages[j]] = [flPages[j], flPages[i]];
      renderFlyerMedia();
    }));
    flPageList.appendChild(item);
  });
}

flLogoRemoveBtn.addEventListener('click', () => { flLogo = null; flLogoFile.value = ''; renderFlyerMedia(); });

const dealField = (row, f) => row.querySelector(`[data-f="${f}"]`);
const commaList = text => text.split(',').map(s => s.trim()).filter(Boolean);

function dealSummaryText(row) {
  const price = dealField(row, 'price').value;
  const unit = dealField(row, 'price_unit').value;
  const cost = price !== '' && !isNaN(Number(price)) ? `$${Number(price).toFixed(2)}${unit === 'ea' ? '' : '/' + unit}` : '';
  return { name: dealField(row, 'name').value.trim() || 'New deal', cost };
}

function refreshDealSummary(row) {
  const { name, cost } = dealSummaryText(row);
  row.querySelector('.admin-deal-title').textContent = name;
  row.querySelector('.admin-deal-cost').textContent = cost;
}

// New deals start open; existing ones start collapsed so a long flyer stays scannable
function addDealRow(deal) {
  const d = deal || {};
  const n = d.nutrition || {};
  const row = document.createElement('details');
  row.className = 'admin-deal';
  row.open = !deal;
  row.dataset.dealId = d.deal_id || '';
  row.innerHTML = `
    <summary>
      <span class="admin-deal-title"></span>
      <span class="admin-deal-cost"></span>
      <button type="button" class="admin-btn admin-btn-icon admin-btn-danger" data-remove title="Remove this deal">${msi('delete')}</button>
    </summary>
    <div class="admin-form-grid admin-deal-grid">
      <label class="admin-field admin-deal-wide"><span>Name</span><input data-f="name" type="text" maxlength="200" placeholder="e.g. Boneless chicken breasts"></label>
      <label class="admin-field"><span>Brand</span><input data-f="brand" type="text" maxlength="100"></label>
      <label class="admin-field"><span>Type</span>
        <select data-f="category"><option value="food">Food</option><option value="drink">Drink</option></select></label>
      <label class="admin-field"><span>Sale price ($)</span><input data-f="price" type="number" min="0" step="0.01"></label>
      <label class="admin-field"><span>Priced per</span>
        <select data-f="price_unit"><option value="ea">each / pack</option><option value="lb">lb</option><option value="kg">kg</option><option value="100g">100 g</option></select></label>
      <label class="admin-field"><span>Regular price ($, optional)</span><input data-f="regular_price" type="number" min="0" step="0.01"></label>
      <label class="admin-field"><span>Size (optional)</span><input data-f="size" type="text" maxlength="100" placeholder="e.g. 12 x 355 mL"></label>
      <label class="admin-field admin-deal-wide"><span>Description (optional)</span><input data-f="description" type="text" maxlength="1000"></label>
      <label class="admin-field"><span>Tags (comma separated)</span><input data-f="tags" type="text" placeholder="meat, high-protein"></label>
      <label class="admin-field"><span>Allergens (comma separated)</span><input data-f="allergens" type="text" placeholder="dairy, gluten"></label>
    </div>
    <div class="admin-deal-nutrition">
      <div class="admin-deal-nutrition-title">Nutrition per serving (used by the Diabetes / Fitness filters)</div>
      <div class="admin-form-grid admin-deal-grid">
        <label class="admin-field admin-deal-wide"><span>Serving</span><input data-f="serving" type="text" maxlength="100" placeholder="e.g. 1 breast (170 g)"></label>
        <label class="admin-field"><span>Calories</span><input data-f="calories" type="number" min="0" step="1"></label>
        <label class="admin-field"><span>Carbs (g)</span><input data-f="carbs_g" type="number" min="0" step="0.1"></label>
        <label class="admin-field"><span>Sugar (g)</span><input data-f="sugar_g" type="number" min="0" step="0.1"></label>
        <label class="admin-field"><span>Protein (g)</span><input data-f="protein_g" type="number" min="0" step="0.1"></label>
        <label class="admin-field"><span>Fat (g)</span><input data-f="fat_g" type="number" min="0" step="0.1"></label>
      </div>
    </div>`;

  const set = (f, v) => { dealField(row, f).value = v ?? ''; };
  set('name', d.name); set('brand', d.brand); set('category', d.category || 'food');
  set('price', d.price); set('price_unit', d.price_unit || 'ea'); set('regular_price', d.regular_price);
  set('size', d.size); set('description', d.description);
  set('tags', (d.tags || []).join(', ')); set('allergens', (d.allergens || []).join(', '));
  set('serving', n.serving); set('calories', n.calories); set('carbs_g', n.carbs_g);
  set('sugar_g', n.sugar_g); set('protein_g', n.protein_g); set('fat_g', n.fat_g);

  refreshDealSummary(row);
  row.addEventListener('input', () => refreshDealSummary(row));
  row.querySelector('[data-remove]').addEventListener('click', e => {
    e.preventDefault();      // a button inside <summary> must not also toggle the section
    e.stopPropagation();
    row.remove();
  });
  flDealRows.appendChild(row);
  return row;
}

// Reads the deal rows back into the API's shape. Returns { deals } or { error, row } for the first row that can't be saved.
function getDealsFromForm() {
  const deals = [];
  for (const row of Array.from(flDealRows.children)) {
    const val = f => dealField(row, f).value.trim();
    if (!val('name')) return { error: 'Every deal needs a name (or remove the empty one)', row, field: 'name' };
    if (val('price') === '' || isNaN(Number(val('price'))) || Number(val('price')) < 0) return { error: `"${val('name')}" needs a sale price`, row, field: 'price' };
    deals.push({
      deal_id: row.dataset.dealId || undefined,
      name: val('name'),
      brand: val('brand'),
      description: val('description'),
      category: val('category'),
      tags: commaList(val('tags')),
      size: val('size'),
      price: Number(val('price')),
      price_unit: val('price_unit'),
      regular_price: numOrNull(val('regular_price')),
      allergens: commaList(val('allergens')),
      nutrition: {
        serving: val('serving'),
        calories: numOrNull(val('calories')), carbs_g: numOrNull(val('carbs_g')), sugar_g: numOrNull(val('sugar_g')),
        protein_g: numOrNull(val('protein_g')), fat_g: numOrNull(val('fat_g'))
      }
    });
  }
  return { deals };
}

function openFlyerForm(mode, flyer) {
  flFormMode.value = mode;
  flFormId.value = flyer ? flyer.flyer_id : '';
  flyerFormTabLabel.textContent = mode === 'create' ? 'New Flyer' : `Edit: ${flyer.store.name}`;
  flyerFormPanelTitle.textContent = flyerFormTabLabel.textContent;
  flyerFormSubmitLabel.textContent = mode === 'create' ? 'Create Flyer' : 'Save Changes';

  flStoreName.value = (flyer && flyer.store.name) || '';
  flTitle.value = (flyer && flyer.title) || '';
  flWebsite.value = (flyer && flyer.store.website) || '';
  flFlyerUrl.value = (flyer && flyer.store.flyer_url) || '';
  flValidFrom.value = (flyer && flyer.valid_from) || '';
  flValidTo.value = (flyer && flyer.valid_to) || '';
  // a brand-new flyer is assumed to hold real offers: sample data is the exception
  flSample.checked = flyer ? flyer.sample === true : false;

  flLogo = (flyer && flyer.store.logo) || null;
  flPages = (flyer && flyer.pages ? flyer.pages : []).slice();
  flLogoFile.value = '';
  flPagesFile.value = '';
  renderFlyerMedia();

  flDealRows.innerHTML = '';
  if (flyer) flyer.deals.forEach(d => addDealRow(d));
  else addDealRow(null);

  switchTab('flyerform');
}

document.getElementById('addDealBtn').addEventListener('click', () => {
  const row = addDealRow(null);
  dealField(row, 'name').focus();
});

document.getElementById('flyerFormCancelBtn').addEventListener('click', () => switchTab('flyers'));

flyerForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const parsed = getDealsFromForm();
  if (parsed.error) {
    parsed.row.open = true;
    dealField(parsed.row, parsed.field).focus();
    showToast(parsed.error, true);
    return;
  }

  const payload = {
    store: { name: flStoreName.value, website: flWebsite.value, flyer_url: flFlyerUrl.value, logo: flLogo },
    title: flTitle.value,
    valid_from: flValidFrom.value,
    valid_to: flValidTo.value,
    sample: flSample.checked,
    pages: flPages,
    deals: parsed.deals
  };

  const mode = flFormMode.value;
  const url = mode === 'create' ? '/api/flyers' : `/api/flyers/${flFormId.value}`;

  let saved = null;
  try {
    saved = await apiJson(url, mode === 'create' ? 'POST' : 'PUT', payload);
  } catch (err) {
    showToast(err.message, true);
    return;
  }

  // The flyer is saved; now send any newly chosen logo / pages. If one of these fails the flyer itself is
  // already in place, so say so and stay on the form (its files are still chosen) instead of losing the work.
  try {
    if (flLogoFile.files[0]) {
      const fd = new FormData();
      fd.append('image', flLogoFile.files[0]);
      await api(`/api/flyers/${saved.flyer_id}/logo`, { method: 'POST', body: fd });
    }
    if (flPagesFile.files.length) {
      const fd = new FormData();
      Array.from(flPagesFile.files).forEach(f => fd.append('images', f));
      await api(`/api/flyers/${saved.flyer_id}/pages`, { method: 'POST', body: fd });
    }
  } catch (err) {
    flFormMode.value = 'edit';       // it exists now: saving again must update it, not create a duplicate
    flFormId.value = saved.flyer_id;
    flyerFormSubmitLabel.textContent = 'Save Changes';
    await loadFlyers().catch(() => {});
    showToast(`Flyer saved, but an image upload failed: ${err.message}`, true);
    return;
  }

  showToast(mode === 'create' ? 'Flyer created' : 'Flyer saved');
  await loadFlyers();
  switchTab('flyers');
});

// ------------------------------------------------------------------
// Auto-Tag Runner
// ------------------------------------------------------------------

const previewAllBtn = document.getElementById('previewAllBtn');
const applyBtn = document.getElementById('applyBtn');
const autotagResults = document.getElementById('autotagResults');

async function runPreview(body) {
  try {
    const results = await apiJson('/api/autotag/preview', 'POST', body);
    lastPreviewBody = body;
    renderDiffResults(results);
    applyBtn.disabled = !results.some(r => r.added.length || r.removed.length);
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderDiffResults(results) {
  autotagResults.innerHTML = '';
  if (results.length === 0) {
    autotagResults.innerHTML = '<p class="admin-diff-none">No dishes to preview.</p>';
    return;
  }
  results.forEach(r => {
    const changed = r.added.length > 0 || r.removed.length > 0;
    const card = document.createElement('div');
    card.className = 'admin-diff-card' + (changed ? '' : ' unchanged');
    const keptTags = r.after.filter(t => !r.added.includes(t));
    card.innerHTML = `
      <div class="admin-diff-name">${escapeHtml(r.name)}</div>
      <div class="admin-diff-tags">
        ${keptTags.map(t => `<span class="admin-diff-tag">${escapeHtml(t)}</span>`).join('')}
        ${r.added.map(t => `<span class="admin-diff-tag added">${escapeHtml(t)}</span>`).join('')}
        ${r.removed.map(t => `<span class="admin-diff-tag removed">${escapeHtml(t)}</span>`).join('')}
        ${!changed ? '<span class="admin-diff-none">no changes</span>' : ''}
      </div>
    `;
    autotagResults.appendChild(card);
  });
}

previewAllBtn.addEventListener('click', () => runPreview({}));
previewSelectedBtn.addEventListener('click', () => runPreview({ dishIds: Array.from(selectedDishIds) }));

applyBtn.addEventListener('click', async () => {
  try {
    const result = await apiJson('/api/autotag/apply', 'POST', lastPreviewBody || {});
    showToast(`Applied: ${result.run.updated} dish(es) updated`);
    renderDiffResults(result.results);
    applyBtn.disabled = true;
    await loadDishes();
  } catch (err) {
    showToast(err.message, true);
  }
});

// ------------------------------------------------------------------
// Tag Rules editor
// ------------------------------------------------------------------

const tagRulesKeywordTags = document.getElementById('tagRulesKeywordTags');
const tagRulesCuisines = document.getElementById('tagRulesCuisines');

async function loadTagRules() {
  tagRulesCache = await api('/api/tag-rules');
  renderTagRulesEditor();
}

function renderRuleSection(container, entries, prefix) {
  container.innerHTML = '';
  Object.entries(entries).forEach(([name, words]) => {
    const card = document.createElement('div');
    card.className = 'admin-rule-card';
    const label = document.createElement('span');
    label.textContent = name;
    const chipContainer = document.createElement('div');
    chipContainer.className = 'admin-chip-input';
    chipContainer.dataset.placeholder = 'Add keyword…';
    card.appendChild(label);
    card.appendChild(chipContainer);
    container.appendChild(card);
    tagRuleChipInputs[`${prefix}.${name}`] = initChipInput(chipContainer, words);
  });
}

function renderTagRulesEditor() {
  tagRuleChipInputs = {};
  renderRuleSection(tagRulesKeywordTags, tagRulesCache.keywordTags, 'keywordTags');
  renderRuleSection(tagRulesCuisines, tagRulesCache.cuisineKeywords, 'cuisineKeywords');
}

document.getElementById('saveTagRulesBtn').addEventListener('click', async () => {
  try {
    const updated = JSON.parse(JSON.stringify(tagRulesCache));
    Object.entries(tagRuleChipInputs).forEach(([key, chip]) => {
      const [section, name] = key.split('.');
      updated[section][name] = chip.getValues();
    });
    await apiJson('/api/tag-rules', 'PUT', updated);
    tagRulesCache = updated;
    showToast('Tag rules saved');
  } catch (err) {
    showToast(err.message, true);
  }
});

// ------------------------------------------------------------------
// Run History
// ------------------------------------------------------------------

const historyTableBody = document.getElementById('historyTableBody');

async function loadHistory() {
  const history = await api('/api/history');
  historyTableBody.innerHTML = '';
  if (history.length === 0) {
    historyTableBody.innerHTML = '<tr><td colspan="5" class="admin-table-empty">No auto-tag runs yet.</td></tr>';
    return;
  }
  history.forEach(h => {
    const tagsApplied = Object.entries(h.tagsApplied || {}).map(([t, c]) => `${t} (${c})`).join(', ') || '—';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${new Date(h.timestamp).toLocaleString()}</td>
      <td>${h.processed}</td>
      <td>${h.updated}</td>
      <td>${h.skipped}</td>
      <td>${escapeHtml(tagsApplied)}</td>
    `;
    historyTableBody.appendChild(tr);
  });
}

// ------------------------------------------------------------------
// Trash (a deleted dish/recipe/restaurant lands here — see admin/lib/trash.js)
// ------------------------------------------------------------------

const trashTableBody = document.getElementById('trashTableBody');
const TRASH_ICON = { dishes: 'restaurant', recipes: 'menu_book', restaurants: 'storefront', flyers: 'local_offer' };
const TRASH_LABEL = { dishes: 'Dish', recipes: 'Recipe', restaurants: 'Restaurant', flyers: 'Flyer' };

// A trashed flyer has no top-level name: it's "<store> - <title>"
function trashItemName(row) {
  const d = row.data;
  if (!d) return '(unreadable)';
  if (d.name) return d.name;
  if (d.store && d.store.name) return d.title ? `${d.store.name} - ${d.title}` : d.store.name;
  return '(unreadable)';
}

function timeAgo(iso) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

async function loadTrash() {
  const rows = await api('/api/trash');
  trashTableBody.innerHTML = '';
  if (rows.length === 0) {
    trashTableBody.innerHTML = '<tr><td colspan="4" class="admin-table-empty">Nothing in the trash.</td></tr>';
    return;
  }
  rows.forEach(row => {
    const tr = document.createElement('tr');
    const name = trashItemName(row);
    tr.innerHTML = `
      <td>${msi(TRASH_ICON[row.type])} ${TRASH_LABEL[row.type]}</td>
      <td class="admin-name-cell">${escapeHtml(name)}</td>
      <td title="${escapeHtml(new Date(row.deleted_at).toLocaleString())}">${timeAgo(row.deleted_at)}</td>
      <td>
        <div class="admin-row-actions">
          <button class="admin-btn admin-btn-small" data-action="restore" data-type="${row.type}" data-filename="${escapeHtml(row.filename)}" type="button">
            <span class="msi" aria-hidden="true">restore_from_trash</span> Restore
          </button>
          <button class="admin-btn admin-btn-icon admin-btn-danger" data-action="purge" data-type="${row.type}" data-filename="${escapeHtml(row.filename)}" title="Delete forever" type="button">${msi('delete_forever')}</button>
        </div>
      </td>
    `;
    trashTableBody.appendChild(tr);
  });
}

trashTableBody.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, type, filename } = btn.dataset;

  try {
    if (action === 'restore') {
      await api(`/api/trash/${type}/${encodeURIComponent(filename)}/restore`, { method: 'POST' });
      showToast('Restored');
      await loadTrash();
      if (type === 'dishes') await loadDishes();
      else if (type === 'recipes') await loadRecipes();
      else if (type === 'flyers') await loadFlyers();
      else await loadRestaurants();
    } else if (action === 'purge') {
      if (!confirm('Delete this forever? This cannot be undone.')) return;
      await api(`/api/trash/${type}/${encodeURIComponent(filename)}`, { method: 'DELETE' });
      showToast('Removed from trash');
      await loadTrash();
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

// ------------------------------------------------------------------
// Back Up Now (data/ + images/ -> backups/<timestamp>/ — see admin/lib/backup.js)
// ------------------------------------------------------------------

document.getElementById('backupNowBtn').addEventListener('click', async () => {
  try {
    const result = await api('/api/backup', { method: 'POST' });
    showToast(`Backed up to backups/${result.timestamp}`);
  } catch (err) {
    showToast(err.message, true);
  }
});

// ------------------------------------------------------------------
// New / Edit Dish form
// ------------------------------------------------------------------

const dishForm = document.getElementById('dishForm');
const dishFormMode = document.getElementById('dishFormMode');
const dishFormId = document.getElementById('dishFormId');
const dishFormTabLabel = document.getElementById('dishFormTabLabel');
const dishFormPanelTitle = document.getElementById('dishFormPanelTitle');
const dishFormSubmitLabel = document.getElementById('dishFormSubmitLabel');
const fName = document.getElementById('fName');
const fDescription = document.getElementById('fDescription');
const fIngredientsEl = document.getElementById('fIngredients');
const fAllergensEl = document.getElementById('fAllergens');
const fTagsEl = document.getElementById('fTags');
const fCaloriesValue = document.getElementById('fCaloriesValue');
const fCaloriesConfidence = document.getElementById('fCaloriesConfidence');
const fProtein = document.getElementById('fProtein');
const fCarbs = document.getElementById('fCarbs');
const fFat = document.getElementById('fFat');
const fFiber = document.getElementById('fFiber');
const fSugar = document.getElementById('fSugar');
const fSodium = document.getElementById('fSodium');
const fRestaurantsEl = document.getElementById('fRestaurants');
const fImage = document.getElementById('fImage');
const fImagePreview = document.getElementById('fImagePreview');

function addRestaurantRow(initial) {
  initial = initial || {};
  const row = document.createElement('div');
  row.className = 'admin-restaurant-row';

  const select = document.createElement('select');
  select.innerHTML = '<option value="">Select restaurant…</option>' +
    restaurantsCache.map(r => `<option value="${escapeHtml(r.place_id)}">${escapeHtml(r.name)}</option>`).join('');
  if (initial.place_id) select.value = initial.place_id;

  const priceInput = document.createElement('input');
  priceInput.type = 'number';
  priceInput.min = '0';
  priceInput.step = '0.01';
  priceInput.placeholder = 'Price';
  if (initial.price != null) priceInput.value = initial.price;

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'admin-btn admin-btn-icon';
  removeBtn.innerHTML = msi('close');
  removeBtn.addEventListener('click', () => row.remove());

  row.appendChild(select);
  row.appendChild(priceInput);
  row.appendChild(removeBtn);
  fRestaurantsEl.appendChild(row);
}

function getRestaurantsFromForm() {
  return Array.from(fRestaurantsEl.children).map(row => {
    const select = row.querySelector('select');
    const priceInput = row.querySelector('input');
    const placeId = select.value;
    const restaurant = restaurantsCache.find(r => r.place_id === placeId);
    if (!placeId) return null;
    return {
      place_id: placeId,
      restaurant_name: (restaurant && restaurant.name) || '',
      price: priceInput.value !== '' ? Number(priceInput.value) : null,
      currency: 'CAD',
      menu_section: null,
      menu_url: (restaurant && restaurant.menu_url) || null,
      restaurant_rating: (restaurant && restaurant.rating) ?? null,
      restaurant_address: (restaurant && restaurant.address) || null,
      restaurant_phone: (restaurant && restaurant.phone) || null,
      restaurant_website: (restaurant && restaurant.website) || null
    };
  }).filter(Boolean);
}

function openDishForm(mode, dish) {
  dishFormMode.value = mode;
  dishFormId.value = dish ? dish.dish_id : '';
  dishFormTabLabel.textContent = mode === 'create' ? 'New Dish' : `Edit: ${dish.name}`;
  dishFormPanelTitle.textContent = dishFormTabLabel.textContent;
  dishFormSubmitLabel.textContent = mode === 'create' ? 'Create Dish' : 'Save Changes';

  fName.value = (dish && dish.name) || '';
  fDescription.value = (dish && dish.description) || '';

  ingredientsChip = initChipInput(fIngredientsEl, (dish && dish.ingredients) || []);
  allergensChip = initChipInput(fAllergensEl, ((dish && dish.allergens) || []).map(a =>
    typeof a === 'string' ? a : (a.name || a.type || a.allergen || '')
  ));
  tagsChip = initChipInput(fTagsEl, (dish && dish.tags) || []);

  const cal = dish && dish.calories;
  const calValue = cal && typeof cal === 'object' ? cal.value : cal;
  const calConfidence = cal && typeof cal === 'object' ? cal.confidence : null;
  fCaloriesValue.value = calValue != null ? calValue : '';
  fCaloriesConfidence.value = calConfidence != null ? calConfidence : 0.8;

  const n = (dish && dish.nutritions) || {};
  fProtein.value = n.protein_g ?? '';
  fCarbs.value = n.carbs_g ?? '';
  fFat.value = n.fat_g ?? '';
  fFiber.value = n.fiber_g ?? '';
  fSugar.value = n.sugar_g ?? '';
  fSodium.value = n.sodium_mg ?? '';

  fRestaurantsEl.innerHTML = '';
  ((dish && dish.restaurants) || []).forEach(addRestaurantRow);

  fImage.value = '';
  const currentImage = dish && dish.images && dish.images[0] && dish.images[0].url;
  if (currentImage) {
    fImagePreview.src = resolveImageUrl(currentImage);
    fImagePreview.hidden = false;
  } else {
    fImagePreview.hidden = true;
  }

  switchTab('dishform');
}

document.getElementById('addRestaurantRowBtn').addEventListener('click', () => addRestaurantRow());
document.getElementById('dishFormCancelBtn').addEventListener('click', () => switchTab('dishes'));

dishForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const fd = new FormData();
  fd.append('name', fName.value);
  fd.append('description', fDescription.value);
  fd.append('ingredients', JSON.stringify(ingredientsChip.getValues()));
  fd.append('allergens', JSON.stringify(allergensChip.getValues()));
  fd.append('tags', JSON.stringify(tagsChip.getValues()));
  fd.append('nutritions', JSON.stringify({
    protein_g: numOrNull(fProtein.value),
    carbs_g: numOrNull(fCarbs.value),
    fat_g: numOrNull(fFat.value),
    fiber_g: numOrNull(fFiber.value),
    sugar_g: numOrNull(fSugar.value),
    sodium_mg: numOrNull(fSodium.value)
  }));
  fd.append('calories_value', fCaloriesValue.value);
  fd.append('calories_confidence', fCaloriesConfidence.value);
  fd.append('restaurants', JSON.stringify(getRestaurantsFromForm()));
  if (fImage.files[0]) fd.append('image', fImage.files[0]);

  const mode = dishFormMode.value;
  const id = dishFormId.value;
  const url = mode === 'create' ? '/api/dishes' : `/api/dishes/${id}`;
  const method = mode === 'create' ? 'POST' : 'PUT';

  try {
    await api(url, { method, body: fd });
    showToast(mode === 'create' ? 'Dish created' : 'Dish saved');
    await loadDishes();
    switchTab('dishes');
  } catch (err) {
    showToast(err.message, true);
  }
});

// ------------------------------------------------------------------
// Init
// ------------------------------------------------------------------

(async function init() {
  try {
    await loadRestaurants();   // also feeds the dish form's "served at" picker
    await loadDishes();
    updateSelectionUI();
  } catch (err) {
    showToast(err.message, true);
  }
})();
