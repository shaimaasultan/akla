const fs = require("fs");
const path = require("path");
const { writeJsonAtomic } = require("./atomicWrite.js");

const HISTORY_PATH = path.join(__dirname, "..", "run-history.json");
const MAX_ENTRIES = 200;

function readHistory() {
  if (!fs.existsSync(HISTORY_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8"));
  } catch {
    return [];
  }
}

// Appends one auto-tag run entry (most recent last on disk; callers wanting
// newest-first should reverse the returned/read array).
function appendRun(entry) {
  const history = readHistory();
  history.push({ timestamp: new Date().toISOString(), ...entry });
  const trimmed = history.slice(-MAX_ENTRIES);
  writeJsonAtomic(HISTORY_PATH, trimmed);
  return trimmed;
}

module.exports = { readHistory, appendRun, HISTORY_PATH };
