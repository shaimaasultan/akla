// Records a demo video of the public site (npm run demo-video).
//
// It starts its own copy of the site on a spare port (your running app is left alone), drives it in a headless
// Chrome or Edge with a visible cursor, captures the frames with the DevTools screencast, encodes them to an MP4
// in that same browser (canvas + MediaRecorder, with a title card, captions and an end card: encoder.html), and
// finally rewrites the MP4 so every player shows the right length and can seek (remux-mp4.js).
// No ffmpeg or puppeteer needed: just Node 22+ (built-in WebSocket/fetch) and Chrome or Edge.
//
// Output: recordings/akla-demo.mp4 (git-ignored). The tour itself is the `tour()` function below.
//
// Options (environment variables):
//   CHROME=path       browser to use (default: the first Chrome/Edge found)
//   DEMO_PORT=4100    port for the site copy it starts
//   SITE=url          record an already running site instead, e.g. http://localhost:4000/ui.html
//   OUT=path          output file (default recordings/akla-demo.mp4)
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { remux } = require("./remux-mp4.js");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.resolve(process.env.OUT || path.join(REPO_ROOT, "recordings", "akla-demo.mp4"));
const DEMO_PORT = Number(process.env.DEMO_PORT || 4100);
const W = 1280, H = 720;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);

function findBrowser() {
  const candidates = [
    process.env.CHROME,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"
  ].filter(Boolean);
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error("No Chrome or Edge found. Set CHROME=<path to chrome.exe or msedge.exe>.");
  return found;
}

async function waitFor(check, what, ms = 20000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { const v = await check(); if (v) return v; } catch (e) { /* not yet */ }
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// ------------------------------------------------------------------ minimal Chrome DevTools Protocol client
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = {};
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? rej(new Error(`${m.error.message} (${m.error.code})`)) : res(m.result);
      } else if (m.method && this.handlers[m.method]) this.handlers[m.method](m.params);
    };
  }
  static connect(url) {
    return new Promise((res, rej) => { const ws = new WebSocket(url); ws.onopen = () => res(new CDP(ws)); ws.onerror = () => rej(new Error("DevTools connection failed")); });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  on(method, fn) { this.handlers[method] = fn; }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      const ex = r.exceptionDetails.exception;
      throw new Error("page script failed: " + ((ex && ex.description) || r.exceptionDetails.text));
    }
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (e) { /* already closed */ } }
}

// ------------------------------------------------------------------ in-page helpers: fake cursor, clicks, typing
const PAGE_HELPERS = `
window.__demo = (() => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  function cursor() {
    let c = document.getElementById('__demoCursor');
    if (c) return c;
    c = document.createElement('div');
    c.id = '__demoCursor';
    c.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 2.5l14.5 8.6-6.3 1.6-3.4 6.3z" fill="#1b1b1b" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none',
      transform: 'translate(' + (innerWidth / 2) + 'px,' + (innerHeight / 2) + 'px)',
      transition: 'transform 750ms cubic-bezier(.45,.05,.25,1)', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))' });
    document.documentElement.appendChild(c);
    return c;
  }
  function ripple(x, y) {
    const r = document.createElement('div');
    Object.assign(r.style, { position: 'fixed', left: (x - 22) + 'px', top: (y - 22) + 'px', width: '44px', height: '44px',
      borderRadius: '50%', background: 'rgba(232,100,60,.35)', border: '2px solid rgba(232,100,60,.9)', zIndex: 2147483646,
      pointerEvents: 'none', transform: 'scale(.3)', opacity: '1', transition: 'transform 450ms ease-out, opacity 450ms ease-out' });
    document.documentElement.appendChild(r);
    requestAnimationFrame(() => { r.style.transform = 'scale(1.2)'; r.style.opacity = '0'; });
    setTimeout(() => r.remove(), 600);
  }
  function el(sel) {
    if (typeof sel !== 'string') { if (!sel) throw new Error('element not found'); return sel; }
    const e = document.querySelector(sel);
    if (!e) throw new Error('not found: ' + sel);
    return e;
  }
  async function show(target, block = 'center') {
    const e = el(target);
    const r = e.getBoundingClientRect();
    if (r.top < 90 || r.bottom > innerHeight - 20) { e.scrollIntoView({ block, behavior: 'smooth' }); await wait(900); }
    return e;
  }
  async function moveTo(target) {
    const e = await show(target);
    const r = e.getBoundingClientRect();
    const x = r.left + Math.min(r.width / 2, 60), y = r.top + r.height / 2;
    cursor().style.transform = 'translate(' + x + 'px,' + y + 'px)';
    await wait(800);
    return { e, x, y };
  }
  async function click(target) {
    const { e, x, y } = await moveTo(target);
    ripple(x, y);
    await wait(180);
    e.click();
    await wait(250);
  }
  async function type(target, text, perChar = 75) {
    const { e } = await moveTo(target);
    const r = e.getBoundingClientRect();
    ripple(r.left + 30, r.top + r.height / 2);
    e.focus();
    e.value = '';
    for (const ch of text) {
      e.value += ch;
      e.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(perChar);
    }
  }
  async function scroll(y, ms = 1100) { window.scrollBy({ top: y, behavior: 'smooth' }); await wait(ms); }
  async function top(ms = 900) { window.scrollTo({ top: 0, behavior: 'smooth' }); await wait(ms); }
  function park() { cursor().style.transform = 'translate(' + (innerWidth - 60) + 'px,' + (innerHeight - 60) + 'px)'; }
  return { wait, cursor, click, type, moveTo, show, scroll, top, park };
})();
true;
`;

