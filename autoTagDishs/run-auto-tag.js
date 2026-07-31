#!/usr/bin/env node

/**
 * AUTO-TAG DISHES WRAPPER
 * Quick runner script for auto-tagging dishes
 * 
 * Usage:
 *   node run-auto-tag.js
 *   npm run auto-tag
 *   pwsh run-auto-tag.ps1
 */

const { processAllDishes } = require('./autoTagDishes.js');

// Run the auto-tagging process
processAllDishes();
