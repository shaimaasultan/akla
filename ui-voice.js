// ui-voice.js - "What are you craving?": say (or type) a request such as
//   "vegan under 15 dollars without nuts from Sunset Grill"
// and it is turned into the site's normal filters (tags, allergens, price, calories, ...).
//
// Two halves:
//   1. parseVoiceQuery(text, vocab) - a pure function: text -> a filter spec. No DOM, so it can be
//      tested in Node (see the module.exports line at the bottom).
//   2. The UI: the chef-hat button in the header, the speech recogniser (browser Web Speech API,
//      English only) and applying the spec through the existing filter state and controls.
//
// Everything the parser understands comes from the dish data itself (tags, allergens,
// ingredients, restaurant names), so new dishes are understood without changing this file.

// ============================================================
// 1. Parser
// ============================================================

const VOICE_UNITS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19
};
const VOICE_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

// Words people say for the allergens the data uses (value = the allergen's name in the data)
const VOICE_ALLERGEN_SYNONYMS = {
  nut: 'tree nuts', nuts: 'tree nuts', 'tree nut': 'tree nuts', 'tree nuts': 'tree nuts',
  peanut: 'peanuts', peanuts: 'peanuts',
  milk: 'dairy', lactose: 'dairy', dairy: 'dairy',
  egg: 'eggs', eggs: 'eggs',
  wheat: 'gluten', gluten: 'gluten',
  soy: 'soy', soya: 'soy',
  seafood: 'fish', fish: 'fish', shellfish: 'shellfish',
  sesame: 'sesame', garlic: 'garlic', coconut: 'coconut'
};

// Other ways to ask for a tag (value = the tag's name in the data)
const VOICE_TAG_SYNONYMS = {
  'high protein': 'high-protein', protein: 'high-protein', 'protein rich': 'high-protein',
  veggie: 'vegetarian', veggies: 'vegetarian', 'meat free': 'vegetarian',
  'plant based': 'vegan',
  hot: 'spicy',
  dessert: 'sweet', desserts: 'sweet', sweets: 'sweet',
  morning: 'breakfast', brunch: 'breakfast',
  crispy: 'fried',
  fast: 'quick', speedy: 'quick', easy: 'quick',
  drink: 'drinks', beverage: 'drinks', beverages: 'drinks',
  arabic: 'middle-eastern', arab: 'middle-eastern', lebanese: 'middle-eastern', turkish: 'middle-eastern',
  sushi: 'japanese', ramen: 'japanese', pho: 'vietnamese'
};

// Filler words that carry no filter (used when working out what is left over for the search box)
const VOICE_STOPWORDS = new Set((
  'a an the some any all of to for in on at from by with and or also plus but that which who is are was ' +
  'i me my we you it its show give find get want wanna like need looking look for please can could would ' +
  'what whats something anything dish dishes food foods meal meals option options thing things ones one ' +
  'eat eating have has having hungry craving craving im ive id lets let us there here then just only ' +
  'more most very really kind sort type than under over below above less least max maximum up ' +
  'dollar dollars buck bucks cad usd calorie calories kcal cal cals price priced cost costing'
).split(/\s+/));

const VOICE_GENERIC_RESTAURANT_WORDS = new Set(['the', 'kitchen', 'cafe', 'grill', 'restaurant', 'pizzeria',
  'house', 'street', 'fine', 'foods', 'food', 'bar', 'bistro', 'eatery', 'diner', 'and', 'co']);

function voiceEscapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// "twenty five" -> "25", "five hundred" -> "500" (speech recognisers mostly give digits already)
function voiceWordsToDigits(text) {
  const tokens = text.split(' ');
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const isNumWord = w => w in VOICE_UNITS || w in VOICE_TENS || w === 'hundred' || w === 'thousand';
    const startsNumber = isNumWord(t) || (t === 'a' && (tokens[i + 1] === 'hundred' || tokens[i + 1] === 'thousand'));
    if (!startsNumber) { out.push(t); continue; }

    let total = 0, current = 0, j = i, used = false;
    if (t === 'a') j++;
    for (; j < tokens.length; j++) {
      const w = tokens[j];
      if (w in VOICE_UNITS) { current += VOICE_UNITS[w]; used = true; }
      else if (w in VOICE_TENS) { current += VOICE_TENS[w]; used = true; }
      else if (w === 'hundred') { current = (current || 1) * 100; used = true; }
      else if (w === 'thousand') { total += (current || 1) * 1000; current = 0; used = true; }
      else if (w === 'and' && used && isNumWord(tokens[j + 1] || '')) { /* "one hundred and fifty" */ }
      else break;
    }
    out.push(String(total + current));
    i = j - 1;
  }
  return out.join(' ');
}

