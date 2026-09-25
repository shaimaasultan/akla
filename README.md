# Akla — Global Menu Viewer

A browsable, filterable menu explorer for dishes across multiple restaurants, with a local
admin panel for managing dish data and automatic tagging.

![Akla screenshot](Screenshot%202026-09-21%20132144.png)

## Features

### Public site (`ui.html`)
- Search and filter dishes by tags, allergens, nutrition, style, price, and calories
- List/grid view, sorting, favorites (saved locally), dark mode, and an accent-color picker
- Per-dish restaurant details: price, rating, phone, website, map link
- A navigation bar with separate full-width pages instead of three permanently open columns:
  **Dishes** (browse the cards), **Restaurants** (a card per restaurant, searchable by name, sortable by
  name, rating or number of dishes), and **Search & Filter**
  (the search boxes and Prepare, with live results). The Max Price and Max Calories sliders sit in
  the nav bar next to the tabs on wide screens, and inside Search & Filter on smaller ones. Opening a
  dish shows its own page with where to eat, and each dish card has a small link straight to its
  restaurant
- A chef-hat button in the header lets you **say (or type) what you want** — e.g. "vegan under 15
  dollars without nuts from Sunset Grill" — and turns it into the normal filters (tags, allergens, price,
  calories, restaurant, favorites, sorting). The mic stays on so you can keep talking — the first request starts fresh and each
  next one adds to it — until you say "done" or "stop" (or tap the mic). A spoken welcome plays first (with a sound on/off
  button in the panel), and the mic only starts after it. Say "drop hummus" (or "drop vegan", "drop the price limit", ...) to
  remove just one filter, and "reset" (or "clear filters") to clear everything; the mic also switches itself off after a quiet minute or when you leave the tab. Voice uses the browser's speech recognition (English;
  Chrome, Edge and Safari — Chrome sends the audio to Google), and typing works everywhere
- A **recipe button** (skillet icon) in the header suggests meals you can cook with the ingredients you
  have. Say or type them — "chicken, rice and garlic", "also tomatoes", "drop garlic", "vegan, no nuts,
  under 30 minutes, serves 4" — and the Recipe ideas page lists what you can cook now, what is one or two
  ingredients away (with what's missing), and more. Open a recipe for its ingredients (ticked if you have
  them) and method. You can also say a category — "fish", "seafood", "meat", "berries", "cheese", "pasta",
  "vegetables", "herbs" ... — and it covers every ingredient in it. It works like the chef hat: spoken welcome,
  the mic stays on until "done" or "stop", "reset" to start over. A **Recipes** tab (next to Dishes) lists every recipe, with search by name or ingredient, List/Grid and
  Sort (best match, name, quickest, servings, fewest calories, most protein), narrowed by whatever ingredients you have told
  it. Every recipe shows its calories and a nutrition panel (protein, carbs, fat, fiber, sugar, sodium per serving,
  estimated from the ingredients), and you can filter with "under 500 calories". A recipe can also have a
  `video_url` (data/recipes/Contract.json): a YouTube link (watch, `youtu.be`, or `/shorts/`) is embedded on
  the recipe page, any other http(s) link shows as a plain "Watch the video" link instead. A recipe with one
  shows a small "Video" tag on its card too (List, Grid and the Recipes/Drinks tabs)
  Recipes live in `data/recipes/`, separate from the menu dishes
- A **Drinks** tab lists 20 non-alcoholic drink recipes (smoothies, tea, coffee, juices, mocktails, hot drinks)
  with the same search, List/Grid, Sort, paging, images, nutrition and ingredient matching as the recipes —
  say "mango, yogurt and milk" and it shows the drinks you can make. Drinks are ordinary recipe files tagged
  `drinks`; the Recipes tab shows the food ones and the Drinks tab the drinks