// ------------------------------------------------------------------ the tour (edit this to change the video)
// cap(text) shows a caption from that moment until the next cap(); cap(null) clears it.
async function tour(page, cap) {
  const d = code => page.eval(`(async () => { const D = window.__demo; ${code} })()`);

  cap("Browse dishes from real restaurants");
  await d(`D.cursor(); await D.wait(600); await D.click('#viewGridBtn');`);
  await sleep(900);
  await d(`await D.scroll(420, 1600); await D.wait(700); await D.scroll(360, 1500); await D.wait(500); await D.top(1200);`);

  cap('Ask in plain words: "vegan under 15 dollars"');
  await d(`await D.click('#voiceBtn'); await D.type('#voiceText', 'vegan under 15 dollars', 70); await D.wait(400); await D.click('#voiceApplyBtn');`);
  await sleep(1400);
  await d(`await D.click('#voiceBtn'); await D.wait(300); await D.scroll(260, 1300); await D.wait(1300); await D.top(1000);`);
  await d(`await D.click('#refreshBtn'); await D.wait(700);`);

  cap("Search by dish, ingredient or restaurant");
  await d(`await D.click('a.nav-tab[data-route="search"]'); await D.wait(700); await D.type('#searchBox', 'chicken', 110);`);
  await sleep(1800);
  await d(`await D.scroll(300, 1300); await D.wait(900); await D.top(1000);`);
  await d(`const b = document.getElementById('searchBox'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); await D.wait(300);`);

  cap("Diabetes-friendly: only dishes within your carb and sugar limits");
  await d(`await D.click('a.nav-tab[data-route="dishes"]'); await D.wait(700); await D.click('#diabetesToggle');`);
  await sleep(1500);
  await d(`await D.moveTo(document.querySelector('#view-dishes .limits-badge') || '#view-dishes .dish-item'); await D.wait(1400);`);

  cap("Open any dish: nutrition, allergens and where to eat it");
  await d(`const card = [...document.querySelectorAll('#view-dishes .dish-item')].find(c => c.textContent.includes('Butter Chicken')) || document.querySelector('#view-dishes .dish-item'); await D.click(card);`);
  await sleep(1500);
  await d(`await D.scroll(380, 1500); await D.wait(1100); await D.scroll(380, 1500); await D.wait(1200); await D.top(1000);`);
  await d(`await D.click('#view-dish .back-btn'); await D.wait(700); await D.click('#diabetesToggle'); await D.wait(500);`);

  cap("Recipes from what is already in your kitchen");
  await d(`await D.click('a.nav-tab[data-route="recipes"]'); await D.wait(900); await D.click('#recipeBtn'); await D.type('#recipeText', 'chickpeas, garlic and lemon', 65); await D.wait(300); await D.click('#recipeApplyBtn');`);
  await sleep(1500);
  await d(`await D.click('#recipeBtn'); await D.wait(300); await D.scroll(250, 1200); await D.wait(1400);`);

  cap("Step-by-step recipes, many with a video");
  await d(`const card = document.querySelector('a.recipe-card[href="#/recipe/recipe_017"]') || document.querySelector('a.recipe-card'); await D.click(card);`);
  await sleep(1800);
  await d(`const v = document.querySelector('#recipePage .recipe-video'); if (v) { await D.show(v, 'start'); await D.wait(2600); } await D.scroll(520, 1500); await D.wait(1400); await D.top(1000);`);

  cap("Drinks too, with the same healthy filters");
  await d(`await D.click('a.nav-tab[data-route="drinks"]'); await D.wait(1300); await D.scroll(360, 1500); await D.wait(1000); await D.top(1000);`);

  cap("Every restaurant: rating, menu, phone and address");
  await d(`await D.click('a.nav-tab[data-route="restaurants"]'); await D.wait(1300); const t = document.querySelector('a.restaurant-tile[href="#/restaurant/local_003"]') || document.querySelector('a.restaurant-tile'); await D.click(t);`);
  await sleep(1500);
  await d(`await D.scroll(360, 1500); await D.wait(1300); await D.top(1000);`);

  cap("Light or dark, and your own accent colour");
  await d(`await D.click('a.nav-tab[data-route="dishes"]'); await D.wait(900); await D.click('#darkModeBtn'); await D.wait(1500); await D.scroll(400, 1500); await D.wait(900); await D.top(1000); D.park();`);
  await sleep(1200);
  cap(null);
  await sleep(400);
}