function voiceNormalise(text) {
  let s = ' ' + String(text || '').toLowerCase() + ' ';
  s = s.replace(/[‘’']/g, '');                   // don't -> dont
  s = s.replace(/(\d),(\d{3})/g, '$1$2');                  // 1,500 -> 1500
  s = s.replace(/(\d)\s*k\s*cal\b/g, '$1 kcal');
  s = s.replace(/([a-z])-(?=[a-z])/g, '$1 ');              // high-protein -> high protein
  s = s.replace(/[;!?]/g, ' , ').replace(/(?<!\d)\.(?!\d)/g, ' , ').replace(/,/g, ' , ');
  s = s.replace(/\$\s*/g, '$');
  s = s.replace(/\s+/g, ' ');
  s = voiceWordsToDigits(s.trim());
  return ' ' + s + ' ';
}

function voiceSingular(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('oes')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

// vocab = { tags, allergens, ingredients, restaurants, dishNames, haystack }  (see buildVoiceVocab)
function parseVoiceQuery(rawText, vocab) {
  const spec = {
    clear: false, additive: false,
    tags: [], allergens: [], exclude: [],
    maxPrice: null, maxCalories: null,
    restaurant: null, search: null, favorites: false, sort: null,
    ignored: []
  };
  let s = voiceNormalise(rawText);

  const tagByLower = new Map((vocab.tags || []).map(t => [t.toLowerCase(), t]));
  const allergenByLower = new Map((vocab.allergens || []).map(a => [a.toLowerCase(), a]));
  const ingredients = (vocab.ingredients || []).map(i => i.toLowerCase());

  // Replace the first/all matches of `re` by a space; `fn` gets the match
  const take = (re, fn) => {
    let hit = false;
    s = s.replace(re, (...m) => { hit = true; fn(m); return ' '; });
    return hit;
  };
  const num = str => parseFloat(str);

  // --- commands: clear everything / add to what is already applied ---
  // "reset", "clear filters", "reset all the filters", "please clear everything", "start over", "cancel" ...
  const lead = '(?:(?:ok|okay|hey|now|please|can you|could you|go ahead and) )*';
  const verb = '(?:clear|reset|remove|delete|cancel|undo|start over|start again|new search|show everything|show all|show me everything|show me all)';
  const target = '(?: (?:all|everything|it|that|these|those))?(?: (?:of )?the)?(?: (?:filters?|search|selections?|choices))?';
  if (new RegExp(`^\\s*${lead}${verb}${target}(?: again| now| please)*\\s*$`).test(s.replace(/\s*,\s*/g, ' '))) {
    spec.clear = true;
    return spec;
  }
  if (take(/^\s*(?:and )?(?:also|as well as|in addition|add|plus|and)\b/, () => {})) spec.additive = true;

  // --- restaurants (before tags: "Mediterranean Grill" is a restaurant, "mediterranean" a tag) ---
  const restaurants = [...(vocab.restaurants || [])].sort((a, b) => b.length - a.length);
  for (const name of restaurants) {
    if (spec.restaurant) break;
    const n = voiceNormalise(name).trim();
    if (!n) continue;
    // "Pho Mi 99" is also matched as "Pho Mi" (people don't say the number)
    const noDigits = n.split(' ').filter(w => !/^\d+$/.test(w)).join(' ');
    let matched = false;
    for (const variant of new Set([n, noDigits])) {
      if (variant !== n && !variant.includes(' ')) continue;   // a single leftover word is too loose
      matched = take(new RegExp(`\\b${voiceEscapeRegExp(variant)}\\b`), () => { spec.restaurant = name.toLowerCase(); });
      if (matched) break;
    }
    if (matched) break;
    const distinctive = noDigits.split(' ').filter(w => !VOICE_GENERIC_RESTAURANT_WORDS.has(w)).join(' ');
    if (distinctive) {
      const generic = [...VOICE_GENERIC_RESTAURANT_WORDS].join('|');
      const re = new RegExp(`\\b(?:from|at|in|by)\\s+(?:the\\s+)?${voiceEscapeRegExp(distinctive)}\\b(?:\\s+(?:${generic}))*`);
      if (take(re, () => { spec.restaurant = name.toLowerCase(); })) break;
      // "from tokyo" for "Tokyo Sushi House": the first distinctive word is enough after from/at/in
      const first = distinctive.split(' ')[0];
      if (first !== distinctive && first.length >= 4 &&
          take(new RegExp(`\\b(?:from|at|in|by)\\s+(?:the\\s+)?${voiceEscapeRegExp(first)}\\b(?:\\s+(?:${generic}))*`), () => { spec.restaurant = name.toLowerCase(); })) break;
    }
  }

  // --- favourites ---
  if (take(/\b(?:my )?(?:favou?rites?|saved ones|saved dishes|bookmarked)\b/, () => { spec.favorites = true; })) {
    take(/\bonly\b/, () => {});
  }

  // --- sorting ---
  if (take(/\b(?:cheapest|lowest price|price low to high|sorted? by price|by price)\b/, () => { spec.sort = 'price'; })) { /* done */ }
  else if (take(/\b(?:fewest calories|lowest calories|least calories|sorted? by calories|by calories)\b/, () => { spec.sort = 'calories'; })) { /* done */ }
  else if (take(/\b(?:best rated|top rated|highest rated|sorted? by rating|by rating|best reviewed)\b/, () => { spec.sort = 'rating'; })) { /* done */ }
  else if (take(/\b(?:alphabetical(?:ly)?|sorted? by name|by name|a to z)\b/, () => { spec.sort = 'name'; })) { /* done */ }

  // --- calories, then price (calories first so "under 500 calories" is not read as dollars) ---
  const capWords = '(?:under|below|less than|fewer than|lower than|max(?:imum)?(?: of)?|up to|at most|within|no more than|not more than|around|about)';
  const calUnit = '(?:kcal|calories?|cals?)';
  take(new RegExp(`\\b${capWords}\\s*(\\d+)\\s*${calUnit}\\b`), m => { spec.maxCalories = num(m[1]); });
  take(new RegExp(`\\b(\\d+)\\s*${calUnit}\\s*(?:or less|or under|or fewer|or below|max|maximum)\\b`), m => { spec.maxCalories = num(m[1]); });
  if (spec.maxCalories === null) take(new RegExp(`\\b(\\d+)\\s*${calUnit}\\b`), m => { spec.maxCalories = num(m[1]); });
  if (spec.maxCalories === null) take(/\b(?:low calorie|low cal|light|lightweight|diet)\b/, () => { spec.maxCalories = 500; });

  const money = '(?:dollars?|bucks?|cad|usd)';
  // A bare number after "under" ("under 500") is dollars up to 100 and calories above that
  const priceOrCalories = m => {
    const hasUnit = /\$|dollar|buck|cad|usd/.test(m[0]);
    if (!hasUnit && num(m[1]) > 100) spec.maxCalories = spec.maxCalories ?? num(m[1]);
    else spec.maxPrice = num(m[1]);
  };
  take(new RegExp(`\\b${capWords}\\s*\\$?(\\d+(?:\\.\\d+)?)\\s*${money}?(?=\\s|$|,)`), priceOrCalories);
  if (spec.maxPrice === null) take(new RegExp(`\\$?(\\d+(?:\\.\\d+)?)\\s*${money}?\\s*(?:or less|or under|or below|and under|max|maximum)\\b`), m => { spec.maxPrice = num(m[1]); });
  if (spec.maxPrice === null) take(new RegExp(`(?:\\$(\\d+(?:\\.\\d+)?)|\\b(\\d+(?:\\.\\d+)?)\\s*${money})\\b`), m => { spec.maxPrice = num(m[1] || m[2]); });

  // --- exclusions ---
  // Resolve a spoken phrase ("nuts", "onion") to an allergen of the data, or to matching ingredients
  const resolveExclusion = phrase => {
    const p = phrase.trim();
    if (!p) return null;
    const canonical = VOICE_ALLERGEN_SYNONYMS[p] || VOICE_ALLERGEN_SYNONYMS[voiceSingular(p)] || p;
    if (allergenByLower.has(canonical)) return { type: 'allergen', values: [allergenByLower.get(canonical)] };
    const single = voiceSingular(p);
    const matches = ingredients.filter(ing => ing === p || ing === single ||
      ing.split(' ').map(voiceSingular).includes(single) ||
      (p.includes(' ') && ing.includes(p)));
    return matches.length ? { type: 'ingredient', values: [...new Set(matches)] } : null;
  };
  const addExclusion = r => {
    if (r.type === 'allergen') r.values.forEach(v => { if (!spec.allergens.includes(v)) spec.allergens.push(v); });
    else r.values.forEach(v => { if (!spec.exclude.includes(v)) spec.exclude.push(v); });
  };

  // "gluten free", "dairy free", "nut free"
  s = s.replace(/\b([a-z]+(?: [a-z]+)?) free\b/g, (whole, phrase) => {
    const words = phrase.split(' ');
    for (let n = Math.min(2, words.length); n >= 1; n--) {
      const cand = words.slice(-n).join(' ');
      const r = resolveExclusion(cand);
      if (r) {
        addExclusion(r);
        return ' ' + words.slice(0, -n).join(' ') + ' ';
      }
    }
    return whole;
  });

  // "no nuts", "without onions and garlic", "allergic to dairy"
  const NEGATION = new Set(['no', 'without', 'except', 'excluding', 'exclude', 'avoid', 'avoiding', 'skip', 'allergic', 'intolerant']);
  const CONNECTORS = new Set(['and', 'or', ',', 'the', 'any', 'all', 'of', 'to', 'with', 'from', 'a', 'an', 'no']);
  const tokens = s.trim().split(' ');
  const kept = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!NEGATION.has(tokens[i])) { kept.push(tokens[i]); continue; }
    let j = i + 1, found = false;
    while (j < tokens.length) {
      if (CONNECTORS.has(tokens[j])) { j++; continue; }
      let matched = 0;
      for (let n = Math.min(3, tokens.length - j); n >= 1; n--) {
        const r = resolveExclusion(tokens.slice(j, j + n).join(' '));
        if (r) { addExclusion(r); matched = n; break; }
      }
      if (!matched) break;
      j += matched; found = true;
    }
    if (found) i = j - 1; else kept.push(tokens[i]);
  }
  s = ' ' + kept.join(' ') + ' ';

  // --- tags (existing tags of the data, plus everyday synonyms) ---
  const phraseToTag = new Map();
  for (const [lower, original] of tagByLower) {
    phraseToTag.set(lower, original);
    phraseToTag.set(lower.replace(/-/g, ' '), original);
    phraseToTag.set(lower + 's', original);
  }
  for (const [phrase, tag] of Object.entries(VOICE_TAG_SYNONYMS)) {
    if (tagByLower.has(tag)) phraseToTag.set(phrase, tagByLower.get(tag));
  }
  const phrases = [...phraseToTag.keys()].sort((a, b) => b.length - a.length);
  for (const phrase of phrases) {
    take(new RegExp(`\\b${voiceEscapeRegExp(phrase)}\\b`, 'g'), () => {
      const tag = phraseToTag.get(phrase);
      if (!spec.tags.includes(tag)) spec.tags.push(tag);
    });
  }

  // --- whatever is left: a dish / ingredient word for the search box, the rest is reported ---
  spec.rest = s.replace(/\s+/g, ' ').trim();      // the text nothing above recognised (the recipe finder reads ingredients from it)
  const leftover = s.split(' ')
    .map(w => w.replace(/^\$|[^a-z0-9$]/g, ''))
    .filter(w => w.length > 1 && !VOICE_STOPWORDS.has(w) && !NEGATION.has(w) && !/^\d+$/.test(w));
  const haystack = vocab.haystack || '';
  // a word of the data must START with the phrase ("noodle" finds "noodles", "no" no longer finds "nori")
  const inData = phrase => [phrase, voiceSingular(phrase)].some(p =>
    p.length >= 3 && new RegExp(`\\b${voiceEscapeRegExp(p)}`).test(haystack));
  let searchWords = [];
  for (let n = Math.min(3, leftover.length); n >= 1 && !searchWords.length; n--) {
    for (let i = 0; i + n <= leftover.length; i++) {
      if (inData(leftover.slice(i, i + n).join(' '))) { searchWords = leftover.slice(i, i + n); break; }
    }
  }
  // No exact word? Try a differently spelled / misheard one ("humous" -> "hummus")
  if (!searchWords.length) {
    const looseWords = new Map();
    haystack.split(/[^a-z]+/).filter(w => w.length >= 4).forEach(w => { const k = voiceLooseKey(w); if (!looseWords.has(k)) looseWords.set(k, w); });
    for (const w of leftover) {
      const hit = w.length >= 4 && looseWords.get(voiceLooseKey(w));
      if (hit) { searchWords = [hit]; leftover.splice(leftover.indexOf(w), 1, hit); break; }
    }
  }
  if (searchWords.length) {
    spec.search = searchWords.join(' ');
    spec.ignored = leftover.filter(w => !searchWords.includes(w));
  } else {
    spec.ignored = leftover;
  }
  return spec;
}

// Everything the parser may recognise, taken from the loaded dishes
function buildVoiceVocab(dishes) {
  const tags = new Set(), allergens = new Set(), ingredients = new Set(), restaurants = new Set();
  let haystack = '';
  (dishes || []).forEach(d => {
    (d.tags || []).forEach(t => t && tags.add(t));
    (d.allergens || []).forEach(a => {
      const name = typeof a === 'string' ? a : (a.name || a.type || a.allergen || '');
      if (name) allergens.add(name);
    });
    (d.ingredients || []).forEach(i => i && ingredients.add(i));
    (d.restaurants || []).forEach(r => r.restaurant_name && restaurants.add(r.restaurant_name));
    haystack += ' ' + [d.name, d.description, ...(d.ingredients || []), ...(d.tags || [])].join(' ').toLowerCase();
  });
  return {
    tags: [...tags], allergens: [...allergens], ingredients: [...ingredients],
    restaurants: [...restaurants], haystack
  };
}

// A forgiving key for comparing how a word sounds/is spelled: "hummus", "humous", "houmous" and
// "hommus" all give "hms". Only used to compare a spoken word with a small set of known words.
function voiceLooseKey(word) {
  const letters = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!letters) return '';
  return letters[0] + letters.slice(1).replace(/[aeiouy]/g, '').replace(/(.)\1+/g, '$1');
}