- **Diabetes-friendly** and **Fitness-friendly** toggles (on the Dishes, Search & Filter, Recipes and Drinks
  pages), side by side in one bar; each shows its own panel below when it's on, and both can be on together
  (a dish must pass both):
  - **Diabetes-friendly** limits everything to dishes, recipes and drinks with at most 45 g carbs and 10 g
    sugar per dish or serving; both limits can be edited right there
  - **Fitness-friendly** asks once for your sex, age, height, weight, activity level and a goal (lose,
    maintain or gain weight), calculates a daily calorie target with the Mifflin-St Jeor formula, and splits
    it across your meals/day (3 by default) into a per-meal calorie ceiling that filters dishes, recipes and
    drinks the same way. Height and weight can be entered in cm/kg or ft+in/lb. Once calculated, the chip
    already shows the per-meal number, so the panel collapses; a small Edit button next to the toggle
    reopens it to see or change the daily target, meals/day and per-meal ceiling (each directly editable),
    with its own Edit button to reach the calculator and change your stats

  Each shows as its own chip, both are remembered in the browser, and Clear Filters leaves them alone. Not
  medical advice: the figures are estimates, not a professional's assessment
- Whenever either of those is on, a small green **"Within your limits"** badge appears on any dish, recipe or
  drink that meets it — on its card and its own page — including places the site doesn't already filter by
  them, like a restaurant's own menu or a dish opened from Favorites or a direct link. No badge at all when
  neither mode is on, and none on something that doesn't meet them: it only ever confirms, never warns
- **Votes**: every dish, recipe and drink has a thumbs-up button (on the cards and on its page) with the total
  number of votes, and each list can be sorted by **Most voted**. The totals are shared by everyone using the
  same server and saved in `data/votes.json` (created on the first vote, not committed). This browser remembers what it
  has voted for, so it gives one vote per item, and clicking again takes the vote back. There are no accounts, so
  this is a friendly count, not a secure poll. When the site is opened without the server (a plain static host)
  the vote buttons and the sort option are hidden
- **Flyers & Deals** (its own tab): food and drink deals from big Canadian stores' flyers (Walmart, No Frills, Costco,
  Canadian Tire, Metro, ...). Search by item or store, filter to one store or to Food / Drinks, sort by biggest
  savings, price, calories, name or store, and open any deal for its details (sale and regular price, how much
  you save, nutrition per serving, allergens) with a link to the store's own official flyer. The shared
  **Diabetes-friendly** and **Fitness-friendly** toggles work here too, with the same "Within your limits" badge;
  a deal with no nutrition figures is hidden while either is on. Every card carries its store's **logo** (or a
  two-letter monogram until one is uploaded), and a store card links to **Flyer pages**: the store's own flyer
  pages, gathered in one place and credited to the store. A flyer with an end date disappears from the
  site once that date passes. **The bundled deals are labelled "Sample"**: the items and prices are examples, not
  real offers, because store flyers change weekly and can't be copied automatically. Replace them with real
  ones (see Data model) and the labels go away
- Every page has its own URL (`#/dishes`, `#/dish/<id>`, `#/restaurant/<id>`, …), so the browser's
  Back button, refresh and shared links all work
- Responsive layout that works from phones to wide desktops

### Admin panel (`admin/`)
- Dishes table with search/filter, create, edit, and delete
- **Recipes & Drinks** table (search, filter by All/Recipes only/Drinks only, "No video") with create,
  edit, and delete — ingredients and their measures are edited as paired rows, instructions as one step
  per line, and a "This is a drink" checkbox sets the `drinks` tag for you. Calories and nutrition are
  estimated from the ingredients automatically on save unless confidence is set to 0.9+ (real numbers
  entered by hand) — the same rule `npm run estimate-nutrition` uses
- **Restaurants** table with create, edit, and delete (name, address, phone, rating, website, menu and
  map links, opening hours). One created here gets an id like `local_001`, distinct from the `ChIJ…`
  ids collected from Google Places, and immediately shows up in the dish form's "served at" picker.
  Deleting a restaurant does not touch dishes that still list it as served there
