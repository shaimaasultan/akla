// ============================================================
// Flyers & Deals: food and drink deals from store flyers (data/flyers, see Contract.json).
// Part 1 is plain logic (also loaded by Node for testing); part 2 is the browser page.
// ============================================================

// ---- 1. Logic ----
const DEAL_UNIT_LABEL = { ea: '', lb: '/lb', kg: '/kg', '100g': '/100 g' };

function formatMoney(n) {
  return '$' + (Math.round(Number(n) * 100) / 100).toFixed(2);
}

// "$3.47", "$6.97/lb"
function formatDealPrice(deal) {
  return formatMoney(deal.price) + (DEAL_UNIT_LABEL[deal.price_unit] || '');
}

// { amount, pct } when a regular price is known and higher than the sale price, otherwise null
function dealSavings(deal) {
  const reg = deal && deal.regular_price;
  if (typeof reg !== 'number' || typeof deal.price !== 'number' || !(reg > deal.price)) return null;
  return { amount: Math.round((reg - deal.price) * 100) / 100, pct: Math.round((reg - deal.price) / reg * 100) };
}

// A flyer/deal with an end date in the past is no longer on sale. No end date = always shown.
function isDealCurrent(deal, today) {
  return !deal.valid_to || deal.valid_to >= today;
}

function dealMatchesSearch(deal, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [deal.name, deal.brand, deal.description, deal.store_name, deal.category, deal.size,
    ...(deal.tags || []), ...(deal.allergens || [])].filter(Boolean).join(' ').toLowerCase();
  return words.every(w => haystack.includes(w) || (w.length > 3 && w.endsWith('s') && haystack.includes(w.slice(0, -1))));
}

// f = { search, store, category ('all'|'food'|'drink'), today, diabetes: {maxCarbs,maxSugar}|null, fitness: {maxCalories}|null }
// Diabetes / fitness: a deal with no figure to check cannot pass (same rule as dishes and recipes).
function dealPassesFilters(deal, f) {
  if (f.today && !isDealCurrent(deal, f.today)) return false;
  if (f.store && deal.store_name !== f.store) return false;
  if (f.category && f.category !== 'all' && deal.category !== f.category) return false;
  if (f.search && !dealMatchesSearch(deal, f.search)) return false;
  const n = deal.nutrition;
  if (f.diabetes) {
    if (!n || typeof n.carbs_g !== 'number' || typeof n.sugar_g !== 'number') return false;
    if (n.carbs_g > f.diabetes.maxCarbs || n.sugar_g > f.diabetes.maxSugar) return false;
  }
  if (f.fitness && (!n || typeof n.calories !== 'number' || n.calories > f.fitness.maxCalories)) return false;
  return true;
}

const dealByName = (a, b) => a.name.localeCompare(b.name);
const DEAL_SORTS = {
  savings: (a, b) => ((dealSavings(b) || { pct: -1 }).pct - (dealSavings(a) || { pct: -1 }).pct) || dealByName(a, b),
  price: (a, b) => a.price - b.price || dealByName(a, b),
  calories: (a, b) => ((a.nutrition && a.nutrition.calories) ?? Infinity) - ((b.nutrition && b.nutrition.calories) ?? Infinity) || dealByName(a, b),
  name: dealByName,
  store: (a, b) => a.store_name.localeCompare(b.store_name) || dealByName(a, b)
};

function filterDeals(deals, f, sort = 'savings') {
  return (deals || []).filter(d => dealPassesFilters(d, f)).sort(DEAL_SORTS[sort] || DEAL_SORTS.savings);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { formatDealPrice, dealSavings, isDealCurrent, dealMatchesSearch, dealPassesFilters, filterDeals, DEAL_SORTS };
}