// ---- Removing one filter: "remove hummus", "take off vegan", "drop the price limit" ----
// Returns null when the text is not a removal. Otherwise the things to remove:
//   price / calories / favorites / sort / restaurant / search : whole filters, by name
//   tags, allergens : names in the data
//   texts : any other spoken phrase ("hummus"); the page matches it against what is applied
//   addText : a request that follows ("... and add spicy"), to be applied afterwards
function parseVoiceRemoval(rawText, vocab) {
  const lead = /^\s*(?:(?:ok|okay|hey|now|please|can you|could you|go ahead and|and|also|then) )*(?:remove|drop|delete|clear|take off|take out|get rid of|turn off|switch off|cancel|forget(?: about)?|ignore|no more(?! than)|undo|stop filtering by|stop looking for|stop using)\b(.*)$/;
  const normalised = voiceNormalise(rawText);
  const m = normalised.match(lead);
  if (!m) return null;

  const rem = { price: false, calories: false, favorites: false, sort: false, restaurant: false, search: false, time: false, servings: false,
                tags: [], allergens: [], exclude: [], texts: [], addText: null };
  let r = ' ' + m[1].trim() + ' ';

  // "... and add spicy": the second half is an ordinary request
  const addSplit = r.match(/\b(?:and |then )?(?:add|also add|now add|and also|and then add)\b(.*)$/);
  if (addSplit) { rem.addText = addSplit[1].trim() || null; r = r.slice(0, addSplit.index) + ' '; }

  const take = (re, fn) => { let hit = false; r = r.replace(re, () => { hit = true; if (fn) fn(); return ' '; }); return hit; };
  const limit = '(?: (?:limit|filter|cap|slider|setting))?';
  take(new RegExp(`\\b(?:max(?:imum)? )?(?:prices?|budget|costs?|dollars?)${limit}\\b`), () => { rem.price = true; });
  take(new RegExp(`\\b(?:max(?:imum)? )?(?:calories|calorie|kcal|cals?)${limit}\\b`), () => { rem.calories = true; });
  take(/\b(?:time|minutes|duration)(?: (?:limit|filter|cap))?\b/, () => { rem.time = true; });
  take(/\b(?:servings?|portions?|people|persons?|guests)(?: (?:limit|filter|cap|size))?\b/, () => { rem.servings = true; });
  take(/\bfavou?rites?(?: only)?\b/, () => { rem.favorites = true; });
  take(/\b(?:sort(?:ing|ed)?|order(?:ing)?)\b/, () => { rem.sort = true; });
  take(/\bsearch(?: (?:text|box|term|word|words))?\b/, () => { rem.search = true; });

  // a restaurant by name, or just "the restaurant filter"
  for (const name of vocab.restaurants || []) {
    const n = voiceNormalise(name).trim();
    const noDigits = n.split(' ').filter(w => !/^\d+$/.test(w)).join(' ');
    const variants = [n, noDigits].filter(v => v.includes(' ') || v === n);
    if (variants.some(v => take(new RegExp(`\\b${voiceEscapeRegExp(v)}\\b`), () => { rem.restaurant = true; }))) break;
  }
  take(/\brestaurants?(?: name)?\b/, () => { rem.restaurant = true; });

  // tags / allergens / ingredients / plain words
  const tagByLower = new Map((vocab.tags || []).map(t => [t.toLowerCase(), t]));
  const allergenByLower = new Map((vocab.allergens || []).map(a => [a.toLowerCase(), a]));
  const phraseToTag = new Map();
  for (const [lower, original] of tagByLower) {
    phraseToTag.set(lower, original);
    phraseToTag.set(lower.replace(/-/g, ' '), original);
    phraseToTag.set(lower + 's', original);
  }
  for (const [phrase, tag] of Object.entries(VOICE_TAG_SYNONYMS)) {
    if (tagByLower.has(tag)) phraseToTag.set(phrase, tagByLower.get(tag));
  }
  const filler = new Set(['the', 'my', 'a', 'an', 'filter', 'filters', 'limit', 'from', 'for', 'please', 'any', 'anymore',
    'too', 'also', 'only', 'out', 'off', 'again', 'it', 'that', 'this', 'one', 'of', 'to', 'in', 'on', 'now', 'then']);
  r.split(/\s*(?:,|\band\b|\bor\b)\s*/).forEach(piece => {
    const words = piece.trim().split(' ').filter(w => w && !filler.has(w));
    if (!words.length) return;
    // "remove no nuts" / "remove without onions": drop the negation, the filter is about "nuts"
    while (words.length > 1 && (words[0] === 'no' || words[0] === 'without')) words.shift();
    let phrase = words.join(' ');
    const base = phrase.replace(/ free$/, '');                     // "gluten free" -> "gluten"
    const single = voiceSingular(base);
    const tag = phraseToTag.get(phrase) || phraseToTag.get(base) || phraseToTag.get(single);
    const canonical = VOICE_ALLERGEN_SYNONYMS[base] || VOICE_ALLERGEN_SYNONYMS[single] || base;
    const allergen = allergenByLower.get(canonical);
    if (tag && !rem.tags.includes(tag)) rem.tags.push(tag);
    if (allergen && !rem.allergens.includes(allergen)) rem.allergens.push(allergen);
    if (!tag && !allergen) rem.texts.push(phrase);
  });
  const nothing = !(rem.price || rem.calories || rem.favorites || rem.sort || rem.restaurant || rem.search || rem.time || rem.servings ||
    rem.tags.length || rem.allergens.length || rem.texts.length || rem.addText);
  return nothing ? null : rem;
}

