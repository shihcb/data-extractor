# toolbox

Quick tools that run entirely in the browser — nothing is uploaded, unless you switch on the PDF editor's smart read (off by default; see below).

- **case converter** — lowercase, UPPERCASE, Title Case, Sentence case, camelCase, snake_case, kebab-case, tidy spaces; live character / word / line count
- **image converter** — PNG, JPG, WEBP or PDF; resize by % or width; quality; several images at once (each saved as itself, or one multi-page PDF); copy to clipboard; keeps the photo's details (camera, date, place)
  - **metadata editor** — change or remove a photo's details (EXIF: camera, lens, dates, location, author…) without touching the picture
- **PDF tools** — merge, split, reorder, rotate, delete pages, pages to PNG
- **PDF editor** — change a PDF's text in place (its own font when it can; right-aligned and centred lines stay so), restyle or move any line (font, bold, italic, underline, strike through, highlight, colour, size), add new text line after line, duplicate lines, paste several lines at once, find (Enter: next match) and replace; reads scans, photos and pictures of text (tilted, grainy, light on dark; English, French, German, Spanish, Italian, Portuguese, Dutch) so their words can be changed too, in a matching typeface
  - **smart read** (optional, off by default) — with your own Claude API key, each scanned page is also checked by Claude: misread words are corrected and missed lines found. Pictures of the scanned pages you open are then sent to Anthropic; the key stays on your device. Offline it reads on the device alone
- **QR code** — make (PNG / SVG) and scan (image or camera)

Shift+1…5 switch tabs, `?` lists the shortcuts. Light/dark follows the device. Installable and works offline (the service worker is generated at build time from `sw.template.js`).

## Motion

All animation uses one timing, ported from instagram-follower-checker: **450ms, `cubic-bezier(0.4, 0, 0.2, 1)`**, driven by a port of that repo's motion engine (`src/engine.js`). Each kind of animation has a name — the word slide, the text swap, the box ease, the panel open, the row slide, the button glide, the count, the tab push, the pop, the glide to top — listed with what it does in [CLAUDE.md](CLAUDE.md).

## Develop

```sh
npm install
npm run dev     # local server
npm run lint
npm run build   # into dist/
```
