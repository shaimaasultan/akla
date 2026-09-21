// ui-theme.js - theme + accent helpers shared by the public site (ui.html) and the admin panel.
// Loaded in <head>, after the stylesheet, so the saved theme is applied before the first paint
// (no light flash for dark-mode users).
//
// The design keeps two kinds of accent colour:
//   --accent        the brand colour, used for decoration (logo dot, slider thumbs, borders)
//   --accent-fill   the accent darkened just enough for WHITE text on it (>= 4.6:1)
//   --accent-text   the accent shifted (darker on light, lighter on dark) until it is readable
//                   as text on both page surfaces (>= 4.6:1)
// The stylesheet defines fallbacks for the first paint; tuneAccent() computes exact values for
// whichever accent + theme is active, so every preset passes WCAG AA in both themes.

const themeColorProbe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
themeColorProbe.canvas.width = themeColorProbe.canvas.height = 1;

// Any CSS colour (hex, oklch, color-mix, ...) -> [r, g, b] via a 1px canvas
function cssColorToRgb(value) {
  themeColorProbe.clearRect(0, 0, 1, 1);
  themeColorProbe.fillStyle = '#000';
  themeColorProbe.fillStyle = value;
  themeColorProbe.fillRect(0, 0, 1, 1);
  const d = themeColorProbe.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}

function relativeLuminance(rgb) {
  const [r, g, b] = rgb.map(v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mixRgb(a, b, t) {
  return a.map((v, i) => Math.round(v * (1 - t) + b[i] * t));
}

function rgbToHex(rgb) {
  return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
}

// Derives --accent-fill / --accent-text / --accent-text-hover for the current theme.
// `accent` is optional; it defaults to whatever --accent currently is.
function tuneAccent(accent) {
  const root = document.documentElement;
  const isDark = root.getAttribute('data-theme') === 'dark';
  const styles = getComputedStyle(root);
  const accentRgb = cssColorToRgb(accent || styles.getPropertyValue('--accent').trim() || '#E8643C');
  const surfaces = ['--bg-primary', '--bg-secondary'].map(n => cssColorToRgb(styles.getPropertyValue(n).trim() || '#fff'));
  const WHITE = [255, 255, 255], BLACK = [0, 0, 0], TARGET = 4.6;

  // Fill: darken until white text passes
  let fill = accentRgb;
  for (let t = 0; t <= 0.6 && contrastRatio(WHITE, fill) < TARGET; t += 0.02) fill = mixRgb(accentRgb, BLACK, t);

  // Text: push toward black (light theme) or white (dark theme) until it passes on both surfaces
  const toward = isDark ? WHITE : BLACK;
  const readable = c => surfaces.every(s => contrastRatio(c, s) >= TARGET);
  let text = accentRgb;
  for (let t = 0; t <= 0.9 && !readable(text); t += 0.02) text = mixRgb(accentRgb, toward, t);
  const hover = mixRgb(text, toward, 0.22);

  root.style.setProperty('--accent-fill', rgbToHex(fill));
  root.style.setProperty('--accent-text', rgbToHex(text));
  root.style.setProperty('--accent-text-hover', rgbToHex(hover));
}

// Apply the saved theme + accent immediately (this file runs in <head>), then tune
(function applyStoredTheme() {
  try {
    if (localStorage.getItem('akla_theme') === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    const saved = localStorage.getItem('akla_accent');
    if (saved) document.documentElement.style.setProperty('--accent', saved);
  } catch (e) { /* storage unavailable: keep the defaults */ }
  tuneAccent();
})();
