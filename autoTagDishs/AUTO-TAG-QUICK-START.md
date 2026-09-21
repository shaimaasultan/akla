# Auto-Tag Dishes - Quick Start Guide

## 🚀 Quick Commands

Choose one of these methods based on your preference:

### Option 1: Node.js Direct (Recommended)
```bash
node autoTagDishes.js
```

### Option 2: Node.js Runner Wrapper
```bash
node run-auto-tag.js
```

### Option 3: PowerShell (Windows)
```powershell
pwsh run-auto-tag.ps1
```

### Option 4: Batch File (Windows CMD)
```cmd
run-auto-tag.bat
```

### Option 5: Python
```bash
python run-auto-tag.py
python3 run-auto-tag.py
```

### Option 6: NPM Script (if package.json exists)
```bash
npm run auto-tag
```

---

## 📋 Workflow: Adding New Dishes

### Step 1: Create New Dish JSON File
Create `data/dishes/dish_022.json`:
```json
{
  "dish_id": "dish_022",
  "name": "Your Dish Name",
  "description": "Description here",
  "ingredients": [
    "ingredient 1",
    "ingredient 2",
    "ingredient 3"
  ],
  "allergens": [],
  "tags": [],
  "calories": {
    "value": 350,
    "confidence": 0.8
  },
  "nutritions": {
    "protein_g": 20,
    "carbs_g": 40,
    "fat_g": 12,
    "fiber_g": 3,
    "sugar_g": 5,
    "sodium_mg": 500
  },
  "restaurants": [],
  "images": [
    {
      "url": "./images/dish_022.png",
      "source": "local",
      "confidence": 1.0
    }
  ],
  "collected_at": "2026-06-02T00:00:00Z"
}
```

### Step 2: Run Auto-Tagging
Choose any method above:
```bash
node autoTagDishes.js
```

### Step 3: Verify Results
Check `auto-tag-results.json` for:
- ✓ Which dishes were processed
- ✓ What tags were added
- ✓ Any errors encountered

The script will:
- 🔍 Automatically detect cuisine type
- 🏷️ Add relevant dietary tags (vegan, vegetarian, halal, etc.)
- ⚡ Identify meal type (breakfast, lunch, dinner, snacks, soup, drinks)
- 🌶️ Detect characteristics (spicy, sweet, fried, healthy, high-protein)
- ✨ Ensure no duplicate tags
- 💾 Save all changes to JSON files

---

## 🎯 Automated Execution

### Using Windows Task Scheduler
1. Open Task Scheduler
2. Create Basic Task
3. Trigger: On a specific time (e.g., daily)
4. Action: Start a program
5. Program: `powershell.exe`
6. Arguments: `-ExecutionPolicy Bypass -File C:\Akla\run-auto-tag.ps1`

### Using Cron (Mac/Linux)
Add to `crontab -e`:
```bash
# Run auto-tag every day at 2 AM
0 2 * * * cd /path/to/Akla && node autoTagDishes.js
```

### Using GitHub Actions (if version controlled)
Create `.github/workflows/auto-tag.yml`:
```yaml
name: Auto-Tag Dishes
on:
  push:
    paths:
      - 'data/dishes/**'
jobs:
  tag:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v2
      - uses: actions/setup-node@v2
        with:
          node-version: '16'
      - run: node autoTagDishes.js
      - run: git config user.name "Auto-Tagger"
      - run: git add -A && git commit -m "Auto-tag: update dish tags" || true
      - run: git push
```

---

## 📊 What Gets Tagged

### Cuisine Detection
- Middle Eastern, Vietnamese, Italian, Indian, Japanese, Mexican, American, Mediterranean, Thai, Asian

### Dietary Tags
- **vegan**: No meat, dairy, or eggs
- **vegetarian**: No meat
- **halal**: Halal-certified or no pork/alcohol
- **high-protein**: 25 g or more of protein per serving (`nutritions.protein_g`; the threshold is `thresholds.highProteinGrams` in `admin/lib/tagRules.json`). Only if a dish has no protein figure does it fall back to ingredient keywords such as chicken, beef, fish, beans.
- **healthy**: Includes salad, grilled, steamed, baked, etc.