- **Flyers** table with create, edit, and delete for the public site's Flyers & Deals tab. A flyer is one store's
  page: store name, website, official flyer link, title, optional valid-from / valid-until dates, and a
  "Sample data" checkbox, plus an editable list of **deals** (name, food/drink, sale price and unit, regular
  price, size, tags, allergens and optional nutrition per serving). A deal keeps its id when you edit it, and an
  id is never reused for a different deal after you remove one. You can also upload the store's **logo** and the
  flyer's **pages** (photos or scans; PNG, JPEG, WEBP or GIF, checked by their actual contents) and reorder or remove
  pages. **The logo and pages belong to the store**, so they are saved only on your machine (`images/stores/`,
  `images/flyers/`) and are git-ignored: they are not pushed to GitHub unless you delete those two lines from
  `.gitignore`. Only add ones you have the right to show. Saving rewrites the flyer file (standard
  pretty-printed JSON) and regenerates `global-flyers.json`, so the public site updates immediately
- Auto-Tag Runner — preview tag changes before writing them to disk
- Tag Rules editor — edit the auto-tagger's keyword lists from the browser instead of source code
- Run History log of every auto-tag pass
- **Trash** — deleting a dish, recipe, restaurant or flyer moves it to `data/.trash/` instead of erasing it
  right away; the Trash tab lists what's there with a Restore or a permanent "Delete forever". Not
  committed to git (a local undo buffer, not an archive) and not touched by the confirm dialog's old
  "this cannot be undone" wording — that now only applies to deleting forever
- **Back Up Now** button (and `npm run backup`) copies `data/` and `images/` to a timestamped folder
  under `backups/` (also not committed), keeping the last 10. A safety net for whatever you've
  changed since your last "commit and push" — git remains the permanent history
- Automatically regenerates the dish index, recipe index, and restaurant/dish maps after every
  change, so the public site never sees stale data

## Tech stack

- **Frontend:** vanilla HTML/CSS/JS, no build step — Hanken Grotesk (Google Fonts) and Material
  Symbols icons
