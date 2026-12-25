// The lowercase letters' widths (thousandths of an em) of the three standard
// PDF fonts and of each font in public/fonts/ — src/fontWidths.js, by which
// the PDF editor picks the stand-in closest to a PDF's own font.
// Run after changing the fonts: node scripts/font-widths.mjs
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const fontkit = require('@pdf-lib/fontkit');
const { Font, FontNames } = require('@pdf-lib/standard-fonts');
const letters = 'abcdefghijklmnopqrstuvwxyz';
const out = {};
for (const [key, name, bold] of [['sans', 'Helvetica', 'HelveticaBold'], ['serif', 'TimesRoman', 'TimesRomanBold'], ['mono', 'Courier', 'CourierBold']]) {
  out[key] = [name, bold].map((n) => { const f = Font.load(FontNames[n]); return [...letters].map(ch => f.getWidthOfGlyph(ch)); });
}
const src = fs.readFileSync(new URL('../src/textFonts.js', import.meta.url), 'utf8');
for (const m of src.matchAll(/key: '(\w+)', label: '[^']+', file: '(\w+)'/g)) {
  out[m[1]] = ['r', 'b'].map((v) => {
    const font = fontkit.create(fs.readFileSync(new URL(`../public/fonts/${m[2]}-${v}.ttf`, import.meta.url)));
    return [...letters].map(ch => Math.round((font.glyphForCodePoint(ch.codePointAt(0)).advanceWidth * 1000) / font.unitsPerEm));
  });
}
const body = Object.entries(out).map(([k, w]) => `  ${k}: [[${w[0].join(', ')}], [${w[1].join(', ')}]],`).join('\n');
fs.writeFileSync(new URL('../src/fontWidths.js', import.meta.url), `// Made by scripts/font-widths.mjs: a–z's widths, thousandths of an em: [regular, bold]\nexport const FONT_WIDTHS = {\n${body}\n};\n`);
console.log(Object.keys(out).length, 'fonts');
