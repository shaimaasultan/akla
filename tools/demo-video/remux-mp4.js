// Rewrites a fragmented MP4 (what Chrome's MediaRecorder produces: a moov with no samples plus moof/mdat pairs,
// and a duration of 0 that some players, including Windows' own, then show wrongly and can't seek in) as a
// regular "fast start" MP4: ftyp, a full moov with the real duration and sample tables, then one mdat.
// The coded video is copied byte for byte, so there's no re-encode and no quality loss. One video track only.
//
//   node tools/demo-video/remux-mp4.js in.mp4 out.mp4
const fs = require("fs");

function remux(inPath, outPath) {
  const src = fs.readFileSync(inPath);

  function readBoxes(start, end) {
    const out = [];
    let p = start;
    while (p + 8 <= end) {
      let size = src.readUInt32BE(p);
      const type = src.toString("latin1", p + 4, p + 8);
      let hdr = 8;
      if (size === 1) { size = Number(src.readBigUInt64BE(p + 8)); hdr = 16; }
      if (size === 0) size = end - p;
      if (size < hdr) throw new Error(`corrupt MP4: box ${type} at ${p} has size ${size}`);
      out.push({ type, start: p, size, body: p + hdr, end: p + size });
      p += size;
    }
    return out;
  }
  const children = (b, type) => readBoxes(b.body, b.end).filter(x => x.type === type);
  const child = (b, type) => children(b, type)[0];
  const slice = b => src.subarray(b.start, b.end);

  function box(type, ...parts) {
    const body = Buffer.concat(parts);
    const h = Buffer.alloc(8);
    h.writeUInt32BE(body.length + 8, 0);
    h.write(type, 4, "latin1");
    return Buffer.concat([h, body]);
  }
  function fullbox(type, version, flags, ...parts) {
    const vf = Buffer.alloc(4);
    vf.writeUInt32BE((((version & 0xff) << 24) | (flags & 0xffffff)) >>> 0, 0);
    return box(type, vf, ...parts);
  }
  function u32s(arr) { const b = Buffer.alloc(arr.length * 4); arr.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; }

  const top = readBoxes(0, src.length);
  const moov = top.find(b => b.type === "moov");
  if (!top.find(b => b.type === "ftyp") || !moov) throw new Error("not an MP4 (no ftyp/moov)");
  const traks = children(moov, "trak");
  if (traks.length !== 1) throw new Error(`expected 1 track, found ${traks.length}`);
  const trak = traks[0];
  const tkhd = child(trak, "tkhd");
  const mdia = child(trak, "mdia");
  const mdhd = child(mdia, "mdhd");
  const hdlr = child(mdia, "hdlr");
  const minf = child(mdia, "minf");
  const stsd = child(child(minf, "stbl"), "stsd");
  const mvhd = child(moov, "mvhd");
  const mvex = child(moov, "mvex");
  const trex = mvex && child(mvex, "trex");
  const timescale = src[mdhd.body] === 1 ? src.readUInt32BE(mdhd.body + 20) : src.readUInt32BE(mdhd.body + 12);
  const trexDefaults = trex
    ? { duration: src.readUInt32BE(trex.body + 12), size: src.readUInt32BE(trex.body + 16), flags: src.readUInt32BE(trex.body + 20) }
    : { duration: 0, size: 0, flags: 0 };

  // ---- every sample, in order, from the fragments
  const samples = [];   // { offset, size, duration, flags, cto }
  let hasCto = false;
  for (const moof of top.filter(b => b.type === "moof")) {
    for (const traf of children(moof, "traf")) {
      const tfhd = child(traf, "tfhd");
      const tf = src.readUInt32BE(tfhd.body) & 0xffffff;
      let q = tfhd.body + 8;   // version/flags + track_ID
      let base = moof.start;   // default-base-is-moof (what Chrome writes)
      const def = { ...trexDefaults };
      if (tf & 0x1) { base = Number(src.readBigUInt64BE(q)); q += 8; }
      if (tf & 0x2) q += 4;
      if (tf & 0x8) { def.duration = src.readUInt32BE(q); q += 4; }
      if (tf & 0x10) { def.size = src.readUInt32BE(q); q += 4; }
      if (tf & 0x20) { def.flags = src.readUInt32BE(q); q += 4; }
      for (const trun of children(traf, "trun")) {
        const version = src[trun.body];
        const f = src.readUInt32BE(trun.body) & 0xffffff;
        const count = src.readUInt32BE(trun.body + 4);
        let r = trun.body + 8;
        let dataOffset = 0;
        if (f & 0x1) { dataOffset = src.readInt32BE(r); r += 4; }
        let firstFlags = null;
        if (f & 0x4) { firstFlags = src.readUInt32BE(r); r += 4; }
        let pos = base + dataOffset;
        for (let i = 0; i < count; i++) {
          const s = { duration: def.duration, size: def.size, flags: def.flags, cto: 0 };
          if (f & 0x100) { s.duration = src.readUInt32BE(r); r += 4; }
          if (f & 0x200) { s.size = src.readUInt32BE(r); r += 4; }
          if (f & 0x400) { s.flags = src.readUInt32BE(r); r += 4; } else if (i === 0 && firstFlags !== null) s.flags = firstFlags;
          if (f & 0x800) { s.cto = version === 0 ? src.readUInt32BE(r) : src.readInt32BE(r); r += 4; if (s.cto) hasCto = true; }
          if (pos + s.size > src.length) throw new Error("corrupt MP4: sample data runs past the end of the file");
          s.offset = pos;
          pos += s.size;
          samples.push(s);
        }
      }
    }
  }
  if (!samples.length) throw new Error("no samples found (is this a fragmented MP4?)");

  // ---- sample tables
  const totalDuration = samples.reduce((a, s) => a + s.duration, 0);
  const runLength = values => values.reduce((acc, v) => {
    const last = acc[acc.length - 1];
    if (last && last[1] === v) last[0]++; else acc.push([1, v]);
    return acc;
  }, []);
  const stts = runLength(samples.map(s => s.duration));
  const ctts = hasCto ? runLength(samples.map(s => s.cto)) : [];
  const syncIdx = samples.map((s, i) => ((s.flags & 0x10000) === 0 ? i + 1 : 0)).filter(Boolean);

  const mvTimescale = src[mvhd.body] === 1 ? src.readUInt32BE(mvhd.body + 20) : src.readUInt32BE(mvhd.body + 12);
  const movieDuration = Math.round(totalDuration * mvTimescale / timescale);

  function withDuration(b, v1Offset, v0Offset, value) {
    const out = Buffer.from(slice(b));
    const body = b.body - b.start;
    if (out[body] === 1) out.writeBigUInt64BE(BigInt(value), body + v1Offset); else out.writeUInt32BE(value, body + v0Offset);
    return out;
  }

  // One sample per chunk keeps stsc trivial; the chunk offsets depend on the moov's own size, so it's built twice.
  function buildMoov(mdatDataStart) {
    let off = mdatDataStart;
    const offsets = samples.map(s => { const o = off; off += s.size; return o; });
    const co = off > 0xffffffff
      ? fullbox("co64", 0, 0, u32s([offsets.length]), Buffer.concat(offsets.map(o => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(o)); return b; })))
      : fullbox("stco", 0, 0, u32s([offsets.length, ...offsets]));
    const stbl = box("stbl",
      slice(stsd),
      fullbox("stts", 0, 0, u32s([stts.length, ...stts.flat()])),
      ...(syncIdx.length && syncIdx.length < samples.length ? [fullbox("stss", 0, 0, u32s([syncIdx.length, ...syncIdx]))] : []),
      ...(hasCto ? [fullbox("ctts", 0, 0, u32s([ctts.length, ...ctts.flat()]))] : []),
      fullbox("stsc", 0, 0, u32s([1, 1, 1, 1])),
      fullbox("stsz", 0, 0, u32s([0, samples.length, ...samples.map(s => s.size)])),
      co);

    const newTkhd = withDuration(tkhd, 28, 20, movieDuration);
    const tkBody = tkhd.body - tkhd.start;
    newTkhd.writeUInt32BE(((newTkhd.readUInt32BE(tkBody) & 0xff000000) | 0x3) >>> 0, tkBody);   // track enabled + in movie

    const keptMinf = readBoxes(minf.body, minf.end).filter(b => b.type !== "stbl").map(slice);
    const trakOut = box("trak", newTkhd, box("mdia", withDuration(mdhd, 24, 16, totalDuration), slice(hdlr), box("minf", ...keptMinf, stbl)));
    const otherMoov = readBoxes(moov.body, moov.end).filter(b => !["mvhd", "trak", "mvex"].includes(b.type)).map(slice);
    return box("moov", withDuration(mvhd, 24, 16, movieDuration), trakOut, ...otherMoov);
  }

  const ftyp = box("ftyp", Buffer.from("isom", "latin1"), u32s([0x200]), Buffer.from("isomiso2avc1mp41", "latin1"));
  const sizeProbe = buildMoov(0);
  const moovOut = buildMoov(ftyp.length + sizeProbe.length + 8);
  if (moovOut.length !== sizeProbe.length) throw new Error("internal error: moov size changed between passes");

  const dataLen = samples.reduce((a, s) => a + s.size, 0);
  if (dataLen + 8 > 0xffffffff) throw new Error("video too large for a 32-bit mdat");
  const mdatHdr = Buffer.alloc(8);
  mdatHdr.writeUInt32BE(dataLen + 8, 0);
  mdatHdr.write("mdat", 4, "latin1");

  const fd = fs.openSync(outPath, "w");
  try {
    fs.writeSync(fd, ftyp);
    fs.writeSync(fd, moovOut);
    fs.writeSync(fd, mdatHdr);
    for (const s of samples) fs.writeSync(fd, src, s.offset, s.size);
  } finally {
    fs.closeSync(fd);
  }
  return { frames: samples.length, keyframes: syncIdx.length, seconds: movieDuration / mvTimescale, bytes: fs.statSync(outPath).size };
}

module.exports = { remux };

if (require.main === module) {
  const [inPath, outPath] = process.argv.slice(2);
  if (!inPath || !outPath) { console.error("usage: node remux-mp4.js in.mp4 out.mp4"); process.exit(1); }
  console.log(JSON.stringify(remux(inPath, outPath)));
}
