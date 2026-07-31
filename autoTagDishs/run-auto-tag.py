#!/usr/bin/env python3
"""
AUTO-TAG DISHES - Python Wrapper
Quick runner for auto-tagging dishes using Node.js backend

Usage:
    python run-auto-tag.py
    python3 run-auto-tag.py
"""

import subprocess
import sys
import os
from pathlib import Path

def check_node():
    """Check if Node.js is installed"""
    try:
        result = subprocess.run(['node', '--version'], capture_output=True, text=True)
        if result.returncode == 0:
            version = result.stdout.strip()
            print(f"✓ Node.js {version} detected")
            return True
    except FileNotFoundError:
        pass
    
    print("❌ Error: Node.js is not installed or not in PATH")
    print("Please install Node.js from https://nodejs.org/")
    return False

def check_file_exists(filepath):
    """Check if required file exists"""
    if not Path(filepath).exists():
        print(f"❌ Error: {filepath} not found")
        return False
    return True

def run_auto_tag():
    """Run the auto-tag script"""
    print("\n🍽️  AKLA Auto-Tagging System")
    print("=" * 50)
    print()
    
    # Check Node.js
    if not check_node():
        return False
    
    # Check required files
    if not check_file_exists('autoTagDishes.js'):
        return False
    
    print("Processing dishes...")
    print()
    
    # Run the Node.js script
    try:
        result = subprocess.run(['node', 'autoTagDishes.js'], check=False)
        print()
        
        if result.returncode == 0:
            print("✓ Auto-tagging completed successfully!")
            print("Results saved to: auto-tag-results.json")
            return True
        else:
            print(f"❌ Auto-tagging failed with exit code {result.returncode}")
            return False
    
    except Exception as e:
        print(f"❌ Error running auto-tag: {str(e)}")
        return False

if __name__ == '__main__':
    success = run_auto_tag()
    sys.exit(0 if success else 1)
