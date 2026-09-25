const fs = require("fs");
const path = require("path");
const { writeJsonAtomic } = require("./atomicWrite.js");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const FLYER_DIR = path.join(REPO_ROOT, "data", "flyers");
const GLOBAL_FLYERS_PATH = path.join(FLYER_DIR, "global-flyers.json");

const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = new Set(["food", "drink"]);
const UNITS = new Set(["ea", "lb", "kg", "100g"]);
// Uploaded store logos and flyer page images live in these two folders only (the admin panel chooses the
// file names), so a flyer file can't point at an arbitrary path or a javascript: URL
const LOGO_RE = /^\.\/images\/stores\/[A-Za-z0-9_-]{1,100}\.(png|jpg|webp|gif)$/;
const PAGE_RE = /^\.\/images\/flyers\/[A-Za-z0-9_-]{1,100}\.(png|jpg|webp|gif)$/;
const MAX_PAGES = 30;

function isFlyerFile(name) {
  return /^flyer_[A-Za-z0-9_-]+\.json$/.test(name);
}

// Ids arrive in URLs (/api/flyers/:id), so they must not be able to point outside data/flyers
function flyerFilePath(flyerId) {
  if (typeof flyerId !== "string" || !/^flyer_[A-Za-z0-9_-]{1,100}$/.test(flyerId)) {
    const err = new Error("Invalid id");
    err.status = 400;
    throw err;
  }
  return path.join(FLYER_DIR, `${flyerId}.json`);
}