// "That's it", "I'm done", "stop listening" ... ends a continuous listening session.
// Returns the request that came before the phrase (if any) and whether to stop.
const VOICE_STOP_AT_END = /\b(?:that'?s (?:it|all)|thats (?:it|all)|that is (?:it|all)|stop listening|i'?m (?:done|finished)|im (?:done|finished)|i am (?:done|finished)|we'?re done|all done|(?<![\w-])(?<!well )(?:done|stop|finished))[\s.!,]*$/i;
const VOICE_STOP_ALONE = /^\s*(?:ok(?:ay)?\s+)?(?:stop|done|finished|thank you|thanks)[\s.!,]*$/i;

function splitVoiceStop(text) {
  const t = String(text || '').replace(/[‘’]/g, "'").trim();
  if (VOICE_STOP_ALONE.test(t)) return { text: '', stop: true };
  const m = t.match(VOICE_STOP_AT_END);
  if (m) return { text: t.slice(0, m.index).replace(/[\s,.;]+$/, '').trim(), stop: true };
  return { text: t, stop: false };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseVoiceQuery, parseVoiceRemoval, buildVoiceVocab, voiceNormalise, splitVoiceStop, voiceLooseKey,
                     voiceSingular, voiceSameThing, voiceEscapeRegExp };
}

