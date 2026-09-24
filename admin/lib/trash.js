// A deleted dish/recipe/restaurant goes here instead of being erased outright, so a wrong click (or
// the wrong row's confirm) is recoverable from the admin panel's Trash tab instead of needing a git
// history dive. Not committed to git (see .gitignore) — it's a local undo buffer, not an archive.
const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const TRASH_DIR = path.join(REPO_ROOT, "data", ".trash");
const TYPES = new Set(["dishes", "recipes", "restaurants", "flyers"]);

function checkType(type) {
  if (!TYPES.has(type)) {
    const err = new Error("Invalid trash type");
    err.status = 400;
    throw err;
  }
  return type;
}

// Filenames here are our own (moveToTrash's own timestamp scheme), but they still arrive back in
// URLs (restore/purge), so they get the same strict check as every other id in this app.
function checkTrashFilename(filename) {
  if (typeof filename !== "string" || !/^[A-Za-z0-9_-]{1,150}\.json$/.test(filename)) {
    const err = new Error("Invalid filename");
    err.status = 400;
    throw err;
  }
  return filename;
}

function trashSubdir(type) {
  const dir = path.join(TRASH_DIR, checkType(type));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function trashFilePath(type, filename) {
  return path.join(trashSubdir(type), checkTrashFilename(filename));
}

// Moves filePath into data/.trash/<type>/, tagged with when it was deleted so restoring can't
// collide with a same-named item still (or again) in the real folder.
function moveToTrash(type, filePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(trashSubdir(type), `${path.basename(filePath, ".json")}__${stamp}.json`);
  fs.renameSync(filePath, dest);
  return path.basename(dest);
}

// Every trashed item across all three types, newest first. Each entry carries the file's own
// content (so the admin panel can show its name) alongside where and when it was deleted.
function listTrash() {
  const rows = [];
  for (const type of TYPES) {
    const dir = trashSubdir(type);
    for (const filename of fs.readdirSync(dir).filter(f => f.endsWith(".json"))) {
      let data = null;
      try { data = JSON.parse(fs.readFileSync(path.join(dir, filename), "utf8")); } catch (e) { /* skip unreadable */ }
      const deleted_at = fs.statSync(path.join(dir, filename)).mtime.toISOString();
      rows.push({ type, filename, deleted_at, data });
    }
  }
  rows.sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  return rows;
}

module.exports = { moveToTrash, listTrash, trashFilePath, checkType, checkTrashFilename, TRASH_DIR, TYPES };
