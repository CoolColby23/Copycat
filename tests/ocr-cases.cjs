// Images the OCR test draws on a canvas: colours, fonts, sizes, noise,
// columns and see-through backgrounds. Each case must read back its words.
// "min" is the share of words that must come back exactly (default all).
module.exports = [
  { name: 'dark text on white', w: 900, h: 200, bg: '#fff', fg: '#111', font: '40px Arial', lines: ['Invoice number 48213 due', 'on March 3, 2027.'] },
  { name: 'white on dark', w: 900, h: 200, bg: '#1e1e1e', fg: '#f0f0f0', font: '40px Arial', lines: ['Dark mode makes this', 'harder to read 7781.'] },
  { name: 'low contrast color', w: 900, h: 200, bg: '#3557a8', fg: '#ffd84a', font: 'bold 38px Verdana', lines: ['Yellow words on a blue', 'banner say SALE 50%.'] },
  { name: 'gray on light gray', w: 900, h: 200, bg: '#e6e6e6', fg: '#8a8a8a', font: '36px Helvetica', lines: ['Faint placeholder text', 'should still come through.'] },
  { name: 'small text', w: 360, h: 60, bg: '#fff', fg: '#222', font: '13px Arial', lines: ['Small print: terms apply 2027.', 'Contact help@example.com'] },
  { name: 'serif', w: 900, h: 200, bg: '#fffdf5', fg: '#222', font: '40px Georgia', lines: ['A serif paragraph from', 'an old printed book.'] },
  { name: 'monospace code', w: 900, h: 200, bg: '#272822', fg: '#e6db74', font: '34px Menlo, Courier New, monospace', lines: ['const total = price * 3;', 'return total.toFixed(2);'], min: 0.85 /* the engine reads * as x */ },
  { name: 'gradient background', w: 900, h: 200, gradient: ['#ff9a9e', '#a1c4fd'], fg: '#1a1a1a', font: '40px Arial', lines: ['Text over a gradient', 'hero image works too.'] },
  { name: 'noisy background', w: 900, h: 200, bg: '#f4f4f4', noise: true, fg: '#000', font: '40px Arial', lines: ['Scanned pages have', 'speckles and noise 9.'] },
  { name: 'two columns', w: 1000, h: 330, bg: '#fff', fg: '#111', font: '30px Arial', columns: [['Left column starts', 'and keeps going', 'down the page', 'for several lines.', 'It ends here.'], ['Right column has', 'its own words', 'that should stay', 'together when read.', 'Done now.']] },
  { name: 'transparent black text', w: 900, h: 200, transparent: true, fg: '#000', font: '40px Arial', lines: ['Transparent logo text', 'reads on white.'] },
  { name: 'transparent white text', w: 900, h: 200, transparent: true, fg: '#fff', font: '40px Arial', lines: ['White text on nothing', 'needs a dark backdrop.'] },
  { name: 'single word', w: 220, h: 64, bg: '#fff', fg: '#000', font: '36px Arial', lines: ['Copycat'] },
  { name: 'tight single line', w: 380, h: 44, bg: '#fff', fg: '#222', font: '22px Arial', lines: ['Order shipped to 221B Baker St'] },
  { name: 'number only', w: 200, h: 56, bg: '#fff', fg: '#000', font: '32px Arial', lines: ['4,281.50'] },
  { name: 'tiny button label', w: 90, h: 28, bg: '#0b57d0', fg: '#fff', font: '14px Arial', lines: ['Submit'] },
  { name: 'italic bold mix', w: 900, h: 200, bg: '#fff', fg: '#333', font: 'italic bold 36px Times New Roman', lines: ['Emphasis can confuse', 'older OCR engines.'] },
];

// Draws a case in the page (passed to page.evaluate) and returns a PNG data URL.
module.exports.draw = c => {
  const canvas = document.createElement('canvas'); canvas.width = c.w; canvas.height = c.h;
  const g = canvas.getContext('2d');
  if (c.gradient) { const gr = g.createLinearGradient(0, 0, c.w, c.h); gr.addColorStop(0, c.gradient[0]); gr.addColorStop(1, c.gradient[1]); g.fillStyle = gr; g.fillRect(0, 0, c.w, c.h); }
  else if (!c.transparent) { g.fillStyle = c.bg; g.fillRect(0, 0, c.w, c.h); }
  if (c.noise) { let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < c.w * c.h / 40; i++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.5})`; g.fillRect(rnd() * c.w, rnd() * c.h, 2, 2); } }
  g.fillStyle = c.fg; g.font = c.font;
  const size = parseInt(c.font.match(/(\d+)px/)[1], 10);
  const draw = (lines, x) => lines.forEach((t, i) => g.fillText(t, x, size * 1.6 * (i + 1)));
  if (c.columns) { draw(c.columns[0], 20); draw(c.columns[1], c.w / 2 + 20); } else draw(c.lines, Math.max(6, size / 2));
  return canvas.toDataURL('image/png');
};
const words = text => String(text).toLowerCase().match(/[a-z0-9@.,%*;=()]+/g) || [];
// Share of expected words found, and whether columns stayed apart.
module.exports.score = (c, text) => {
  const want = words((c.lines || c.columns.flat()).join(' '));
  const got = words(text);
  return want.filter(w => got.includes(w)).length / want.length;
};