// ============================================================
// 2. UI (browser only)
// ============================================================
// Is the spoken phrase the same thing as this applied value? (exact, contained, or spelled differently)
function voiceSameThing(phrase, value) {
  const p = String(phrase || '').toLowerCase().trim(), v = String(value || '').toLowerCase().trim();
  if (!p || !v) return false;
  if (v === p || v === voiceSingular(p) || voiceSingular(v) === p) return true;
  // whole-word match, singular or plural ("onions" also matches "green onion" and "red onions")
  if (new RegExp(`\\b${voiceEscapeRegExp(voiceSingular(p))}s?\\b`).test(v)) return true;
  return p.length >= 4 && voiceLooseKey(p) === voiceLooseKey(v);
}

const VOICE_SOUND_KEY = 'akla_voice_sound';
const voicePanels = [];          // every voice panel on the page (only one is open at a time)

// ---- Shared by the chef-hat (dishes) and the recipe button: a panel with a microphone session,
// a spoken welcome, a sound on/off button, typing, and "done" / "stop" ----
function createVoicePanel(cfg) {
  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const $ = id => document.getElementById(id);

  // cfg: element ids (btn, popover, mic, form, input, status, summary, sound), the listening hint,
  // the first/repeat greetings, and onRequest(text, { additive }) -> false | true | 'cleared'
  const btn = $(cfg.btn);
  const popover = $(cfg.popover);
  const micBtn = $(cfg.mic);
  const form = $(cfg.form);
  const input = $(cfg.input);
  const statusEl = $(cfg.status);
  const summaryEl = $(cfg.summary);
  if (!btn || !popover || !form || !input) return null;

  const LISTENING_HINT = cfg.listeningHint;
  const IDLE_LIMIT_MS = 90 * 1000;      // the mic switches itself off after this long without speech

  // The mic stays on for a whole session (several requests in a row) until "done" / "stop",
  // the mic button, closing the panel, or a long silence.
  // A spoken welcome plays first (the mic starts only after it, so it can't hear itself)
  const GREETING_FIRST = cfg.greetingFirst;
  const GREETING_AGAIN = cfg.greetingAgain;
  const GREETED_KEY = cfg.greetedKey;
  const synth = window.speechSynthesis || null;
  // the spoken-welcome on/off choice is shared by every voice panel
  const soundEnabled = () => { try { return localStorage.getItem(VOICE_SOUND_KEY) !== 'off'; } catch (e) { return true; } };
  let sessionId = 0;              // late callbacks from an older session must not start a new run
  let skipGreeting = null;        // set while the greeting is playing: ends it early

  let recognition = null;
  let sessionActive = false;      // the user wants the mic on
  let sessionApplied = false;     // something was already applied in this session (later requests add)
  let queue = Promise.resolve();  // requests are applied one at a time, in the order spoken
  let idleTimer = null;
  let restartStamps = [];

  function setStatus(text) { statusEl.textContent = text; }

  function setListeningUi(on) {
    btn.classList.toggle('listening', on);
    micBtn.classList.toggle('listening', on);
    micBtn.setAttribute('aria-pressed', String(on));
  }

  function openPopover() {
    const appearance = $('appearancePopover');
    if (appearance && !appearance.hidden) { appearance.hidden = true; $('appearanceBtn')?.classList.remove('active'); }
    voicePanels.forEach(p => { if (p !== api) p.close(); });    // only one voice panel open at a time
    renderSoundBtn();
    popover.hidden = false;
    btn.classList.add('active');
    btn.setAttribute('aria-expanded', 'true');
  }

  function closePopover() {
    endSession();
    popover.hidden = true;
    btn.classList.remove('active');
    btn.setAttribute('aria-expanded', 'false');
  }

  function bumpIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => endSession('The mic turned itself off after a quiet minute. Tap it to talk again.'), IDLE_LIMIT_MS);
  }

  // Turn the microphone off. `message` (optional) is shown in the panel.
  function endSession(message) {
    sessionActive = false;
    sessionId++;
    clearTimeout(idleTimer);
    if (synth) synth.cancel();      // stop a greeting that is still playing
    skipGreeting = null;
    if (recognition) {
      const r = recognition;
      recognition = null;
      r.onend = null; r.onerror = null; r.onresult = null;
      try { r.abort(); } catch (e) { /* already stopped */ }
    }
    setListeningUi(false);
    if (message) setStatus(message);
  }

  function startSession() {
    if (!SpeechRecognitionCtor) return;
    endSession();
    sessionActive = true;
    sessionApplied = false;
    restartStamps = [];
    input.value = '';
    summaryEl.textContent = '';
    greetThenListen();
  }

  // Say a short welcome, then start listening. If speaking isn't possible (muted, unsupported,
  // blocked, no voice), it goes straight to listening.
  function greetThenListen() {
    const id = sessionId;
    const beginListening = () => {
      if (!sessionActive || id !== sessionId) return;
      skipGreeting = null;
      startRecognizer();
      bumpIdleTimer();
    };

    let greeted = false;
    try { greeted = sessionStorage.getItem(GREETED_KEY) === '1'; } catch (e) { /* ignore */ }
    const text = greeted ? GREETING_AGAIN : GREETING_FIRST;

    if (!soundEnabled() || !synth || typeof SpeechSynthesisUtterance === 'undefined') { beginListening(); return; }

    setListeningUi(false);
    setStatus(text);
    bumpIdleTimer();

    let finished = false, started = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(startGuard);
      clearTimeout(capGuard);
      beginListening();
    };
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = 1;
    const voice = synth.getVoices().find(v => /^en[-_]/i.test(v.lang) && v.default) ||
                  synth.getVoices().find(v => /^en[-_]/i.test(v.lang));
    if (voice) utterance.voice = voice;
    utterance.onstart = () => { started = true; };
    utterance.onend = finish;
    utterance.onerror = finish;
    // (a timer from an older session must not cancel a newer session's speech: hence the id checks)
    const startGuard = setTimeout(() => { if (id === sessionId && !started) { synth.cancel(); finish(); } }, 2000);   // silent failure
    const capGuard = setTimeout(() => { if (id === sessionId) { synth.cancel(); finish(); } }, 20000);                // never hang
    skipGreeting = () => { if (id === sessionId) { synth.cancel(); finish(); } };

    try {
      sessionStorage.setItem(GREETED_KEY, '1');
      synth.cancel();
      synth.speak(utterance);
    } catch (e) { finish(); }
  }

  // The browser ends a recognition run after some silence, so the run is restarted while the
  // session is active (a runaway loop of instant failures ends the session instead).
  function startRecognizer() {
    if (!sessionActive) return;
    const r = new SpeechRecognitionCtor();
    recognition = r;
    r.lang = 'en-US';                 // English only for now
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;

    r.onstart = () => { setListeningUi(true); setStatus(LISTENING_HINT); };

    r.onresult = event => {
      let interim = '';
      const finals = [];
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) finals.push(res[0].transcript.trim());
        else interim += res[0].transcript;
      }
      if (interim) input.value = interim.trim();
      if (interim || finals.length) bumpIdleTimer();
      finals.filter(Boolean).forEach(handleUtterance);
    };

    r.onerror = event => {
      const fatal = {
        'not-allowed': 'Microphone access is blocked. Allow it in your browser\'s site settings, or type instead.',
        'service-not-allowed': 'Voice recognition isn\'t allowed on this page. Type your request instead.',
        'audio-capture': 'No microphone was found. Type your request instead.',
        'network': 'The speech service couldn\'t be reached. Type your request instead.'
      };
      if (fatal[event.error]) endSession(fatal[event.error]);
      // 'no-speech' / 'aborted': harmless, onend restarts the run
    };

    r.onend = () => {
      if (!sessionActive || recognition !== r) return;
      const now = Date.now();
      restartStamps = restartStamps.filter(t => now - t < 4000);
      restartStamps.push(now);
      if (restartStamps.length > 5) {
        endSession('The microphone keeps stopping. Type your request instead.');
        return;
      }
      setTimeout(startRecognizer, 250);
    };

    try { r.start(); } catch (e) { endSession('Couldn\'t start the microphone. Type your request instead.'); }
  }

  // One finished sentence from the recogniser
  function handleUtterance(text) {
    input.value = text;
    const { text: request, stop } = splitVoiceStop(text);
    queue = queue.then(async () => {
      if (request) {
        // The first request of a session starts fresh; the following ones build on it
        const done = await cfg.onRequest(request, { additive: sessionApplied });
        if (done === 'cleared') sessionApplied = false;
        else if (done) sessionApplied = true;
      }
      if (stop) endSession('Okay, the mic is off. Tap it to talk again.');
    }).catch(err => console.error('Voice request failed:', err));
  }

  // ---- wiring ----
  const soundBtn = $(cfg.sound);
  function renderSoundBtn() {
    if (!soundBtn) return;
    const on = soundEnabled();
    soundBtn.innerHTML = `<span class="msi" aria-hidden="true">${on ? 'volume_up' : 'volume_off'}</span>`;
    soundBtn.setAttribute('aria-pressed', String(!on));
    const label = on ? 'Turn the spoken welcome off' : 'Turn the spoken welcome on';
    soundBtn.title = label;
    soundBtn.setAttribute('aria-label', label);
  }
  if (soundBtn) {
    if (!synth) soundBtn.hidden = true;
    renderSoundBtn();
    soundBtn.addEventListener('click', () => {
      const nowOn = !soundEnabled();
      try { localStorage.setItem(VOICE_SOUND_KEY, nowOn ? 'on' : 'off'); } catch (e) { /* not saved */ }
      renderSoundBtn();
      if (!nowOn && skipGreeting) skipGreeting();     // muted mid-greeting: stop talking, start listening
    });
  }

  const supported = !!SpeechRecognitionCtor;
  if (!supported) {
    micBtn.hidden = true;
    setStatus('Voice input isn\'t supported in this browser, but you can type your request.');
  }

  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (popover.hidden) {
      openPopover();
      if (supported) startSession(); else input.focus();
    } else {
      closePopover();
    }
  });

  micBtn.addEventListener('click', () => {
    if (skipGreeting) skipGreeting();                 // greeting playing: skip it and listen now
    else if (sessionActive) endSession('The mic is off. Tap it to talk again.');
    else startSession();
  });

  // Typing works too: it turns the mic off and applies the text as its own request
  form.addEventListener('submit', e => {
    e.preventDefault();
    const text = input.value.trim();
    if (sessionActive) endSession();
    if (text) queue = queue.then(() => cfg.onRequest(text, { additive: false })).catch(err => console.error('Voice request failed:', err));
  });

  document.addEventListener('click', e => {
    if (popover.hidden || popover.contains(e.target) || btn.contains(e.target)) return;
    closePopover();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !popover.hidden) closePopover();
  });
  // Opening the appearance popover closes this one (and turns the mic off)
  $('appearanceBtn')?.addEventListener('click', () => { if (!popover.hidden) closePopover(); });
  // Never leave the microphone running when the page is being left
  window.addEventListener('pagehide', () => endSession());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && sessionActive) endSession('The mic turned off because you switched away. Tap it to talk again.');
  });
  const api = {
    close: closePopover,
    setStatus,
    setSummary: text => { summaryEl.textContent = text; },
    isActive: () => sessionActive,
    hint: LISTENING_HINT
  };
  voicePanels.push(api);
  return api;
}