// ---- 2. Browser part ----
if (typeof document !== 'undefined') (function flyersUi() {
  const $ = id => document.getElementById(id);
  const STATE_KEY = 'akla_flyer_state';
  const SORT_KEY = 'akla_flyer_sort';
  const emptyState = () => ({ search: '', store: null, category: 'all' });

  let state = emptyState();
  try {
    const saved = JSON.parse(sessionStorage.getItem(STATE_KEY));
    if (saved && typeof saved === 'object') state = { ...emptyState(), ...saved };
  } catch (e) { /* no saved state */ }
  if (!['all', 'food', 'drink'].includes(state.category)) state.category = 'all';
  let sort = 'savings';
  try { const s = sessionStorage.getItem(SORT_KEY); if (s && DEAL_SORTS[s]) sort = s; } catch (e) { /* default */ }
  const save = () => { try { sessionStorage.setItem(STATE_KEY, JSON.stringify(state)); sessionStorage.setItem(SORT_KEY, sort); } catch (e) { /* not saved */ } };
  const hasAny = () => !!state.search || !!state.store || state.category !== 'all';

  let index = null;
  async function ensureIndex() {
    if (!index) index = await loadFlyerIndex();
    return index;
  }

  const todayStr = () => new Date().toLocaleDateString('en-CA');   // YYYY-MM-DD in the visitor's own timezone
  const activeFilters = () => ({ ...state, today: todayStr(), diabetes: diabetesFilter(), fitness: fitnessFilter() });
  const currentDeals = () => index.deals.filter(d => isDealCurrent(d, todayStr()));
  const currentFlyers = () => index.flyers.filter(f => isDealCurrent(f, todayStr()));

  const shortDate = ymd => {
    const [y, m, d] = String(ymd).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  };
  function validityText(item) {
    if (item.sample) return 'Sample data';
    if (item.valid_from && item.valid_to) return `Valid ${shortDate(item.valid_from)} – ${shortDate(item.valid_to)}`;
    if (item.valid_to) return `Until ${shortDate(item.valid_to)}`;
    return '';
  }

  // Same rule as dishHealthBadge / recipeHealthBadge: shown only when every active mode is met
  function dealHealthBadge(deal) {
    const dOn = diabetes.on, fOn = !!fitnessFilter();
    if (!dOn && !fOn) return '';
    const n = deal.nutrition;
    if (dOn && !(n && typeof n.carbs_g === 'number' && typeof n.sugar_g === 'number' &&
      n.carbs_g <= diabetes.maxCarbs && n.sugar_g <= diabetes.maxSugar)) return '';
    if (fOn && !(n && typeof n.calories === 'number' && n.calories <= fitness.perMeal)) return '';
    const parts = [];
    if (dOn) parts.push(`carbs ≤${diabetes.maxCarbs} g, sugar ≤${diabetes.maxSugar} g`);
    if (fOn) parts.push(`≤${fitness.perMeal} kcal/meal`);
    return `<span class="limits-badge" title="Meets: ${escapeHtml(parts.join(' and '))}">${msi('check_circle')} Within your limits</span>`;
  }

  function priceRowHtml(deal) {
    const s = dealSavings(deal);
    return `
      <div class="deal-price-row">
        <span class="deal-price">${escapeHtml(formatDealPrice(deal))}</span>
        ${s ? `<span class="deal-was" title="Regular price">${escapeHtml(formatMoney(deal.regular_price))}</span>
               <span class="deal-save">Save ${s.pct}%</span>` : ''}
      </div>`;
  }

  // The store's uploaded logo, or a two-letter monogram when there isn't one (or the file is missing:
  // onerror removes the <img>, which lets the monogram show — see .store-badge in ui-modern.css)
  function storeBadgeHtml(name, logo) {
    const words = String(name || '?').split(/\s+/).filter(Boolean);
    const initials = (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
    const src = logo && safeUrl(logo);
    return `<span class="store-badge">${src ? `<img class="store-logo" src="${src}" alt="${escapeHtml(name)} logo" loading="lazy" onerror="this.remove()">` : ''}<span class="store-mono" aria-hidden="true">${escapeHtml(initials)}</span></span>`;
  }

  const categoryLabel = c => c === 'drink' ? 'Drinks' : 'Food';
  const categoryIcon = c => c === 'drink' ? 'local_cafe' : 'restaurant';
  const sampleBadge = deal => deal.sample
    ? `<span class="deal-sample" title="Example item and price, not a real offer">Sample</span>` : '';

  function cardHtml(deal) {
    const n = deal.nutrition;
    const kcal = n && typeof n.calories === 'number'
      ? `<span title="Calories per serving (${escapeHtml(n.serving || 'serving')})">${msi('local_fire_department')} ${n.calories} kcal</span>` : '';
    const badge = dealHealthBadge(deal);
    return `
      <a class="deal-card" role="listitem" href="#/deal/${encodeURIComponent(deal.deal_id)}">
        <div class="deal-card-top">
          <span class="deal-store">${storeBadgeHtml(deal.store_name, deal.store_logo)} ${escapeHtml(deal.store_name)}</span>
          ${sampleBadge(deal)}
        </div>
        <h4 class="deal-name">${escapeHtml(deal.name)}</h4>
        ${deal.size ? `<div class="deal-size">${escapeHtml(deal.size)}</div>` : ''}
        ${priceRowHtml(deal)}
        <div class="deal-card-meta">
          <span>${msi(categoryIcon(deal.category))} ${categoryLabel(deal.category)}</span>
          ${kcal}
          ${!deal.sample && deal.valid_to ? `<span>${msi('schedule')} Ends ${escapeHtml(shortDate(deal.valid_to))}</span>` : ''}
        </div>
        ${badge ? `<div class="deal-card-badges">${badge}</div>` : ''}
      </a>`;
  }

  // ---- the chips beside the heading ----
  function renderChips() {
    const bar = $('flyerChips');
    if (!bar) return;
    bar.innerHTML = '';
    const add = (html, onClose) => bar.appendChild(createFilterChip(html, () => { onClose(); save(); renderFlyersPage(); }));
    if (state.store) add(`${msi('storefront')} ${escapeHtml(state.store)}`, () => { state.store = null; });
    if (state.category !== 'all') add(`${msi(categoryIcon(state.category))} ${categoryLabel(state.category)} only`, () => { state.category = 'all'; });
    if (state.search) add(`${msi('search')} "${escapeHtml(state.search)}"`, () => { state.search = ''; });
    if (diabetesFilter()) bar.appendChild(createFilterChip(`${msi('glucose')} ${escapeHtml(diabetesChipText())}`, () => setDiabetes({ on: false })));
    if (fitnessFilter()) bar.appendChild(createFilterChip(`${msi('fitness_center')} ${escapeHtml(fitnessChipText())}`, () => setFitness({ on: false })));
    if (!hasAny() && !diabetesFilter() && !fitnessFilter()) bar.innerHTML = '<span class="no-filters-text">No filters applied</span>';
    const clear = $('flyerClearBtn');
    if (clear) { clear.disabled = !hasAny(); clear.classList.toggle('has-filters', hasAny()); }
  }

  // ---- store strip: one card per current flyer; clicking filters to that store ----
  function renderStores() {
    const wrap = $('flyerStores');
    if (!wrap) return;
    const counts = {};
    currentDeals().forEach(d => { counts[d.store_name] = (counts[d.store_name] || 0) + 1; });
    wrap.innerHTML = currentFlyers().map(f => {
      const active = state.store === f.store_name;
      const link = f.flyer_url && safeUrl(f.flyer_url);
      const dates = validityText(f);
      return `
        <div class="flyer-store${active ? ' is-active' : ''}">
          <button class="flyer-store-btn" type="button" data-store="${escapeHtml(f.store_name)}" aria-pressed="${active}">
            ${storeBadgeHtml(f.store_name, f.store_logo)}
            <span class="flyer-store-name">${escapeHtml(f.store_name)}</span>
            <span class="flyer-store-count">${counts[f.store_name] || 0}</span>
          </button>
          <div class="flyer-store-sub">${escapeHtml(f.title)}${dates ? ` · ${escapeHtml(dates)}` : ''}</div>
          <div class="flyer-store-links">
            ${(f.pages || []).length ? `<a class="flyer-store-link" href="#/flyer/${encodeURIComponent(f.flyer_id)}">${msi('photo_library')} Flyer pages (${f.pages.length})</a>` : ''}
            ${link ? `<a class="flyer-store-link" href="${link}" target="_blank" rel="noopener noreferrer">${msi('open_in_new')} Official flyer</a>` : ''}
          </div>
        </div>`;
    }).join('');
    wrap.querySelectorAll('.flyer-store-btn').forEach(btn => {
      btn.onclick = () => {
        state.store = state.store === btn.dataset.store ? null : btn.dataset.store;
        save();
        renderFlyersPage();
      };
    });
  }

  function syncControls() {
    const box = $('flyerSearchBox');
    if (box && document.activeElement !== box && box.value !== state.search) box.value = state.search;
    const sel = $('flyerSortSelect');
    if (sel) sel.value = sort;
    document.querySelectorAll('#flyerCategory button').forEach(b => {
      const on = b.dataset.category === state.category;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  let flyerPageNo = 1;
  let pagingKey = '';

  async function renderFlyersPage() {
    const results = $('flyerResults');
    if (!results) return;
    syncControls();
    renderChips();
    try { await ensureIndex(); } catch (e) {
      results.innerHTML = '<div class="empty-state"><div>Couldn\'t load the flyers.</div></div>';
      return;
    }
    if (currentRoute.view !== 'flyers') return;   // navigated away while loading

    renderStores();
    const all = currentDeals();
    const filters = activeFilters();
    const rows = filterDeals(all, filters, sort);

    const countEl = $('flyerResultsCount');
    if (countEl) {
      countEl.textContent = (hasAny() || filters.diabetes || filters.fitness) ? `${rows.length} of ${all.length} deals` : `${all.length} deals`;
    }
    const notice = $('flyerNotice');
    if (notice) notice.hidden = !all.some(d => d.sample);

    const key = JSON.stringify([state, sort, viewMode, filters.diabetes, filters.fitness]);
    if (key !== pagingKey) { pagingKey = key; flyerPageNo = 1; }
    const limit = flyerPageNo * PAGE_SIZE;

    if (!rows.length) {
      const relax = [filters.diabetes && 'relax the diabetes limits', filters.fitness && 'relax the fitness target'].filter(Boolean).join(' or ');
      results.innerHTML = `
        <div class="empty-state recipe-empty">
          <div class="empty-state-icon">${msi('search_off')}</div>
          <div>${all.length ? 'No deals match your search and filters.' : 'There are no current flyer deals yet.'}</div>
          ${all.length ? `<div class="recipe-empty-hint">Try a different search or store${relax ? `, or ${relax}` : ''}. Deals with no nutrition figures are hidden while Diabetes- or Fitness-friendly is on.</div>` : ''}
        </div>`;
      return;
    }
    const remaining = rows.length - Math.min(rows.length, limit);
    results.innerHTML = `
      <div class="deal-grid${viewMode === 'list' ? ' deal-list' : ''}" role="list">${rows.slice(0, limit).map(cardHtml).join('')}</div>
      ${remaining > 0 ? `<div class="load-more-wrap"><button id="flyerLoadMoreBtn" class="load-more-btn" type="button">Load More (${remaining} remaining)</button></div>` : ''}`;
    const more = $('flyerLoadMoreBtn');
    if (more) more.onclick = () => { flyerPageNo += 1; renderFlyersPage(); };
  }

  // ---- one deal ----
  async function renderDealPage(id) {
    const wrap = $('dealPage');
    if (!wrap) return;
    wrap.innerHTML = '<div class="view-panel"><div class="skeleton-detail"><div class="skeleton-line skeleton-line-title" style="width:50%;height:24px;"></div><div class="skeleton-line" style="width:80%;"></div></div></div>';
    try { await ensureIndex(); } catch (e) { /* shown below */ }
    if (currentRoute.view !== 'deal' || currentRoute.id !== id) return;
    const deal = index && index.deals.find(d => d.deal_id === id);
    if (!deal) {
      wrap.innerHTML = '<div class="view-panel"><div class="empty-state"><div>That deal couldn\'t be found.</div></div></div>';
      return;
    }
    document.title = `${deal.name} – Akla`;

    const s = dealSavings(deal);
    const dates = validityText(deal);
    const link = deal.flyer_url && safeUrl(deal.flyer_url);
    const site = deal.store_website && safeUrl(deal.store_website);
    const tags = (deal.tags || []).map(t => `<span class="recipe-tag">${escapeHtml(t)}</span>`).join('');
    const allergens = (deal.allergens || []).map(a => `<span class="recipe-allergen">${msi('warning')} ${escapeHtml(a)}</span>`).join('');
    const badge = dealHealthBadge(deal);
    const nutritionBody = nutritionBodyHtml(deal.nutrition && deal.nutrition.calories, deal.nutrition);   // ui-render.js
    const serving = deal.nutrition && deal.nutrition.serving;

    wrap.innerHTML = `
      <div class="view-panel deal-hero">
        <div class="deal-hero-top">
          <span class="deal-store">${storeBadgeHtml(deal.store_name, deal.store_logo)} ${escapeHtml(deal.store_name)}</span>
          ${sampleBadge(deal)}
        </div>
        <h2 class="deal-hero-name">${escapeHtml(deal.name)}</h2>
        ${deal.brand ? `<div class="deal-size">${escapeHtml(deal.brand)}</div>` : ''}
        ${deal.size ? `<div class="deal-size">${escapeHtml(deal.size)}</div>` : ''}
        ${priceRowHtml(deal)}
        ${s ? `<div class="deal-save-line">You save ${escapeHtml(formatMoney(s.amount))} vs. the regular price.</div>` : ''}
        ${badge ? `<div class="deal-card-badges">${badge}</div>` : ''}
        ${deal.description ? `<p class="deal-desc">${escapeHtml(deal.description)}</p>` : ''}
        <div class="deal-card-meta">
          <span>${msi(categoryIcon(deal.category))} ${categoryLabel(deal.category)}</span>
          ${dates ? `<span>${msi('schedule')} ${escapeHtml(dates)}</span>` : ''}
        </div>
        ${tags ? `<div class="recipe-card-tags">${tags}</div>` : ''}
        ${allergens ? `<div class="deal-allergens">${allergens}</div>` : ''}
      </div>
      ${nutritionBody ? `
      <div class="view-panel">
        <h3>${msi('nutrition')} Nutrition <span class="nutrition-note">per serving${serving ? ` (${escapeHtml(serving)})` : ''} · estimated</span></h3>
        ${nutritionBody}
      </div>` : ''}
      <div class="view-panel">
        <h3>${msi('local_offer')} Where to get it</h3>
        <div class="deal-where">
          <strong>${escapeHtml(deal.store_name)}</strong>
          <div class="deal-where-links">
            ${link ? `<a class="restaurant-link" href="${link}" target="_blank" rel="noopener noreferrer">${msi('open_in_new')} Open the official flyer</a>` : ''}
            ${site ? `<a class="restaurant-link" href="${site}" target="_blank" rel="noopener noreferrer">${msi('language')} Store website</a>` : ''}
          </div>
        </div>
        ${deal.sample ? `<p class="deal-disclaimer">${msi('info')} This is a sample deal: the item and price are examples, not a real offer. Check the store's official flyer for current deals and prices, which vary by location.</p>`
                      : `<p class="deal-disclaimer">${msi('info')} Prices and availability vary by store location and can change: check the store's flyer before you go.</p>`}
      </div>`;
  }

  // ---- one flyer: the store's own pages, credited to the store ----
  async function renderFlyerPage(id) {
    const wrap = $('flyerPage');
    if (!wrap) return;
    wrap.innerHTML = '<div class="view-panel"><div class="skeleton-detail"><div class="skeleton-line skeleton-line-title" style="width:50%;height:24px;"></div><div class="skeleton-line" style="width:80%;"></div></div></div>';
    try { await ensureIndex(); } catch (e) { /* shown below */ }
    if (currentRoute.view !== 'flyer' || currentRoute.id !== id) return;
    const flyer = index && index.flyers.find(f => f.flyer_id === id);
    if (!flyer) {
      wrap.innerHTML = '<div class="view-panel"><div class="empty-state"><div>That flyer couldn\'t be found.</div></div></div>';
      return;
    }
    document.title = `${flyer.store_name} flyer – Akla`;

    const dates = validityText(flyer);
    const ended = !isDealCurrent(flyer, todayStr());
    const link = flyer.flyer_url && safeUrl(flyer.flyer_url);
    const dealCount = index.deals.filter(d => d.flyer_id === flyer.flyer_id).length;
    const pages = (flyer.pages || []).map(p => safeUrl(p)).filter(Boolean);
    const store = escapeHtml(flyer.store_name);

    wrap.innerHTML = `
      <div class="view-panel flyer-view-head">
        <div class="flyer-view-title">
          ${storeBadgeHtml(flyer.store_name, flyer.store_logo)}
          <div>
            <h2 class="deal-hero-name">${store}</h2>
            <div class="deal-size">${escapeHtml(flyer.title)}${dates ? ` · ${escapeHtml(dates)}` : ''}</div>
          </div>
        </div>
        ${ended ? `<p class="deal-disclaimer">${msi('schedule')} This flyer has ended.</p>` : ''}
        <div class="deal-where-links">
          ${dealCount ? `<button id="flyerSeeDealsBtn" class="restaurant-link flyer-link-btn" type="button">${msi('local_offer')} See the ${dealCount} deal${dealCount === 1 ? '' : 's'} from this flyer</button>` : ''}
          ${link ? `<a class="restaurant-link" href="${link}" target="_blank" rel="noopener noreferrer">${msi('open_in_new')} Open the official flyer</a>` : ''}
        </div>
        <p class="deal-disclaimer">${msi('info')} Flyer pages and the logo belong to ${store} and are shown here for reference, credited to the store. Prices and availability vary by store location and can change: check the official flyer before you go.</p>
      </div>
      <div class="view-panel">
        <h3>${msi('photo_library')} Flyer pages</h3>
        ${pages.length ? `<div class="flyer-pages">${pages.map((src, i) => `
          <a class="flyer-page" href="${src}" target="_blank" rel="noopener noreferrer" title="Open page ${i + 1} full size">
            <img class="flyer-page-img" src="${src}" alt="${store} flyer, page ${i + 1} of ${pages.length}" loading="lazy" onerror="this.closest('.flyer-page').remove()">
            <span class="flyer-page-num">Page ${i + 1}</span>
          </a>`).join('')}</div>`
          : `<p class="deal-disclaimer">${msi('info')} No flyer pages have been added for this flyer yet.</p>`}
      </div>`;

    const seeDeals = $('flyerSeeDealsBtn');
    if (seeDeals) seeDeals.onclick = () => { state = { ...emptyState(), store: flyer.store_name }; save(); navigate('flyers'); };
  }

  // ---- wiring ----
  const box = $('flyerSearchBox');
  if (box) box.addEventListener('input', () => { state.search = box.value.trim(); save(); renderFlyersPage(); });
  const sel = $('flyerSortSelect');
  if (sel) sel.onchange = () => { sort = sel.value; save(); renderFlyersPage(); };
  document.querySelectorAll('#flyerCategory button').forEach(b => {
    b.onclick = () => { state.category = b.dataset.category; save(); renderFlyersPage(); };
  });
  const clear = $('flyerClearBtn');
  if (clear) clear.onclick = () => { state = emptyState(); save(); renderFlyersPage(); };

  window.renderFlyersPage = renderFlyersPage;
  window.renderDealPage = renderDealPage;
  window.renderFlyerPage = renderFlyerPage;
})();