- **Admin backend:** Node.js + Express + Multer, local-only (no auth — see [Security](#security))
- **Data:** flat JSON files under `data/`, no database

## Project structure

```
Akla/
├── ui.html                          Public site entry point
├── ui-loader.js / ui-controller.js / ui-render.js   Public site logic
├── ui-voice.js                      Chef-hat voice/text request -> filters (parser + shared voice panel)
├── ui-recipes.js                    Recipe button: ingredients -> suggested recipes (matching + pages)
├── ui-votes.js                      Thumbs-up votes (buttons + totals via /api/votes)
├── ui-fitness.js                    Fitness-friendly mode: calorie calculator + per-meal filter
├── ui-flyers.js                     Flyers & Deals tab: deal search/filters/sort + the single deal page
├── ui-theme.js                      Saved theme/accent + contrast tuning (shared with the admin)
├── css/ui-modern.css                Design system + all public site styles
├── config.js                        Data root path
├── data/
│   ├── dishes/                      One JSON file per dish, plus the generated index/maps
│   ├── restaurants/                 One JSON file per restaurant
│   ├── recipes/                     One JSON file per recipe, plus the generated global-recipes.json index
│   └── flyers/                      One JSON file per store flyer, plus the generated global-flyers.json index
├── images/                          Dish photos
├── autoTagDishs/                    CLI auto-tagging script + wrapper scripts (bat/ps1/py)
├── tools/demo-video/                npm run demo-video: records a demo video of the site (record-demo.js, encoder.html, remux-mp4.js)
├── admin/                           Admin panel
│   ├── server.js                    Express app + JSON API
│   ├── admin.html / admin.js / admin.css
│   └── lib/                         rebuildIndex.js, rebuildFlyerIndex.js, tagRules.json, history.js
└── package.json
```

## Getting started

**Prerequisite:** Node.js >= 14 (only needed for the admin panel and the CLI auto-tagger).

### Quick start (Windows)

Double-click **`start.bat`**. It installs dependencies on first run, starts the server, and opens
both the public site (`/ui.html`) and the admin panel (`/admin.html`) in your browser. Close the
window or press Ctrl+C to stop. Set `PORT` to change the port (default 4000) or `NO_BROWSER=1` to
skip opening the browser.

The steps below do the same thing manually.

### 1. View the public site

The site fetches its data as JSON, so opening `ui.html` directly via `file://` won't work in most
browsers (blocked by CORS) — serve the folder instead:

```bash
npx serve .
```

Then open `http://localhost:<port>/ui.html`.

### 2. Run the admin panel

```bash
npm install
npm run admin
```

Open `http://localhost:4000/admin.html`. This also serves the public site at
`http://localhost:4000/ui.html`, so you don't need a separate static server while it's running.

### 3. Run the auto-tagger from the CLI (optional)

```bash
npm run auto-tag
```

Rewrites `tags` on every dish in `data/dishes/` based on the keyword rules in
`admin/lib/tagRules.json`. If you want to review what would change before it's written, use the
admin panel's Auto-Tag Runner tab instead.

## Data model

Each dish lives in its own `data/dishes/dish_XXX.json` file (schema documented in
`data/dishes/Contract.json`), embedding the restaurants that serve it along with a per-restaurant
price. Restaurants live separately in `data/restaurants/<place_id>.json`.

Three files are **generated** — don't edit them by hand:

- `data/dishes/global-dishes.json` — the dish list index the public site loads on startup
- `data/dishes/dish-to-restaurant-map.json` / `restaurant-to-dish-map.json` — reverse lookups

They're rebuilt automatically by the admin panel after every create, edit, delete, or auto-tag
action.

**Recipes** (used by the recipe button) are separate from the dishes: one `data/recipes/recipe_XXX.json`
file each (schema in `data/recipes/Contract.json`) with its `ingredients` (plain names, used for matching),
`measures` (shown on the recipe page), `allergens`, `tags`, times, servings, `instructions` and an
`images` entry — a generated card at `images/recipe_XXX.jpg` in the same style as the dish cards (drop a real
photo in with the same file name to replace it). `calories` and `nutrition` are per serving and are estimated from the
measures with the per-100 g values in `admin/lib/ingredientNutrition.json` (`npm run estimate-nutrition`); set a recipe's
`calories.confidence` to 0.9 or more after entering real numbers by hand and the script will leave it alone.
`data/recipes/global-recipes.json` is generated from them — run `npm run rebuild-recipes` after adding or
editing a recipe. Salt, pepper, oil, water and ice are treated as pantry items, never as "missing". A recipe tagged
`drinks` is a drink: it appears in the Drinks tab instead of the Recipes tab.

**Flyers** are one `data/flyers/flyer_NNN.json` per store flyer (schema in `data/flyers/Contract.json`): the store
(name, website, and the link to its official flyer page), an optional `valid_from` / `valid_to`, and a list of
`deals` — each with a name, `food` or `drink` category, sale `price` and unit (`ea`, `lb`, `kg`, `100g`), an
optional `regular_price` (used to show the saving) and optional per-serving `nutrition` (what the Diabetes /
Fitness filters use). Set `"sample": false` on a flyer that holds real offers; `"sample": true` labels every one of its
deals "Sample". `data/flyers/global-flyers.json` is generated from the flyer files. The admin panel's **Flyers**
tab does all of this for you and rebuilds it on every save; if you edit a flyer file by hand instead, run
`npm run rebuild-flyers` (it also checks the files and stops with a clear message if something is malformed).

## Scripts

| Command | Description |
|---|---|
| `npm run admin` | Start the admin panel (Express server on port 4000) |
| `npm run auto-tag` | Run the auto-tagger once from the CLI |
| `npm run rebuild-recipes` | Rebuild `data/recipes/global-recipes.json` after adding or editing a recipe file |
| `npm run rebuild-flyers` | Validate the flyer files and rebuild `data/flyers/global-flyers.json` after adding or editing a flyer |
| `npm run demo-video` | Record a ~2-minute demo video of the site to `recordings/akla-demo.mp4` (git-ignored). Needs Chrome or Edge installed; takes about 4 minutes. See below |
| `npm run estimate-nutrition` | Re-estimate every recipe's calories and nutrition per serving from its ingredients (then rebuilds the index) |
| `npm run backup` | Copy `data/` and `images/` to a timestamped folder under `backups/` (also available as "Back Up Now" in the admin panel) |
| `npm run validate` | Syntax-check the auto-tagger script |

## Demo video

`npm run demo-video` records a walkthrough of the public site with a title card, a caption for each feature, a
visible cursor and an end card, and saves it as a 1280×720 MP4 in `recordings/akla-demo.mp4`. It needs only Node
and an installed Chrome or Edge (no ffmpeg). It starts its own copy of the site on port 4100, so an app you
already have running on port 4000 is not touched, and it uses a throwaway browser profile, so your favourites,
votes and settings are not affected. Recording and encoding both happen in real time, so a run takes about 4 minutes.

- Change what the video shows: edit the `tour()` function in `tools/demo-video/record-demo.js` (each `cap("...")`
  starts a new caption).
- Change the title card, captions style or end card: `tools/demo-video/encoder.html`.
- Options: `DEMO_PORT=4200` if port 4100 is busy, `SITE=http://localhost:4000/ui.html` to record a site that's
  already running, `OUT=path/to/file.mp4`, and `CHROME=path/to/browser` to pick the browser.

## Security

The admin panel has no authentication and is intended to run on your own machine only — don't
expose port 4000 to a network or the internet as-is.

Whatever is typed in a search box, the voice/recipe boxes or read from the data files is HTML-escaped before it is shown,
links from the data files are limited to http(s), ids taken from the URL or the admin API can only contain letters,
digits, `_` and `-` (so they cannot point outside the data folders), and votes only accept +1 / -1 for a known kind of id.
The admin server also: rejects any POST/PUT/DELETE whose Origin doesn't match its own (so another
open tab can't quietly edit your dishes), never serves dotfiles like `.git/`, and only accepts
PNG/JPEG/WEBP/GIF uploads (the file's own extension is never trusted for the saved filename). The
Tag Rules editor checks the keyword lists it's given are the shape the auto-tagger expects before
saving them, and a server error only says "Internal error" to the caller (the real detail goes to
the console this server is running in, not the response). A vote is only accepted for a dish or
recipe that actually exists, every response sets `X-Content-Type-Options`, a frame-blocking
Content-Security-Policy/`X-Frame-Options` and `Referrer-Policy: no-referrer`, and an upload form is
capped in its number of fields as well as its file size. Creating or editing a dish is checked
against the shape the rest of the app expects (ingredients/allergens/tags as short-string arrays,
restaurants as `{ place_id, price }` objects, nutrition values numeric, name/description length
limits) before anything is written to disk. The repo has also been checked for committed secrets —
none found. The server also no longer sends an `X-Powered-By: Express` header. Its
Content-Security-Policy also sets `frame-src` to just this site and YouTube's privacy-enhanced
domain, so a recipe's embedded video (`video_url`, see the Recipes feature above) can't come from
anywhere else even in principle.

Every JSON file this app writes — dish files, the generated indexes, `tagRules.json`,
`run-history.json`, `votes.json`, recipe files touched by the nutrition estimator — is written
atomically (`admin/lib/atomicWrite.js`: write to a temp file, then rename it into place), so a crash
or power loss mid-write can't leave a half-written, unparseable file behind.

## License

MIT