// flyer_007 -> the next free flyer_NNN (three digits, like the dish ids)
function nextFlyerId(flyerIds) {
  let max = 0;
  for (const id of flyerIds) {
    const m = /^flyer_(\d+)$/.exec(id || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `flyer_${String(max + 1).padStart(3, "0")}`;
}

// flyer_007 -> "f007": deal ids inside it look like f007_d01, so they can't collide with another flyer's
function dealIdPrefix(flyerId) {
  return "f" + String(flyerId).replace(/^flyer_/, "");
}

function readFlyerFiles() {
  if (!fs.existsSync(FLYER_DIR)) return [];
  return fs.readdirSync(FLYER_DIR)
    .filter(isFlyerFile)
    .sort()
    .map(f => ({ file: f, flyer: JSON.parse(fs.readFileSync(path.join(FLYER_DIR, f), "utf8")) }));
}

// Returns a list of problems with one flyer file (empty = fine). Flyers are hand-edited, so a typo
// should fail the rebuild loudly here rather than break the public page later.
function validateFlyer(flyer, file) {
  const errs = [];
  const at = msg => errs.push(`${file}: ${msg}`);
  if (!flyer || typeof flyer !== "object") return [`${file}: not an object`];
  if (!ID_RE.test(flyer.flyer_id || "")) at("flyer_id is missing or has invalid characters");
  if (!flyer.store || typeof flyer.store.name !== "string" || !flyer.store.name.trim()) at("store.name is required");
  for (const key of ["website", "flyer_url"]) {
    const v = flyer.store && flyer.store[key];
    if (v != null && !/^https?:\/\//i.test(v)) at(`store.${key} must be an http(s) URL or null`);
  }
  if (flyer.store && flyer.store.logo != null && !LOGO_RE.test(flyer.store.logo)) at("store.logo must be an uploaded image under ./images/stores/ or null");
  if (flyer.pages != null) {
    if (!Array.isArray(flyer.pages) || flyer.pages.length > MAX_PAGES) at(`pages must be a list of at most ${MAX_PAGES} images`);
    else if (flyer.pages.some(p => !PAGE_RE.test(p))) at("every page must be an uploaded image under ./images/flyers/");
  }
  for (const key of ["valid_from", "valid_to"]) {
    if (flyer[key] != null && !DATE_RE.test(flyer[key])) at(`${key} must be YYYY-MM-DD or null`);
  }
  if (DATE_RE.test(flyer.valid_from || "") && DATE_RE.test(flyer.valid_to || "") && flyer.valid_from > flyer.valid_to) {
    at("valid_from is after valid_to");
  }
  if (!Array.isArray(flyer.deals)) return errs.concat(`${file}: deals must be an array`);
  flyer.deals.forEach((d, i) => {
    const where = `deals[${i}]`;
    if (!ID_RE.test(d.deal_id || "")) at(`${where}.deal_id is missing or has invalid characters`);
    if (typeof d.name !== "string" || !d.name.trim()) at(`${where}.name is required`);
    if (!CATEGORIES.has(d.category)) at(`${where}.category must be "food" or "drink"`);
    if (!Number.isFinite(d.price) || !(d.price >= 0)) at(`${where}.price must be a number`);
    if (!UNITS.has(d.price_unit)) at(`${where}.price_unit must be one of ${[...UNITS].join(", ")}`);
    if (d.regular_price != null && !Number.isFinite(d.regular_price)) at(`${where}.regular_price must be a number or null`);
    if (d.nutrition != null) {
      for (const k of ["calories", "carbs_g", "sugar_g", "protein_g", "fat_g"]) {
        if (d.nutrition[k] != null && !Number.isFinite(d.nutrition[k])) at(`${where}.nutrition.${k} must be a number or null`);
      }
    }
  });
  return errs;
}

// Regenerates data/flyers/global-flyers.json from the per-flyer files: the flyers (without their
// deals) plus every deal flattened with the store name attached, so the site loads one file.
function rebuildFlyerIndex() {
  const files = readFlyerFiles();
  const problems = files.flatMap(({ file, flyer }) => validateFlyer(flyer, file));
  const seen = new Set();
  for (const { file, flyer } of files) {
    for (const d of flyer.deals || []) {
      if (seen.has(d.deal_id)) problems.push(`${file}: duplicate deal_id ${d.deal_id}`);
      seen.add(d.deal_id);
    }
  }
  if (problems.length) {
    const err = new Error("Flyer data has problems:\n  " + problems.join("\n  "));
    err.problems = problems;
    throw err;
  }

  const flyers = [];
  const deals = [];
  const tags = new Set();
  for (const { flyer } of files) {
    flyers.push({
      flyer_id: flyer.flyer_id,
      store_name: flyer.store.name,
      store_website: flyer.store.website || null,
      flyer_url: flyer.store.flyer_url || null,
      store_logo: flyer.store.logo || null,
      pages: flyer.pages || [],
      title: flyer.title || "Flyer",
      valid_from: flyer.valid_from || null,
      valid_to: flyer.valid_to || null,
      sample: flyer.sample === true,
      deals_count: flyer.deals.length
    });
    for (const d of flyer.deals) {
      (d.tags || []).forEach(t => tags.add(t));
      deals.push({
        ...d,
        flyer_id: flyer.flyer_id,
        store_name: flyer.store.name,
        store_website: flyer.store.website || null,
        flyer_url: flyer.store.flyer_url || null,
        store_logo: flyer.store.logo || null,
        valid_from: flyer.valid_from || null,
        valid_to: flyer.valid_to || null,
        sample: flyer.sample === true
      });
    }
  }
  const index = { flyers, deals, tags: [...tags].sort() };
  writeJsonAtomic(GLOBAL_FLYERS_PATH, index, { trailingNewline: true });
  return { flyers: flyers.length, deals: deals.length };
}

module.exports = { rebuildFlyerIndex, validateFlyer, readFlyerFiles, flyerFilePath, nextFlyerId, dealIdPrefix, FLYER_DIR,
                   LOGO_RE, PAGE_RE, MAX_PAGES };

// `node admin/lib/rebuildFlyerIndex.js` (or `npm run rebuild-flyers`)
if (require.main === module) {
  try {
    const r = rebuildFlyerIndex();
    console.log(`Rebuilt data/flyers/global-flyers.json: ${r.flyers} flyers, ${r.deals} deals`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