### Meal Type Tags
- **breakfast**: Pancakes, waffles, omelettes, toast, oatmeal, etc. (an egg alone doesn't make a dish breakfast)

> **How matching works:** keywords match whole words only (plus simple plurals), so `tom` no longer matches *tomato* and `oil` no longer matches *olive oil*. A cuisine is picked from the dish name, or from at least two distinct ingredient keywords. The tagger only ever *adds* tags (except `vegan` and `high-protein`, which it keeps in sync), so remove a wrong tag from the dish first and fix the rule that produced it.
- **lunch**: Sandwiches, wraps, bowls, plates
- **dinner**: Full meals, entrées
- **snacks**: Appetizers, chips, nuts, popcorn
- **soup**: Soups, broths, pho, ramen, stews
- **drinks**: Beverages, juices, smoothies, cocktails

### Preparation Tags
- **fried**: Deep fried, crispy, tempura, falafel
- **spicy**: Chili, pepper, jalapeño, harissa, sriracha, wasabi
- **sweet**: Desserts, sugary items, chocolate, caramel

---

## 🔧 Troubleshooting

### Node.js Not Found
```bash
# Install Node.js from https://nodejs.org/
# Or use a package manager:
# Windows: choco install nodejs
# Mac: brew install node
# Linux: sudo apt install nodejs npm
```

### Permission Denied (PowerShell)
```powershell
Set-ExecutionPolicy -ExecutionPolicy Bypass -Scope CurrentUser
```

### JSON Syntax Errors
- Use a JSON validator at https://jsonlint.com/
- Ensure proper commas, quotes, and brackets

### Tags Not Applied
- Check `auto-tag-results.json` for errors
- Verify ingredients are spelled correctly
- Add custom keywords to `autoTagDishes.js` if needed

---

## 📝 Customization

### Add Custom Keywords
Edit `autoTagDishes.js` and add to keyword lists:

```javascript
const CUSTOM_WORDS = ["keyword1", "keyword2"];

// Then in autoTagDish():
if (containsAny(ingredients, CUSTOM_WORDS)) tags.add("custom-tag");
```

### Add New Cuisine
```javascript
const CUISINE_KEYWORDS = {
  "korean": [
    "kimchi", "bibimbap", "bulgogi", "gochujang", "kimbap"
  ],
  // ... existing cuisines
};
```

### Modify Tagging Rules
Edit the `isVegan()`, `isHalal()`, `isHighProtein()` functions to customize logic.

---

## 📈 Performance

- **Speed**: Processes 20+ dishes in < 1 second
- **Memory**: Minimal footprint
- **Results**: Saved to `auto-tag-results.json` for verification

---

## ✅ Best Practices

1. **Always Review Results**: Check `auto-tag-results.json` after running
2. **Backup First**: Keep a backup of your `data/dishes/` directory
3. **Consistent Naming**: Use consistent ingredient names across dishes
4. **Regular Execution**: Run after adding new dishes
5. **Update Keywords**: Keep keyword lists current with new cuisines/ingredients

---

## 📞 Commands Reference

| Task | Command |
|------|---------|
| Run auto-tag | `node autoTagDishes.js` |
| Run with Node wrapper | `node run-auto-tag.js` |
| Run with PowerShell | `pwsh run-auto-tag.ps1` |
| Run with Batch | `run-auto-tag.bat` |
| Run with Python | `python run-auto-tag.py` |
| Run with npm | `npm run auto-tag` |
| Check Node version | `node --version` |
| Check results | `cat auto-tag-results.json` |

---

## 🎓 Example Workflow

```bash
# 1. Create new dish JSON file
# (dish_022.json with ingredients, basic info)

# 2. Run auto-tagging
node autoTagDishes.js

# 3. Check results
type auto-tag-results.json  # Windows
cat auto-tag-results.json   # Mac/Linux

# 4. Verify the dish
# Open data/dishes/dish_022.json and confirm tags are correct

# 5. Create image
# Add dish_022.png to images/ directory

# Done! Your dish is ready to use
```

---

**Last Updated**: June 2, 2026
**Version**: 2.0 Enhanced