// ---- The chef-hat: turns what you say into the dish filters ----
if (typeof document !== 'undefined') (function chefHatUi() {
  const $ = id => document.getElementById(id);

  // The panel is created at the bottom (its onRequest is applyText below); these forward to it
  let panel = null;
  const setStatus = text => { if (panel) panel.setStatus(text); };
  const summaryEl = { set textContent(text) { if (panel) panel.setSummary(text); } };
  const LISTENING_HINT = 'Listening… say what you want, then "done" or "stop" when you\'re finished.';
  const isListening = () => !!(panel && panel.isActive());

  // ---- apply a parsed request through the site's normal filter state and controls ----
  function selectPickerItem(type, value) {
    const menu = $(`${type}-menu`);
    if (menu) {
      menu.querySelectorAll('.chip-picker-item').forEach(item => {
        if ((item.dataset.value || '').toLowerCase() === value.toLowerCase()) {
          item.classList.add('selected');
          item.setAttribute('aria-pressed', 'true');
        }
      });
    }
    updateFilterSelection(type, value, true);
  }

  function setSlider(id, value) {
    const slider = $(id);
    if (!slider) return;
    slider.value = Math.max(Number(slider.min) || 0, Math.min(Number(slider.max), Math.ceil(value)));
    slider.dispatchEvent(new Event('input'));      // its own handler updates the label + filter
  }

  function describe(spec) {
    const parts = [];
    if (spec.favorites) parts.push('Favorites only');
    spec.tags.forEach(t => parts.push(t));
    if (spec.maxPrice !== null) parts.push(`Max $${Math.min(100, Math.ceil(spec.maxPrice))}`);
    if (spec.maxCalories !== null) parts.push(`Max ${Math.min(2000, Math.ceil(spec.maxCalories))} kcal`);
    spec.allergens.forEach(a => parts.push(`No ${a}`));
    if (spec.exclude.length) parts.push(`No ${spec.exclude.join(', ')}`);
    if (spec.restaurant) parts.push(`At ${spec.restaurant}`);
    if (spec.search) parts.push(`"${spec.search}"`);
    if (spec.sort) parts.push(`Sorted by ${spec.sort}`);
    return parts;
  }

  // Filters only mean something on the dish lists, so leave any other page for the Dishes list
  function showResults() {
    if (currentRoute.view !== 'dishes' && currentRoute.view !== 'search') navigate('dishes');
  }

  // ---- "drop hummus": remove just one filter from what is applied ----
  const norm = v => String(v || '').toLowerCase().trim();
  const sameThing = voiceSameThing;

  function deselectPickerItem(type, value) {
    const menu = $(`${type}-menu`);
    if (menu) {
      menu.querySelectorAll('.chip-picker-item').forEach(item => {
        if (norm(item.dataset.value) === norm(value)) {
          item.classList.remove('selected');
          item.setAttribute('aria-pressed', 'false');
        }
      });
    }
    updateFilterSelection(type, value, false);
  }

  // Returns the list of things removed (empty when nothing matched) and the phrases not found
  function removeFilters(rem) {
    const removed = [], missing = [];
    const dropFromSets = (types, key, matches) => {
      let hit = false;
      types.forEach(type => {
        const set = allFilters[`selected${type[0].toUpperCase()}${type.slice(1)}`];
        [...set].filter(v => matches(v)).forEach(v => { deselectPickerItem(type, v); hit = true; });
      });
      return hit;
    };

    // A phrase like "gluten free" can be both a tag and an allergen: only complain if neither is applied
    const namedItems = [...rem.tags, ...rem.allergens];
    let namedHit = false;
    rem.tags.forEach(t => {
      if (dropFromSets(['tags', 'styles', 'nutrition'], t, v => norm(v) === norm(t))) { removed.push(t); namedHit = true; }
    });
    rem.allergens.forEach(a => {
      if (dropFromSets(['allergens'], a, v => norm(v) === norm(a))) { removed.push(`no ${a}`); namedHit = true; }
    });
    if (namedItems.length && !namedHit) missing.push(...namedItems);

    if (rem.price) {
      if (allFilters.maxPrice < 100) { setSlider('priceSlider', 100); removed.push('price limit'); } else missing.push('price limit');
    }
    if (rem.calories) {
      if (allFilters.maxCalories < 2000) { setSlider('calorieSlider', 2000); removed.push('calorie limit'); } else missing.push('calorie limit');
    }
    if (rem.favorites) {
      if (allFilters.favoritesOnly) { allFilters.favoritesOnly = false; $('favoritesOnlyBtn')?.classList.remove('active'); removed.push('favorites only'); }
      else missing.push('favorites only');
    }
    if (rem.sort) { sortBy = 'name'; const sel = $('sortSelect'); if (sel) sel.value = 'name'; removed.push('sorting'); }
    if (rem.restaurant) {
      const box = $('restaurantSearchBox');
      if (box && box.value) { removed.push(`restaurant "${box.value}"`); box.value = ''; } else missing.push('restaurant filter');
    }
    if (rem.search) {
      const box = $('searchBox');
      if (box && box.value) { removed.push(`"${box.value}"`); box.value = ''; } else missing.push('search');
    }

    // Any other phrase ("hummus"): look for it everywhere it could be applied
    rem.texts.forEach(phrase => {
      let hit = false;
      const search = $('searchBox'), restaurant = $('restaurantSearchBox'), exclude = $('excludeIngredientsBox');
      if (search && search.value && sameThing(phrase, search.value)) {
        // a multi-word search ("basil chicken") loses only the spoken word
        const words = search.value.split(/\s+/);
        const rest = words.filter(w => !sameThing(phrase, w));
        removed.push(`"${phrase}"`);
        search.value = rest.length && rest.length < words.length ? rest.join(' ') : '';
        hit = true;
      }
      if (restaurant && restaurant.value && sameThing(phrase, restaurant.value)) {
        removed.push(`restaurant "${restaurant.value}"`); restaurant.value = ''; hit = true;
      }
      if (exclude && exclude.value) {
        const entries = exclude.value.split(',').map(x => x.trim()).filter(Boolean);
        const keep = entries.filter(e => !sameThing(phrase, e));
        if (keep.length < entries.length) { exclude.value = keep.join(', '); removed.push(`no ${phrase}`); hit = true; }
      }
      ['tags', 'styles', 'nutrition', 'allergens'].forEach(type => {
        if (dropFromSets([type], phrase, v => sameThing(phrase, v))) { removed.push(phrase); hit = true; }
      });
      if (!hit) missing.push(phrase);
    });
    return { removed: [...new Set(removed)], missing };
  }

  // Returns false (nothing understood), true (applied) or 'cleared'
  async function applyText(text, options = {}) {
    const vocab = buildVoiceVocab(allDishes);
    const spec = parseVoiceQuery(text, vocab);
    if (options.additive) spec.additive = true;
    const status = () => isListening() ? ` · ${LISTENING_HINT}` : '';

    if (spec.clear) {
      await clearAllFilters();
      setStatus('Cleared all filters.' + status());
      summaryEl.textContent = '';
      showResults();
      return 'cleared';
    }

    // "drop hummus" / "remove vegan": take one filter off and leave the rest
    const rem = parseVoiceRemoval(text, vocab);
    if (rem) {
      const { removed, missing } = removeFilters(rem);
      updateFilterCounts();
      const prepared = allFilters.selectedTags.size + allFilters.selectedStyles.size +
        allFilters.selectedNutrition.size + allFilters.selectedAllergens.size;
      if ($('prepareCount')) $('prepareCount').textContent = prepared > 0 ? prepared : '';
      currentPage = 1;
      await renderDishList();
      updateActiveFilterChips();
      setStatus((removed.length ? `Dropped: ${removed.join(', ')}` : 'Nothing to drop for that.') + status());
      summaryEl.textContent = missing.length ? `Not in your filters: ${missing.join(', ')}` : '';
      if (rem.addText) return applyText(rem.addText, { additive: true });
      showResults();
      return removed.length > 0;
    }

    const parts = describe(spec);
    if (!parts.length) {
      setStatus('I couldn\'t find a filter in that. Try "vegan under 15 dollars" or "no nuts, high protein".');
      summaryEl.textContent = spec.ignored.length ? `Not understood: ${spec.ignored.join(' ')}` : '';
      return false;
    }

    if (!spec.additive) await clearAllFilters();

    spec.tags.forEach(t => selectPickerItem('tags', t));
    spec.allergens.forEach(a => selectPickerItem('allergens', a));
    if (spec.maxPrice !== null) setSlider('priceSlider', spec.maxPrice);
    if (spec.maxCalories !== null) setSlider('calorieSlider', spec.maxCalories);
    if (spec.exclude.length) {
      const box = $('excludeIngredientsBox');
      const existing = spec.additive && box.value ? box.value.split(',').map(x => x.trim()).filter(Boolean) : [];
      box.value = [...new Set([...existing, ...spec.exclude])].join(', ');
    }
    if (spec.restaurant) $('restaurantSearchBox').value = spec.restaurant;
    if (spec.search) $('searchBox').value = spec.search;
    if (spec.favorites) {
      allFilters.favoritesOnly = true;
      $('favoritesOnlyBtn')?.classList.add('active');
    }
    if (spec.sort) {
      const sortSelect = $('sortSelect');
      if (sortSelect) sortSelect.value = spec.sort;
      sortBy = spec.sort;
    }

    updateFilterCounts();
    const prepared = allFilters.selectedTags.size + allFilters.selectedStyles.size +
      allFilters.selectedNutrition.size + allFilters.selectedAllergens.size;
    if ($('prepareCount')) $('prepareCount').textContent = prepared > 0 ? prepared : '';
    currentPage = 1;
    await renderDishList();
    updateActiveFilterChips();

    setStatus(`${spec.additive ? 'Added' : 'Applied'}: ${parts.join(' · ')}` + status());
    summaryEl.textContent = spec.ignored.length ? `Not used: ${spec.ignored.join(' ')}` : '';
    showResults();
    return true;
  }

  panel = createVoicePanel({
    btn: 'voiceBtn', popover: 'voicePopover', mic: 'voiceMicBtn', form: 'voiceForm', input: 'voiceText',
    status: 'voiceStatus', summary: 'voiceSummary', sound: 'voiceSoundBtn',
    listeningHint: LISTENING_HINT,
    greetingFirst: 'Welcome to Akla! Tell me what you\'d like to eat, and any preferences, like your diet, budget or allergies. When you\'re finished, just say "done" or "stop".',
    greetingAgain: 'I\'m listening. What would you like? Say "done" when you\'re finished.',
    greetedKey: 'akla_voice_greeted',
    onRequest: applyText
  });
})();
