# AKLA UI Design System - Developer Reference Guide

## Quick Start for Developers

### How to Use CSS Custom Properties
The new design system uses CSS variables for consistency. Always use these instead of hardcoding values:

```css
/* ✓ GOOD - Using CSS variables */
.my-component {
  color: var(--text-primary);
  padding: var(--spacing-lg);
  background: var(--bg-secondary);
  border-radius: var(--border-radius-md);
}

/* ✗ BAD - Hardcoded values */
.my-component {
  color: #2d3436;
  padding: 16px;
  background: #f8f9fa;
  border-radius: 8px;
}
```

---

## Color System Quick Reference

### Primary Color Palette
```css
--primary-color: #667eea;      /* Main brand color */
--primary-dark: #5568d3;       /* Darker state (hover, active) */
--primary-light: #8899f0;      /* Lighter variant (backgrounds) */
--secondary-color: #764ba2;    /* Alternative accent */
--accent-color: #f093fb;       /* Special highlights */
```

### Semantic Colors
```css
--success-color: #00c896;      /* Positive actions, success states */
--warning-color: #ffa500;      /* Warnings, cautions */
--danger-color: #ff6b6b;       /* Errors, dangers, restrictions */
```

### Neutral Colors
```css
--bg-primary: #ffffff;         /* Main content background */
--bg-secondary: #f8f9fa;       /* Secondary background */
--bg-tertiary: #f0f0f0;        /* Tertiary background */
--text-primary: #2d3436;       /* Main text color */
--text-secondary: #636e72;     /* Secondary text */
--text-light: #95a5a6;         /* Light text, hints */
--border-color: #ecf0f1;       /* Borders and dividers */
```

---

## Spacing Scale

Always use the predefined spacing scale:

```css
--spacing-xs: 4px;      /* Micro spacing (gap between elements) */
--spacing-sm: 8px;      /* Small (button padding, small gap) */
--spacing-md: 12px;     /* Medium (input padding, standard gap) */
--spacing-lg: 16px;     /* Large (section padding, content gap) */
--spacing-xl: 24px;     /* Extra large (header padding, section gap) */
--spacing-xxl: 32px;    /* Double extra large (major sections) */
```

**Example Usage**:
```css
.button {
  padding: var(--spacing-md) var(--spacing-lg);  /* 12px vertical, 16px horizontal */
}

.section {
  gap: var(--spacing-lg);  /* 16px gap between items */
  margin: var(--spacing-xl) 0;  /* 24px vertical margin */
}
```

---

## Typography System

### Font Sizes (Established Hierarchy)
```
h1  →  2rem    (32px with 16px base)
h2  →  1.5rem  (24px with 16px base)
h3  →  1.25rem (20px with 16px base)
h4  →  1.1rem  (17.6px with 16px base)
body → 1rem    (16px - base)
small → 0.875rem (14px)
```

### Font Family
```css
font-family: var(--font-primary);
/* System font stack: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen', 'Ubuntu', 'Cantarell', sans-serif */
```

### Font Weights
- `400`: Regular body text
- `500`: Medium emphasis (filter labels)
- `600`: Semibold (buttons, section titles)
- `700`: Bold (main headings)

**Example**:
```css
.section-title {
  font-weight: 600;
  font-size: 1.25rem;
  line-height: 1.4;
  color: var(--primary-color);
}
```

---

## Shadow System

```css
--shadow-sm: 0 2px 4px rgba(0, 0, 0, 0.08);       /* Subtle */
--shadow-md: 0 4px 12px rgba(0, 0, 0, 0.1);       /* Standard (cards) */
--shadow-lg: 0 8px 24px rgba(0, 0, 0, 0.12);      /* Prominent (modals) */
--shadow-inset: inset 0 1px 3px rgba(0, 0, 0, 0.06);  /* Depth effect */
```

**Usage Pattern**:
```css
.card {
  box-shadow: var(--shadow-md);
  transition: box-shadow var(--transition-normal);
}

.card:hover {
  box-shadow: var(--shadow-lg);  /* Elevate on hover */
}
```

---

## Border Radius

```css
--border-radius-sm: 4px;   /* Subtle rounding (inputs, small buttons) */
--border-radius-md: 8px;   /* Standard rounding (buttons, cards) */
--border-radius-lg: 12px;  /* Large rounding (panels, containers) */
```

---

## Transitions & Animations

### Timing Functions
```css
--transition-fast: 0.15s ease-in-out;    /* Micro interactions */
--transition-normal: 0.3s ease-in-out;   /* Standard transitions */
--transition-slow: 0.5s ease-in-out;     /* Emphasis animations */
```

**Usage**:
```css
.button {
  transition: all var(--transition-fast);  /* Quick hover effect */
}

.dropdown {
  animation: slideDown var(--transition-normal);  /* Smooth entrance */
}
```

---

## Common Component Patterns

### Button Styling
```css
button {
  padding: var(--spacing-md) var(--spacing-lg);
  font-weight: 600;
  border: none;
  border-radius: var(--border-radius-md);
  cursor: pointer;
  transition: all var(--transition-fast);
}

button:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}

button:active {
  transform: translateY(0);
}
```

### Card/Panel Styling
```css
.card {
  background: var(--bg-primary);
  border-radius: var(--border-radius-lg);
  padding: var(--spacing-xl);
  box-shadow: var(--shadow-md);
  transition: box-shadow var(--transition-normal);
}

.card:hover {
  box-shadow: var(--shadow-lg);
}
```

### Input Styling
```css
input, textarea {
  padding: var(--spacing-md) var(--spacing-lg);
  border: 1.5px solid var(--border-color);
  border-radius: var(--border-radius-md);
  font-family: var(--font-primary);
  transition: all var(--transition-fast);
}

input:focus, textarea:focus {
  outline: none;
  border-color: var(--primary-color);
  box-shadow: 0 0 0 3px rgba(102, 126, 234, 0.1);
}
```

