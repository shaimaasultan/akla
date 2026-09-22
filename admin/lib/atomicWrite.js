const fs = require("fs");

// Every JSON file this app writes (dish files, the generated indexes, tagRules.json,
// run-history.json, votes.json, ...) goes through this. Writing straight over a file with
// fs.writeFileSync leaves a half-written (so unparseable) file behind if the process is killed or
// the machine loses power mid-write; every reader here (JSON.parse(fs.readFileSync(...))) would
// then throw. Writing to a temp file first and renaming it into place is atomic on the same
// filesystem, so a crash mid-write leaves either the old file or the new one, never a broken mix.
function writeFileAtomic(filePath, contents) {
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, contents);
  fs.renameSync(tmp, filePath);
}

function writeJsonAtomic(filePath, data, { trailingNewline = false } = {}) {
  writeFileAtomic(filePath, JSON.stringify(data, null, 2) + (trailingNewline ? "\n" : ""));
}

module.exports = { writeFileAtomic, writeJsonAtomic };
