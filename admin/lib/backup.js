// Copies data/ and images/ to a timestamped folder under backups/, as a local safety net between
// commits. Not a replacement for git (that's the permanent history) — this is for the gap git
// doesn't cover: whatever you've changed since your last "commit and push".
//
//   npm run backup            from the command line
//   POST /api/backup          "Back Up Now" button in the admin panel
const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const BACKUPS_DIR = path.join(REPO_ROOT, "backups");
const MAX_BACKUPS = 10; // oldest are pruned so this can't grow without bound

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

function pruneOldBackups() {
  if (!fs.existsSync(BACKUPS_DIR)) return;
  const stamps = fs.readdirSync(BACKUPS_DIR).filter(f => /^\d{4}-\d{2}-\d{2}T/.test(f)).sort();
  while (stamps.length > MAX_BACKUPS) {
    fs.rmSync(path.join(BACKUPS_DIR, stamps.shift()), { recursive: true, force: true });
  }
}

function runBackup() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(BACKUPS_DIR, stamp);
  copyDirRecursive(path.join(REPO_ROOT, "data"), path.join(dest, "data"));
  copyDirRecursive(path.join(REPO_ROOT, "images"), path.join(dest, "images"));
  pruneOldBackups();
  return { timestamp: stamp, path: dest };
}

module.exports = { runBackup, BACKUPS_DIR, MAX_BACKUPS };

if (require.main === module) {
  const result = runBackup();
  console.log(`Backed up data/ and images/ to ${result.path}`);
}
