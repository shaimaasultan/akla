// ============================================================
// Votes: a thumbs-up on every dish, recipe and drink.
// The totals are shared and live on the server (GET/POST /api/votes, saved in data/votes.json);
// this browser remembers which items it has voted for, so it gives one vote per item and a second
// click takes the vote back. Where there is no server (a plain static host) the buttons and the
// "Most voted" sort simply don't appear.
// ============================================================
const votes = (function () {
  const MINE_KEY = 'akla_my_votes';
  let counts = {};
  let available = false;
  let mine = new Set();
  try { mine = new Set(JSON.parse(localStorage.getItem(MINE_KEY)) || []); } catch (e) { /* none yet */ }
  const saveMine = () => { try { localStorage.setItem(MINE_KEY, JSON.stringify([...mine])); } catch (e) { /* not saved */ } };

  const count = id => counts[id] || 0;
  const has = id => mine.has(id);

  const label = id => has(id) ? 'Remove your vote' : 'Vote for this';

  // The button used on cards and pages. `extra` is an extra class (e.g. detail-vote-btn).
  function buttonHtml(id, extra) {
    if (!available) return '';
    const n = count(id);
    return `<button class="vote-btn${extra ? ' ' + extra : ''}${has(id) ? ' active' : ''}" type="button" data-vote-id="${escapeHtml(id)}" ` +
      `aria-pressed="${has(id)}" aria-label="${label(id)}" title="${label(id)} (${n} vote${n === 1 ? '' : 's'})">` +
      `${msi('thumb_up')}<span class="vote-count">${n}</span></button>`;
  }

  // Bring every button on the page for this id (or for all ids) in step with the numbers
  function refresh(id) {
    const sel = id ? `.vote-btn[data-vote-id="${CSS.escape(id)}"]` : '.vote-btn[data-vote-id]';
    document.querySelectorAll(sel).forEach(btn => {
      const bid = btn.dataset.voteId;
      const n = count(bid);
      btn.classList.toggle('active', has(bid));
      btn.setAttribute('aria-pressed', String(has(bid)));
      btn.setAttribute('aria-label', label(bid));
      btn.title = `${label(bid)} (${n} vote${n === 1 ? '' : 's'})`;
      const c = btn.querySelector('.vote-count');
      if (c) c.textContent = n;
    });
  }

  async function load() {
    try {
      const res = await fetch('/api/votes', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not a votes file');
      counts = data;
      available = true;
    } catch (e) {
      available = false;
    }
    // no server, no "Most voted" sort — hidden rather than removed, so it can reappear if a later
    // load() succeeds (removing it would be permanent even after voting itself recovers)
    document.querySelectorAll('option[value="votes"]').forEach(o => { o.hidden = !available; o.disabled = !available; });
    refresh();
    return available;
  }

  // Vote, or take the vote back. The button changes at once; the server has the final say on the total.
  const busy = new Set();
  async function toggle(id) {
    if (busy.has(id)) return;
    // `available` only reflects the last check, which can go stale (the server was briefly
    // unreachable, the tab sat in the background through a restart, ...) — without this, one bad
    // check would silently disable every vote button for the rest of the page's life. Recheck
    // before giving up, so voting recovers on its own once the server answers again.
    if (!available) { await load(); if (!available) return; }
    busy.add(id);
    const adding = !has(id);
    if (adding) mine.add(id); else mine.delete(id);
    counts[id] = Math.max(0, count(id) + (adding ? 1 : -1));
    saveMine();
    refresh(id);
    try {
      const res = await fetch('/api/votes/' + encodeURIComponent(id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delta: adding ? 1 : -1 })
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      counts[id] = (await res.json()).count;
    } catch (e) {
      // not saved: put it back the way it was
      if (adding) mine.delete(id); else mine.add(id);
      counts[id] = Math.max(0, count(id) + (adding ? -1 : 1));
      saveMine();
    } finally {
      busy.delete(id);
      refresh(id);
    }
  }

  // One handler for every vote button, however the cards are (re)built. It must not open the card
  // or follow a recipe card's link.
  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('.vote-btn[data-vote-id]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    toggle(btn.dataset.voteId);
  });

  // Totals change while the page is open (other people voting): pick them up when you come back to
  // it. This also runs while `available` is false, so voting can recover on its own if the earlier
  // check merely caught the server between restarts, instead of staying broken until a reload.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });

  const ready = load();
  return { ready, load, count, has, buttonHtml, refresh, get available() { return available; } };
})();