### Badge/Tag Styling
```css
.badge {
  display: inline-flex;
  padding: var(--spacing-sm) var(--spacing-lg);
  border-radius: 20px;
  font-weight: 600;
  font-size: 0.85rem;
  box-shadow: var(--shadow-sm);
}

.badge.primary {
  background: linear-gradient(135deg, var(--primary-light), var(--primary-color));
  color: white;
}

.badge.danger {
  background: linear-gradient(135deg, #ff7f50, #ff6b6b);
  color: white;
}
```

---

## Responsive Design Pattern

### Mobile-First Breakpoints
```css
/* Base styles (mobile first) */
.container {
  grid-template-columns: 1fr;  /* Mobile: single column */
  padding: var(--spacing-lg);
}

/* Tablet and up (768px) */
@media (min-width: 768px) {
  .container {
    grid-template-columns: 1fr 1fr;
    padding: var(--spacing-xl);
  }
}

/* Large screens (1024px) */
@media (min-width: 1024px) {
  .container {
    grid-template-columns: repeat(3, 1fr);
  }
}

/* Extra large screens (1200px) */
@media (min-width: 1200px) {
  .container {
    grid-template-columns: repeat(4, 1fr);
  }
}
```

### Touch Target Sizing
Always ensure interactive elements are at least 48px (or 44px minimum):
```css
button {
  min-height: 44px;
  min-width: 44px;
  padding: var(--spacing-md) var(--spacing-lg);  /* Results in 48px minimum */
}
```

---

## Accessibility Best Practices

### Focus States
Always provide visible focus indicators:
```css
button:focus,
input:focus {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
```

### Color Contrast
Minimum ratios:
- **Normal text**: 4.5:1
- **Large text**: 3:1
- **Graphical elements**: 3:1

### ARIA Labels
```html
<!-- Always label interactive elements -->
<button aria-label="Close menu">×</button>
<input aria-label="Search dishes" placeholder="Search...">
<div role="region" aria-label="Active filters"></div>
```

---

## Flexbox & Grid Usage

### Flexbox for Alignment
```css
/* Horizontal center */
.flex-center {
  display: flex;
  align-items: center;
  justify-content: center;
}

/* Space between */
.flex-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

/* Vertical stack with gap */
.flex-column {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
}
```

### Grid for Layouts
```css
/* Responsive grid */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: var(--spacing-lg);
}

/* Fixed grid */
.grid-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--spacing-lg);
}
```

---

## Common Mistakes to Avoid

### ✗ Don't do this:
```css
/* Hardcoding colors */
color: #667eea;

/* Hardcoding spacing */
margin: 16px;

/* Not using transitions */
background: blue;

/* Missing focus states */
button:hover { ... }  /* But no :focus */

/* Non-semantic markup */
<div class="heading">Title</div>  /* Should be <h3> */
```

### ✓ Do this instead:
```css
/* Using design tokens */
color: var(--primary-color);

/* Using spacing scale */
margin: var(--spacing-lg);

/* Smooth transitions */
transition: all var(--transition-fast);

/* Including focus states */
button:hover, button:focus { ... }

/* Semantic HTML */
<h3>Title</h3>
```

---

## Adding New Components

### Step-by-step guide:

1. **Plan the styling**: Sketch or describe the component
2. **Choose colors**: Pick from the color system
3. **Calculate spacing**: Use multiples of spacing scale
4. **Create CSS section**: Add a new section to ui-modern.css
5. **Test responsive**: Check breakpoints
6. **Test accessibility**: Keyboard nav, screen reader, contrast
7. **Document usage**: Add inline comments

### Template for new component:
```css
/* ============================================================
   [COMPONENT NAME] 
   ============================================================ */

.new-component {
  background: var(--bg-primary);
  padding: var(--spacing-lg);
  border-radius: var(--border-radius-md);
  box-shadow: var(--shadow-sm);
  transition: all var(--transition-fast);
}

.new-component:hover {
  box-shadow: var(--shadow-md);
}

@media (max-width: 768px) {
  .new-component {
    padding: var(--spacing-md);
  }
}
```

---

## Performance Tips

1. **Avoid deep nesting**: Keep CSS selectors 3 levels maximum
2. **Use GPU acceleration**: `transform`, `opacity` instead of `position`, `width`
3. **Minimize repaints**: Batch CSS changes
4. **Use shorthand properties**: `margin: 0;` vs `margin-top: 0;`
5. **Don't over-animate**: Only animate interactive states

---

## Testing Checklist Before Deployment

- [ ] Responsive design (test all breakpoints)
- [ ] Color contrast (min 4.5:1 for normal text)
- [ ] Keyboard navigation (Tab, Enter, Escape)
- [ ] Focus indicators (clearly visible)
- [ ] Animations (smooth, not jarring)
- [ ] Touch targets (min 48px)
- [ ] CSS loads correctly (check network tab)
- [ ] No console errors
- [ ] Cross-browser tested
- [ ] Performance acceptable (Lighthouse score 90+)

---

## Useful Resources

- [MDN Web Docs - CSS](https://developer.mozilla.org/en-US/docs/Web/CSS)
- [Web Content Accessibility Guidelines](https://www.w3.org/WAI/WCAG21/quickref/)
- [Flexbox Guide](https://css-tricks.com/snippets/css/a-guide-to-flexbox/)
- [CSS Grid Guide](https://css-tricks.com/snippets/css/complete-guide-grid/)
- [System Font Stacks](https://css-tricks.com/snippets/css/system-font-stack/)

---

**Version**: 1.0
**Last Updated**: June 2, 2026
