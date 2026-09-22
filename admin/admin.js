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
let selectedDishIds = new Set();
let tagRulesCache = null;
let tagRuleChipInputs = {};
let lastPreviewBody = null;

// dish-form chip inputs (re-created each time the form opens)
let ingredientsChip, allergensChip, tagsChip;

// ------------------------------------------------------------------
// Tab switching
// ------------------------------------------------------------------

const tabButtons = document.querySelectorAll('.admin-tab');
const panels = {
  dishes: document.getElementById('tab-dishes'),
  autotag: document.getElementById('tab-autotag'),
  tagrules: document.getElementById('tab-tagrules'),
  history: document.getElementById('tab-history'),
  dishform: document.getElementById('tab-dishform')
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
      if (!confirm(`Delete "${dish ? dish.name : id}"? This cannot be undone.`)) return;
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
    restaurantsCache = await api('/api/restaurants');
    await loadDishes();
    updateSelectionUI();
  } catch (err) {
    showToast(err.message, true);
  }
})();
