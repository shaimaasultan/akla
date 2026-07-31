# AUTO-TAG DISHES - PowerShell Script
# Quick runner for auto-tagging dishes on Windows
# 
# Usage:
#   pwsh run-auto-tag.ps1
#   .\run-auto-tag.ps1
#   powershell -ExecutionPolicy Bypass -File run-auto-tag.ps1

Write-Host "🍽️  AKLA Auto-Tagging System" -ForegroundColor Cyan
Write-Host ("=" * 50) -ForegroundColor Cyan
Write-Host ""

# Check if Node.js is installed
$nodeCheck = node --version 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ Error: Node.js is not installed or not in PATH" -ForegroundColor Red
    Write-Host "Please install Node.js from https://nodejs.org/" -ForegroundColor Yellow
    exit 1
}

Write-Host "✓ Node.js $nodeCheck detected" -ForegroundColor Green

# Run the auto-tag script
Write-Host "Processing dishes..." -ForegroundColor Cyan
Write-Host ""

node autoTagDishes.js

if ($LASTEXITCODE -eq 0) {
    Write-Host ""
    Write-Host "✓ Auto-tagging completed successfully!" -ForegroundColor Green
    Write-Host "Results saved to: auto-tag-results.json" -ForegroundColor Green
} else {
    Write-Host ""
    Write-Host "❌ Auto-tagging failed with exit code $LASTEXITCODE" -ForegroundColor Red
    exit $LASTEXITCODE
}