// ------------------------------------------------------------------ main
async function main() {
  const browserPath = findBrowser();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "akla-demo-"));
  // Undo everything in reverse order. On Windows a killed browser keeps its profile files locked until it has
  // actually exited, so child processes are awaited and the temp folder removal retries.
  const cleanups = [() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })];
  const cleanup = async () => {
    for (const fn of cleanups.reverse()) {
      try { await fn(); } catch (e) { console.error("cleanup:", e.message); }
    }
    cleanups.length = 0;
  };
  const stop = proc => () => new Promise(resolve => {
    if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
    const timer = setTimeout(resolve, 5000);
    proc.once("exit", () => { clearTimeout(timer); resolve(); });
    proc.kill();
  });
  process.on("SIGINT", () => { cleanup().finally(() => process.exit(130)); });

  try {
    // ---- the site: an already running one (SITE=...) or a copy started here on a spare port
    let site = process.env.SITE;
    if (!site) {
      const server = spawn(process.execPath, [path.join(REPO_ROOT, "admin", "server.js")], {
        cwd: REPO_ROOT, env: { ...process.env, PORT: String(DEMO_PORT) }, stdio: ["ignore", "ignore", "pipe"]
      });
      let serverErr = "";
      server.stderr.on("data", c => { serverErr += c; });
      cleanups.push(stop(server));
      site = `http://localhost:${DEMO_PORT}/ui.html`;
      try {
        await waitFor(async () => (await fetch(site)).ok, `the site on port ${DEMO_PORT}`);
      } catch (e) {
        throw new Error(`couldn't start the site on port ${DEMO_PORT} (is it in use? try DEMO_PORT=4200)${serverErr ? ": " + serverErr.trim().split("\n").pop() : ""}`);
      }
    }
    log("site:", site);

    // ---- frames, captions, and a tiny local server the encoder page reads them from
    const frames = [];      // { t (wall-clock seconds), data (jpeg Buffer) }
    const captions = [];    // { t, text | null }
    let tStart = 0, tEnd = 0;
    let settle;
    const uploaded = new Promise((res, rej) => { settle = { res, rej }; });
    const encoderHtml = fs.readFileSync(path.join(__dirname, "encoder.html"), "utf8");
    const rawFile = path.join(tmp, "raw.mp4");

    const frameServer = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x");
      if (u.pathname === "/encoder.html") { res.writeHead(200, { "Content-Type": "text/html" }); return res.end(encoderHtml); }
      if (u.pathname === "/manifest") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ W, H, tStart, tEnd, frames: frames.map(f => f.t), captions }));
      }
      const m = /^\/f\/(\d+)$/.exec(u.pathname);
      if (m) {
        const f = frames[Number(m[1])];
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" });
        return res.end(f.data);
      }
      if (req.method === "POST" && u.pathname === "/upload") {
        const chunks = [];
        req.on("data", c => chunks.push(c));
        req.on("end", () => {
          const buf = Buffer.concat(chunks);
          res.writeHead(200); res.end("ok");
          if (u.searchParams.get("ext") !== "mp4") return settle.rej(new Error(u.searchParams.get("ext") === "webm"
            ? "this browser can only record WebM, not MP4; use a recent Chrome or Edge"
            : "the encoder page failed: " + buf.toString().slice(0, 500)));
          fs.writeFileSync(rawFile, buf);
          settle.res(u.searchParams.get("mime"));
        });
        return;
      }
      res.writeHead(404); res.end();
    });
    await new Promise(r => frameServer.listen(0, "127.0.0.1", r));
    cleanups.push(() => new Promise(r => { frameServer.closeAllConnections(); frameServer.close(() => r()); }));
    const framePort = frameServer.address().port;

    // ---- headless browser (port 0 = any free port; it writes the one it picked to DevToolsActivePort)
    const profile = path.join(tmp, "profile");
    const browser = spawn(browserPath, [
      "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
      `--window-size=${W},${H}`, "--hide-scrollbars", "--mute-audio", "--no-first-run", "--no-default-browser-check",
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
      "about:blank"
    ], { stdio: "ignore" });
    cleanups.push(stop(browser));
    const debugPort = await waitFor(() => {
      const f = path.join(profile, "DevToolsActivePort");
      return fs.existsSync(f) && Number(fs.readFileSync(f, "utf8").split("\n")[0]);
    }, "the browser to start");
    log("browser:", path.basename(browserPath));

    async function newPage(url) {
      const t = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
      const page = await CDP.connect(t.webSocketDebuggerUrl);
      cleanups.push(() => page.close());
      await page.send("Page.enable");
      await page.send("Runtime.enable");
      await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
      return page;
    }

    // ---- record the tour
    const page = await newPage("about:blank");
    await page.send("Page.navigate", { url: site + "#/dishes" });
    await waitFor(() => page.eval("document.readyState === 'complete' && document.querySelectorAll('#view-dishes .dish-item').length > 0"), "the dishes to load");
    await sleep(1500);
    await page.eval(PAGE_HELPERS);

    page.on("Page.screencastFrame", p => {
      frames.push({ t: Date.now() / 1000, data: Buffer.from(p.data, "base64") });
      page.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
    });
    await page.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
    await sleep(600);
    tStart = Date.now() / 1000;
    log("recording the tour...");
    await tour(page, text => captions.push({ t: Date.now() / 1000, text }));
    tEnd = Date.now() / 1000;
    await page.send("Page.stopScreencast");
    if (!frames.length) throw new Error("no frames were captured");
    if (frames[0].t > tStart) frames[0].t = tStart;
    log(`captured ${frames.length} frames over ${(tEnd - tStart).toFixed(0)} s`);

    // ---- encode (in real time, so this takes as long as the video)
    log("encoding...");
    const enc = await newPage("about:blank");
    await enc.send("Page.bringToFront");
    await enc.send("Page.navigate", { url: `http://127.0.0.1:${framePort}/encoder.html` });
    const mime = await Promise.race([uploaded, sleep(15 * 60 * 1000).then(() => { throw new Error("encoding timed out"); })]);

    // ---- make it a regular MP4 every player can seek in
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    const result = remux(rawFile, OUT);
    log(`saved ${path.relative(process.cwd(), OUT) || OUT}: ${result.seconds.toFixed(1)} s, ${W}x${H}, ` +
        `${(result.bytes / 1048576).toFixed(1)} MB (${mime})`);
  } finally {
    await cleanup();
  }
}

main().then(() => process.exit(0), e => { console.error("Demo video failed:", e.message); process.exit(1); });
