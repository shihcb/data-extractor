# Notes for Claude

## Always push to `main`

When a change is done, commit it and push it straight to `main`. Don't leave
work only on a side branch or ask first.

## The motion — names to use

Every animation uses one timing, ported from instagram-follower-checker:
**450ms, `cubic-bezier(0.4, 0, 0.2, 1)`** (`MOTION` in `src/motion.js`,
`--motion-duration` / `--motion-easing` in CSS). Moving things run on the
motion engine (`src/engine.js`, a port of the source repo's row engine):
each change adds a piece of motion on top of what's already moving instead
of restarting it. When the user names one of these, this is what they mean:

| Name | What it does | Where |
| --- | --- | --- |
| **the slide** | the shared 450ms curve itself ("same timing as everything") | `motion.js` |
| **the word slide** | words that come and go inside a line ease their width open/shut while fading, so the rest of the line slides over ("per page", "· 2 selected") | `SlideText` |
| **the word swap** | the word slide's swap form: one word changing to another inside a line ("%" ↔ "px wide") — both share one spot, the old fading out as the new fades in, while the space eases from one word's width to the other's | `SlideSwap` |
| **the text swap** | text that changes: the old words fade out exactly where they were while the new ones fade in (the source repo's empty-text fade) | `FadeText` |
| **the box ease** | a box whose content changes size eases to its new height; nested boxes: only the outermost moves | `AutoHeight`, `heightMotion.js` |
| **the box row** | the row right under every tab's box (QR make: under its text box): **undo · redo** on the left, the tab's **input and action icons** in the middle, centred under the box (`actions`: paste / add / open, then copy, split, add text, find), and the **trash** on the right (red icon), with the tab's own buttons sliding in just left of it (`end`: the metadata editor's **reset**, there only while the selected photo has something to put back — the word slide, as "px wide"; it brings its own gap) — clear and delete in one: the tabs with cards delete the selection, or everything when nothing is selected (an undoable step; with everything gone, Ctrl + Z still takes it back); the metadata editor the selected photo; the text tabs clear (and end the history); the PDF editor deletes the selected line (the last one tapped, outlined once it's not being typed in: a new line goes, the PDF's own words are covered — one undo step; a tap on the page itself selects nothing), and with no line selected closes its PDF. The selected line also has its own delete button, a small red trash just above its start (`LineDelete`, the pop; pressing it keeps the keys in the line's box, so it goes in one step, not saved first). Deleted while being typed, its words fade out where they were (a copy of the box, `.pdf-text-ghost`: the box itself goes at once); the trash pops out with them (its own eased opacity off: chasing the pop, it barely faded, then vanished). The stats line goes under the row (`children`), 10px below it. Empty (`empty`: nothing uploaded / typed yet; not the case converter, which stays as it is): only the input button shows — undo · redo and the trash fade out in place (back once there's something; emptied — the last image deleted — it looks as it did at first, and Ctrl + Z still brings it all back), the action icons slide shut beside it (the word slide), the stats fade out in place, keeping their line (opacity only: opened as a panel — height eased, text scaled, numbers counting — they stuttered on a phone as the first document came in), the saves close up (the panel open) (and QR make's copy / saves until there's a code). The input button shows its word with its icon while the box is empty ("add images", "add photos", "add PDFs", "open PDF", "paste"; `btn-grow`; the case converter's "paste" keeps its word always), and the word slides shut into the 40px icon with the first upload / letter (the word slide), opening again when it empties. Always there, dimmed with nothing to act on; a button turned off under the keys hands focus to the tab's first live button. Every button in it one size (36px; icons 40px wide so three fit between the sides on a phone); both sides as wide, so the middle is the box's middle; 10px under the box | `BoxRow` |
| **the panel open** | a panel opens from nothing / closes to nothing: height eases, content fades in from 10px up at 96% (the quality slider, image options) | `Collapse` |
| **the row slide** | a list row slides in from under the row above / out under it, the rows around it shifting (the source repo's list 3 rows / username boxes); grid items (the PDF pages, the image cards) pop instead | `MotionList` |
| **the button glide** | a row of buttons/controls never snaps: a button whose label changes eases its width, the others slide along | `FlipRow` |
| **the count** | numbers count to their new value (and up from 0 when they appear), their width easing | `Count` |
| **the tab push** | switching tabs: the old pane slides out sideways as the new one slides in (always 450ms, an interrupted slide too), the area easing to the new height; the tab outline slides along | `TabPanes`, `TabSwitcher` |
| **the pop** | pop-ups and toasts come in from 14px down at 95% scale and leave the same way; so do the PDF pages, the image cards, the QR code and the camera picture | `Modal`, `Toast`, `MotionList`, `usePop` |
| **the glide to top** | a box easing shut: the page's bottom follows the content's bottom frame by frame, so no blank room opens below (a sudden shrink glides up instead); when everything fits on screen again it glides back to the top and stops scrolling until it needs to | `App.jsx` |
| **the button at work** | a save that takes a moment (encoding images, building a PDF): its words stay, dimmed a little, the button glides wider as a spinner swoops in after them (from 20% size, blurred); done, it swoops away and the button glides back (financial-dashboard's `workButton`) — never "saving…" | `WorkSpin` |
| **the boot** | opening the site: a 22px ring turning in the middle of the screen (financial-dashboard's boot spinner, also in instagram-follower-checker) until the app has drawn and its fonts are in, then it fades out as the app fades in (never kept past 3s) | `index.html`, `main.jsx` |
| **the clear** | the last PDF pages / images leaving (or the PDF editor closing its PDF, or the metadata editor its photo): they pop out in place while the box's content holds its height, then the box goes back to empty | `PdfTools.jsx`, `ImageConverter.jsx`, `PdfEditor.jsx` |

The image converter holds two tools under its own small switcher (like the QR
tab's make / scan, the tab push): **converter** and **metadata editor**. The
metadata editor changes a photo's details (EXIF) in the file itself
(`src/exif.js`, JPG / PNG / WEBP): the picture's bytes are copied untouched,
and every tag is kept as its raw bytes, so whatever isn't changed goes back
exactly as it was (Apple's maker notes, tags it doesn't know, the preview).
Nothing of ours is ever stamped in (no Software tag, no new dates): a photo
from an iPhone still says that iPhone took it. Fields shown: the usual ones
always (ready to fill in), the rest only when the photo has them; emptied
means removed; XMP / IPTC can be dropped whole. The converter carries the
original's details into its JPG / PNG / WEBP copies ("keep details", on by
default; redrawn, a copy had none and looked saved from the web), the turn
reset to upright, the size the new one, the old preview left out. Under the
switcher the converter's box leaves 466px (`--box-room` on `.image-panes`).
The metadata editor uses the converter's box, grid and cards (several
photos; picture, label row, ‹ › ×), popping in and out and clearing the same
way. One photo is selected at a time (tap its card): the details below are
its own, kept per photo while you switch: the whole details box (border and
all, each with its own scroller) is one item in a `MotionList`, so it swaps
the way the cards do (the old box pops out in place as the new pops in; a
fade alone snapped and flashed). The last photo gone, the details do the clear:
the box pops out in place while its space holds (its height remembered from
the last frame it was there: by then the list measures nothing), then the
panel eases shut, and only then is the space let go (shut at once it cut the
box off, 309px to 20 in a frame; let go as it started, it jumped first). Their ids carry the
photo's id (both are on screen mid-swap). Save
writes every photo with its own changes (each as itself, never a zip);
one that can't be saved is selected and named. Its add / save buttons sit under the details,
as in the converter; the details are one fixed-size box that scrolls inside
(`.meta-fields-inner`), so opening it slides the buttons a box's height (a
page of rows threw them ~1000px in 450ms). Its thumbnails wait for `whenStill()`. A row's
remove button shows only while its box has something in it: it slides open as
you type and shut when the box empties (the word slide, `SlideText`, with its
own 6px gap so an empty box reaches the row's end); reset puts values back.

PDF tools and the image converter are the same layout (and the PDF editor
shares their box, its pages popping in and out the same way): one box size (the
screen minus `--box-room`, ~410px) that scrolls inside so the page stays still,
the same cards (picture, label row, small buttons; tap to select, several at
once), the same buttons, and the same box row. Keep them matching. Each has
its description above the box (always the same words) and a stats line right
under it (the middle of the box row) that's always there, label first so only the numbers change, counting
up from 0 ("pages 0 · files 0 · selected 0"; sizes always in KB).

The PDF editor finds text at any angle and on rotated pages (only vertical
writing is left out) and writes edits back turned the same way. Its box zooms
(buttons ease on the shared curve; pinch / ctrl + scroll follow the fingers)
around the spot being zoomed, scrolling both ways inside the box; pages are
redrawn sharper once a zoom settles. While zooming, easing boxes inside don't
ease (`_heightMotion` on the scroller). New words use the PDF's own font when
it has every letter (pdf.js opened with `fontExtraProperties`; saved with
fontkit, mapped back to real letters for copy/search), else the closest
standard font squeezed to the original's width (`src/pdfFonts.js`).
Words that are pictures (an email's From/Subject/Date/To header printed by
Mail) are found as wide, short images with no text on them; tapping one reads
it with Tesseract (`src/ocr.js`, files served from `/ocr/`, fetched only on
first use, not precached) and the new words are drawn over a cover in the
picture's background colour. A picture is read as a block of lines
(`readBlock`): one holding several (a From value that ran onto a second
line) becomes one item per line, each covering its own band of the
picture, and the line under the tap is the one that opens. The picture is redrawn from the PDF just for the
read (letters ~100px tall, alone on a white margin) so tiny text reads too, and
its colours are taken from that sharp copy, not the blurry page on screen. A
picture's line Tesseract isn't sure of (< 90) is read again as close-ups
(48, 32 and 72px letters as drawn, 48px black on white) and the readings
vote letter by letter (`votedReading`: lined up against the one most agree
with); then a header label one letter off is put right (`headerLabel`:
"Ta:" → "To:"). On test headers of 8 / 9 / 10px text this took the letters
read right from 90 / 93 / 98% to 93 / 95 / 100% (the address exact at
10px). Drawing the picture smaller (60 or 40px) read worse.

Editing in the PDF editor:
- pdf.js's pieces of a line (each word placed alone, a ligature alone) in the
  same font, size and baseline, less than 0.6em apart, are one line to change
  (`linesOf`).
- Saving takes the old words out of the page itself (`src/pdfText.js`: the
  page's text commands followed with their fonts' widths; each run wholly on
  a changed line swapped for a blank move of the same length), so copy and
  search find only the new words and what's drawn behind stays. A standard
  font that leaves its widths out of the file (pdf-lib's, ReportLab's) is
  measured with pdf-lib's copies of them (WinAnsi only). A line that
  can't come out whole (a standard font in another encoding, text in a
  form, a run reaching past the line) gets the old patch instead.
- Tab / Shift + Tab move to the next / previous line, saving; Ctrl + Z /
  Ctrl + Shift + Z undo / redo; Ctrl + F (or the button) opens find and
  replace (the panel open; matches tinted on the pages; replace all is one
  undo; open, it reads the pictures of text too).
- A change appears and goes through a blank (`TextItem`): the patch fades in
  over the old words, then the new words fade in on it (reversed as it
  goes; each step the full 450ms, not halves) — never old and new words at once (a cross-fade, or the patch's
  colour easing alone, jumbled them on undo / replace all). Browser
  animations, not the engine (it clears a settled element's transform).
  The patch reaches 0.06em past its box; its colour is the most common in
  the whole box (the edge alone was a table cell's border).
- Find and replace never minds case (no "Aa": "google" marked only the one
  lowercase address on a Google receipt), nor accents, ligatures, curly
  quotes, dashes or odd / extra spaces; in words read off a picture or a
  scan, not Tesseract's mix-ups either (0 / O, 1 / l / I / |, rn / m, vv /
  w, dropped spaces). `src/findText.js`: each folded letter keeps where it
  came from, so replace all swaps exactly the matched stretch; its count is
  "· matches N" sliding into the stats line while it's open.
- Enter in the find box goes to the next line holding the words (Shift +
  Enter: the one before; a phone's return key says "next"), in reading
  order, round and round: the box glides to it on the curve, its middle
  to the box's middle (`findNext`, `glideBy`: rAF pieces added on top, each
  clock from its first frame; sideways only when it's out of view), and it
  alone is marked stronger (`.match.current`).
- "whole words" (beside the find box, switched on and off, outlined while
  on; `findIn`'s `whole`): only where the words stand whole — not "in"
  inside "invoice", nor "12" inside "2012".
- A replacement typed all in small letters takes the case of the words
  it replaces (`cased` in findText.js): "total" → "sum" makes "TOTAL" "SUM",
  "Total" "Sum", "Queen Street" "King Avenue"; typed with a capital
  anywhere ("iPhone"), it goes in as typed.
- A phrase of several words that runs from one line's end onto the next
  line's start (a name, an address the page wrapped) is found too — both
  lines are marked — and replaced across the two (`replaceAcross` in
  findText.js, `spans` / `putSpan`): the replacement shared out as the
  phrase was when it has as many words ("…41 Queen" / "Street, London" →
  "…41 King" / "Avenue, London"), else all of it on the first line. With
  the lines' own matches, replace all is still one undo step.
  The line a phrase runs onto is the nearest one below that lies under it
  sideways (not the next in reading order: in a table that's the cell
  beside it); only lines whose end could start the phrase are tried (every
  pair on every draw lagged a long PDF). Each line's own matches go in
  first, then the spans ("John Smith" → "John Smith Jr" went in twice the
  other way round), and "replace" goes on past both lines of a phrase.
  Two columns, "New" / "York…" wrapped in the left one and "New" ending a
  line of the right: only the left pair is found and replaced.
- Words that run on (`pushes` in PdfEditor.jsx): a sentence with a bold,
  italic or coloured word in it is several pieces to pdf.js (each font its
  own), so several lines to change. One of them changed, longer or
  shorter, the pieces after it on its line move along by the difference —
  longer, it was written over the next piece ("expected inside" over the
  start of the bold words after it, a replace all's work); shorter, a gap
  was left. A piece follows the one before when it starts where that one
  ends (under 0.6em on, the same baseline; not turned lines): a table's
  next cell doesn't. Worked out from the changes (`useMemo` on them),
  never kept in them: a pushed piece is drawn and saved as one moved
  (`pushStyle` adds to its `style.move`, `pushedEdit` stands in when it
  has no change of its own) and goes back when the change does; "changes
  N" counts only the person's own. A piece moved or resized by hand, or
  held by its right end / middle, pushes nothing. Such a piece is never
  taken for flush right or centred (`markAligned`: a sentence's last
  piece, ending at the margin, grew leftwards over the bold word before
  it). Covers lie under every line's words on screen (`z-index`), and in
  the save every patch is drawn before any words (two passes): a moved
  piece's old spot was drawn over the words of the piece before it.
  Room (`fits`, worked out with the pushes): a changed piece grown longer
  than the room it has — up to the next thing on its row that isn't part
  of its sentence (a table's next cell), or half an em short of the
  page's edge, less what follows it in its sentence — is fitted to it: its
  letters narrowed, to 75% at most (the look's `squeeze`, on screen and
  in the save), then set smaller, to 70% at most (through `pushStyle`, as
  a size of its own would be); longer still, it runs over as it did.
  "Extra large widget assembly" for "Widget" lay over the quantity and
  the price beside it; a longer line at the margin ran off the page. Not
  a piece moved or resized by hand, nor one held by its right end or its
  middle (an amount grown leftwards into the cell before it: left).
  In the save the push is worked out again from the widths it writes, in
  the PDF's own font (`pushFrom`, `written`): by the browser's, the space
  after a changed piece came out short.
- A word in another colour inside a line of one font (a blue link in a
  sentence) is a piece of its own, as a bold word is (`parted` in
  `linesOf`): pdf.js hands such a line over whole, and changed, it came
  out all one ink — the link black. It's parted where a run in another
  colour starts inside it (`picturesOf`'s `inks`, read before the lines
  now, each with its letter count `n`): between the two runs by counting
  letters, spaces apart — exact; only when the counts don't add up to the
  line's, at the letter nearest that spot as measured, moved to a word's
  edge within two letters. A piece is its words: as wide as its share of
  the line's letters, the spaces at its ends left out (with them "Visit"
  was spaced out to fill the room and met the link); `run` keeps the
  whole run's reach, for the save to take the old words out by. A run
  with no letters in it notes no ink: one this editor blanked on an
  earlier save still stood for its old colour and parted the new words
  at the old spots.
- A phrase that runs along a row over several pieces is found and
  replaced across them (`rowsOf`, `rowSpans` / `putRow` in PdfEditor.jsx;
  `alongHits`, `replaceAlong` in findText.js): a sentence's plain words
  and its bold ones ("due within" + "thirty days": nothing was found at
  all), a table's label and its value ("Total" + "11,345.49"). Every
  piece holding part of it is marked. The replacement is shared out as
  the phrase was when it has as many words, each piece keeping its count
  ("expected in" + "sixty days", the bold words still bold); else it all
  goes in the first piece and the others give up their part (the pieces
  after close up: words that run on). Between two pieces a space, or
  nothing where one starts as the other ends (under 0.1em). In replace
  all: each line's own matches, then phrases down two lines, then these.
- Tried on a PDF printed by Chromium (subset fonts, a link, justified
  text, a table; scratch `mk7.mjs`, `e9.mjs`: change, save, open again).
  What it showed, now put right: the link wasn't parted — its line
  starts in a run that begins a space earlier, so that run's ink wasn't
  seen (`parted` takes the run starting just before the line too), and a
  space counted as a letter (Chromium's fonts don't call it one: `said`,
  the run's own words, is gone by); a piece parted by counting sat a
  space to the left when its run starts with spaces (`lead`). Letter-
  spaced words of several words came as "L E T T E R S PA C E D H E A D
  I N G": read back from the page's runs, which keep the real spaces
  (`respaced`, `picturesOf`'s `runs`), when the letters agree. Changed
  words in a stand-in narrower than the original typeface (Times for
  DejaVu's bold) were spaced out to fill the old room — "s i x t y  d a
  y s": `fitWidth` spaces letters out only when the original is half as
  wide again (letter-spaced print); under that it stretches by an eighth
  at most, and the words after close up.
  Superscripts and subscripts (the "st" of "1st", the 2 of "H2O" and of
  "mc2") are pieces of their own with a raised or lowered baseline: they
  count as on the line they sit beside (`basesOf`: smaller, starting
  where the piece before ends, the baseline within 0.6em — and the words
  after them are on that line too), so they move along with it (pushes)
  and a phrase is found across them ("1st March", "H2O"; `rowsOf`). A
  piece that starts right where the one before ends keeps the space its
  own words began with when a replacement takes its first part ("CO2"
  met the "and" after it).
  A link's underline, and underlined words', is a rule drawn on the page
  (a thin filled bar from Chromium, a stroked line from LibreOffice and
  ReportLab), not part of the text: the link pushed on by longer words
  before it stood beside its own underline. `picturesOf` notes the
  page's thin level rules (`rules`: paths under 2pt thick, 3pt long and
  more, with their fill or stroke colour); one just under a line's words
  (0.01–0.3em below the baseline), about as long as they are and in
  their ink, is that line's (`item.rule`). Changed or moved along, the
  old rule is covered (a `PicCover` on screen, a bar in the paper's
  colour in the save's first pass) and the words are underlined as the
  add text panel's underline does it, as long as they are now.
  And LibreOffice (scratch `lo.html` → `soffice --convert-to pdf`) and
  ReportLab (`mkrl.py`) PDFs go through the same changes, saved and
  opened again (`g9.mjs all <file>`): the words after a LibreOffice link
  start a space into their run and had joined the link (`inkAt` takes
  the last run starting before a piece, not only one starting at it).
  A piece parted from a run covers its old words by the run's reach
  (`runBox`; by its own width a sliver of its last letter showed).
  A rule through the words' middle, as long as they are, is their
  strike-through (`item.struck`), handled as the underline is. A rule
  under or through only some of a line's words, and a highlight behind
  some of them (a filled box about a line tall: `tall`) — LibreOffice's
  underlined, struck or highlighted words inside a sentence of one font —
  are the line's `parts`: carried along when the line is moved or pushed
  whole (covered where they were, drawn again by as much as the line
  moved: rules over the words, a highlight over the covers and under
  the words — `.pdf-rule.behind` on screen, a pass of its own in the
  save, between the patches and the words); with the line's words
  changed there's no telling where they belong, and they stay. (A
  second LibreOffice document, scratch `lo2.html`, `e11.mjs`.)
  Reading order goes by a line's baseline as well as its top (`byRows`,
  `allText`, through `basesOf`): small capitals after a big one and
  superscripts start higher or lower than the words they stand among —
  "Small Caps Heading Here" read "S C H H MALL APS EADING ERE", "mc2"'s
  2 a row off, and Tab went through them in that order. Eight other test
  PDFs read as before.
  Left: two short columns beside each other read row by row (four lines
  a side are needed to tell columns); new words put into a small-caps
  heading go in at the big capital's size.
- A PDF this editor saved, opened and changed again (scratch `e12.mjs`:
  change, save, reopen, three times over). What went wrong the second
  time, now put right: (1) words stood far apart — the font the save
  writes in has no space of its own (words are placed apart), and read
  back, its "space" is its missing letter's width, 0.6em: a space's
  width is only believed between 0.15 and 0.45em (or in a fixed-width
  font), else 0.278 (`fontInfoOf`); (2) the bold words came out sans —
  the written font comes back from pdf.js as "sans-serif" whatever it
  is, and that went before its own name ("DejaVuSerif-5845"):
  `pickStandard` goes by the name first; (3) pdf.js's width for words
  this editor wrote comes ~8% short, so the piece after them no longer
  ran on and their underline no longer fitted: a line reaches as far as
  its last run of letters does (`picturesOf`'s `runs` keep `x1`, each
  run's end as its letters' widths add up; `itemsOf` widens a line up to
  30% to it), and a rule may end 12% past its words; (4) Chromium's
  italic, when the font has none, is the upright letters slanted by the
  page (a sheared text matrix): read as upright, it was written back
  upright — `slant` (linesOf) makes such words italic, shown `oblique`
  in the PDF's own font and saved with `ySkew` 12°.
  `window.__pdfEditorLines()` gives each line as read (words, font,
  place, ink, rules) for the checks, beside `__pdfEditorText()`.
- pdf-lib measures a standard font's words with the font's kerning pairs
  taken off (`widthOfTextAtSize`) but writes the letters unkerned: what
  the save wrote came out some 2% wider than it reckoned. So the space
  after a changed or pushed piece was a third short, a link met the words
  after it — and `pdftotext` read "www.example.comfor details." from the
  saved file, no space there at all. `drawnWidth` adds the letters up
  one by one for a standard font (as they're written); the gap after a
  changed piece is now the original's to the hundredth of a point.
  A saved PDF is read back with `pdftotext -layout` in the checks (on
  the build machine): words in order, spaces between pieces, on PDFs
  from pdf-lib, Chromium, LibreOffice and ReportLab.
- A justified line set word by word (Chromium's narrow columns: every
  space stretched past 0.6em, so each word came as a line of its own —
  one word to change at a time, and no column was told from the words):
  three words or more in a row on one baseline, one font and ink, the
  gaps between them all the same (within an eighth) and under 2em, are
  one line (`justified`, after `linesOf`); a column's gutter is another
  width than the spaces either side, and parts the lines there. Two words
  alone set wide apart are one line when they start and end where a
  line of three words or more does within three lines of them (the
  column's own edges: "new      information" between two full lines) —
  not a table's "Widget" and its "2".
  Columns are parted from what's under them at a smaller blank stretch
  too (over 0.6 of a line, not only 1.5) when what stands under it isn't
  the columns going on — a line on one side only, or a short one
  (`inColumns`' `goesOn`): under three columns of a newsletter came
  "Contents", chapter lines and a table, all read as the left column's.
  Scratch `mk8.mjs` → chrome2.pdf (three justified columns, dot leaders,
  a table with wrapped cells, an emoji, a Hebrew line), `e13.mjs`. The
  eleven other test PDFs read as before.
  pdf.js's width for words written in the PDF's own font is ~8% short of
  what's drawn, but the file itself is right: `pdftotext -bbox` gives
  the drawn width.
- A justified line stays justified once changed (`item.just`): written
  with ordinary spaces it ended short of the column's edge, ragged among
  flush neighbours. The room its new words leave is spread over its
  spaces — `word-spacing` on screen (`lookOf`'s `word`), `Tw` for a
  standard font and the words placed further apart for the PDF's own in
  the save — when they take 60% of its width or more, and no more than
  all of it; not while it's typed in, nor moved or restyled. A line is
  justified when `justified` joined it from words set apart (its
  stand-in is then fitted to its words, not to the line with its
  stretched spaces), or when the page gave it whole and it starts and
  ends where another line of its font does within three lines (both of
  three words or more, their words not the same: `itemsOf`). The pushes
  reckon with it (a justified line's width doesn't change).
- The stand-in typeface: new words needing a letter the PDF's font
  hasn't (a subset) are written in the closest of the app's own fonts
  (textFonts.js) in place of the standard one, when that one is well off
  and this one much nearer — by the lowercase letters' widths
  (`closestFace` in pdfFonts.js, against `src/fontWidths.js`: a–z,
  regular and bold, made by `node scripts/font-widths.mjs` — run it after
  changing the fonts): the standard font 35 thousandths a letter off and
  more (root-mean-square), the pick under 0.6 of that. DejaVu Serif's
  words came out in Times, a fifth narrower and smaller to the eye than
  the lines around them: now Merriweather (its bold Gelasio's, DejaVu
  Sans Inter). Fonts with a standard font's widths stay with it
  (Liberation Serif Times, Helvetica's look-alikes Helvetica); never
  Poppins or Montserrat (near in width, far in look). The pick is the
  font's `style.face` (as a face picked in the add text panel), kept
  through bold / italic; its file is loaded before the PDF is shown, and
  one that can't be had (offline, never fetched) gives way to the
  standard font. Written justified in one of these faces, the words are
  placed apart (`Tw` only widens a one-byte font's space).
  A family's bold and italic take its regular's stand-in (or none, when
  the regular keeps the standard font) — the fonts' names with their
  subset tag and "Bold" / "Italic" off (`familyOf`, as a PDF opens):
  each picked alone, DejaVu Serif got Merriweather and its bold Gelasio,
  two designs in one sentence. Offline, or with /fonts/ out of reach,
  the PDF opens as fast (0.27s for the test page either way) with the
  standard fonts (scratch `e14.mjs`).
  Words known to be letter-spaced (`tracked`: read back by `respaced`)
  are spaced out to their old width whatever the stand-in's
  (`fitWidth`'s `tracked`).
- Room, for a line held by its right end (an amount in its column): it
  grows leftwards, and is fitted — narrowed, then set smaller, as a
  left-held one — to the room it has that way: up to the piece before it
  on its row (as long as that one is now, if it was changed too), or the
  page's left edge. "625.00" and "1,250.00" both made longer ran into
  each other. Set smaller, a right-held line keeps its right end and a
  centred one its middle (`styled`). On screen the narrowing is the
  whole box's (`scaleX` on the line, about the end it's held by), not
  only its words': a right-held amount's patch lay over the end of the
  amount beside it.
  A number ending within 8pt of where a column of right-held lines ends
  (a boxed total, set in from the amounts over it) is held by its right
  end too (`markAligned`): grown rightwards, "1,345.49" went through its
  box's side. (A ReportLab canvas-drawn form, scratch `mkrl2.py`,
  `e15.mjs`.)
- Words in a form (a stamp, a letterhead, a page wrapped whole in one:
  commands of their own, drawn with `Do`) come out of the file too
  (`removeText` in pdfText.js follows `Do` into a form's commands, with
  the form's matrix and fonts, three deep at most): out of a copy of the
  form made for that one use and drawn in its place — the form itself may
  be drawn elsewhere. Left in, the old words stayed under their patch,
  and copy and search still found "PAID IN FULL" beside "PART PAID".
  Checked (scratch `mkrl3.py`, `e16.mjs`, read back with `pdftotext`): a
  stamp drawn twice with one of the two changed (the other keeps its
  words), a form inside a form, a page wrapped whole in a form.
- A replacement typed in small letters takes a capital only where a word
  starts with its letter (`cased`): "Second line" → "2nd line" came out
  "2Nd line".
- Room, to the right: words may reach the page's own right margin — as
  far as its longest line does, or as far in from the right as its lines
  start from the left, whichever is further (plus half an em) — and for
  that a changed piece's letters are narrowed (to 75%); only to keep it
  off the next thing on its row, or on the paper at all (half an em from
  its edge), is it set smaller as well (`roomFor`'s `soft` / `hard`). A
  sentence made longer ran on through the margin to the paper's edge;
  held to the margin by size too, a short label near it came out tiny.
- "· matches N" is how many times the words are there (`found`): a line
  holding them twice is two, a phrase wrapped over two lines or running
  over several pieces one. It counted the lines marked: 61 names over
  three pages (14 of them wrapped) were "matches 75". Checked on a
  three-page ReportLab report with a header, "Page N of 3" and footnotes
  (scratch `mkrl4.py`, `e17.mjs`): replace all changes the header on
  every page and the body in one undo step, the page numbers stay, and
  `pdftotext` reads the saved file right.
- Letters the stand-in can't write at all (another script): when a
  changed line needs a letter the PDF's font hasn't and the stand-in
  would lose others ("?"), each letter the PDF's own font has is written
  in it and only the rest in the stand-in (`mixed`, in the save; runs
  carry their own `font`). A Hebrew line whose "2024" was made "2025"
  (the subset had no 5) was saved as "2025 ????? ????"; now its words
  stay. Letters neither has are still "?", with the toast. "Office" →
  "Official" in the PDF's own font: written and read back right
  (scratch `e18.mjs`). "replace" changes every match on the line it's
  on (the line is what's marked), not one of two.
- Letters a changed line can't be saved with (`lossy`: not in the PDF's
  own font, and outside what the stand-ins write — `WRITABLE`, Western
  European): the line is underlined in amber as it's changed, its title
  names them, and it's said once ("this PDF's fonts can't write ח ב ר י:
  saved as "?""). On screen the browser draws them in a font of the
  device's, so nothing showed until the save's toast.
- Room, for a line held by its middle (a title): it grows both ways and
  is fitted to twice the room its nearer side has — up to the piece
  beside it there, or the margin (narrowed) and the paper's edge (set
  smaller too). "PURCHASE ORDER" made a long title ran off both sides of
  the paper.
- A header's or footer's right-hand words ("Confidential" opposite the
  report's name) are held by their right end (`markAligned`'s last pass):
  the last piece on its row, two ems and more from the one before it,
  right of the page's middle, ending as far from the right edge as the
  row's first piece starts from the left. Nothing else on the page ends
  just there, so it was held by its start and, made longer, ran off the
  paper. (Scratch `e19.mjs <file> <find> <replace>…` → e19-out.pdf.)
- A table's upright rules are walls (`picturesOf`'s `walls`: paths under
  2pt across, 3pt tall and more; kept on the page as `p.walls`). pdf.js
  hands the words of two narrow cells side by side over as one piece
  ("A-100 Widget"): a line a wall goes through is parted there (`cells`
  in `linesOf`: at the space before the run of text that starts past the
  wall, by the page's `runs`; the second piece's id ends in "c"), and
  pieces aren't joined over one. Changed as one line, its patch covered
  the rule between the cells. And a wall bounds the room (`wallBy` in
  the pushes): a cell's longer words stop at its border though the cell
  beside it is empty, a right-held price is fitted inside its cell, a
  centred one both ways. Narrowed and set smaller as far as it goes, a
  cell far too narrow for its words is still run over. (A LibreOffice
  table, scratch `lo3.html`; a superscript after changed words moves
  along and stays raised.)
- A phrase replaced along a row with all of it going into the first
  piece (`replaceAlong`, not as many words as the phrase had): the full
  stop or comma the last piece is left starting with goes after the new
  words — that piece is a space on from them on the page, and "1st
  March." → "2nd April" read "2nd April ." (the `st` a piece of its own).
- Tables from Chromium (borders as thin filled bars) and ReportLab's
  `GRID` (stroked lines) are walled as LibreOffice's are (scratch
  `mk9.mjs` → chrome3.pdf, `mkrl5.py` → rl5.pdf): cells part, longer
  words stay inside their cell, a phrase over two cells ("A-100 Widget",
  "Fragile 14") is found and replaced along the row. A six-page grid of
  2,880 cells (`mkrl6.py`) opens in 0.85s, a replace all over it 0.9s.
- Two lines (`wrap` in a line's fit, `wrapped` in the pushes): a changed
  line still over its room once narrowed to 75% — a cell too narrow for
  its new words — goes on two lines sooner than be set smaller, when
  there's nothing under it for a line's depth (no line of the page's, no
  level rule: the page keeps its `rules`), it's the last piece of its
  sentence, and both lines then fit (split where the longer of the two is
  shortest, narrowed to 75% at most). The second line starts under the
  first (flush right under a right-held one), 1.2 × its size down: on
  screen a span inside the words' run (`.pdf-wrap`, so it fades and is
  narrowed with them), in the save a line of its own written a new
  line's way, covering nothing. Else as before: smaller, to 70%, and run
  over past that (a cell too narrow for two lines; a line with one right
  under it). Not centred lines, nor ones with a drawn underline.
  A piece that runs on in a sentence (a paragraph's last words after a
  link) wraps to where its sentence starts on the row (`lead`,
  `sentenceStart`): the second line starts at the paragraph's own edge
  and has that much more room, not under the piece. Found by find, the
  second line is tinted with the first (`.match .pdf-wrap`). A tap on the
  second line opens the line; made shorter it's one line again; undo and
  redo take both lines; saved and opened again, they're two lines read
  in order (scratch `e20.mjs`).
- A paragraph's line made longer than its column is run on (`reflow`,
  as a change goes in: typed, replace, replace all): its last words go to
  the start of the line under it, that one's to the next, down to the
  paragraph's last line (which grows, or goes on two lines). Narrowed to
  the margin, a line in the middle of a paragraph had nowhere to go.
  Each line it touches is a change like any other, in the same undo step
  ("changes N" counts them); justified lines stay justified. Only a plain
  paragraph: a full line (90% of the wider of it and the one under it)
  alone on its row, no look of its own, no drawn rule; the line under it
  in its font and size, a line's depth down (0.9–1.7 × the size),
  starting where it does (or a first line's indent back), and wrapped by
  the page — its first word wouldn't have fitted on the line above
  (`broken`); not a line starting with a capital after one ended by a
  full stop, colon or figure (a list's entries, stacked lines: scratch
  `mkrl7.py`). It only runs words on: a line made shorter doesn't pull
  words up, and a line with a bold word or a link in it (several pieces)
  isn't run on. (LibreOffice's justified paragraph, ReportLab's
  three-page report: read back right with `pdftotext`; a 3,600-line
  replace all takes as long as before.)
  Columns: the line beside it in the next column, a gutter away, doesn't
  stop it (`alone`: only something within 0.75em of its ends — it took
  anything within two ems, and a newsletter's columns never ran on); a
  justified line counts as wrapped by its nature (its spaces are
  stretched: by its natural width the next word "would have fitted"). A
  word the page broke at the line's end ("infor-") goes down whole
  again: joined to its other half, the hyphen gone. A column's last line
  has nowhere to run on to (the next column's top isn't followed): it's
  narrowed and set smaller, as before. Typing checked (r7), as is.
  And the other way (in `reflow` too): a line made shorter takes words
  up from the line under it while they fit, that line from the next, to
  the paragraph's end — a short line was left in the middle of the
  paragraph, a justified one no longer reaching its margin. Same
  paragraph tests; only downwards from the changed line. A last line
  with all its words gone up is an empty change: covered, nothing
  written (scratch `e21.mjs` on rl7.pdf; its list stays as it is).
  Rows of several pieces too (`reflow`'s `rows`: the pieces that run on
  from one another on one baseline — a sentence's plain words, its bold
  ones, a link): a row too long sends its last piece's last words (all
  of them, when other pieces stay before it) on to the first piece of
  the row under it, when that's in its font; a row made shorter takes
  that piece's first words up. A paragraph with a bold word or a link in
  it wasn't re-broken at all. A piece of another font (an italic phrase
  at the row's end) can't go down by a change of words: then the old
  fitting does what's left. And the room reckons with it (`roomFor`'s
  `tail`: a piece after the changed one whose words went on to the next
  row takes no room — the changed piece was still narrowed and set
  smaller for a piece that had gone). A re-breaking paragraph fades out
  and in as one, like a single line (looked at frame by frame: fine).
- A font this editor wrote on an earlier save (pdf-lib's name, ending
  in digits) is measured by its own letters where pdf.js comes short
  (`itemsOf`): the line's last word, from where its run starts in the
  file, as the browser measures it in the font pdf.js loaded. A link of
  115pt read as 98pt, so "for details." after it no longer ran on from
  it, and stayed behind when the link moved: a gap of 40pt on the second
  save (`e12.mjs chrome.pdf`, read with `pdftotext`). Not the whole
  line's words: the written font has no space to measure.
- Saved files are checked word by word (scratch `gaps.py <saved>
  <original>`: `pdftotext -bbox`'s words row by row, flagging two that
  overlap or stand 0.75–3 heights apart where the original's didn't):
  the editor's own text hides a gap or an overlap. Run over every test
  PDF after "the" → "the very" and "and" → "&" everywhere. What it and
  the pictures showed, now put right:
  an address's lines (one under the other, about as long) passed for a
  paragraph — the widest is its own "column" — and "Acme Trading Ltd"
  made longer ran on into the street's line: a row not justified must
  have five words or more to start a re-break. A justified line is never
  taken for flush right (`markAligned`): in a newsletter's last column,
  whose right edge more lines share than its left, they grew leftwards
  into the gutter and weren't run on. And a column's last line runs on
  to the top of the next column (`under`: a full line not ended by a
  full stop with nothing under it; the nearest row to its right that
  starts level with its own column's top, about as wide, in its font):
  three columns re-break as one story. The story's very last line, with
  no room under it, is narrowed and runs over as before.
  The next column is only run on into where its first word starts with
  a small letter (a sentence going on): two blocks of prose side by
  side, level at the top — "Our offer…" beside "Their offer…" (scratch
  `mkrl8.py`) — were joined into one story. A column that ends where a
  sentence does is left as it was (narrowed, or on two lines).
- Words typed at a paragraph line's end and all run on to the next line
  leave the line typed in reading as it did: `finish` judged "a real
  change?" by that line alone and dropped the change — Enter, and the
  words were gone. It's judged over every line now (scratch `e23.mjs`:
  typed longer / shorter in a paragraph, Tab to the line the words went
  to, one undo; a line emptied by hand is just gone — the lines under
  it don't come up).
- A word replaced by nothing leaves one space where it stood, not two,
  and none at the line's start (`replaceIn`): "runs down  page",
  " first column" — in a justified line the double space showed.
- The wrap is as many lines as there's room for (`wrap` is a list; six
  at most, down to the first line of the page's or rule in the way):
  filled line by line, the letters narrowed only as far as it takes to
  get every word in (100 / 92 / 84 / 75%), each no wider than the page's
  own margin allows (`roomFor`'s soft room: by the hard one a
  paragraph's last line made three lines came out wider than the
  paragraph). A long sentence typed on to a paragraph's last line was
  set tiny on one line and ran off the paper. With no room under it (a
  table right below) it still is. In the save each further line is a
  line of its own (`~w0`, `~w1`…).
- A changed line still past its room once narrowed and set smaller, with
  nowhere to go on to (no room under it for more lines: a table right
  below) runs over what's beside it or off the paper. It can't be
  fitted: it's said ("that's more than fits on its line: it runs over",
  once as it happens) and the line is underlined in amber, its title
  saying so (`over` in the line's fit; scratch `e25.mjs`). Not said for
  a line that fits or wraps.
- Wrapped lines are a line's depth apart as their paragraph has it (the
  line over the first, when there's one within 0.9–1.7 × the size; `step`
  in the fit), else 1.2 × the size: at 1.2 a 14pt paragraph's wrapped
  lines stood 13.2pt apart.
- A Word-like document (python-docx → LibreOffice: scratch `mkdocx.py`
  → word.pdf: paragraphs with a first-line indent, justified and ragged,
  a bold run, bullets, tab stops, a header and footer), stressed. What it
  showed, now put right:
  a line of six words or more is never taken for flush right
  (`markAligned`): a justified paragraph's first line, set in, shares
  its right end with the lines under it and its start with none — it
  grew leftwards, out past the margin, and wasn't run on;
  the column a paragraph re-breaks to runs from where its lines start
  (the row under the changed one: a first line may be set in) to as far
  as the widest row of its own block reaches (`edgeOf`: rows one under
  another a line's depth apart, starting at that margin) — by the wider
  of two ragged lines alone, a ragged paragraph was re-broken too narrow
  or not at all; a row's room is from its own start to that edge;
  a paragraph's last line (not reaching 85% of the way across: `full`)
  neither sends its words on nor takes any up, and a row that was only
  given words doesn't take more up from the next — a bullet's entry
  took the next entry's words, since nothing but its being short tells a
  list's entries apart when they end without a full stop.
  Left: a row whose last piece has given all its words and is still too
  long (plain words before a bold run: they can't go down into the bold
  piece under it) is narrowed, as before.
  (The scripts' find button is `button[aria-label^="Find"]`: `*="ind"`
  hit a line reading "findings".)
- A second Word-like document (markdown → pandoc → docx → LibreOffice:
  scratch `word2.md`: a footnote, a block quote, a numbered list, a
  table, code, a definition), stressed. What it showed, now put right:
  a row doesn't run on into a table's cell (`under`: something else
  stands on that row's line, further along and under this row — a
  list's last entry ran on into the heading row of the table under it,
  "with them" over "Workstream"); "a line starting with a capital after
  one ended by a full stop is another entry" holds only when every line
  of the block ends so (`blockOf`: a list of sentences) — in a
  paragraph a line now and then ends where a sentence does, and "…for
  another year." / "The detail of…" wasn't re-broken; the row under may
  be set in or out by three ems either way (a numbered entry's second
  line starts further in than its first: it couldn't take the words).
  A header's right-hand words at a right tab stop outside the margin
  ("Draft 3") are held by their right end (`markAligned`: the row's last
  piece ending where the page's words reach furthest right, or past it);
  the wrap never makes a sliver (under ten ems wide: "Draft 3 / of the /
  final / version" down the margin). A list's bullet from a symbol font
  (a private-use character) isn't a line to change (`itemsOf`).
  A footnote's mark (smaller, raised, starting where a row ends) is the
  end of that row in `reflow`: of another size, it can't go down with
  the word before it, so a row ending in one keeps its words (narrowed)
  — as a row of its own it was left behind after another word ("…the
  very¹" for "…another year.¹").
- More typefaces are known for serifs by name (`pickStandard`'s `SERIF`:
  Caladea — what LibreOffice writes for Word's Cambria —, Gelasio,
  Libertine, Bookman, Goudy, Crimson, Computer Modern's cmr…): a
  document from Word had its changed lines, when they needed a letter
  the subset hasn't ("&"), written in Helvetica among serif text.
  A stand-in's words, stretched a little to the original's width, are
  drawn wider than they're laid out: their box is given that much more
  room on the side they stretch to (`alignRuns`: a margin on the run),
  or its patch and outline ended a few points short of the words. And a
  line fitted to its room moves what follows it by that room less its
  width on the page (`held`), not less the browser's width for its old
  words, which can be a little more: a footnote's mark was drawn back
  over the last letters. (Scratch `e27.mjs <file> <find> <replace>…`:
  each changed line's box against its words.)
- What's on screen ends where the saved file's does (scratch `e28.mjs
  <file> <page width in pt> <find> <replace>…` then `python3 e28.py`:
  each changed line's right end on screen against `pdftotext -bbox` of
  the save, within 2pt). In the PDF's own font the browser's space isn't
  the PDF's (the save writes the PDF's own, `info.spaceWidth`; the
  browser draws the loaded font's, or a fall-back's when the font has
  none): a full line came out 5pt longer on screen than saved in a
  LibreOffice document, up to 12pt shorter in a Chromium one — and the
  room, the pushes and the re-breaking were reckoned by the screen's. The
  difference is the look's word spacing (`lookOf`'s `base`, with the
  justified spread on top; `widthOf` and `reflow`'s `natural` count it).
  word2 / word / lo / chrome2: every changed line within 2pt; chrome:
  under 3pt (was 12).
- A slanted line's size is its height across the baseline (`linesOf`:
  the matrix's determinant over the baseline's length), not the length
  of its letters' uprights: a page that slants its letters itself
  (Chromium's italic when the font has none) made that 3% more, and
  changed, such words were written 3% larger and wider than the ones
  beside them — what followed stood 2.9pt further on in the saved file
  than on screen. Found by a change that keeps the width ("and
  conditions" → "dna conditions": the saved words must stand where the
  original's did; they do now, to the hundredth of a point).
  Screen against save, the rest: pdf-lib's and ReportLab's invoices, a
  LibreOffice table, the Word-like documents with words taken out: all
  within 2pt (a trailing space left by a word taken from a line's end
  counts on screen and not in `pdftotext`; one ReportLab line is off by
  the build machine's stand-in for Helvetica, 2% narrower than it).
- The same-width check (scratch `kw.py <original> <saved> <from> <to>`
  after `e19.mjs <file> <from> <to>`: two letters of a word swapped —
  "invoice" → "invioce" — so nothing should move; every word of the
  saved file against the original's by `pdftotext -bbox`, 0.3pt):
  plain, bold, italic and link pieces, a justified line, a right-held
  amount, a table cell, standard fonts and the PDF's own, from
  LibreOffice, Chromium and ReportLab: nothing moves. What did, now put
  right: a font that doesn't say how wide its space is takes the space
  of the first of its lines met (the line's width less its words',
  shared among its gaps: `info.spaceGuess`, in `lookOf`, used by the
  save too) — by the usual 0.278em a heading's second word was written
  1.1pt further on; and a line with a tab's width between two of its
  runs (a list's "1." and its words, one piece to pdf.js) is parted
  there as at a table's rule (`cells`: a gap over 1.2em between runs) —
  written back with one space, the words stood 14.5pt to the left.
- The same-width check, the rest (Word-like documents, a justified
  column's line, a contents line with dot leaders, a centred title,
  pdf-lib's fonts, files this editor saved once and twice): what moved,
  now put right:
  a justified paragraph's first line, set in, is told as justified
  (`itemsOf`: a row of its own ending where a row under it does, that
  row starting up to 3.5em further left; rows of several pieces count)
  — written back with ordinary spaces, each word stood 3pt further left
  than the one before;
  a font this editor wrote has no space of its own: it's as wide as
  from one word's end (as the browser measures the word) to where the
  next starts in the file (`info.spaceGuess`, in `itemsOf`) — by the
  usual 0.278em each word after a change stood half a point further left;
  letters set wider or narrower by the page (`Tz`: this editor's own
  stand-ins, stretched to the original's width) keep that when written
  again in their font (`item.hscale`, from the run the line starts in;
  the look's and the save's squeeze) — a bold phrase changed on a second
  save came out a tenth narrower;
  and `picturesOf` puts the text state (`Tz`, `Tc`, `Tw`) back with the
  rest at a restore: a piece's stretch, set inside a saved state, was
  still on for every run after it — an italic phrase further along the
  line was written an eighth wider.
  Left: a justified whole line's words drift up to 0.4pt (the line's
  width as pdf.js gives it).
  A justified line the page gave whole isn't stretched in its stand-in
  to fill the line (`fitWidth`'s stretch, in `lookOf` and the save): it
  is wider than its letters by its stretched spaces, and those are
  spread again — in ReportLab's Times, the stand-in itself, the letters
  came out 1–2% wide and every word half a point off (rl4.pdf: 1,560
  words, none moves now). A piece that starts with a comma right after a
  bold word reads as two words to `pdftotext` once it's written apart
  ("EUR" "," for "EUR,"): the checker's, the places are the same.
- Three saves of a Word-like document (scratch `e12g.mjs <file> <f1>
  <r1> <f2> <r2> <f3> <r3>` → twice-1/2/3.pdf, a replace all and a save
  each; `rowsof.py <n> <files>`: each row's reach by `pdftotext -bbox`):
  "the" → "the very", then "very" taken out again. What it showed, now
  put right: a line's room ends where its paragraph does (`columnOf` in
  the pushes, `roomFor`'s soft room: the rows it stands among, one under
  the other a line's depth apart — three or more, two of them prose
  reaching 85% of the way across; a row may start with a bold run), not
  only at the page's margin — a paragraph's last line made longer, and
  a line with a bold run that couldn't send its words down, ran out
  36pt past the paragraph to where the header's right-hand words end.
  And such a line, once saved, passed for the column's width, so the
  paragraph was never re-broken again (every line "would have fitted"
  one more word): one row far longer than the next longest (1.5em)
  isn't the column's edge (`edgeOf`, `columnOf`), rows are compared by
  where they end (a first line set in counts), and a row starting with
  a bold run is still of its paragraph's block (`blockOf`).
  `__pdfEditorLines()` gives `just` and `hscale` too.
  Left (BD): the words before a bold run that wraps can't go down in
  front of it — the row is narrowed (inside its paragraph now).
- Three saves, the rest (word2.pdf: "the" → "the very", " very" taken
  out, "quarter" → "three months"; lo3.pdf's cells made long and short
  again). Put right: a row doesn't run on into, or take words up from,
  the next paragraph (`under`: the row under it is further down than
  the lines of either are from one another, by an eighth and more) — a
  block quote's last line, full width once an earlier save had made it
  long, took "Finish the" out of the numbered list a paragraph's space
  below it, and on the next save ran on into it.
  A line this editor narrowed and set smaller to fit long words on an
  earlier save goes back once it's short again (`unfit`): told as it's
  read (`itemsOf`'s caller: its run's `Tz` 75–99% in a font this editor
  writes — a standard one, or one named …-1234 — and the size most of
  its row has, when it's 66–99% of that); changed, with no look of its
  own and no piece running on from or to it, its new words go in at the
  row's size and full width when they fit the room it takes on the page
  (else at its own size and full width, when that fits; else as it is):
  through the fit (`{ squeeze: 1, size, unfit }` in the pushes, so
  `pushStyle` sizes it; `lookOf` and the save leave the old narrowing
  off). A narrow cell's "Fragile and very heavy goods" (7.5pt at 75%
  beside 11pt neighbours), saved, opened and made "Fragile" again,
  stayed tiny: now 11pt where the original stood, to the hundredth
  (scratch fit1.pdf / fit3.pdf). A same-width swap on the fitted line
  moves nothing. Not grown part-way: a little shorter, it stays fitted.
- Centred, by other lines' middles (`markAligned`): one line somewhere
  on the page with the same middle is chance — two, or one within four
  lines over or under it (a title and its subtitle), or the page's own
  middle. And a piece after a raised mark (a footnote's words after its
  number) is held by its start. A footnote whose middle met a table
  cell's was "centred": made a long sentence, it grew both ways, off the
  paper's left edge, set tiny (lo3.pdf; the three saves: long, shorter,
  short — left-held now, narrowed to the margin, and back at full width
  as it shortens: `unfit` also for a left-held piece that runs on from
  another, when nothing runs on from it).
- Three saves of the three-column newsletter (chrome2.pdf: "the" →
  "the very", " very" taken out, "column" → "section"). On the second
  save nothing was re-broken: the columns kept the first save's lines,
  their spaces stretched wide. Three causes, each put right:
  a font this editor wrote has no space, and the browser draws its
  missing letter there, a whole em wide in DejaVu's: the correction
  (`lookOf`'s `base`) was dropped as too far off to believe (over
  0.2em), so every line measured a fifth too wide and no word "fitted"
  on the line above — for a font with a guessed space it's taken
  however far off (1.2em); that guess is the narrow end of the gaps of
  all its lines (`info.spaceGaps`, the tenth of a hundred), not the
  first line's — a justified line's gaps are stretched;
  `reflow`'s `natural` keeps a line known as justified (its `just` with
  no width to spread to), so a whole justified line's stand-in isn't
  stretched to fill it;
  and a filled box in white (`picturesOf`'s `tall` rules) is a cover —
  this editor's own patch from the earlier save — not a highlight: read
  as one behind some of a line's words (`parts`), the line was "fixed"
  and the paragraph stopped re-breaking there, leaving a blank row.
  Now the first two columns come back justified, as they were set.
  Left: the lines a wrap added at a story's end (`~w`) are lines of
  their own once saved; a short line can stay in the middle of the
  third column. Lines the first save didn't touch are still in the
  PDF's own font, the changed ones in the written one: words don't
  pass between the two (`under` wants one font).
  A raised or lowered mark itself ("st" of "1st") is never taken for
  centred (`markAligned`). Every line marked right or centred in the
  test PDFs was looked through: no other wrong one.
  A wrapped cell saved and opened again (lo3's "Bolt" made a long
  description, two lines): the phrase is found across both lines, and
  made short it's one line again at full size.
  The preview server for the checks is started per command now
  (scratch `t/srv.sh '<commands>'`: it ends with them).
- A saved file's paragraph, changed again (word.pdf's, "the" → "the
  very" saved, then "very" taken out): it breaks as the original did
  again. In `reflow`: the PDF's own font and this editor's copy of it
  are one typeface (`kin`: the names less the subset tag and the
  copy's -digits) — the lines an earlier save changed are in the copy,
  the rest in the PDF's own, and words went neither up nor down past a
  line in the other; a row set wider than its words are (4% and more)
  is wrapped by the page (`broken`) — a first line this editor wrote
  justified isn't told as justified when no line near it ends where it
  does, and by its words alone the row under it "would have fitted";
  a line in a written font left short on an earlier save, its sentence
  going on in the row under it (no full stop, a small letter next), is
  not a paragraph's last line (`full`'s `leftShort`).
  Left: such a paragraph's lines are written ragged the second time (a
  justified line is only known by a neighbour ending where it does).
  Screen against save on files saved once (chrome.pdf's, word.pdf's):
  every changed line within 2pt but one (2.5pt).
- A line justified by its own spacing is told as it's read (after
  `itemsOf`, before `markAligned`), with no neighbour ending where it
  does to say so: its spaces widened by the page (`Tw` on the run it
  is: `picturesOf`'s runs keep `tw` — ReportLab's justified paragraphs,
  this editor's own lines in a standard font), or, in a font this
  editor wrote (its words placed one by one), four words or more a gap
  apart that's the same all along (within 5%) and wider than the
  font's space by an eighth and more. A first line this editor wrote
  justified came out ragged when changed on the next save: it stays
  flush now (word.pdf, three saves: 521.2 each time). A same-width swap
  in ReportLab's and LibreOffice's justified lines still moves nothing.
  Left: LibreOffice's justified rows of several pieces (plain words and
  a bold run) aren't known as justified at all.
- A web page printed with a box floated beside its first paragraph,
  hyphenated justified text, small capitals, a nested list and a table
  with merged cells (scratch `mk10.mjs` → chrome4.pdf), "the" → "the
  very" everywhere. What it showed, now put right:
  the lines beside the box were written over it — only what stands on
  a line's own baseline was in its way: what stands beside it on a line
  of its own, under three quarters of a line off, bounds its room too
  (`roomFor`'s `beside`, `reflow`'s `roomOf`: a floated box, the next
  column when its lines aren't level); a justified line is a full one
  however far it reaches (`full`), and its room is to its own end —
  so the paragraph re-breaks round the box, short lines beside it and
  long ones under it, the words the page hyphenated joined again;
  a list's next entry is told by its mark too ("b. …", "2) …", a
  bullet: `under`) — entry a. ran on into b.'s line;
  one row far longer than the next longest isn't the column's edge
  only when this editor wrote it (narrowed, a font named …-1234, or a
  standard one): a list whose one long entry is its only full line was
  held to its next longest, and that entry cut down to it.
  Left: small capitals — "The" found over "T" + "HE" and written
  "THEvery"; the cells' centred headings aren't known as centred (one
  alone over its column); (WT2) chrome2.pdf's story end, "the" → "the
  very" then "and" → "&": the last line is narrowed past its column
  where it used to go on two lines (so before this change too).
- chrome4.pdf, the rest: a same-width swap moves nothing beside the
  box, in the box, in a list entry, a table cell or the link / bold /
  italic line; a word the page hyphenated, replaced whole, goes down
  whole and its paragraph stays justified. Three saves showed a box's
  ragged lines stretched to its width on the second: two of them ended
  half a point from each other, so each was "justified by a neighbour".
  In a font this editor wrote the gaps are known: a line whose words
  stand the font's own space apart (under 6% more) is ragged whatever
  ends where it does. And a narrowed line's gaps are taken at full
  width (÷ its `Tz`), for the font's space (`spaceGaps`) as for the
  test — a narrowed line's small gaps passed for the space.
  A space typed first or last in the find box asks for a word's edge
  on that side (`findIn`'s `edged`): " very" is no longer found inside
  "delivery" — the space was dropped in the comparing, and " very" →
  "" made it "deli".
  Left: a phrase wrapped over a column's end ("found the" / "very
  final" at the next column's top) isn't found.
- Small capitals as a page draws them — a big first letter and smaller
  capitals after it, two pieces of two sizes that meet inside the word
  ("T" + "HE", Chromium's and Word's) — and "1" + "st": a word found
  over the two is replaced with the first piece keeping as many letters
  as it had and the rest going in the second (`replaceAlong`, when the
  two are of different sizes: `sizes` in its options, from `putRow`).
  Shared out by words, "The" → "the very" came out "THE" + "VERY" — no
  space between, three big letters — and "1st" → "2nd" lost its raised
  letters. Now "The very" in small capitals, "2nd" with its "nd"
  raised. Pieces of one size meeting inside a word (a word in two
  looks) go whole into the first, as before.
  Left: new words typed into a small-capitals line go in at the big
  letters' size, or all small; a phrase over more than two such pieces
  ("The Second") goes into the first.
- Centred in its cell (`markAligned`, with the page's `walls`): a line
  alone between two upright rules, its middle half-way between them
  (within a point) and 0.8em and more in from the left one — a table's
  heading over its column, where no other line's middle says so.
  chrome4.pdf's "Planned" → "Planned for the whole year" grew from its
  start to the cell's side, narrowed and set small; now from its
  middle, both ways, inside its cell ("Owner" made a long phrase is
  narrowed to the cell, centred).
- A phrase wrapped over a column's end is found and replaced
  (`spans`): from a column's foot — no line of its size right under it,
  and the phrase doesn't go on in whatever stands a little lower (a
  heading, the next block) — on to the top of the next column: the
  nearest line to its right level with its own column's first line (the
  lines of its size going up from it, each within 2.2 lines of the
  next), as large and about as wide, no further off than half a
  column. "found the" / "very final" over a newsletter's column break
  wasn't found; "in the affluent" → "in a rich" over chrome2.pdf's
  first break is replaced, and the story re-breaks. A line in the
  middle of a column that ends with the phrase's first word isn't taken
  with the next column's top ("…again. The" + "very final").
- The wrap is tried whenever a changed line is still over its room —
  its column, the margin — once narrowed to 75%, not only when it would
  leave the paper (`smaller < 1`): chrome2.pdf's story end after "the"
  → "the very" and "and" → "&" ran 35pt past its column on one narrowed
  line, two free lines under it (WT2). With no room under it, it's
  narrowed and runs over as before.
- A ReportLab paragraph with bold, italic, coloured, underlined and
  raised runs in it, justified in a column (scratch `mkrl9.py` →
  rl9.pdf: a two-column frame, a bulleted list, a table over three
  pages), "the" → "the very". Words piled up in rows that couldn't send
  their own on (an italic run at the row's end, the row under it
  starting plain): the plain pieces narrowed to 75% and set small
  beside full-size bold and italic ones, a comma — a piece of its own
  after the italic run — gone down to start the next row. In `reflow`,
  a row sends down no more than the row under it can take or send on
  in its turn (the room it has left, and its last pieces in the font
  the row under *it* starts with), and never a comma or full stop
  alone: each row is narrowed by its own growth.
  A row of several pieces too long for its room is fitted as one
  (`rowFit` in the pushes: the chain of pieces that run on from one
  another, when one of them changed and none is right-held, centred,
  moved or resized): its pieces' widths as they are now against the
  room from the row's start (`roomFor`'s soft room and `tail`) — every
  piece narrowed by one factor, 75% at most, then all set smaller by
  one factor, 70% at most, to stay on the paper (`over` said past
  that), the gaps between them as they were; each piece after the first
  moves up by what the ones before it lost. A piece with no change of
  its own is drawn and saved as one pushed (`pushedEdit`: in `pushes`
  even where nothing moved it), its fit its narrowing. Fitted piece by
  piece — each to the room left by what follows it — the changed plain
  words stood narrow and small beside bold and italic ones at full
  width (rl9.pdf; chrome4's contact line made far too long: one even
  row, on the paper).
  And a narrowed piece in a font this editor wrote is measured as
  narrow as it's set (`itemsOf`'s last-word measure × the run's `Tz`):
  at full width it reached over the start of the next piece, which no
  longer ran on from it — on the next save "for details." stayed
  behind its link, its "for" under the cover.
  A rule or a highlight on only some of a line's words follows them
  when the line's words change (`parts`): as the page is read, which
  words each is under (`wordsUnder`: `part.words` — the first and last,
  by where the page's runs of text on the line start and end, evenly
  between; and whether it stops short of the comma its last word ends
  with); changed, the same words in the new text (`wordsNow`: the old
  words matched to the new in order, their longest common run; a word
  of the stretch that was replaced is the new words between its
  matched neighbours) and the part drawn under / through / behind them
  as they stand now — in the save from the words' own places (the runs,
  or the stand-in's widths, squeezed and spaced as written; the old
  part covered in the first pass), on screen from the look's measure
  (`.pdf-rule`: a highlight `behind`, a rule `over` the words — under
  them a strike-through was hidden by the line's patch). They stayed
  where they were and the words moved on under them: rl9's "The very
  underlined part of the very sentence" had its rule from "very" to
  "sent"; lo2.pdf's struck, highlighted and underlined words keep
  theirs ("delivery" → "arrival at the port": the highlight as long).
  A same-width swap leaves them where they were. Left: words put in
  right before a part's first word that was itself replaced are taken
  into it ("The old price" → "The very former price": "very" struck
  too); a right-held or centred line's parts, and a wrapped one's,
  stay; a line with parts isn't re-broken (`fixed`).
  Two words are enough to tell a justified piece where the page's
  `Tw` says it (four otherwise): a bold run of three in a justified
  row ("Revenue was up") was stretched to its width, 0.5–0.85pt off
  on a same-width swap — nothing moves now.
- rl9.pdf, the rest. Its table over three pages: same-width swaps move
  nothing, longer words are fitted inside their cells on every page.
  Three saves ("the" → "the very", back, "committee" → "board"): a row
  an earlier save narrowed as one goes back as one (`rowFit`'s `back`:
  every narrowed piece of the chain — their `Tz` within a fifth of each
  other, a piece that wasn't narrowed and isn't changed, a raised mark,
  just moving along — when the row's words at full width fit its
  room): piece by piece only a row's last piece went back, and "though
  the delay in the north" stood narrow before "cost the team a month."
  at full width. After the three saves the paragraphs are at full width
  again, their underline under its words.
  And lines that differ by their figures alone ("Region 1 of the
  north", "Region 2 of the north" down a table's column) aren't
  justified by each other (`itemsOf`'s flush rule compares them with
  their digits out): as long as each other by their words, a cell's
  words made shorter were spread out to its old width.
  Left: such paragraphs come back ragged (their rows of several pieces
  aren't known as justified once rewritten).
- The row fit with the keys (scratch `rs2.mjs` on rl9.pdf: a plain
  piece typed longer, Enter, undo, redo — pictures of each — and frames
  of a replace all). Undone, the row is as it was to the pixel but for
  the selection's outline; nothing flashes in the frames. What it
  showed, now put right: a piece only pushed along its line (no move
  or size of its own: `shove` from `pushStyle`, `item.shoved`) stays
  justified — its spaces spread to its width, in `lookOf` and the save
  — as a line in place does: drawn at its words' plain width, a gap
  opened before the comma after it.
  And saved rl9 pages held some old words twice (`gaps.py`: "before,
  before,"): ReportLab writes a styled run with the space it starts or
  ends with, and in a justified line that space, stretched, reached
  past the line's box — the run wasn't "wholly on the line" and stayed
  in the file under its patch. `removeText` goes by a run's words, the
  spaces at its ends left out (`spacesOf`, a one-byte font's): rl9
  after "the" → "the very" has no word twice.
  Left: while a piece is typed in, the pieces after it don't move (the
  input lies over them: D); a piece emptied by a re-break shows an
  empty dashed box (EM).
- The sweep for old words left in a saved file ("the" → "the very",
  "and" → "&", then gaps.py: an OVER of a word with itself): none on
  inv, mix, hard, report, a, odd, chrome, chrome3, chrome4, lo, rl3,
  rl4, word (chrome4's flagged gaps are a short justified line's wide
  spaces).
- A Word document of several paragraphs in two columns (python-docx →
  LibreOffice, scratch `mkdocx2.py` → word3.pdf: a header table, small
  capitals, justified paragraphs with first-line indents over a column
  break, tab leaders, an underlined coloured name), "the" → "the very".
  What it showed, now put right in `reflow`:
  the next column's top is the column's own top (`under` goes up over
  a paragraph's space too, 3.2 lines): by the top of the paragraph a
  column's foot stood in, it ran on into whatever line of the next
  column was level with that — the middle of another paragraph;
  a row sends down no more than the rows under it can take between
  them (`takes`: each one's room left, less when it grew itself, down
  to the paragraph's last line — which takes any amount only with room
  under it to go on to; past a row whose last pieces are in another
  font, only what those hold): everything sent down a paragraph ended
  in its last line, the next paragraph right under it, set tiny beside
  lines at full size. The words stay where they are and each line is
  narrowed by its own growth. (This takes in the earlier rule for rows
  before a bold or italic run.)
  Left: lines with three or four "the very" put in are narrowed to 75%
  and still reach a little into the gutter (`over`).
- word3.pdf, the rest. Same-width swaps move nothing in a column line,
  the header's cells, the underlined name. What moved, now put right:
  a tab's leader — "Design ......... 12,500.00", three runs to the
  page: the words, the dots, the amount — is parted before the amount
  (`cells`' `led`: a run of nothing but dots, six and more, then a run
  of words), so the amount is a piece of its own, held by its right
  end; the words before the dots changed, the line takes as many dots
  as fill its old width (`reflow`'s first pass: `natural` of the words
  and of a dot, scaled to the line's width on the page; three at
  least), and what's short of a dot moves nothing (the pushes: `now =
  was` for a leader within 0.6em). One line, its amount moved 1.1pt on
  a same-width swap and by the words' growth otherwise. "Build of the
  first unit" → "Build and test of the first two units": fewer dots,
  the amount where it was.
  A word replaced across small capitals' two pieces takes each piece's
  case (`replaceAlong`: the second in capitals when that piece's part
  was): "Summary" → "Outline", typed with its capital, came out "O" +
  "utline".
  And — words were lost — the walk up to a column's own top (for the
  next column's top, `under`) goes over a paragraph's space only
  between lines of prose, five words and more: a contents line under
  chrome2.pdf's columns went up through "Contents" to the first
  column's top, and "a longer title" → "a much longer title than it
  had before" sent "longer title than it had before" to the top of the
  second column.
  Left: a leader drawn as a dotted rule (Chromium's) stays under words
  made longer and isn't made up when they're shorter; small capitals'
  spaces come out half a point narrow after a change (the page sets
  them at the big letters' size).
- The sweep for lost words (scratch `lost.py`: `pick <file>` chooses
  six of a file's own words, each made "word zebX quaX okaX" in one
  replace all, then `check <file> <saved> <words…>` counts the tokens
  and all the words in `pdftotext` of the save; `gone` for words taken
  out): 24 test PDFs, every token there as often as it was put in, the
  word counts up by exactly that; twelve with four words taken out,
  down by exactly that (a word the page hyphenated is one word again).
  chrome3's narrow heading cells ("Notes" + three words) run over their
  neighbours — said, `over` — and read as joined to them.
- word3.pdf saved three times ("the" → "the very", back, "board" →
  "committee"): the two columns' words came out mixed on the second
  save. A line fitted against the next thing on its row stopped a
  third of an em short of it — closer than words that run on (0.6em;
  0.75em for `reflow`'s rows) — so the saved file read a column's line
  and the next column's as one sentence. The room ends a whole em
  short of the next piece (`roomFor`'s `hard`). And a line an earlier
  save narrowed is measured at full width when its paragraph is
  re-broken (`reflow`'s `natural`: `unfit`): made shorter it took more
  words up and stayed narrow — it goes back to full width with the
  words it has room for. After the three saves the columns read as
  they did, at full width, the same line breaks.
- Three saves as a sweep ("the" → "the very", saved, "the very" →
  "the", saved; then gaps.py and `lost.py gone <file> twice-2.pdf`: the
  second save holds the original's words exactly) on chrome2, chrome4,
  lo, lo2, rl, rl4, rl7, rl8, word, word2 (word3 and rl9 before). All
  back to their words but rl4, where five "the very" were left: a
  phrase wrapped onto a line that ends in a raised footnote mark
  ("…Acme was the" / "very reason… ends here.¹⁰") wasn't found — the
  mark stands a little higher than its line's words and was "the
  nearest line below" (`spans`). Of the pieces on that line, the one
  the phrase goes on in is taken.
  A row takes words up to the column's width and 0.6% (`reflow`): a
  line the page had set full measured 0.3% over by the browser.
  A row made shorter takes words from the first row under it that has
  any left, and goes on to the one after when it has taken all of one
  (`reflow`'s pull-up: `src`, an emptied row passed over). Taking from
  the row right under it only, once one row of a column had given all
  its words up every row after it took the whole of the next — the
  column moved up a line, no row filled out, a blank at its foot:
  chrome2.pdf's three columns after "the very" → "the" stood a line
  off, "city. The third" short in the third. They come back to the
  page's own line breaks now, word for word.
  chrome4's hyphenated words come back whole on other lines (fine).
- The round trip's line breaks (scratch `rt.py <original> <saved>`:
  `pdftotext -layout` of the two, line by line): lo2, rl4, chrome,
  chrome2 come back line for line; lo, rl, rl7, word2, rl9 with a word
  on the next line here and there (the column a saved ragged paragraph
  shows is its widest line now: fine, the paragraphs even). Two blocks
  of ragged prose side by side (rl8.pdf) came back wrong, three causes:
  two of a block's four lines ended 1.1pt from each other and were
  "justified by a neighbour" (now within 0.75pt: `itemsOf`'s flush
  rule; rl7's list entries were taken so too); the widest line of the
  right-hand block, reaching furthest right on the page, was a
  "header's right-hand words", held by its right end (`markAligned`:
  never a line of six words or more — four of word3.pdf's column lines
  were held so too); and a line's room stopped at its paragraph's edge
  only with nothing beside it (`roomFor`'s soft room: `columnOf` counts
  beside another block or column too) — the left block's last line,
  made longer, was narrowed out to an em from the right block where it
  had room for a second line. Changed, both blocks re-break and wrap
  inside their own width.
  Left: the lines a wrap added stay lines of their own on the next
  save (rl8's "after your region", "writing").
- A justified column saved once is still told as justified (the open,
  after the just-by-spacing pass): its lines made longer were narrowed
  to the column's edge — plain spaces, a `Tz` — and the ones left alone
  lost the neighbour in their own font that ended where they do. A line
  narrowed by this editor, or one ending where a line it wrote does, is
  justified when a line near it in its typeface (three lines, the same
  start give or take an indent) ends within a point of it — itself
  justified or narrowed — and none near it ends short without ending a
  sentence (a ragged paragraph has those; rl8's blocks stay ragged).
  word3.pdf's two columns after "the" → "the very" → "the" came back
  ragged; now flush, as they were (15 justified lines read from the
  second save, as from the original; chrome2 17 of 20, rl4 all 70).
  Left: rl9's and word.pdf's justified rows of several pieces (a bold
  run in them) still come back ragged; word.pdf's second paragraph's
  last line, given a line's worth of words with a heading close under
  it, is set small (no room to wrap); a paragraph's last line that
  happens to reach the edge once longer is spread flush on the way back.
- An invoice with several replacements at once (inv.pdf: "John Smith"
  → "Dr. Jane O’Neil-Smith", "Qty" → "Quantity", "Total" → "Grand
  total", "2024" → "2025", a longer postcode line), read back and
  looked at. Two faults, put right:
  a phrase wrapped over two lines, its replacement all on the first
  (not as many words), left the second line starting with the comma
  that followed it ("…go to Dr. Jane O’Neil-Smith" / ", who handled…"):
  the mark goes after the new words (`replaceAcross`, as
  `replaceAlong` does along a row);
  "Total due: 11 345,49 EUR" (a no-break space in the figure) made
  "Grand total due: …" was run on into the "Ref: …" line under it,
  the figure parted "11" / "345,49": words part at ordinary spaces
  only in the re-breaking and the wrap (`BREAKS`: a no-break or narrow
  space holds its sides together — and the line is four words, not
  prose), and a row never runs on into a line that starts with a
  label ("Ref: …", "Date: …": up to three words and a colon).
  Footnote marks checked (rl4.pdf's "…ends here.¹", word2.pdf's
  "year.¹" with the words before them made longer): the mark moves
  along, raised, on screen and in the save.
  Left: a piece can't change rows — a bold run that went down to start
  the next row doesn't come back up when the row above is shortened
  (word.pdf's first paragraph after a round trip), and a row ending in
  a footnote mark is narrowed where it can't send words down.
- chrome4.pdf with ten replacements at once (names with "Dr.", "ë",
  "’" and a hyphen, an amount with other separators, a word in
  capitals, a word taken out, a date, an address, an "&" put in; the
  save read back and looked at): all in place, the table's cells and
  the list re-broken right. One fault, in the contact line: the italic
  "nine and five" — only moved along by the link before it — was
  written in Times-Italic, narrower, the full stop after it left 8pt
  off. Its subset holds "adeinv" and an fi ligature, no "f": pdf.js
  reads the ligature back as "fi", and the words as read couldn't be
  written in their own font. `ligatedFor` (pdfFonts.js) gives the text
  with the subset's ligatures (ﬁ ﬂ ﬀ ﬃ ﬄ) in place of letters it
  hasn't: the save and `lookOf` write that.
  And where a subset hasn't a letter, another subset of the same
  typeface in the file that has them all is written in (`writerKey`:
  the same name less the subset tag — a browser cuts one font into
  several; the slanted words keep their slant): "nine" → "ten" in that
  line is DejaVu, slanted, where it was Times-Italic.
  Left (MX): a line given a letter no subset of its typeface has ("&")
  goes whole into the stand-in (Merriweather for DejaVu Serif: heavier
  beside its neighbours) — only that letter could (the `mixed` way),
  but mixed lines aren't justified or fitted yet.
- The probe (several replacements at once, read back and looked at)
  on lo3.pdf, word2.pdf, lo2.pdf, mix.pdf and a letter (scratch
  `mkletter.py`): names, amounts and dates in other forms, a word in
  capitals, a word taken out, brackets and "&" put in, struck and
  highlighted words made longer, a contents line — all in place. What
  it showed, now put right:
  a right-held cell's words far too long for it ("Fragile" → "Fragile
  – handle with care" in a 40pt cell) ran through the cell's side,
  narrowed and small, with nothing said: `over` is set for a line held
  by its right end too (the amber underline, its title, the toast once);
  a letter's date alone at the right margin is held by its right end
  (`markAligned`'s last pass: alone on its row, right of the page's
  middle, under six words, ending as far from the right edge as the
  page's lines start from the left — three or more of them start
  there): no other line ends where it does, so it was held by its
  start and "12 March 2024" made "Wednesday, 12 March 2024" would
  have been narrowed against the margin. (t/ov.mjs <file> <find>
  <replace> prints the lines marked as running over and the toast.)
  Left: a cell too narrow for its words could go on two lines when its
  row is tall enough (the wrap makes no sliver under ten ems wide: let
  it between two walls).
- A bank statement (ReportLab, scratch `mkstmt.py` → stmt.pdf: 25
  shaded rows, amounts right-held, negative balances in brackets and
  red, totals in bold under a double rule), ten replacements at once:
  a payee made far longer is narrowed inside its cell on every row, an
  amount grows leftwards, the red stays red, headings and the totals
  row keep their place. One fault: "Standing order Rent" less "Rent"
  came out "Standing      order" — two descriptions in the column are
  as long as each other to three quarters of a point, so each was
  "justified by a neighbour" and spread to its old width. A line the
  page set in one run from its start to its end, with no word spacing
  (`Tw`) and no moves between its letters (`picturesOf`'s runs keep
  `adj`, the largest in a `TJ`), has its spaces as they are and isn't
  justified by that rule (`itemsOf`). LibreOffice's justified lines
  are one run with such moves, ReportLab's carry `Tw`: the justified
  counts of all eighteen test files are as they were.
- A contract page (Chromium, scratch `mkcontract.mjs` → contract.pdf:
  numbered clauses with hanging indents, defined terms in bold and
  quotes, justified text, an underlined phrase, a signature block of
  two columns) and a CV (python-docx → LibreOffice, `mkcv.py` → cv.pdf:
  a name in large capitals, grey small print, dates at a right tab
  stop, bullets, tables without borders), ten replacements at once
  each. The contract came out right all through (a bold name run on to
  the next line with its "LLP", the underline as long as its new
  words, clauses re-broken inside their indent). The CV showed two
  things, now put right:
  the name in capitals at its head, found by "Olivia Carter" and given
  "Dr. Zoë O’Brien-Carter", lost its capitals: a replacement typed in
  ordinary case (a capital only where a word starts) goes in in
  capitals where the words it replaces stand all in capitals — two
  words or more, six letters at least (not an acronym) — unless the
  words looked for were typed in capitals themselves (`cased`'s third
  argument, the query);
  a justified paragraph of two lines — one justified line and its last
  — had no neighbour to be told by, and came back ragged: a line set in
  one run with every space widened by the same move is justified
  (`picturesOf`'s runs keep `js`; a subset's letter at code 32 isn't a
  space for this). The line ends where it did, to the hundredth.
- A shop receipt (Chromium, 80mm wide, fixed-width print, prices at
  the right, dashed rules: scratch `mkreceipt.mjs` → receipt.pdf) and a
  slide (landscape, a big title, three columns of bullets, a footer of
  three pieces: slide.pdf), ten replacements each: both right — the
  centred shop name grows both ways, prices keep their right ends, the
  footer's middle and right-hand pieces keep their places. (A bullet
  of four words made longer is narrowed, not run on to its second
  line: under five words isn't prose.)
- Back on contract.pdf, two things put right:
  a browser's justified line with no neighbour to be told by (a clause
  of two lines; the words after a bold term at a clause's start) came
  back ragged. Chromium sets such a line a run a word, each run with
  its own space, every one the same bit further on than it would run
  on; its ragged lines are one run. A line of such runs — three gaps
  or more, each over 0.03em and alike to 15% — is justified (the
  open's just-by-spacing pass). All five justified lines of the page
  are told now (two were); the eighteen older files' counts as before.
  And a clause's first line made longer was narrowed where it could
  have sent words on to its last line: that line's room was measured
  against the next clause's rows (close under it: "blocked") and came
  out nought. A row's room in `takes` is to the edge the changed row's
  paragraph has, when that's more. "…from time to time by agreement"
  now runs "agreement in" on to the next line, both lines right.
- A two-page report (python-docx → LibreOffice, scratch `mkrep2.py` →
  rep2.pdf: a header and "Page N of 2" on both pages, headings in
  Carlito, a justified summary, a grid of 29 rows) and a form drawn on
  a canvas (`mkform.py` → form2.pdf: boxed values, an address box, three
  options with tick boxes, a small table, small print), ten
  replacements each. The header and footer change on both pages, the
  boxed values are fitted inside their boxes, the amounts keep their
  right ends. Put right:
  a heading in Carlito (LibreOffice's Calibri) given an "&" was written
  in Helvetica-Bold, wider and plainer than the headings beside it:
  Carlito / Calibri take Lato as their stand-in by name (`fontInfoOf`;
  the subset is often too small to go by widths);
  a form's options one under the other: "Individual — £45 a year" made
  "£48.50" sent "year" down to start the "Joint — …" option. A row
  that is its block's widest — its own "column", so "full" and
  "wrapped by the page" whatever it is — isn't run on into a line that
  starts with a capital or a figure (`reflow`, not a justified row);
  and that option was then narrowed with the row empty beside it: in a
  PDF set all in Helvetica every line counted as "one this editor
  wrote", so the block's longest line was never its edge — a standard
  font is the editor's stand-in only where its block has lines in the
  PDF's own fonts too (`columnOf`, `edgeOf`).
- A menu (python-docx → LibreOffice, scratch `mkmenu.py` → menu.pdf:
  each dish's name in bold, a tab's leader of dots, the price at a
  right tab; small capitals, italic descriptions), ten replacements.
  The leaders went wrong every way: a name made longer pushed its dots
  and the price out to the right; shorter, both came left; a price
  made longer grew rightwards or was set tiny. There the leader is a
  piece of its own after the bold name — its dots alone (the price a
  piece after it) or the dots and the price together — which the
  leader rule didn't know (it knew "words......" in one piece). Now:
  a piece that starts with a leader (`LEADS`: six dots and more), and
  the amount right after a piece that ends in one, are held by their
  right ends (`markAligned`, first of all) — word3.pdf's "12,500.00"
  after "Design ......" too, which grew rightwards;
  nothing pushes a leader piece, nor the amount after one (the pushes:
  `by` starts again there); a leader of nothing but dots moves with
  the start of the amount after it;
  the dots are made up again in `reflow`'s first passes: as many as
  fill what's left of the leader's old room once the words before it
  (their growth, 0.35em to spare) and the amount after it have theirs;
  a right-held piece's room reckons with that (a leader gives way to
  the amount; the leader's own room starts where the words before it
  end now, shorter too);
  and on screen a changed leader lies under the words before it when
  they grew (`leadsUnder`, `.pdf-text-item.lead`): its patch, from
  where the old dots began, hid "horseradish pâté".
  Every price of the menu ends at 510.35 as before, whatever was
  changed; names shorter or longer, the dots run from name to price.
- The leaders with the keys (scratch `ld.mjs` on menu.pdf: a name
  typed longer, Enter, undo, redo, typed short, typed back as it was):
  the dots are made up on Enter (119 → 76), undo and redo take name and
  dots as one step, shorter gives more (135). Put right: the name
  typed back as it was left the leader with its 135 dots and a change
  of its own — a change before or after a leader taken back makes its
  dots up again too, and with nothing left to make room for it reads as
  the page has it (no change at all: "changes 0"). A round trip of the
  menu ("and" → "and also" → "and") comes back line for line, every
  price at 510.35 in both saves; "pâté £8.50" is found over the name,
  the dots and the price (a close match) and replaced.
- A certificate (ReportLab, landscape, every line centred, a name in
  40pt bold italic over a rule, two signature blocks, a seal: scratch
  `mkcert.py` → cert.pdf), ten replacements: the short lines keep
  their middles (the name, far longer, is fitted between the frame's
  sides). The two lines of six words and more ("held at …, from 4 to 8
  March 2024", "with a final mark of …") were held by their starts and
  ran off to the right or stood left among the centred lines: the
  six-word guard in `markAligned` is against flush right only — such a
  line may be centred (no line starts or ends where it does, and its
  middle is the page's or two others'). The eighteen older files'
  marks are as they were; the menu's small print, the receipt's last
  lines and a form's footer are centred now too.
- A timetable (ReportLab: a grid with merged day headings, two-line
  entries in the cells, shaded rows — scratch `mktt.py` → tt.pdf), ten
  replacements: every entry stays inside its cell (narrowed where it
  must), the merged headings keep their middles. Nothing to put right.
- An academic paper's first page (python-docx → LibreOffice, `mkpaper.py`
  → paper.pdf: a centred title, authors with raised marks, an abstract
  set in, justified paragraphs, references with hanging indents), ten
  replacements. Put right:
  "John Smith" → "J. A. Smith" left "John" in the saved file under its
  patch (found by copy and search): the name is set after three spaces
  in its run, "   John Smith", which reached back past the line — and
  the spaces weren't told as spaces, the subset's own code for one
  being 6, not 32. A font's space is the code its letter map
  (`ToUnicode`) gives for U+0020, one-byte and two-byte fonts alike
  (`metricsOf`'s `space`, `spacesOf` in pdfText.js);
  a reference made longer wasn't run on to its second line ("[1] J.
  Smith …" / "12(3):41–58, 2019."): the guard against stacked lines (a
  widest row isn't run on into a line starting with a capital or a
  figure) holds only where the line under starts where the row does —
  a line set in or out is the row's own second line;
  the authors' row — names and raised marks, centred as one — stood off
  to the left once a name was longer (its first piece "right-held",
  the rest in place, then the name set tiny for want of room). A
  centred row of several pieces is held by its middle as one
  (`markAligned` marks them `rowMid`: pieces up to 1.2em apart, the
  row's middle the page's, starting two ems and more in from the
  margin where nothing else starts; the pushes move each piece by what
  those before it grew less half of what the row did, and such a piece
  isn't fitted to "its room"). Screen and save agree; the row's middle
  is where it was to the tenth of a point.
- After `removeText`'s change the sweep for old words left in a saved
  file ("the" → "the very", "and" → "&", gaps.py) is clean on 17 files.
- paper.pdf's abstract, its second line ragged after a change: a word
  processor's line stretched only a little (16 + 21 thousandths a
  space) wasn't told as justified — any even move over 8 thousandths
  at every space is (`picturesOf`'s `js`). A justified line each in
  word.pdf and word3.pdf is told now too.
- A payslip (ReportLab on a canvas, scratch `mkpay.py` → pay.pdf: label
  / value pairs, two tables side by side, year-to-date figures, net pay
  in a box), ten replacements: values, amounts and totals keep their
  places. Put right:
  "Payslip — pay date 28 March 2024", alone at the right margin, has
  seven "words" and was guarded as prose against being held by its
  right end: made longer it was narrowed against the margin. Six words
  and more are prose only with a line of their paragraph over or under
  them (a line's depth off, about as long, over the same stretch) — or
  when they start left of the page's middle (`markAligned`);
  the net pay, alone in its box, grew rightwards into the box's side:
  a box drawn in outline gives two walls (`picturesOf`: a stroked path
  eight points and more each way), and a figure within 1.2em of the
  wall to its right, three ems and more from the one to its left and
  with nothing just before it, is held by its right end. A form's
  boxed values and a certificate's seal are bounded by those walls too.
  Left: a label made longer than the gap to its value ("Pension:" →
  "Pension contribution:" 13pt before "2,250.00") is narrowed and set
  small: the value could move along instead.
- The open and replace all, timed again after the passes these rounds
  added (scratch `tm.mjs <files>`; against the build of a dozen rounds
  back): big.pdf's 120 pages open in 2.5s and its replace all takes
  2.6s (2.8 / 3.0 before), rl9 / stmt / rl4 open in 0.3s — no slower.
- A label and its value a tab apart ("Pension:" and, 13pt on,
  "2,250.00" on a payslip): the label made longer than the gap, the
  value moves along and the label keeps its size — it was narrowed and
  set small against a piece that can give way. In the pushes
  (`labelPush`, `labelFree`): a changed piece ending in a colon, the
  next piece on its baseline 0.6–3em on, both held by their starts, and
  room after the value (an em before the next thing or the paper's
  edge); the value's move is its own (not handed on).
- A boarding pass (ReportLab, a small page: tiny labels over values in
  big bold letters, a barcode of bars, a stub with a number turned 90°
  — scratch `mkticket.py` → ticket.pdf), ten replacements: the values
  change in place, a far longer name is fitted before the tear line.
  Put right: the turned line made longer ran off the top of the paper,
  its last letters cut — a turned line with a change is narrowed, then
  set smaller, to the room it has along its own way to the page's edge
  (the pushes, before the rows; `over` past that). Screen and save.
  Left: "LHR → EDI" (an arrow from a symbol font in the run) and the
  turned line keep their old words in the file under the patch.
- ticket.pdf's "LHR → EDI", its "EDI" changed, kept the old word in
  the file under its patch: the arrow is a run in the Symbol font, whose
  widths weren't known, so nothing after it in its text object could be
  placed (`removeText`'s `lost`). The two symbol fonts are measured in
  their own encodings now (`standardMetrics`: Symbol, ZapfDingbats, by
  pdf-lib's copies). The turned line's old words do come out.
- A table set sideways on an upright page (scratch `mkrot.py` → rot.pdf)
  and a page with a /Rotate of 90 (rot2.pdf), seven and four
  replacements: found, changed, fitted and saved turned as they were.
  Left: a turned amount isn't held by its right end (`markAligned`
  leaves turned lines out): "1,250.00" → "11,250.00" in the sideways
  table grows past its column's edge by a figure.
- A newsletter page (Chromium, scratch `mknews.mjs` → news.pdf: a 26pt
  title over a line of small print, a paragraph with a drop capital, a
  pull quote, a caption beside a picture, a sidebar on a tinted
  ground), ten replacements. Put right:
  the title, made longer, was narrowed and set small with half the
  page free: the small print a line under it stood "beside" it
  (within three quarters of the larger's size) and bounded its room.
  Beside means the two lines' heights overlap by a quarter of the
  smaller and more (`roomFor`'s `beside`, `reflow`'s `roomOf`);
  the lines beside the drop capital weren't re-broken with the lines
  under it (narrowed where they could send words on): a row under may
  start up to six ems further left when it ends where the row does,
  or when a letter 1.8 times the size and more stands left of the row
  (`under`); and a row doesn't begin with such a letter (the rows of
  `reflow`).
  The pull quote re-breaks on its own two lines, the caption and the
  justified paragraphs come out right.
  Left: a sidebar entry with a bold date ("8 April — Work starts…"
  made "Tuesday 23 April") is narrowed as a row where its neighbours
  wrap.
- A product data sheet (Chromium, scratch `mkds.mjs` → ds.pdf: a spec
  table with units, a features list, a warning box, footnotes with
  daggers, a revision line at the right), ten replacements: all right
  (values keep their right ends, the revision line grows leftwards,
  the warning re-breaks inside its box).
- Turned lines are held by their right ends too: `markAligned` is run
  on the lines of one angle in their own frame (the open, after the
  upright lines; three lines and more of that angle; right ends only —
  the page's middle and its upright rules are the upright page's). In a
  table set sideways (rot.pdf) "1,250.00" → "11,250.00" and "455.50" →
  "5.50" end where the amounts under them do, on screen and in the save.
- A recipe card (Chromium, A5 on its side, scratch `mkrecipe.mjs` →
  recipe.pdf: a row of facts under the title, ingredients with their
  amounts at the right of a narrow column, numbered steps that wrap,
  ½ and ¼, °C), ten replacements. Put right:
  the row of facts — "Serves 8–10", "Prep 20 min", "Bake 45–50 min",
  boxes set evenly 1.7em apart — was joined as a "justified line"
  (`justified`): changed, it lost its gaps and was spread out word by
  word. Pieces of several words are joined so only when the gaps
  between them are small (under 0.6em: the spaces inside such a piece
  are as wide — a justified line's pieces as the page gives them);
  an ingredient's amount and its name, two boxes 0.7em apart, were one
  line ("225 g caster sugar"): the amount changed, the name moved, and
  the amounts no longer stood under one another. A line is parted at a
  gap over 0.55em between two of its runs when neither has a space of
  its own there (`cells`; a tab's width, 1.2em, otherwise) — the
  amount is then a piece held by its right end;
  "unsalted butter," / "softened" (an entry wrapped on two lines) given
  a longer ending stayed on one line, narrowed and set small, its own
  second line empty: two lines a phrase was replaced across are one
  sentence however short (`proven2`, set by `putSpan`): `reflow` runs
  the first on into the second without its guards (five words, a full
  wrapped row, a label, a capital).
  The eighteen older files' marks, their justified lines and the eleven
  reading-order texts are as they were.
- The same-width sweep after `cells` and `justified` changed (two
  letters of a word swapped, kw.py): nothing moves on chrome4's list
  and table, word2's list and table, cv's bullets, rep2's grid, ds's
  table, news; on contract only the swapped words change. And the
  old-words sweep on the newer files (recipe, ds, news, contract,
  slide, tt, form2, cert, rep2, stmt, paper, menu, cv): no old word
  left under a patch.
  What the sweep showed and is left: a ragged line the browser set with
  kerning between its letters ("fluffy,") is written without it — the
  words after a swap on such a line stand a point further on; writing
  with the subset's ligatures wherever it has them was tried and taken
  back (the saved file then reads "ﬁrst", "oﬃce" to `pdftotext` and to
  a search for "first": only where the font has no plain letters).
  A leader's dots are left as they are when the words before them
  change by under 0.6pt (a same-width swap lost dots to the 0.35em
  spare).
- An invoice as an accounting app prints it (Chromium, scratch
  `mkinv2.mjs` → inv2.pdf: a logo, INVOICE and its number at the right,
  bill-to / ship-to blocks side by side, a table whose descriptions
  wrap, tax lines, a bank-details box), ten replacements: the blocks,
  the table's amounts, the wrapped description and the totals come out
  right. Put right: "No." and the invoice's number in bold, a row of
  two pieces set flush right under INVOICE — the number, made longer,
  ran out past the margin (a piece that runs on is never "right-held").
  A row of several pieces that ends where two and more right-held lines
  end, starts right of the page's middle and has no line starting where
  it does within four lines is held by its right end as one
  (`markAligned` marks them `rowEnd`: pieces under 0.6em apart, eight
  words at most; the pushes move each piece left by what it and the
  pieces after it grew; not fitted to "its room"). The row ends where
  it did (559.0 for 558.7). `__pdfEditorLines()` gives `rowMid` /
  `rowEnd`.
- A conference programme (Chromium, scratch `mkprog.mjs` → prog.pdf:
  times at the left, titles in bold with speakers in italics under
  them, rooms at the right, a break row across, tinted headings), ten
  replacements: times, titles, speakers and rooms change in place (the
  rooms held by their right ends, a title's two lines re-broken). Put
  right: the break row — "11:00 – 11:30" and "Coffee break", which the
  page sets in one run and the editor holds as two pieces — kept its
  old words in the file under the two patches when the words changed
  and the time moved along. A run that starts in one changed line and
  ends in another beside it comes out too (`removeText`: the lines it
  passes over are of its size, on its baseline, and no more than three
  ems apart). The old-words sweep on fifteen files is clean after it.
- inv2.pdf's table rows — "1", "£3,200.00", "20%", "£3,200.00", each at
  the right of its column and a cell's padding apart — were joined as
  a "justified line" (`justified`: words set evenly apart): a price
  made longer pushed the amounts after it out of their columns. A row
  of which half and more are figures isn't joined; each cell is a piece
  held by its right end. The justified lines and the marks of the
  eighteen older files, and the eleven reading-order texts, are as they
  were.
- A web page with letter-spacing in its style, which Chromium writes a
  letter a `Tj` (scratch `mkls.mjs` → ls.pdf: body text 0.02em apart, a
  heading in capitals 0.22em apart, a link, an underlined phrase, a
  justified paragraph, a table), ten replacements. The pieces are read
  right (the link parted, the underline with its words, the justified
  lines, the cells) and old words come out. Put right: a changed line
  lost the page's letter-spacing — tighter than the lines around it,
  the spaced heading not spaced at all. A line whose letters the page
  set one by one, each a little further on than its width, keeps that
  spacing (`item.letter`, in ems: the middle gap between its
  single-letter runs, six gaps and more, over 0.008em): the look's
  `letterSpacing` and `track`, the save's `Tc` in the PDF's own font,
  its words placed with it. A same-width swap in such a line moves
  nothing; the saved heading reads as words ("SERVICE NOTICE").
  `__pdfEditorLines()` gives `letter`.
- ls.pdf, the rest. A line with a rule or a highlight on only some of
  its words (`parts`) is re-broken with its paragraph now (`reflow`'s
  `fixed` no longer counts them: the parts follow their words): the
  words a part is on stay on their line (`partEnds`: a row sends down
  only the words after its last part, and takes up only those before a
  line's first part). A sentence with an underlined phrase in it was
  narrowed as a row where its last word could have gone down.
  Saved and opened again, the underline whose words had changed was
  read twice: the old rule is still in the file under this editor's
  cover, and came back as a second "part" under the wrong words — on
  the next save the underline began a word early. A filled bar in
  another colour drawn right over an earlier rule hides it
  (`picturesOf`: the rule is dropped, and a thin cover is no rule).
  And a saved line keeps its letter-spacing on the next save: it's read
  from the run's own character spacing (`Tc`: the runs keep `tc`) where
  the letters aren't set one by one. `__pdfEditorLines()` gives
  `partsAt` (each part's reach and words). ls.pdf opens and replaces as
  fast as a page of whole runs (0.25s, 0.16s).
  Left: after a round trip its first paragraph's second row (four
  pieces, narrowed as one) keeps "morning." and stays narrow.
- A tenancy agreement (LibreOffice from HTML, scratch `rent.html` →
  rent.pdf: justified clauses at three hanging indents — "1.", "(a)",
  "(i)" —, defined terms in capitals, names in bold in a justified
  first line, a schedule table, a signature line of dots), ten
  replacements. Put right:
  the bold name in the justified first line, made longer, was set tiny
  where the row had room to send words down. In a justified row the
  pieces stand a stretched space apart, more than the 0.6em of words
  that run on: up to 1.6em counts where a piece of the row before it is
  justified (`follows` in the pushes), and the words after the name —
  ending at the margin — aren't "flush right" (`markAligned`). The row
  is one sentence again: the name at full size, its last words on the
  next line.
  A list's mark set as a run of its own with its words a tab on —
  "(a)", "(c)", spaces between as runs of their own — is parted from
  its words (`cells`: the line's first run a mark, the next run of
  words over 1.2em from the line's start): as one line with them, a
  justified entry wasn't told as justified and came back ragged, the
  tab one space wide.
  Left: the signature line's "Date:" loses the two spaces before it
  when its leader is made up again; a one-line sub-clause made longer
  with the next entry right under it is narrowed (no room to wrap).
- rent.pdf, the rest (a round trip, same-width swaps, "TENANT" made a
  long phrase on every row: that one comes out right). Put right:
  old words were left in the file: LibreOffice's justified run after a
  bold name starts "[<space> -404 <of> …]" — a space set as a string of
  its own and a move after it — so the run "began" a space and 4pt
  before its line, wasn't wholly on it, and stayed under the patch;
  after the next save "of 41 Queen Street, London (the" was there
  twice. `spacesOf` (pdfText.js) goes through the spaces a run starts or
  ends with however they're set: strings of nothing but spaces and the
  moves beside them too.
  A word's own hyphen at a line's end stays when its line is re-broken:
  "set-" / "off" came back "setoff". A hyphen at a line's end is the
  page's own break only where the page breaks words — two such line
  ends and more on the page (`reflow`'s `soft`).
  A short piece in a justified row — the bold name, two words — has its
  one space stretched too: told as justified where a piece on its row
  is and its run moves every space alike (`picturesOf`'s `js1`: one or
  two spaces). A same-width swap in the name moved "Carter" 4.4pt left;
  nothing moves now, in a clause, the name or the table.
  Left: after the round trip the first row's last piece and clause (c)
  come back ragged (a few points short of the margin).
- The round trip's word counts as a sweep ("the" → "the very", saved,
  "the very" → "the", saved; `lost.py gone <original> twice-2.pdf`, and
  gaps.py on the first save) over nineteen newer files: no old run left
  under a patch anywhere, and every file back to its own words but
  three — "their" came back "the ir", "other" "othe r", "then" "the n".
  After the first save "the veryir" may be broken "the" / "veryir …":
  the phrase is then found over the two lines and replaced across them,
  and the rest of the word it ended inside stayed on the second line.
  It goes up with the new words (`replaceAcross`, when all of them go
  on the first line): "their" again.
- The words after a bold or italic run in a justified row are told as
  justified where their run starts with a space a little before them
  (the open's just-by-spacing pass: `led` — a word processor's
  "[<space> -404 <of> …]", ReportLab's styled runs): the run wasn't
  taken for the piece's own, and the piece was written back with plain
  spaces. rent.pdf's "of 41 Queen Street, London (the" and twelve more
  pieces of rl9.pdf's paragraphs are justified now (rl9: 60 justified
  pieces for 48); same-width swaps in them move nothing, the round
  trips are as they were.
  Left (JR3): a justified row this editor rewrote isn't told as
  justified on the next save (rent.pdf's first row and clause (c) come
  back a few points short of the margin).
- A justified line this editor wrote in the PDF's own font says so in
  the file (the save's `justMark`): a word spacing (`Tw`, a twentieth
  of the size) set for it, which does nothing in such a font — its
  words are placed one by one, and `Tw` moves only a one-byte font's
  space — and is read back as "justified" (the open's just-by-spacing
  pass: a line in a written font whose every run carries one). A
  rewritten row's last piece, an indented clause, a line narrowed to
  its room had no neighbour to be told by: after "the" → "the very" →
  "the", rent.pdf's first row and clause (c) ended 22 and 34pt short
  of the margin. They come back flush now. `pdftotext` reads the saved
  files as before; paper.pdf's round trip is 13 lines off for 15.
  Left: lines written in a standard font aren't marked (there `Tw` is
  the spread itself: rl9's rows come back ragged); word.pdf's first
  paragraph (a bold run that went down a row doesn't come back up).
- A press release from Word (python-docx → LibreOffice, scratch
  `mkpr.py` → pr.pdf: a dateline in bold at the start of a justified
  paragraph, a pull quote in italics set in both sides, a link in a
  sentence, small print), ten replacements: the quote re-breaks inside
  its indents, the link keeps its underline and colour, the small print
  stays justified. Put right:
  the bold dateline made longer was narrowed beside plain words spread
  10pt apart (and rent.pdf's bold name was narrow again since its
  pieces were told as justified): a justified piece's stretched spaces
  give way before any letter is narrowed. The room a piece has counts
  the justified pieces after it by their words alone (`roomFor`'s
  `tail`), as the row's fit does (`rowFit`'s `nows`); a justified piece
  pushed along its row still ends where it did — it's as much narrower
  as it was pushed (`style.shove` is the amount; the look's `spread`
  and the save's `justTo`); and `reflow` counts a justified piece
  before the row's first changed one as wide as it is on the page (it
  doesn't move: by its words alone the row "fitted").
  "LEEDS" → "MANCHESTER", both typed in capitals from the dateline,
  made every "Leeds" on the page "MANCHESTER": words and replacement
  both all in capitals (three letters and more), the new ones take the
  case of what they replace where that isn't in capitals (`cased`).
  Left: a pushed justified piece's dashed outline on screen is as wide
  as it was (it reaches past the margin; the words are right).
- Meeting minutes from Word (python-docx → LibreOffice, scratch
  `mkmin.py` → min.pdf: "Present:" / "Apologies:" in bold with their
  words a tab on and a hanging second line, numbered items whose bold
  heading runs into a justified paragraph, a grid of action points,
  "Next meeting:"), ten replacements. Put right:
  a table cell's last words went down into the cell under it: `reflow`
  never runs on over a level rule between two rows (`under`: one of the
  page's `rules` between the baselines, starting left of the row);
  the names after "Present:", made longer, were narrowed where their
  own second line stood under them: the guard against stacked lines
  (the block's widest row, the line under starting with a capital)
  doesn't hold under a label on the row's line (`hung`);
  a bold heading run into a justified paragraph ("1.  Minutes of the
  last meeting.") had its letters stretched 8% to its old width, and
  the words after it ended 9pt short of the margin: the pieces before
  a justified one on their row are told as justified too, once it is
  (a pass after the just-by-spacing one; `js1`: every space of the run
  widened, by whatever);
  a line stretched by a hair (5 thousandths a space, every space alike,
  five spaces and more) is justified too (`js`): changed, it alone came
  back ragged in the middle of its paragraph — and a same-width swap
  in such a line lost half a point along it (word.pdf: 5 justified
  lines for 2, its round trip 16 lines off for 20).
  A pushed justified piece's outline on screen is as much narrower as
  it was pushed (`styled`). Spaces are counted one by one where a
  justified line's room is shared out (two spaces in a row are two).
  Left: "2.  Budget…": pdf.js gives the two spaces after the number as
  one, and the heading's words stand 2.5pt left after a change; a cell
  given far too many words is set tiny (`over`).
- The lines told as justified, looked through on 21 files (scratch
  `jv.py`: each `just` line's end against the lines around it): the
  hair rule takes no ragged line. One old fault showed: two lines of a
  table's cell in min.pdf ended 0.6pt from each other and were
  "justified by a neighbour" — changed, their words were spread to the
  cell's old width. The flush rule isn't for a line set in one run with
  a space left as it is: a hair of kerning somewhere in the run (moves
  of 2 thousandths and under, or a run with one space unmoved: the
  runs' `loose`) isn't a stretch.
- A quotation from a spreadsheet (openpyxl → LibreOffice Calc, scratch
  `mkq.py` → quote.pdf: a merged title cell over a grid, amounts with
  thousands at the right of their cells, a totals block, wrapped notes
  in a merged cell), ten replacements: codes, descriptions (narrowed
  inside their cells), amounts (right ends kept), the white headings on
  their dark fill and the notes (re-broken) come out right. Put right:
  the title, in Caladea Bold, given figures its subset hasn't, came out
  in Playfair's thick and thin: the display serif is never a stand-in
  (`closestFace`, with Poppins and Montserrat) — Times-Bold now;
  and it stood off-centre, grown rightwards: a few words alone on
  their row whose middle is the middle of all there is on the page
  (from the leftmost line's start to the rightmost's end), set in two
  ems and more on both sides, are centred (`markAligned`'s last rule:
  five words at most) — a sheet set to the left of its paper has no
  other line with that middle, nor the page's.
- The stand-ins, swept (scratch: "the" → "the & Q7é ŵ ж 中" on files
  with embedded fonts, then `pdffonts` on the save): DejaVu Serif →
  Merriweather, Carlito → Lato, Caladea and the Liberation faces → the
  standard font or the PDF's own where it has the letters. What it
  showed: the save failed outright — "couldn't save: WinAnsi cannot
  encode "ŵ"" — whenever a changed line held a letter the standard
  stand-in can't write and the line was written in two fonts (`mixed`:
  the PDF's own for the letters it has): the line as typed was measured
  in the stand-in first. It isn't measured there when it's mixed; the
  letters neither font has are "?", as said in the toast.
- Saves that fail, hunted (scratch `fs.mjs <file> <find> <replace>`:
  SAVED, or FAILED with the toast): "the" made nothing, an emoji with a
  joiner and a tab, 300 letters, three spaces, Hebrew words, signs
  ("ﬁ ½ € ’ — … ☑ →"), and every "." and every "e" taken out — on
  files from pdf-lib, ReportLab, LibreOffice (Writer and Calc),
  Chromium (a letter-spaced one too) and a turned page: every one
  saves.
  A letter the font hasn't is written in plain letters where it has a
  plain form (`plainOf`, in `encodable`): a ligature typed or pasted
  ("ﬁ" → "fi"), a fraction, a circled or full-width figure, a minus
  sign ("−" → "-"), an arrow ("→" → "->") — "?" was written. Such
  letters aren't flagged as lost.
- Saves after changes made by hand (scratch `hs.mjs <file>
  style|dup|add`: a line typed in with odd letters and made bold,
  italic, underlined, struck and highlighted; a line changed and
  duplicated eight times; new lines typed at the top, off the right
  edge and at the foot with an emoji and Hebrew) on six files of four
  makers: every one saves, and the styled line reads right.
  The stand-ins, the rest of the sweep (chrome4, news, ds, recipe,
  prog, pr, menu): bold lines get a bold stand-in, italic an italic,
  at the size of the lines around them.
  What the sweep showed in news.pdf: its last paragraph — two lines
  under a picture — ran on across the sidebar beside it, to the page's
  margin. A paragraph of one or two lines has its story's column
  (`columnOf`: the column of the rows in its font and size that start
  where it does, when it fits in it as it is).
- Opens and saves that might fail, the rest (scratch `op.mjs <file>`:
  what's shown and said): an empty page, 300 empty pages (5.6s), a
  1 × 1pt page, a 40 × 20pt one, a page 5m wide, a password-protected
  PDF ("is password-protected"), one locked against changes, a file cut
  in half, junk and an empty file ("isn't a PDF this can open") — all
  said plainly, nothing thrown. A form's field and a scanned page's
  read line changed to odd letters, by replace all and by hand: saved.
- A school report (python-docx → LibreOffice, scratch `mksr.py` →
  sr.pdf: a centred title, two grids, a teacher's comment wrapped over
  five or six short lines in each row's cell, a justified paragraph, a
  signature line), ten replacements: all in place but one — a comment's
  line made longer ("times tables every") was set tiny in the middle
  of its cell, the lines under it short. A narrow column's rows are
  re-broken too (`reflow`): three rows and more one under the other,
  the row under going on in small letters — such a row needn't hold
  five words nor reach most of the way across (three or four words a
  line, the next word is often a long one), only have been wrapped by
  the page. The comment re-breaks inside its cell; chrome2.pdf's
  three-line cell does too (its round trip settles on other breaks: 6
  lines off for 0). A cell with no free line still narrows its words.
- The narrow-column rule, tried on what looks like one and isn't
  (scratch `mklist.py` → lists.pdf: a list of ingredients, a poem, a
  glossary, a code listing, tags, a narrow note — all in small
  letters, one under the other): it ran them into one another ("plain
  white / flour, sifted / twice baking / powder", the poem's lines, the
  code's). It holds only in a table's cell now — an upright rule close
  on each side of the row (`celled`, by the page's `walls`): by their
  words a list's short entries and a cell's wrapped lines are alike.
  The lists stay lists; sr.pdf's comment still re-breaks in its cell.
- lists.pdf, the rest (entries made longer and shorter, by every
  re-breaking rule): the lists, the glossary and the tags keep their
  lines. Two faults, both older than the narrow-column rule: a code
  listing's line made shorter took words up from the line under it
  ("total = 0 count = count +" / "1"), and a poem's line made longer
  ran on into the next. `reflow` leaves fixed-width lines alone
  (Courier: a listing), and re-breaks a ragged block only when the page
  wrapped it: every row of it but the last is full — the first word of
  the row under wouldn't have fitted on it (within 3% of the column).
  One row with room for that word says the lines end where their words
  do: a poem, a list of long entries, lines broken by hand.
  Round trips after it: word2 4 lines off (12), word 12 (16), chrome4
  16 (20), news 3 (7); the rest as they were.
- Slides from a presentation (python-pptx → LibreOffice Impress,
  scratch `mkpp.py` → pp.pdf: 720 × 540pt pages, a centred title and
  subtitle, bullets at two levels in 28 and 24pt, a text box turned
  12°, a small footer), ten replacements: titles keep their middles,
  the turned box and the footer change in place, sub-bullets stay
  under their bullets. What it showed: a bullet of two lines made
  longer was narrowed with its second line half empty — the rule of
  the round before ("every row of a ragged block is full") took the
  next bullet's line for proof the block wasn't wrapped. Only two rows
  of one sentence count there: the row under starts where the row
  does, in small letters (or a figure), and the row doesn't end a
  sentence. The bullets re-break; lists.pdf's lists, poem and listing
  stay as they are; rl8's blocks, news.pdf's quote and pr.pdf's
  paragraphs re-break as before.
- The re-breaking rules have a check of their own (scratch `rb.sh`,
  run inside srv.sh: "rb: N ok, 0 failed"): pages that must not
  re-break (lists.pdf's entries, poem and listing, longer and shorter;
  form2's options; cv.pdf's bullets after a round trip) and pages that
  must (pp.pdf's bullet, sr.pdf's cell, rl8's blocks, news.pdf's quote,
  gl.pdf's hanging entry). Run before any change to `reflow` is kept.
- A glossary and index page (Chromium, scratch `mkgl.mjs` → gl.pdf: two
  columns of entries with hanging indents — a term in bold, a dash, a
  definition on two or three lines —, an index with dotted leaders),
  ten replacements: the entries re-break inside their indents. Put
  right: an entry of two lines whose term was made longer had its
  second line narrowed and set small with a third of the column free —
  by its two lines alone the longer one was "the column". With a
  hanging indent (its lines after the first start further in) an entry
  of one or two lines has the column of the lines that start where its
  own do, in its font (`edgeOf`).
  And, found by rb.sh: cv.pdf's one-line bullets ran into one another
  on a second save — "…from 3.9 to 4.6 Set up the" / "design system
  used by 14 teams Hired and managed five designers" (the first bullet,
  long since the first save, was re-broken as a paragraph down through
  the next two). A list mark from a symbol font is no line of the
  page's, but where it stands is kept (the page's `marks`): `reflow`
  never runs on into, nor takes words up from, a line with a mark
  just before it.
  Left (DL): the index's dotted leaders are rules: a term made longer
  is written over the dots.
- The round trips' differences, read one by one (rl7, rl8, word2,
  chrome4, ds, after cv's): other line breaks only — a paragraph comes
  back a word narrower or wider; chrome4's hyphenated words whole. (ds's
  warning looks wrong in `pdftotext -layout` — the ⚠ sits between two
  baselines — and is right on the page.) Small capitals a browser drew
  read "The" before a change and "THE" after (the letters are written
  as the capitals they are).
- Dotted leaders drawn as dots (a browser's dotted border is a row of
  tiny filled squares: gl.pdf's index): `picturesOf` gathers them
  (`leaders`: six dots and more in a row, their pitch, size and
  colour; kept on the page). In the save, where a changed line's new
  words reach over the leader beside it the dots are covered, and
  where they stop short of it dots are added at the leader's own
  pitch — for the words before the leader and for the page number
  after it (held by its right end). "kerning pairs" made longer was
  written over its dots; "ligatures" made "lig." left a gap.
  Left: on screen the gap after a shortened term shows no new dots
  (the save has them); a leader drawn as one dashed stroke isn't
  handled.
  (The 120-page file's times on the build machine drift: 2.5s one
  hour, 4.2s another, the same for a build ten commits old — compare
  two builds in one sitting.)
- A Word document of every kind of list (python-docx → LibreOffice,
  scratch `mkli.py` → li.pdf: bullets, numbers, bullets nested two
  deep, entries starting with a typed dash) and a bilingual page
  (Chromium, `mkbi.mjs` → bi.pdf: English and French side by side in a
  table's cells, justified, with « », narrow no-break spaces before
  ; : ? and "12 €"), ten replacements and a round trip each: every
  entry stays its own, the French spaces and signs are kept, same-width
  swaps move nothing. Nothing to put right; li.pdf's entries are in
  rb.sh (19 checks now).
  Tried and taken back: keeping the two spaces after a heading's number
  ("2.  Budget…": pdf.js gives them as one) from the run's own words —
  one heading came out right, another moved 2.4pt where it had moved
  0.9. Left as it was.
- Find, typed as a person would (scratch `fq.mjs <file> [-w] <words>…`:
  what's counted and which lines are marked) on an invoice, a contract
  and a school report. Numbers in other forms, codes without their
  spaces, phrases over a row's cells and down two lines, a hyphenated
  word: found. Two things weren't, now put right:
  a phrase down three lines and more — a table cell's wrapped comment,
  a narrow column: "check her spelling of" / "longer words before" /
  "handing work in." — wasn't found at all (`chains`, beside `spans`:
  from a line whose end could start it, down the nearest lines under it
  of its size, eight at most, only when the whole second line is in
  what's looked for; `replaceDown` in findText.js). Every line is
  marked, it counts once, and it's replaced across them: each line takes
  its part of the new words by its part of the old ones (as many words:
  each keeps its count), fewer words than lines fill from the top, the
  full stop after the phrase goes with its last words; then the cell or
  column re-breaks (`proven2` for each pair). One undo step in replace
  all; "replace" takes the chain the line is in.
  A close match (punctuation left out) is looked for down two lines and
  down several too (`spanPass(true)`): "typography with two rounds of
  revisions" where the page has "…typography, with two rounds of" /
  "revisions…", "payment of commercial debts interest act" over
  "…Commercial" / "Debts (Interest) Act 1998.".
  Left: a phrase that crosses both a bold word and a line's end (a row
  of pieces, then the next line: "the Supplier and Northwind Consulting
  LLP"); a date in another form ("19/07/2024" for "19 July 2024") isn't
  found — not built unasked.
  The full pass of every script (the other tabs' too) before it: all
  pass; r35's one failure is its own (it reads the stats' numbers
  twice), r32–r34 want fonts.googleapis.com, which the build machine
  can't reach, e25 needs arguments, r53 / r57 need 270s each.
- A phrase that runs from a row of several pieces on to the row under
  it — a sentence with a bold, italic or linked word in it, wrapped by
  the page: "(the “Supplier”) and" + "Northwind Consulting" / "LLP" +
  "of 7 Harbour Road…" — is found and replaced (`wrapPass`, after the
  rows' own; `flowsOf`: every line of the page as a row, one piece or
  several, with the row under it — the nearest lower one of its size
  lying under it sideways, kept per page). The two rows' pieces are
  taken as one row's would be (`alongHits` / `putRow`, a space between
  the rows): every piece holding part of it is marked, the replacement
  is shared out by words when it has as many (the bold words still
  bold, each row keeping its own), else it goes in the first piece.
  Only a row whose end could start the phrase is tried; two plain lines
  stay `spans`' (not counted twice); as a close match too. The lower
  row's first words don't start with a space (`wrapAt`). contract.pdf's
  "Northwind Consulting LLP" → "Southwind Advisory Partners LLP" over
  the line's end, rl9.pdf's "lower than planned, though the delay" over
  an italic run, a comma and a coloured one. big.pdf's replace all is
  as fast (3.6s).
  Left: with the lower row's first piece emptied in a justified row,
  the next piece starts 2.7pt in from the row's start (a try at moving
  it up in the pushes changed nothing and was taken back); a phrase
  over three rows of pieces isn't found (`chains` are plain lines).
- "· matches N" against a count by hand (`pdftotext <file> - | tr "\n"
  " " | grep -o -i <words> | wc -l`: "the", "and", "of", "to" and
  phrases of two to four words, on word, word3, rl9, contract, sr, inv2,
  chrome2, chrome4, news, gl, rent): the same everywhere but one — no
  phrase is counted twice by the lines' own matches, `spans`, `chains`,
  the rows and `wrapPass` together. (rent.pdf's "to": 7 by hand, 6
  here: "set-" / "off" reads "setoff" to pdftotext.) The one: rl9.pdf's
  "on the next page", five of six — its sixth runs from the first
  column's foot to the top of the second, which starts higher than the
  first (a heading over the first column only), and is a paragraph's
  short last line. `spans`' next column: when no line level with this
  column's top takes the phrase on, the lines to its right with none
  of their size over them, higher than this one, are tried (leftmost
  first; the phrase must go on in it); and a column's top line may be
  shorter than this column's (not half as wide again).
  Enter in the find box goes once to each match (`heads`: a line
  holding the words, the first line or piece of a phrase that runs on),
  not once to each line a phrase is on — three presses for one match
  down three lines. "replace" takes the whole phrase in one step, goes
  on to the next, and each is one undo (scratch `k1.mjs <file> <find>
  <replace>`: Enter, Enter, replace, replace, undo, undo, redo — what's
  current, marked and changed after each).
- A close match's marks stay when it's replaced (`marked`, through
  `cased` in findText.js — so in a line, down the lines and along a row
  alike): the words found have marks at their edges that weren't typed
  (“Services” for "Services", "(12" for "12", "Carter," for "carter").
  Where the new words are as many as the old ones and the ones typed,
  each takes the marks its old word had where the typed one had none:
  "Services means the design" → "Works means the planning" gives
  “Works” means the planning (the closing quote was lost), "thirty 30
  days written notice" → "sixty 60 days prior notice" gives "sixty (60)
  days’ prior notice", "olivia carter accounts" → "jane doe finance"
  "Jane Doe, Finance". Not as many words: it goes in as typed, as
  before. To take a mark out, type it in the find box (then it's no
  close match). Marks inside a word (a date's, a code's) are the new
  word's own.
  The current match is marked stronger on every line and piece it's on
  (`phrases`: each head's other ids; `currentAlso`), not only its first.
  Probed and right as they were: wrong or missing accents ("Musee",
  "cote", "Etudiants"), straight for curly quotes and apostrophes, two
  spaces, a space typed last or first, whole words with a phrase over a
  line's end or down three lines (no part-words), and rl9.pdf's "on the
  next page" → "overleaf" → back: six of six each way. (Back again in a
  saved file the row is narrowed where "page." could go down: after the
  save "…overleaf." ends its line with a full stop, short — a
  paragraph's last line to all appearances.)
- A utility bill (Chromium, scratch `mkbill.mjs` → bill.pdf: white
  words on a coloured band, a usage table with wrapped cells, a bar
  chart of rectangles with small figures over them, a tear-off slip
  with the account number again, small print justified in two columns),
  a tagged PDF/A (LibreOffice with `UseTaggedPDF` and
  `SelectPdfVersion` 2 → tg.pdf) and a court's judgment (LibreOffice
  from `judg.html` → judg.pdf: centred headings, parties in a table
  without borders, numbered paragraphs, a block quote set in, italic
  case names, raised footnote marks, footnotes under a rule), ten
  replacements each. The bill came out right all through (the band's
  words stay white, a cell's two lines made one, the chart's figure,
  the small print re-broken over its columns). The tagged file keeps
  its structure tree, language, metadata and marked content after a
  save and reads right (new words are written outside the tags; no
  validator on the build machine to say more). The judgment showed one
  thing, put right:
  the judge's name under "Before:", centred, was "flush right" — one
  line somewhere on the page happened to end where it does — and made
  longer it grew leftwards, off-centre. A line centred among centred
  lines is centred (`markAligned`'s `amid`, before the flush-right
  rule): two lines and more share its middle, more than share its
  start or its end (one at most), and one of them is close by, or
  there are three, or the middle is the page's. "Hearing dates: …"
  (one line starts where it does) is centred now too, and paper.pdf's
  title's second line. The eighteen older files' marks are as they
  were; rb 19 ok.
  Left: paragraphs numbered "[3]" with a run of no-break spaces after
  the number in one run of text (HTML's way; a word processor's tab is
  a gap between runs and is parted): pdf.js gives the spaces as one,
  and changed, the words start right after the number and the line is
  no longer justified (as min.pdf's two spaces, far more visible).
- A paragraph's number in brackets, and a clause's "1.1", are list
  marks too (`cells`' `marked`: "[3]", "[12]", "2.1", "1.2.3" beside
  "(a)", "(ii)", "3."): a run of their own with the words a tab's width
  on — in judg.pdf four no-break spaces between, each set as a run of
  its own — they were one line with their words ("[3] The Defendant
  relies on…"): changed, the words started right after the number,
  12pt to the left, and the justified line came back ragged. Parted,
  the number never moves, the words keep their start and are told as
  justified. Two things in the way, put right: the mark's own width,
  when its run doesn't say it, is reckoned for the mark (not for the
  space set as a run just before the words); and the words are found in
  the line by their first word's start, not their first four letters —
  a letter the run can't name comes as a gap ("Mr  ohn" for "Mr John").
  Same-width swaps in paragraphs [3], [4], [5]: nothing moves. Only
  judg.pdf's lines change (51 for 46); the eighteen older files' marks
  and justified counts, txt and rb (19) as they were.
  (min.pdf's "2.  Budget…" is another case — two spaces inside one run
  — and is as it was.)
- An airline's e-ticket (Chromium, scratch `mktkt.mjs` → tkt.pdf:
  airport codes in 22pt bold, times in bold, a letter-spaced booking
  reference, a fare table, bullets in small print) and a laboratory's
  report (LibreOffice from `lab.html` → lab.pdf: patient details as
  "label: value" lines in a table without borders, two ruled tables of
  results with units and flags in bold red, a justified comment), ten
  replacements each. The ticket came out right all through. The report
  showed two things, put right:
  "9 µg/L" in a changed line was saved "9 ?g/L": pdf.js reads the
  page's micro sign as the Greek mu, which the standard fonts haven't;
  a mu is written as the micro sign where the font has that (`PLAIN`
  in `plainOf`);
  "Patient: CARTER, Olivia" made a longer name was narrowed and set
  small with half its cell free: the three lines under one another —
  "Patient: …", "Date of birth: …", "NHS number: …" — passed for a
  paragraph, its column as wide as the longest of them (`columnOf`:
  two "prose" rows of five words reaching most of the way across).
  Lines that start with a label (up to three words and a colon) are no
  prose there. rb 19 ok; word / word2 round trips as they were.
  (RW, looked at again: a row that ends in an italic or bold piece
  can't send that piece's words down into a plain piece under it, and
  the plain words before it can't pass it — narrowing is all a change
  of words can do. It needs pieces that change rows: the design PM
  waits for, too.)
- lab.pdf, the rest (its ruled tables, the header at the right, the
  comment): results in their right-held cells, flags, units and the
  re-broken comment come out right. Two things put right:
  a phrase down two lines replaced by another number of words is shared
  out between the two (`replaceAcross`): each line takes its part of
  the new words by its part of the old ones, one word at least each —
  it all went on the first line. "Report date: 21 March" / "2024",
  flush right beside the laboratory's name, given "Thursday 21 March
  2024", was narrowed into the name with its second line empty; now
  "…Thursday 21 March" / "2024". inv.pdf's "John Smith" → "Dr. Jane
  O’Neil-Smith" over a line's end is "…go to Dr. Jane" / "O’Neil-Smith,
  who handled…". One new word for a phrase, or none, still goes on the
  first line, the comma after it with it;
  a word broken after a slash at a line's end, nothing added — a unit
  in a narrow cell, "mL/min/" / "1.73m²", a web address — is found
  whole and replaced across the two (`SPLIT` beside `BREAK` in
  findText.js, through `brokenWord`): it wasn't found at all.
  Left: the comment's last line, made a line longer with "Authorised
  by" two lines under it, is narrowed to 75% (no room to wrap).
- The wrap is tried sooner: when a changed line would be narrowed
  enough to show (under 90%) and there's a line free under it, it goes
  on two lines at full width (or as little narrowed as gets every word
  in) — the wrap was only tried once 75% wasn't enough, so a
  paragraph's last line given a line's worth of words stood at 76% over
  an empty row (lab.pdf's comment). With nothing free under it, it's
  narrowed as before. rb 19 ok.
  Round trips after the sharing rule in `replaceAcross` ("the" → "the
  very" → back): word, rl4, chrome2, contract come back to their own
  words (lost.py), the lines differing as before (16, 0, 6, 4).
- A bank's mortgage offer (LibreOffice from `mort.html` → mort.pdf: a
  key-facts table of label / value rows, justified conditions numbered
  1. 2. with (a) (b) under them, amounts in bold inside sentences, two
  signature columns), ten replacements. Amounts, dates, the solicitor's
  name over a line's end, the bold figures: right. One thing put right:
  a justified paragraph of two lines made one — its words made shorter,
  the second line's all taken up — was spread across its column with
  gaps a word wide: it's the paragraph's last line now. A line whose
  line under it gave up all its words isn't spread (`lastNow`: by the
  page's rows and the row under each, `flowsOf`, worked out from the
  changes; `lookOf`'s `spread` and the save's `justTo`), and a line
  whose new words end a sentence is spread only when they fill 85% of
  its width (`justFill`; 60% otherwise, as before: a narrow column's
  lines of three or four words fill two thirds of it — at 85% for all,
  chrome2.pdf's round trip went from 6 lines off to 22).
  The sooner wrap looked at on older probes (lo3, stmt, news, form2,
  cert): cells, boxed values, headings and centred lines as before.
  Left: lines LibreOffice spreads word by word across the page — a
  justified paragraph's line ended by a line break ("Mr John Smith and
  Ms Olivia Carter" over an address, judg.pdf's "In the High Court of
  Justice"): the gaps are far over the 2em a justified line's words may
  stand apart, so each word is a piece; a phrase replaced over them
  goes into the first, narrowed and set small, and the old run stays in
  the file under its cover. One run with every space widened alike
  (`js`) should make them one line whatever the gap.
- A line a word processor spreads right across its column — a justified
  paragraph's line ended by a line break (Shift + Enter): mort.pdf's
  "Mr John Smith and Ms Olivia Carter" over an address, "Total amount"
  in a cell, judg.pdf's "In the High Court of Justice" — is one line
  (`justified(lines, runs)`'s `oneRun`: words of one run of the page's
  text are joined however far apart, three and more evenly set or two;
  the page writes it as one run with the same big move at every space).
  Each word was a piece of its own: a name replaced over them went into
  the first piece, narrowed and set small, and the old run stayed in
  the file under its cover. Such a line is `just.hard` (a gap of 2em
  and more): spread to its width again whatever its new words fill, as
  the lines beside it are (not `justFill`, not `lastNow`), and never
  re-broken (`reflow`'s `fixed`: joined to the address lines under it,
  the three came out as one). A same-width swap in it moves nothing;
  the old words come out of the file. judg.pdf 46 lines for 51; the
  eighteen older files' marks, justified counts and line counts, txt,
  rb (19) and the round trips of chrome2 / word as they were.
  A word in capitals — "MR JUSTICE SMITH" found by "Justice" — takes
  its replacement in capitals when that's typed in ordinary case
  (`cased`: six letters of capitals; it wanted two words): it came out
  "MR Jutsice SMITH".
- Round trips of the newer files ("the" → "the very" → back): mort,
  judg and lab come back to their own words. mort.pdf's numbered
  conditions came back wrongly broken — "3. If you repay … you must
  pay an" spread wide, "early repayment charge of 3% …" narrowed under
  it: saved once, an entry is a full justified first line, a short last
  line and the next entry under them, and its first line — written by
  this editor, far longer than the other two — didn't count as the
  column's edge (`edgeOf`, `columnOf`: "one row far longer than the
  next longest, of this editor's writing, isn't the edge"), so made
  shorter again it sent its last words down. A justified line at full
  width is the edge by its nature (`flush`: `just` and not narrowed).
  mort.pdf: 0 lines off (8); the others as they were (word 16, word2
  12, chrome2 6, rl9 4, rl8 7, contract 4, cv 0, li 8, lab 6, judg 3:
  other line breaks only); rb 19 ok.
- Round trips of rent, pr, min, paper, news ("the" → "the very" →
  back): every word back (rent's "set-off" as before), lines off 6, 4,
  4, 13 and 8, other line breaks but for news.pdf. Its sidebar's two
  entries — "8 April — Work starts on the very sea wall", "20 April —
  Spring fair on the very green," — were each narrowed to the box's
  edge by the first save, so ended alike; opened again, each was
  "justified by the other" (the saved column's rule: a narrowed line
  ending where a narrowed or justified one of this editor's does), and
  changed back one was spread out word by word. That rule wants one
  justified line ending where the line does, or two narrowed ones (a
  pair alone tells nothing), and a ragged line near it in whatever
  typeface says no (the lines a save left alone are in the PDF's own).
  word3.pdf's saved columns still come back flush (2 lines off);
  chrome2 6, rl4 0, word 16; the justified counts of the eighteen
  older files, rb (19) as they were.
  Left: news.pdf's paragraph beside the drop capital comes back a line
  longer — the first save leaves its old last line ragged over a
  wrapped "cranes are on site." (a last line made longer goes on two
  lines: the first of the two isn't justified, and the second is a line
  of its own once saved).
- A justified paragraph's last line made a line longer: the first of
  the wrap's lines reaches the column's edge as the lines over it do
  (`wrapped`'s `flush`: the line over it — wherever it starts: beside a
  drop capital, a first line's indent — is justified; the look takes
  the line as `just` to that width, the wrap's other lines keep plain
  spaces (`word-spacing: normal` on `.pdf-wrap`), the save's `justTo`
  is `flushTo`). It stood ragged over its new line in the middle of a
  flush paragraph (lab.pdf's comment, news.pdf's first paragraph).
  Screen and save agree (scratch `sc.mjs <file> <find> <replace>
  <regex of a changed line>` → sc.png: the screen round that line).
  news.pdf's round trip 7 lines off (8), the paragraph on four lines
  again.
  Round trips of the rest: tkt 0, bill 10, ds 5, recipe 20, prog 4,
  menu 2, rep2 0, sr 0, gl 18, ls 10 lines off — every word back, the
  differing lines read and the pages looked at (bill's small print: a
  sentence gone from the first column's foot to the second's top; gl's
  entries a word narrower): other line breaks only.
- The full pass again (every scratch script: r2–r72 for the other tabs
  too, e1, f3 45 ok, find, find2, col, txt, the al / jc / line-count
  baselines, rd / mk / ra): all pass; the known script-side ones as
  before (r35, r32, r20's 401; r23 / r46 / r48 want 120s).
  A club's notice from Word (python-docx → LibreOffice, scratch
  `mkbrk.py` → brk.pdf: lines ended by line breaks, a justified
  paragraph with a break in its middle, an agenda with a right tab and
  a leader of dots to the time, subscriptions at a decimal tab), ten
  replacements: the paragraph re-broken across its break, the leaders
  made up again, the amounts at their decimal point. One thing put
  right: the agenda's lines — "Any other business......" up to the
  time — all end where their dots do, so each was "justified by a
  neighbour"; the time made longer, the dots were made up again and the
  words spread out over the line's old width, the dots running into
  the time. A line that ends in a leader isn't justified (the open,
  before `markAligned`). menu.pdf's prices still end at 510.35 and its
  round trip is 2 lines off; the eighteen older files' justified
  counts, rb (19) as they were.
- brk.pdf, the rest: same-width swaps in a subscription's amount at
  its decimal tab, an agenda line, its time, and the justified
  paragraph either side of its break move nothing (kw.py's "moved" on
  an agenda line is pdftotext cutting "officers.....8.10" another way:
  the places are the same). Its round trip brought the agenda's lines
  back a dot short of their times — the room for the dots, reckoned
  from a line saved once, came a hair under a whole dot: a dot that's
  all but there counts (`reflow`'s first pass: + 0.2 of a dot). The
  dots back as they were (104, 117); brk.pdf 4 lines off (the
  paragraph's break a word on); word3's leaders and round trip (2) as
  before; rb 19 ok.
- A product manual's page (Chromium, scratch `mkman.mjs` → man.pdf:
  numbered steps beside pictures, keys set in small boxes inside a
  sentence, a warning box, a parts table, justified specifications in
  two columns, a footer of three pieces) and a property listing
  (`mkhome.mjs` → home.pdf: a tag on a picture, an address in a large
  serif with the price at the right in 22pt, a grid of four facts, a
  description in two justified columns, an energy chart of coloured
  bars, an agent's card), ten replacements each. The manual came out
  right all through (a key's word fitted inside its box) and comes back
  line for line from a round trip. The listing showed one thing, put
  right: the address made longer and the price beside it — held by its
  right end, on another baseline — made longer too were written one
  over the other: the room a line has up to what stands beside it
  (`roomFor`'s `beside`) reckons with a right-held piece as long as its
  new words make it. The address is narrowed to stop short of the
  price. home.pdf's round trip: 4 lines off, every word back.
- Both sides changed (two things beside each other each made longer in
  one go) on older files: tkt.pdf's airports left and right, inv2's
  company name and the invoice's number, slide.pdf's footer pieces,
  cert.pdf's two signature blocks — each keeps to its side. bill.pdf's
  band showed one thing, put right: the company's name in white, made
  too long for the room before the phone number beside it, went on two
  lines, the second off the band's foot — white on the paper. Words on
  a dark ground (the change's `bg` under 540 of 765) don't wrap: they're
  narrowed and set smaller, as a line with no room under it is. rb 19
  ok.
- A page dark all through (Chromium, scratch `mkdark.mjs` → dark.pdf:
  light words on #14161a, a justified paragraph with a link, a table
  with coloured pills, a card), ten replacements: inks kept, covers in
  the ground's colour, the table and the pills right. "Words on a dark
  ground don't wrap" was too much there — a line given a line's worth
  of words was set tiny on one line with the page free under it: the
  wrap is allowed where the ground at the new line's foot is the
  line's own (`sampleColors` at 2.05–2.35 line heights down, the
  colours within 45 of 765), read only when a wrap is wanted. bill.pdf's
  band still keeps its name on one line (the foot would be on the
  paper); quote.pdf's white headings are fitted inside their dark
  cells. dark.pdf's round trip: 10 of 15 lines off, other line breaks.
- The screen on a dark page (scratch `dk.mjs <file> [regex of a line]`
  → dk1.png: find's tint and the current match; dk2.png: after a
  replace all, a line selected): the tint and the stronger mark show,
  covers are the ground's colour, the changed lines' dashed outlines
  show. The selected line's outline didn't — it's near-black, "the
  page's own ink" on white paper: a white line just outside it
  (`.pdf-text-item.selected::after`, `.picked`, `:focus-visible`: a box
  2px out, 1px white — not a shadow: a changed line's shadow is its
  cover's) shows on a dark page and is nothing on white. ed, r7, r57
  (idle: no frames) as they were.
- The harsh probe ("the" → "the very long-awaited" everywhere, saved
  and looked at) on word, rl8, contract, lab, mort. Paragraphs with a
  line free under them grow by it (lab.pdf's comment: four lines for
  three). word.pdf's two paragraphs gain 40% with a heading or the next
  paragraph right under them: their rows are filled to the margin and
  what's left over lands on one row, set small and past the margin
  (measured from the save: `pdftotext -bbox`, each row's reach — the
  picture, cropped, made full rows look short). That's the fitting's
  limit, not a row that could have sent words on.
  mort.pdf's two signature lines, side by side and both spread across
  their cells (`hard`), showed two faults, put right: written in a
  stand-in (the new words had a hyphen the subset hasn't) they came
  out letter-spaced — "S i g n e d  f o r" — since a hard line's words
  as the page gives them reach to the next word, and the stand-in was
  fitted to that as to letter-spaced print (no `fitWidth` for a hard
  line, in the look and in the save); and changed together they were
  fitted as one sentence, both narrowed and set small — 11pt apart
  they "ran on" from one another by a justified row's 1.6em (`follows`
  is never true of a hard line). Both at full size, spread as they
  were. mort's round trip 0, judg's 3, rb 19 ok.
- The stand-in path swept (scratch `tz.py <saved>`: every line the save
  wrote narrowed, stretched or letter-spaced, with its font and size):
  "the" → "the «x»" (letters the subsets haven't) on thirteen files of
  LibreOffice's and Chromium's — nothing letter-spaced, nothing fitted
  wrongly; the narrowed lines are lines that grew.
  An invitation (Chromium, scratch `mkinv.mjs` → invite.pdf: every
  line centred, capitals letter-spaced 3pt, names in 30pt italics),
  ten replacements. Put right:
  a line of letter-spaced capitals was a "justified line" — its words
  stand evenly apart by their spacing — so its new words were spread to
  the old width, a word's width between them: words joined by
  `justified` aren't `just` where the line is letter-spaced (`letter`
  0.1em and more; the open);
  and it was "flush right", not centred: a letter-spaced line's width
  takes in the space after its last letter, so its middle is half of
  that off the other lines' (`markAligned`'s `midOf`; `rowMid`'s end);
  a short word set letter by letter ("AT TWO", "O'CLOCK": under eight
  letters) is told as letter-spaced by two gaps;
  the page's letter-spacing is kept in a stand-in too (the save's and
  the look's `fit.track`) and in a line written in two fonts (`mixed`:
  `Tc`, and each run placed by it) — the new words came out unspaced
  beside spaced ones;
  a phrase over two rows of pieces replaced by another number of words
  is shared between the rows as it is down two plain lines
  (`replaceAlong`'s `wrapAt` / `split`: the upper row's first piece of
  it and the lower row's first): "AT TWO" / "O'CLOCK" given six words
  had them all on the upper row.
  Left: that upper row is two pieces centred as one; it isn't told as
  such (its first piece starts at the page's own margin, where other
  lines do), so "AT HALF PAST THREE" grows rightwards and is set small.
  ls.pdf's swaps and round trip (10), the eighteen older files' marks
  and justified counts, txt, rb (19), the find checks as they were.
- invite.pdf, the rest. The middle of a letter-spaced line had been
  put right the wrong way: a browser centres such a line with the space
  after its last letter, which the width as read leaves out, so its
  middle is half a letter's spacing further RIGHT (`midOf`, `rowMid`'s
  end: + `letter` × size, not −). With that the card's spaced lines
  have the page's middle, and its row of two pieces — "TWO THOUSAND
  AND TWENTY-FOUR ·" + "AT TWO" — is held by its middle as one
  (`rowMid`; a row may start at the page's own margin where three
  centred lines and more share its middle: `among`): "AT HALF PAST
  THREE" at full size, the row centred, where it grew rightwards and
  was set small.
  Two centred lines as wide as each other (the venue's address and the
  dress code) weren't centred — each starts and ends where the other
  does: on the page's own middle such twins don't count against it
  (`markAligned`'s `twins`; not elsewhere: a column of amounts as wide
  as each other is that too, and came out "centred" in four of the
  baseline files when tried for every middle).
  invite.pdf's round trip: 0 lines off. The eighteen older files' and
  the eleven newer ones' marks, justified counts, rb (19) as they were.
- Two letters of a letter-spaced line come as "A T" (`unspaced` joins
  three and more): beside a spaced piece of their font and size on
  their baseline they're one word, spaced as it is (the open) —
  invite.pdf's "AT", so "at two" is found and replaced over its pieces.
  A sheet of name badges (Chromium, scratch `mkbadge.mjs` → badge.pdf:
  one card eight times — a heading in spaced capitals on a dark band, a
  name in 19pt bold, a title, a firm, a date at the left and a seat at
  the right of its foot), ten replacements: every card changed alike,
  each line centred in its own card, the seats by their right ends. One
  thing put right: the band's heading, made far too long, ran a little
  past the band's ends — its first letter white on the paper. Words on
  a dark ground are kept on it (`groundOf` in the pushes: where that
  ground ends each side of the line, read from the page's picture a
  hundredth of the page at a time, once a line — `grounds`): a centred
  line's room is twice what its nearer side has on the ground, a
  left-held one's ends 0.3em short of it (`roomFor`'s `hard`).
  home.pdf's tag is set smaller to stay on it; dark.pdf's pills are
  fitted inside the pills; a page dark all through has the whole page
  for its ground. big.pdf's open and replace all as fast (4.5s, 3.6s).
- The ground, the rest (scratch `mkgr.mjs` → gr.pdf: white words at
  the right of a dark band, on a gradient band, in a pill, on a yellow
  note). A right-held line stops at its ground's left end too (the
  right-held room). The ground is walked step by step against the step
  before (not the line's own colour), as long as it's still dark: along
  a gradient the colour drifts, and the walk stopped half-way — a line
  with the whole band free was narrowed and set small; its ends are
  then found to a quarter of a hundredth of the page. And a line alone
  on a dark band or pill, which no line of the page's tells as
  right-held or centred, is held as it stands on that ground (the
  pushes, at its first change: `q.onGround` sets its `align`): by its
  middle when it's as far in from both ends (1.5em and more), by its
  right end when it ends within 1.6em of the ground's and starts three
  times as far in. "Sold out" in its pill grew to the right; "Status:
  open" at a band's right end ran off it; both shorter, they stood off
  their place. The line's reading at the open (`markAligned`) is as it
  was: baselines untouched. A light ground (a yellow note) is no
  ground: dark words run off it onto the paper, readable.
  Left: home.pdf's tag given three times its words still ends a word
  past the tag (75% × 70% is as far as fitting goes: `over`).
- The ground on screen (scratch `gs.mjs` on gr.pdf: replace all, then
  typed by hand): the pill's words centred, the band's by their right
  end, as the save has them. And a government-style form (ReportLab on
  a canvas, scratch `mkgov.py` → gov.pdf: a white title on a dark band,
  numbered boxes with their values in Courier, comb boxes of single
  letters, tick boxes, notes in a narrow tinted column, a footer of
  three pieces), ten replacements: the title goes on two lines on its
  band, the footer's pieces and the notes keep their places. One thing
  put right: a boxed value too long for its box went on two lines, the
  second written through the box's foot. The wrap's lines don't go
  through the foot of an outlined box the line stands in
  (`picturesOf`'s `edges`: the top and bottom of each stroked box, kept
  on the page; the wrap's `free`): the value is narrowed and set
  smaller inside its box, as before the sooner wrap.
  Left: "3  The fee…" in the notes loses one of its two spaces (MN);
  a value far too long still ends at the box's side (`over`, said).
- Comb boxes (gov.pdf's date of birth, a figure a box, each a piece;
  its postcode, read as "B S 8" + "1 A B"): found by "14031986", "14 03
  1986", "BS8 1AB" (close matches, over the pieces). Replaced, all the
  new figures went into the first box, tiny, the others left empty. As
  many new letters as there were go one to a box, in the old ones'
  places (`combed` in findText.js: three letters and more, each a
  "word" of its own; through `cased` in a line and `replaceAlong` over
  pieces; a date typed with its dots or slashes gives its figures
  alone; typed small, capitals where the old ones are). Another number
  of letters goes in as before.
  A line of letters a box apart ("B S 8", as wide as 1.15em a letter
  and more) is `tracked` (the open): written again at its boxes' pitch.
  And such a line's old letters come out of the file without a patch:
  the blank between two runs the page placed apart is no gap where the
  line has a space for it (`removeText`'s boxes carry `gaps`, the
  line's spaces; up to 1.6em each) — taken for words left behind, the
  line got its patch, which cut the boxes' sides.
  Old-words sweep after it (chrome2, rl9): nothing left, round trips as
  they were (6, 4).
- Patches that needn't be, swept (scratch `pt.py <saved> <original>`:
  the filled rectangles a save adds, a page; after one replace all on
  stmt, inv, pay, lo3, inv2, rep2, tt, quote, form2, chrome4, word,
  bill, news, gov, tkt, mix, hard): none anywhere but lo2.pdf's six
  (its rules and highlights covered and drawn again, as meant).
  Two spaces in a row (gov.pdf's notes: "3  The fee…", one run): pdf.js
  gives them as one, so the line was a space shorter than its width —
  changed, its letters were stretched to fill it, and a same-width swap
  moved the words. Read back from the page's run when the line is that
  one run with no word spacing and the words agree (`linesOf`, after
  `respaced`): the line keeps both spaces, and nothing moves. Find
  doesn't mind ("3 The fee" finds it). Not a justified run nor a line
  of several runs (min.pdf's "2.  Budget…", LibreOffice's: still one
  space — MN).
- The full pass again (every scratch script, the other tabs' r2–r72
  too, with the editor's own from the round before: ed, e1–e23, f3 45
  ok, find, find2, col, txt, the al / jc baselines, rb 19): all pass.
  Script-side as before: r35, r32–r34 (fonts.googleapis.com), r20's
  401; r17 needs over 130s (its lines printed are right), r56 150s,
  col 200s.
- A letter on headed paper (python-docx → LibreOffice, scratch
  `mkhead.py` → head.pdf: a logo and the firm's name in the header, an
  address block at the right, "Our ref / Your ref" a tab apart, three
  justified paragraphs, a signature, a grey footer centred on two
  lines) and a remittance advice (ReportLab, `mkrem.py` → rem.pdf: a
  tinted heading row, amounts at the right, a boxed total, a sort code
  and an account number in comb boxes, an amount in words), ten
  replacements each: both right all through (head.pdf's round trip: 0
  lines off). A poster (Chromium, `mkposter.mjs` → poster.pdf: a 64pt
  title in white on a gradient, a date and place in a red circle
  turned 8°, three columns, sponsors in a row, a footer of three
  pieces) showed one thing, put right: the circle's three lines, centred
  and turned, were held by their starts — "June" made "September" grew
  to the right and the place under it ran off the circle. Turned lines
  are held by their middles too (the open, with the turned lines'
  right ends: a line whose middle two others of its angle share, within
  four lines, and whose start none does). poster.pdf's round trip: 18
  of 21 lines off, other line breaks (short ragged paragraphs).
  Left: a turned line isn't kept on its ground (the place, far longer,
  still reaches past the circle both sides, narrowed).
- Turned lines held by their right end or their middle, on screen
  (scratch `sc.mjs` on poster.pdf and rot.pdf): the save had them right,
  the screen drew them from their start — "September" in the tilted
  circle stood off to the right until saved. On screen a turned line
  is turned about its start as ever, then slid back along its own way
  by what it grew, all of it (right) or half (centre): `translateX(calc(
  -100% × k × squeeze + its old width × k))` after the `rotate`, the old
  width in `cqw` (the text layer is a container), `text-align` for a
  shorter one (`turnedHeld`, `slide` where a line's `pos` is made).
  An exam paper (LibreOffice from HTML, scratch `exam.html` → exam.pdf:
  centred headings, an instructions box, numbered questions with
  sub-parts, marks in brackets at the right, E<sub>k</sub> and v<sup>2</sup>, answer
  lines of dots and of underscores), ten replacements: all right.
- The screen against the save, as a sweep (scratch `ss.mjs <file> <f1>
  <r1> …` → ss.png: the first page on screen after the replace alls, the
  scroller opened out, three device pixels a pixel; `cmpx.py <saved> x0
  y0 x1 y1` → ssx.png: the same part of both, the screen over the
  save). gov.pdf showed two things the save doesn't have, put right:
  a line set smaller to fit (a boxed value) left the tops of its old
  capitals and tall letters showing over the cover — with no words of
  its own over it the cover of a line moved or resized (`under`) reaches
  a tenth of an em higher;
  and the patch of a comb line ("B S 8") hid its boxes' sides between
  the letters. The patch is masked to a band a letter (`combMask`: a
  repeating gradient at the boxes' pitch, 0.85em on) when the new
  letters are one to a box as the old ones were — the mask, not the
  background, so the patch's own fades are as ever.
  badge.pdf (the band's heading, a name, the seats): screen and save
  alike.
- The screen against the save, more of the sweep (scratch `sw.sh <name>
  <f1> <r1> …` inside srv.sh → ss-<name>.png and sv-<name>.pdf, then
  `cmpx.py sv-<name>.pdf …`): contract (justified clauses, the
  underlined phrase), chrome2 (three justified columns, a table),
  menu (leaders and prices), lo3 (cells), lo2 (struck, highlighted and
  underlined words), invite (spaced rows): screen and save alike.
  What both showed on invite.pdf, put right: its row of two pieces held
  by its middle (`rowMid`), given more words, ran out over the card's
  border lines both sides — such a row wasn't fitted at all. A row
  longer than the room its middle has both ways (a wall each side — a
  drawn border — or half an em from the paper's edge) is narrowed as
  one about its middle, to 75% at most (the pushes' `rowMid` branch:
  each piece's `squeeze`, and its place scaled about the middle).
  paper.pdf's authors' row and both round trips as they were (0, 13).
- The screen against the save, more of the sweep: word (paragraphs
  re-broken, a bold run), inv2 (the flush-right number row made far
  longer), home, stmt (a payee narrowed in its cell on tinted rows):
  alike. news.pdf showed one thing on screen only, put right: a caption
  grown past its old end ran on over the tinted sidebar, and its patch
  — as long as the new words — was a white box on the tint. A line
  grown past its old end onto another ground (the pushes: the page's
  colour where the new words end against the line's own, read once —
  `spills`) is drawn bare over a cover of its old box alone (`under`,
  as a moved line's), as the save has it. big.pdf as fast (4.4s, 3.7s).
  Left: inv2's long number row ends 3pt either side of where it did
  (screen and save, by their fonts' widths for a long run of capitals
  and hyphens); a `rowEnd` row isn't fitted when it meets what's before
  it (RE).
- The spill, the rest (scratch `mksp.mjs` → sp.pdf: words at the right
  of a pale band, centred on one, at its left; a right-held amount in
  a tinted cell; a tagged phrase). Three things, put right:
  "Plain left", in a band at the left margin, was held by its right
  end — it ends where "Balance" under it does — and made longer ran
  off the paper's left edge. Words whose right end only one other line
  shares aren't flush right when two lines and more start about where
  they do (within 2.5pt: a margin a padding's width off theirs)
  (`markAligned`); the baselines' marks are as they were.
  A line alone on a light ground — a pale band, a tinted cell: any
  ground that isn't the paper's white — is held as it stands on it
  too (`groundOf`'s `tint`, for `q.onGround` only: a step of 20 ends a
  pale ground; words may still run off a light one): "Ref 4471" at a
  pale band's right end grew rightwards off the paper, "Notice"
  centred on one grew to the right.
  And the spill is told for right-held and centred lines too
  (`spillAt`: the page's colour at each new end): an amount grown
  leftwards out of its tinted cell, a heading longer than its band,
  had a tinted box on the paper on screen.
  gr.pdf and stmt.pdf: screen and save alike. (big.pdf's times drift
  with the machine: 3.8–4.7s for the build before too.)
- How a short line is held, on a made-up page (scratch `mkal.mjs` →
  al.pdf: a right-aligned date alone, a heading, a justified paragraph
  of two lines, a label over a value, a centred caption under a
  picture, "Table 4" / "Room 12" / "Garden shed" one under the other,
  three names with prices at the right, an indented quote, a signature
  at the right, a centred end line): every line marked as a person
  would hold it, and nine replacements — longer each — right on screen
  and in the save. Nothing to put right there.
  A row held by its right end as one (`rowEnd`: inv2.pdf's "No." + the
  invoice's number) was never fitted: made far longer it ran back over
  the firm's name beside it. Longer than the room it has leftwards —
  up to what stands before it on its line (an em short), a wall, or
  half an em from the paper's edge — it's narrowed as one about its
  right end, to 75% at most (the pushes' `rowEnd` branch, as `rowMid`'s).
  inv2's round trip 0; al.pdf's 4 (a word on the next line).
- Find, as a person types, on a made-up page (scratch `mkfd.mjs` →
  fd.pdf, `fq.mjs`): a name, amounts with and without their sign and
  thousands, a phone number in other groups, an email, "well known" /
  "wellknown" for "well-known" (over a line's end too), straight for
  curly quotes, "[1]", "a.b", "(x)", "iphone", "the the": found as
  they should be. Put right:
  a number of four figures and more isn't found inside a longer one
  (`findIn`'s `inNumber`: a figure, or a figure and a thousands' mark,
  right before it, or a figure right after it): "1250.00" was found in
  "£11,250.00" as well as in "£1,250.00", and replace all made that
  amount "£11,300.00". Shorter figures are found anywhere, as before
  ("24" in "2024"; whole words for the rest).
  And as close matches (`fold`'s `loose`): a figure's st / nd / rd / th
  isn't compared ("12 March 2024" finds "12th March 2024" and the other
  way round), and "&" is "and" ("and sons" finds "& Sons").
  "the" → "the the" replaces each once. Left: a phone number in its
  international form ("+44 117…" for "0117…"); "250.00" no longer
  finds "1,250.00" (it's inside that number).
- The last rounds' find rules have a check of their own (scratch
  `fn.mjs`, no server: "fn: 30 ok, 0 failed" — numbers inside longer
  ones, ordinals and "&" as close matches, whole words with units,
  `combed`, `cased`): run after any change to findText.js. A number of
  four figures and more isn't found at the START of a longer one
  either ("0117" in "01174960123", "1250" in "12,500.00": replaced,
  that amount would be "13000.00").
  fd.pdf, the rest: "a" → "aa" replaces each once (32); "ACME" → "Acme"
  goes in as typed; replace one by one with the keys goes down page 1
  and on to page 2 (`k1.mjs`). The keys while a line is open (scratch
  `ky.mjs` on rem.pdf and gov.pdf): Tab goes along a table's row and
  on to the next, Shift + Tab back; Escape drops what was typed;
  Ctrl + Z in the line takes the typing back, Enter then leaves no
  change; a boxed value typed far too long runs past its box while it's
  typed (as ever) and is fitted on Enter. Nothing to put right.
  Left: a phrase from a page's last line on to the next page's first
  ("…and goes" / "Second page…") isn't found.
- A cell too narrow for its new words where the row is tall (scratch
  `mkcw.mjs` → cw.pdf: a table whose rows are two and three lines tall
  by one cell's wrapped words, the others one line; a pair of tall
  cells): "Fragile" made "Fragile goods inside" stood narrowed and
  small on one line with two lines free under it in its cell. The
  wrap's "no sliver under ten ems" doesn't hold in a table's cell (a
  wall close on each side: `celled` in `wrapped`): its words go on as
  many lines as are free down to the cell's foot (a level rule: a
  border), at full size. A cell one line tall still narrows and sets
  smaller; lo3.pdf's "Fragile goods" is two lines, flush right. Screen
  and save alike. Left: a centred line doesn't wrap ("Open until
  Friday" centred in a tall cell is narrowed).
  Round trips of sr / chrome2 / stmt as they were (0, 6, 0); rb 19.
- The full pass again (the other tabs' r2–r72, col, r56, e1, f3 45 ok,
  find, find2, fn 30, txt; with the editor's own from the round before:
  rb 19, r7, ed, e2–e23, e12, g9): all pass. Script-side as before
  (r35, r20's 401; r32–r34 and r17 not run: fonts.googleapis.com, and
  over 130s).
- A centred line in a table's cell wraps too (the pushes' centred
  branch: a wall each side, a line free under it, and it would be
  narrowed under 90% or set smaller): on as many lines as the cell has
  free, each centred — on screen the wrap's spans are centred on the
  first line's words (`.pdf-wrap.center`), in the save each is a
  centred line of its own (it keeps the line's `align`). cw.pdf's
  "Open" → "Open until Friday the fourteenth" in a tall cell: two
  centred lines; a heading in a one-line cell is narrowed as before.
  tt.pdf (entries with a line right under them) and lo3.pdf's merged
  heading: as they were, screen and save alike.
- The wrapped cell, the rest. Saved and opened again (cw.pdf's "Fragile
  goods inside" on three lines, "Open until Friday the fourteenth" on
  two centred ones): each line a line of its own, the centred ones
  marked centred; a phrase is found across them, and made "Fragile" /
  "Shut" again they're one line at full size — screen and save alike.
  By hand (scratch `wh.mjs`): a tap on the wrapped line opens it with
  all its words on one line, typed longer it wraps again on Enter, undo
  takes it back. One thing on screen, put right: a narrowed line's
  patch was narrowed with its words (`scaleX` on the whole box), so
  where the new first line was shorter than the old words — a wrapped
  line's — their last letter showed beside it ("Fragile" with an "e"
  after it). A narrowed box is as much wider before it's narrowed
  (`minWidth` ÷ the squeeze). stmt.pdf and inv.pdf: screen and save
  alike.
- By hand, close up, kind by kind (scratch `hd.mjs <file> <part of a
  line's words> <words to type> <name>` → the line as the page has it,
  opened, typed + Enter, undone, at three device pixels; `hdx.py
  <names…>` stacks them and counts the pixels that differ before
  against undone): a right-held amount (inv.pdf), a payee in a tinted
  row (stmt.pdf), a pill's centred words and a dark band's right-held
  ones (gr.pdf), a name before its leader (menu.pdf: the dots made up
  on Enter), a caption that spills onto a tint (news.pdf). Each opens
  where its words stand (the box to a tenth of a pixel), keeps its end
  or its middle as it's typed, and undone the page is as it was but
  for the selected line's outline and its buttons. Nothing to put
  right.
- A phrase from a page's foot on to the next page's top — a sentence
  or a name the page break parted: fd.pdf's "…ends the first page and
  goes" / "Second page: the pump…" — is found and replaced (`spanPass`,
  after the column's foot): one of the page's last four lines (a
  footer may stand under it) with none of its size right under it, and
  one of the next page's first four lines of that size (a header may
  stand over it) that the phrase goes on in. Both lines are marked, it
  counts once, Enter goes to it, "replace" and replace all share the
  new words between the two (`putSpan`, as any two lines). A footer
  and the next page's header ("Page 1 of 3" / the report's name, other
  sizes) aren't joined. The find checks, fn (30), rl9's "on the next
  page" (6) and big.pdf's times as they were.
- The page pair on a Word-like contract (python-docx → LibreOffice,
  scratch `mkpb.py` → pb.pdf: two pages, a header and "Page N of 2" on
  each, justified paragraphs, one broken over the page break): "to
  this" / "agreement, with reasonable skill" is found over the break
  and replaced, each line on its own page; the header isn't joined to
  the line over it ("LLP Page 1": nothing).
  A lone line at a page's foot, made longer, went on two lines with
  the page free: it had taken the column of a narrow paragraph far up
  the page ("a paragraph of one or two lines has its story's column").
  Only rows within twenty-five lines of it are its story (`columnOf`).
  news.pdf's last paragraph keeps its column; rb 19; round trips of
  chrome2 / word / news as they were (6, 16, 7).
  Left (PB3): pb.pdf's round trip ("the" → "the very" → back) brings
  each seven-line paragraph back on six, a short ragged line in its
  middle ("…from time to time." / "The Supplier shall … schedule to
  this" / "agreement…"): 77 lines off, every word back. The first save
  is right.
- PB3, put right: pb.pdf's paragraphs came back from a round trip
  with a short ragged line in their middle. The first save writes a
  justified line with its mark (a word spacing on every run), but a
  line that needed next to no stretch — its new words all but filled
  the column: "the very parties from time to time. The very Supplier…"
  — was read back as ragged by the rule "a written font's line whose
  words stand the font's own space apart (under 6% more) is ragged
  whatever ends where it does": the mark wins over it (the open's
  just-by-spacing pass). Made shorter on the next save, the line is
  spread to the margin again: each paragraph comes back on six flush
  lines for its seven (a word more fits on a line than the page had;
  pb 77 lines off, every word back). Round trips of word / word2 /
  word3 / contract / rent / pr / chrome2 / rl9 as they were (16, 12, 2,
  4, 6, 4, 6, 4; chrome4 20 — it was 20 before this change too), the
  jc baseline, rb 19.
- The round trips looked at, not counted (scratch `rtlx.py <file>`:
  the original's first page beside the second save's, rtl/<file>.png):
  chrome4 and word2 come back right (other breaks only). word.pdf's
  first paragraph showed two things, put right:
  a justified row whose last piece gave all its words up — a bold run
  at the row's end gone down a row as the paragraph re-broke — ended
  short of the margin: the last piece left with words has the row's
  room to its old end (`tailRoom`, worked out from the changes; the
  look's `spread` and the save's `justTo`);
  a justified line an earlier save narrowed never went back to full
  width when made shorter (`unfit`): its new words were measured spread
  to its old width, then divided by its narrowing — always "too long".
  They're measured as they are (the line's `just` with no width), and
  may be 0.6% over, as the re-breaking fills a row.
  Left: word.pdf's second row ("for it and … to the client.") stays
  short after the round trip — the bold run can't come back up a row
  (PX); contract.pdf's clause 3.1: its last line comes back spread
  flush; rent.pdf's signature line loses the spaces round its dots.
- contract.pdf's clause 3.1, put right: its last line, made longer
  and narrowed to the column's edge by the first save, was read back
  as justified ("a narrowed line ending where a justified one does":
  the saved column's rule) and came back spread right across the
  column. A narrowed line in the PDF's own font as this editor wrote it
  (named …-1234) carries the editor's mark when it was justified; with
  none, that rule leaves it alone. word3's and chrome2's saved columns
  as before (2, 6), rl4 0.
  rent.pdf's signature line, put right: a line's leader made up again
  keeps the space before its dots (`reflow`'s first leader pass:
  "Date: ......" came back "Date:......"). Left: of a line's two
  leaders only the last is made up (the first save shortens "Date:"'s
  dots; changed back, the first leader takes the room and "Date:"
  stays a word's width to the right).
  Seen in word3.pdf's round trip (rtl/word3.png), left: the two
  columns' paragraphs' last lines ("…Part 1 ends here.") come back
  spread flush; the underlined "O. Carter" has its rule from mid-word
  to past its end.
- word3.pdf's round trip, put right (it comes back as the original
  looks now):
  the columns' last lines came back spread flush. Made longer by the
  first save, such a line's words just filled the column: it ended
  where its neighbours do and was "justified by a neighbour". A line
  in the PDF's own font as this editor wrote it (named …-1234) says
  itself whether it's justified — the editor's mark, a word spacing on
  its runs: with none it isn't, whatever the rules before say (the
  open, before the leaders' pass; not `hard` lines). So the mark is
  also written on the wrap's flush first line (`flushTo`), and not on
  a line that's its paragraph's last now (`lastNow`).
  The underlined "O. Carter" after "Signed for the board:" had its
  rule left behind: once saved (a word a run), "O." passed for a
  list's mark — a letter and a full stop, the words 1.2em on — and was
  parted from "Carter"; their rule, as long as both, was then no
  line's. A mark starts its row (`cells`' `starts`: nothing ends just
  before it on its baseline).
  The jc / al / al-new / line-count baselines and txt as they were;
  round trips of word3 / chrome2 / pb / contract / word / rl9 too.
- Round trips looked at: pr.pdf right; paper.pdf other breaks only (a
  paragraph a line shorter); min.pdf showed two things:
  item 1 — a bold heading run into a justified row — came back with
  "February were" left on the second row and the first spread wide:
  once saved, the row ends "…held on 13" and the next starts
  "February", which the guard against a list's entries (a capital
  after a line ended by a full stop, colon or figure) took for two
  entries. Not after a justified row (`under` in `reflow`): the page
  spread it to the margin, so it wrapped there. min.pdf's round trip 0
  lines off (4).
  A justified row of several pieces fitted as one (`rowFit`) has its
  room to its own old end, not to the page's margin and half an em.
  Left: min.pdf's item 3 row still ends 3.9pt past its paragraph after
  the first save (5.4 before): the row's widths as reckoned come a
  hundredth under what the save writes; "1.  Minutes…" loses one of
  its two spaces (MN2).
- Round trips looked at: lab.pdf right; mort.pdf and judg.pdf showed
  one thing: a line the page spreads right across its column (`hard`:
  "In the High Court of Justice", "Signed for the Society") came back
  with a hole where "very" had stood. Once saved such a line is a word
  a run, each far from the next, and was read a piece a word: the word
  taken out left its room. Words this editor wrote with its mark (a
  word spacing on a run of one word) are one line however far apart,
  as the words of one run of the page's are (`justified`'s `markOf` /
  `sameLine`: single words only — a narrow column's whole line and the
  one beside it in the next column aren't; evenly set, as before). Two
  such words alone are joined after the column's-edges rule, so a
  narrow column's "new      information" stays an ordinary justified
  line (as a hard one it stopped its paragraph re-breaking: chrome2's
  round trip went to 22 lines off). Two cells' headings side by side,
  4–11pt apart, stay two lines (the gap between them isn't the lines'
  own). The jc / al / al-new / line-count baselines and txt as they
  were; round trips of chrome2 / mort / judg / word3 / bill / rl9 too.
  Left in judg.pdf: paragraph [3]'s first row — plain words, an italic
  case name, plain, italic — comes back with its first piece spread
  wide ("The   Defendant   relies   on") beside the others; its second
  row's "[2017] UKSC 24." and the italic name stay narrowed.
- A justified row of several pieces shares its spare room (`shares`,
  a ref beside `fits`: id → { dx, width }, worked out in the pushes'
  chain loop; the look's `spread` and the save's `justTo` take a
  piece's `width` from it): when a piece of such a row changes and the
  row isn't over its room, every justified piece is as wide as its
  words and its share of the room left — by its spaces — and stands
  after the pieces before it, the gaps between pieces as they were (so
  the save's own reckoning of a push, by the widths written, agrees).
  Each piece spread to its own old width, a plain piece made shorter
  stood spread wide beside an italic name at ordinary spacing
  (judg.pdf's "[3] The   Defendant   relies   on Arnold v Britton…").
  And a row an earlier save narrowed as one goes back as one when its
  words as they are — unspread — fit it at full width (the `narrow`
  branch, before the old `back`: any justified piece in the chain;
  pieces get `unfit` through their share): measured spread to their old
  widths they never fitted, and the row stayed at 91%. judg.pdf's
  paragraph [3] comes back to the original's places to half a point.
  Same-width swaps in judg / rent / rl9 rows move nothing; round trips
  of judg / chrome2 / rl9 / min / rent / pr / contract / word / mort as
  they were; rb 19.
- The full pass again, on the build with the shared rows (the other
  tabs' r2–r72 with the slow ones, col, e1, f3 45 ok, find, find2, fn
  30, rd / mk / ra; with the editor's own from the round before: rb 19,
  r7, ed, e2–e23, e12, g9): all pass. Script-side as before: r20's 401;
  r32–r34 not run (fonts.googleapis.com). Never build while a pass
  runs in the background: its scripts then test the new build.
- The row's fit (`rowFit`), its widths put right (RW3): a piece before
  the row's first changed one isn't pushed, so it keeps its width on
  the page — counted by its words alone ("3. Audit.", a tab's width
  between the two), the row was narrowed 4pt too little and ended past
  its paragraph: min.pdf's item 3 after "the" → "the very" ends 520.9
  (524.8), where its paragraph's lines do. And on screen each piece of
  a fitted row moves what follows by the width the fit reckoned for it
  (`now` kept with the factor): a justified piece only pushed along is
  drawn by its words, unspread, and by its old width the pieces after
  it stood 1.5–4pt too far right on screen (judg.pdf's [3] made too
  long: screen and save agree to half a point now — scratch `dj.mjs
  <file> <find> <replace> <regex>` prints the boxes on screen in pt,
  against `pdftotext -bbox` of the save). A shared row made longer
  within its room: screen and save alike (rent.pdf's bold name).
- The shared rows have a check of their own (scratch `swaps.sh`, run
  inside srv.sh: seven same-width swaps in rows of pieces — rent, judg
  ×2, rl9, min, contract, pr — each "N words, 0 moved"; pr 1, half a
  point): run after any change to the pushes' chain loop. It caught the
  last change at once: with the pieces before the first changed one
  counted at their width on the page (right for `rowFit`), the shared
  row gave them a share on top, and an unchanged piece's words all
  moved (rent.pdf: 15 words). In a shared row every justified piece is
  taken by its words (`nats`), those before the changed one too — the
  whole row evenly spaced — but for a heading of a word or two before
  them ("3.  Audit.": a tab's width in it), which stays as it stands
  (`rigid`). rent.pdf's first row after "the" → "the very": even, flush.
- By hand on a justified row of pieces (judg.pdf's "The Defendant
  relies on", rent.pdf's first piece: typed longer, Enter, undo): the
  row is fitted as one, and undone it's as it was but for the
  selection. Nothing to put right.
  Round trips looked at: rl4 right; chrome2.pdf's first two columns'
  last lines ("difficult to fit in the", "people who all live in the":
  a column's foot, the sentence going on at the next column's top) came
  back ragged where the page has them justified. After the first save
  each has a line the wrap added under it; changed back, that line
  gives its words up, and the foot was "its paragraph's last line now"
  (`lastNow`): not spread. A last line ends a sentence: a line whose
  words break off stays spread; and it's judged piece by piece — the
  lines of three columns on one baseline are one row to `flowsOf`, and
  the third column's "that to say." spoke for all three. word3.pdf's
  real last lines stay ragged.
  Left in news.pdf (rtl/news.png): the paragraph beside the drop
  capital comes back with its third row spread wide ("the front will
  stay open throughout, though the") and "car park at the east" left
  on the row under it, which starts further left (under the capital):
  the row doesn't take words up from it (it sent them down all right).
- news.pdf's paragraph beside the drop capital, put right (NW2): it
  came back with its third row spread wide and "car park at the east"
  left on the row under. The first save's wrap line, under the row
  that runs under the capital, stood 1.2 sizes down in a paragraph set
  1.4 apart: the line over that row starts four ems further in (beside
  the capital) and wasn't taken for "the line over it" (`wrapped`'s
  `over0` wanted it to start within two ems: now anywhere over the
  row's first half). Read back, that closer line made the paragraph's
  pitch 12.6, and the row over it — 14.6 up — was "the next paragraph"
  to `under`: nothing came up into it. The paragraph is back on the
  page's own breaks (news 3 lines off for 7). Found with debug lines
  after each of `under`'s tests (U0…U4: the one that drops the row).
- A justified line written in a stand-in font says so in the file
  too (the save's `stdMark`): there a word spacing does widen the
  spaces, so the mark is one of 0.012pt — nothing to the eye — set
  where the line isn't spread (narrowed to its room, or its words not
  filling it); read back as justified by the just-by-spacing pass
  (`std`: a run's `tw` between 0.0115 and 0.0125). rl9.pdf — a
  ReportLab report in Times, justified, its rows of plain, bold,
  italic and coloured pieces — came back from a round trip ragged all
  through: narrowed by the first save, its rows had nothing to say
  they were justified, and went back to full width unspread. It comes
  back justified and flush (rtl/rl9.png). rl7 / rl8 (ragged prose, a
  list) looked at: other breaks only. Round trips of rl4 / rl7 / rl8 /
  rl9 / chrome2 / stmt / cert as they were (inv 8, noted now); swaps,
  rb, g9 rl pass.
  Left: in rl9's FIRST save some rows end 5pt short of the margin — an
  unchanged italic piece only pushed along is narrowed twice (by the
  row's factor, and squeezed again to its shoved room: `Tz` 90 beside
  95).
- rl9.pdf's first save, put right (SQ2): a justified piece in a
  stand-in font that's only pushed along its fitted row was narrowed
  twice — by the row's factor, and again by `fitWidth` to the room it
  has left once pushed (`Tz` 90 beside 95, 76 beside 80): the row
  ended 5pt short of its margin, its pieces unevenly narrow. A piece
  that has its row's fit takes no second squeeze (the look and the
  save: `item.shoved` with a fit under 1). After "the" → "the very"
  each row of rl9 has one factor and ends at the margin (284.6 / 283.7
  for 283.6); screen and save agree to under a point (dj.mjs).
  The jc baseline after last round's `std`: unchanged.
- Round trips looked at: bill, ds, gl, head, dark right (other breaks
  only). ls.pdf showed one thing, put right: its ragged first
  paragraph came back with "morning." left at the start of the second
  row, that row narrow and small. After the first save the second row
  — narrowed to fit — reaches the paragraph's real edge, and the first
  is shorter; "one row far longer than the next longest, of this
  editor's writing, isn't the column's edge" took the first row's end
  for the column, so its last word "wouldn't fit" back. A row narrowed
  to fit (`Tz` between 76 and 99%) was fitted to its room: it is the
  edge, or short of it (`edgeOf`'s `fitted`, and `columnOf`). ls 4
  lines off for 10, word2 4 for 12; rb 19, swaps, chrome2 6, the
  rest as they were.
  Left in ls.pdf: the second row's pieces after the link stay a little
  narrow after the round trip (a ragged row of four pieces: the old
  `back` takes only a row whose words all fit at once).
- ls.pdf, the rest (LS4). Its second row did go back to full width
  after the round trip; what looked narrow was one piece without the
  page's letter-spacing: `letter` wasn't told for "before that date,
  and note that no refund is due for the two hours of" — the gaps
  between single-letter runs had to be 60% of ALL the line's runs, and
  the spaces between its fourteen words are runs too (40 of 69): now
  60% of its one-letter runs. Changed, the piece keeps its spacing.
  That showed a second fault: with every line of the page letter-
  spaced in the saved file, each paragraph stayed as the first save
  left it. A written font's space is guessed from the gaps between the
  words it wrote (`spaceGaps`): a gap held the run's letter-spacing —
  a `Tc` after each letter of the word before it and after the space —
  so the space came out a twelfth of an em wide, every line measured
  15pt over, and no word "fitted" back up (before, the one unspaced
  piece gave the true space, by luck). The gap is taken less its run's
  `Tc` × (the word's letters + 1). ls.pdf's round trip: 4 lines off,
  the page as the original looks (rtl/ls.png). Only ls.pdf's one line
  changes in how lines are read (letter lines counted on 24 files);
  jc / al / al-new baselines, swaps, rb, chrome2 6, invite 0 as before.
- A letter-spaced page with justified paragraphs and a table
  (Chromium, scratch `mkls2.mjs` → ls2.pdf: `letter-spacing: 0.05em`
  on everything, a heading at 0.3em, a bold name and a link inside a
  justified paragraph): `letter` is told on every line. Its round trip
  showed the row with the bold name — "neighbour, and it mentions" |
  "Olivia" | "Carter" | "and" | "the", each word after the first a
  piece of its own — coming back narrow and short of its margin. Put
  right:
  a shared row shares its room over the gaps BETWEEN its pieces too
  (`shareOut`, for both share branches): a gap is a space and the
  stretch the row had (`e0`, what its pieces' inner spaces were
  widened by), and takes the row's new stretch like any space; the
  save reckons a push with what the gaps before a piece grew by
  (`extra` on the piece's movers). A row counts as justified with ANY
  justified piece in it (`flushRow`: its last may be one word);
  a piece that is one word of a written font is as wide as the word
  with its letter-spacing, however short pdf.js has it (`itemsOf`: the
  30% cap is for lines of several words) — the bold "Olivia" read 10pt
  wide for 37, and the name after it no longer ran on from it.
  ls2's round trip: 0 lines off, the page as the original (the row
  2pt over its margin). swaps (7 × 0 moved), rb 19, chrome2 6, ls 4,
  judg 3, rl9 4, rent 6, pr 4, contract 4, min 0, word 16; the jc
  baseline; first saves of rent / pr / contract looked at.
  Left (LS3): the heading "ANNUAL REVIEW" at 0.3em is two pieces (the
  gap between its words is over 0.6em), the second marked flush right.
- `shareOut`, checked on the letter-spaced page (ls2.pdf). Screen
  against save in numbers (dj.mjs): the row's pieces agree to a point
  and a half. Same-width swaps showed each piece after a rewritten one
  standing a letter-spacing further on (0.55pt a piece, 1.65 at the
  row's end): in the PDF's own font a letter-spaced piece is reckoned
  with a `Tc` after its last letter too, and the page's pieces, as
  read, end at their last letter — the save's `written` width of such
  a piece is less that one `Tc` (not for a piece spread to its share:
  that one is as wide as its share). The pieces after a changed one
  stay where they were now. Left: inside a rewritten letter-spaced
  justified piece its words move up to 1.2pt (ls2's swaps: 2–5 words
  "moved", so they aren't in swaps.sh); invite.pdf's swap of a word in
  spaced capitals moves 47 of 78 words by kw.py's count — it did
  before these rounds too: look at what moves.
  ls2's first save looked at: rows flush, the letter-spacing kept,
  the two rows that took most words narrowed to 80% (no line free
  under the paragraph).
- The full pass again, after the rounds on justified rows, marks and
  letter-spacing (the other tabs' r2–r72 with the slow ones, col, e1,
  f3 45 ok, find, find2, fn 30, rd / mk / ra; the editor's own — rb 19,
  swaps, r7, ed, e2–e23, e12, g9 — the round before): all pass.
  Script-side as before: r20's 401; r32–r34 not run.
- A letter-spaced heading of two words is one line (`justified`'s last
  pass, `spacedOf`: how far apart the page set a line's letters, from
  its one-letter runs or its run's `Tc`): two pieces on one baseline,
  of one font and size, both spaced 0.1em and more and alike, are
  joined when the gap between them is under 0.6em and two
  letter-spacings — the gap is a space and a spacing either side, over
  the 0.6em that joins words. ls2.pdf's "ANNUAL REVIEW" at 0.3em was
  two pieces, "REVIEW" marked flush right: made "REVIEW OF THE YEAR" it
  would have grown leftwards over "ANNUAL". One line now, held by its
  start; changed, saved and changed back it's as it was. No other test
  file's lines change (19 files with spaced print, bands and titles;
  the jc / al / al-new / line-count baselines, txt).
  invite.pdf's same-width swap in spaced capitals ("47 of 78 words
  moved" by kw.py): nothing moves — the row is at 52.3–364.7pt before
  and after. pdftotext reads the original's row a letter a word ("T W
  O T H O U S A N D") and the saved one as words, so the two lists
  don't pair. For spaced print compare the rows' ends
  (`pdftotext -bbox`, min and max x a row), not kw.py's count.
- A letter-spaced line written in the PDF's own font ends at its last
  letter (the save's `lay`: the spacing after the last letter is no
  part of its width, as the page's own lines are read) — a justified
  one was spread to end a letter-spacing short of its margin, each
  word a hair to the left; this takes in the round before's `written`
  less one `Tc`. ls2's "committee" → "commitete" in a whole justified
  line: 0 moved (in swaps.sh now: eight). What's left in ls2's swaps
  isn't letter-spacing: "neighbour," is 1.2pt wider once rewritten
  (the browser kerned "r," — kerning isn't written), and the row with
  the link is stretched by a hair the page doesn't say (0.015em a
  space, under what tells a browser's justified row): half a point.
- More letter-spaced print (Chromium, scratch `mkls3.mjs` → ls3.pdf:
  a spaced title centred and a line at the right margin, a tight
  heading (-0.03em), a spaced phrase inside a sentence, a spaced label
  beside a value, a spaced line wrapped over three lines, white on a
  dark band, a table's spaced heading cells, three spaced labels in a
  row), ten replacements. Put right:
  a spaced line of several words came in pieces ("A SPACED LINE" |
  "THAT" | "IS"): the joining of the round before is a pass of its own
  now, down the whole row (`justified`, before its pairs: any two
  neighbours spaced alike, a gap under 0.6em and two spacings, one
  ink), a word of two letters ("I S") counted as spaced by its one gap
  and written "IS";
  a spaced line alone at the right margin wasn't held by its right end
  — it ends a spacing past its last letter to the browser that set it:
  the lone-row rule and the count of lines ending where a line does
  (`markAligned`'s `endOf`) reckon with that. "ISSUE SEVEN" →
  "ISSUE SEVENTEEN" grew rightwards, narrowed, past the margin; a
  spaced heading in a right-aligned cell is right-held too;
  a heading cell's "UNIT COST", flush left, was "centred" — its middle
  happened to be the page's and a title's: not a line in a table's
  cell that starts at the cell's padding (1.5em from the rule) with
  its middle 2pt and more off the cell's (`amid`'s `offCell`).
  Three spaced labels side by side, 14pt apart, stay three; the tight
  heading, the band and the phrase in the sentence were right. ls3's
  round trip: 0 lines off. Only ls3's lines change among 33 files
  compared under both builds; the jc / al / al-new / line-count
  baselines and txt as they were.
  Left: a label without a colon ("ORDER REF" → "ORDER REFERENCE", its
  value 12pt on) is narrowed where the value could move along; a
  phrase replaced across two lines of the wrapped spaced block leaves
  its second line short ("QUITE LONG ENOUGH") over a long third;
  "UNIT COST EACH" fills its cell to the rule.
- ls3.pdf, the rest. Screen against save: alike. Find over the spaced
  lines (a phrase down two of the wrapped block's lines, a heading
  cell): found. What the saved file showed when opened again, put
  right:
  two heading cells' spaced words were one line — "UNIT COST EACH",
  made longer up to the rule, and "TOTAL NOW DUE" beside it: the
  spaced-chain pass doesn't join over a table's upright rule
  (`justified` takes the page's `walls`), and a spaced line's room
  stops a letter-spacing further from a rule (`roomFor`'s `hard`);
  a spaced line this editor saved lost its spacing on the next open —
  pdf.js gives such a run a letter at a time, so it was `tracked`
  (spaced by guess to its old width), and that went before the run's
  own `Tc`: the page's figure wins (`letter` set, `tracked` dropped).
  "ISSUE SEVEN" → "SEVENTEEN" → back is at 286.8–378.5 again, spaced
  0.25em as it was;
  every changed spaced line got a cover it didn't need: the blanks
  between letters set one by one — the letter-spacing — were counted
  as words left behind (`removeText`'s boxes carry `letter`: a blank
  up to 1.3 spacings is none, and a space may be two spacings wider).
  No patch now on ls3's, ls2's and invite.pdf's changed lines; no old
  word left (gaps.py) there or on inv / chrome4 / rl9 / gov.
  The tools: cmpx.py can't take ss-<name>.png of an A5 page — paste
  the screen (scaled to the save's width) beside `pdftoppm -r 150` of
  the save with PIL instead.
- Saved files read back, as a sweep (scratch `svs.sh <file> <word>
  <swapped>…` inside srv.sh: same-width swaps with e19.mjs, then the
  saved file's lines — `lines.mjs | lq.py` — against the original's by
  `sv.py`: a line gone or new, its end moved 1.5pt, its `letter`,
  `just` or align changed) on badge, tkt, bill, home, poster, inv2,
  prog, ds, news, cert, menu, gov, three swaps each: every line of
  every file reads as it did (bill.pdf's chart label "Mar" loses its
  flush-right mark: one of the two lines it ended with moved a hair).
  What it showed, in find: "Harbour" → "Harbor" made the address
  "bulletin@oldharbour.example" "bulletin@oldHarbor.example". Words
  and replacement both typed in ordinary case (a capital only where a
  word starts), the new ones go in small where the words found stand
  all in small letters (`casedOnly`: three letters and more) — inside
  an address, a common noun in a sentence. Typed small and replaced by
  a capital ("harbour" → "Harbor"), or with a capital inside
  ("iPhone"), it goes in as typed. fn.mjs: 36.
- The saved-file sweep, the rest (svs.sh, three same-width swaps each,
  on 37 more files: contract, rent, judg, min, pr, paper, lab, mort,
  head, word, word2, word3, lo, lo2, lo3, rl4, rl9, chrome2, chrome4,
  cv, li, gl, sr, stmt, quote, rep2, tt, pay, exam, brk, man, dark,
  slide, receipt, recipe, rem, pb): 29 read back line for line. What
  the others showed, put right:
  a reference's "[2]" was parted from its words once saved (paper.pdf)
  — a list's mark is a run of its own with its words 1.2em on from its
  START, and a wide mark in small print, one space before its words, a
  word a run in a saved file, passed: also more than a space (0.45em)
  after the mark's END, where its run says it (`cells`);
  a justified line left alone came back ragged when the line under it
  was changed and saved (chrome4.pdf): "justified by a neighbour" wants
  a line of its font, and the neighbour was in this editor's copy of
  it — the two are one typeface there (`itemsOf`'s flush rule: `face`,
  when one of the two is a copy);
  a row sent its last word down when two of its letters were swapped
  (gl.pdf's "…to even out the" / "gaps."): the page had set it a hair
  over its column as the browser measures it. A row is too long only
  when it's longer than it was, too (`reflow`).
  Left, small: a line set without the browser's kerning ends 2–3pt
  further on (gl); a numbered item's "1." and its words a little over
  a space apart close up 2pt (lo2); a heading in a stand-in is 3pt
  shorter (rep2: Lato for Carlito); head.pdf's firm name, 1.1pt off
  the footer's middle, is "centred" once saved (1.0pt); exam.pdf's
  "Extension = .......... cm" reads as leader + unit once saved (the
  unit a piece of its own, in place).
  Original files read as before (33 files' lines, the jc / al / al-new
  / line-count baselines, txt); chrome4's round trip 16 lines off (20).
- Second saves read back (scratch `sv2.sh <file> <word> <swapped>`
  inside srv.sh: swap, save, swap back, save — the second save's lines
  against the original's by sv.py): contract, judg, chrome2, rl9, news,
  inv2 line for line. The letter-spaced pages showed three things, put
  right:
  a short word of a spaced line this editor wrote comes from pdf.js a
  letter at a time — "A SPACED LINE THAT I S", written again so: a
  word of two or three letters that is a run of its own with a
  character spacing is read whole (`linesOf`, by the run's words);
  two letters "A T" beside a spaced piece are one word, spaced as it
  is, when that piece is in this editor's copy of their font too
  (the open's mate rule: `faceOf`) — invite.pdf's "AT" lost its
  spacing once "TWO" beside it had been changed and saved;
  ls2.pdf's "ANNUAL REVIEW" was two pieces again after two saves:
  pdf.js counts the letter-spacing after a run's last letter in its
  width, so the written "ANNUAL" read a spacing longer and the gap to
  "REVIEW" came under the 0.6em the spaced-chain pass started from
  (it starts from 0.15em now), and a written line's width is less
  that trailing spacing (`itemsOf`, by its last word's measure) — a
  spaced line read a spacing longer after each save.
  What's left on spaced lines is kerning: Chromium kerned "PA", "AT"
  in ls3's capitals, and rewritten unkerned the line ends 1.8pt on
  (invite 1.6). The subset fonts a browser writes carry no kerning
  table to take it from.
  Original files read as before (33 files' lines, the baselines).
- The second save, more files (sv2.sh on rent, min, pr, paper, lab,
  mort, word, word3, lo3, rl4, chrome4, cv, gl): all line for line (gl's
  kerning apart). And a longer change (scratch `sv3.sh <file>` inside
  srv.sh: "the" → "the very", then the lines on rows the change didn't
  touch against the original's, by sv3.py): contract, rent, judg, pr,
  paper, word, word3, chrome2, chrome4, rl9, news, lab — every untouched
  line where it was, with its `just`, `letter` and align.
  Case in replace, probed as a person would (scratch `cs.mjs`, no
  server): a short word the page has in capitals — "Acme LTD", "MR
  SMITH", "E-MAIL US" — took its replacement in ordinary case ("Acme
  Limited", "Dr SMITH", "Email US"): capitals wanted six letters (not
  an acronym). Two will do where the words looked for were typed with
  small letters in them ("Ltd", "Mr", "E-mail": the page's capitals are
  its own) (`casedOnly`). As before: "iPhone" → "iPad" goes in as
  typed everywhere, "VAT" → "GST" gives "Gst" for "Vat", "the" → "a"
  "A CAT" for "THE CAT". fn.mjs: 42.
- Two new documents, ten replacements each, the save beside the
  original, read back (svs / sv2 / sv3), find, a round trip: an
  itinerary email printed from a browser (Chromium, scratch
  `mkitin.mjs` → itin.pdf: the print header and footer, From / Sent /
  To / Subject, a table of flights with a second small line in some
  cells, totals at the right, justified small print) — right all
  through (round trip 4 lines off); and an insurance schedule
  (ReportLab on a canvas, `mkins.py` → ins.pdf: two columns of label
  and value with a dashed rule between, the values flush right, a
  boxed premium, justified small print). What that one showed, put
  right:
  a leader drawn as one dashed stroke (`setDash`) is a leader as a
  browser's row of dots is (`picturesOf`: the dash pattern is followed
  through save / restore; a thin level stroke with one, 10pt and more,
  is a row of marks `w` wide at the dash's pitch): the save covers it
  where a longer value or label reaches over it and goes on with its
  marks where they're shorter. "Ms Olivia Carter" → "Dr Olivia J.
  Carter-Smith" was written over the dots, which showed between its
  words; "Graphic designer" → "Designer" left a gap;
  a long value in a column of right-held ones — the address, six
  words, under the name and over the date of birth, each ending where
  the others do and starting somewhere else — is held by its right
  end (`markAligned`: two lines and more within 4.5 lines end where it
  does, none starts where it or another of them starts): "prose" by
  its six words, it was held by its start, and made shorter stood left
  of its column. bill.pdf's "12 Feb – 11 Mar 2024" at the right margin
  is right-held by it too (no other line of 33 files changes; the
  baselines as they were);
  a justified line in a standard font this editor rewrote is told by
  the line beside it in the page's own font of that name ("Helvetica"
  both: `itemsOf`'s flush rule, `named`).
  Left: on screen a shortened value shows no new dashes until saved
  (as with dots); "19 july" doesn't find "19 Jul" (a month's short
  form: with the dates in other forms, not built unasked).
- The full pass again, after the rounds on letter-spaced print, saved
  files read back, case in replace and dashed leaders (the other tabs'
  r2–r72 with the slow ones, col, e1, f3 45 ok, find, find2, fn 42,
  rd / mk / ra; the editor's own — rb 19, swaps, r7, ed, e2–e23, e12,
  g9 — the round before): all pass. Script-side as before: r20's 401;
  r32–r34 not run.
- A packing list from a spreadsheet (openpyxl → LibreOffice Calc,
  scratch `mkpack.py` → pack.pdf: a merged title, two merged address
  cells that wrap, white headings on a dark fill, a wrapped description,
  numbers at the right, a totals row, a wrapped note), ten replacements,
  read back (svs / sv2 / sv3 all 0), find ("hafenstrasse" finds
  "Hafenstraße", a phrase over the wrapped cell's two lines, "total
  670" over two cells), a round trip (0 lines off): right all through.
  Leaders on screen as the save has them (`leadEls` where a line is
  drawn: the page's `leaders` beside a changed line — a browser's dots,
  a dashed stroke): covered (a `PicCover`) where the new words reach
  over them, gone on with at their own pitch where they stop short (a
  `.pdf-rule` with a repeating gradient: a mark `w` wide a pitch). On
  screen "Date of birth" → "Born" left a blank up to the old dots, and
  "Ms Olivia Carter" made longer touched them, until the file was
  saved. ins.pdf and gl.pdf's index: screen and save alike (the added
  dots half a point high on screen). A dashed rule right across a page
  (receipt, form2, gov) is no line's leader: nothing covered or added.
- An article printed from a web page (Chromium, scratch `mkart.mjs` →
  art.pdf: a header of the paper's name and the page's address, a
  kicker, a 22pt headline on two lines, an italic standfirst, a byline
  row, a picture floated right with its caption, justified hyphenated
  paragraphs with raised footnote marks and a link, a pull quote with
  its source, tags in pills, footnotes), ten replacements: the headline
  re-breaks, the byline, caption, source, link, tags and footnotes take
  their words ("Flooding" → "Flood defences" in the headline's small
  letters too). Read back, found and round-tripped. Put right:
  a phrase that runs over a raised mark — "…in three places.¹ The
  repairs were…", looked for as "three places. The repairs" — wasn't
  found: a row is tried again less its raised marks (`unmarked`,
  `rowHits`, in the rows' pass and the close one: a figure or sign of
  three characters at most, smaller and raised after another piece),
  found, and replaced over its words with the mark left where it
  stands;
  a justified line beside the floated picture, given a word, ran on
  25pt past the lines over it, under the picture's caption (nothing
  level with it to its right: its "room" was the paragraph's edge) —
  and kept that on the way back. A justified line alone on its row has
  its room to its own end (`roomFor`'s soft room): it's narrowed as the
  lines over it are. art.pdf's round trip: 15 lines off, other breaks
  (its last paragraph comes back on three lines for four).
  rb 19, swaps, chrome2 6, chrome4 16, news 3, contract 4, the ls
  files as they were.
  Left: the two lines beside the picture are narrowed where the
  paragraph could re-break (no line free under it; a row ending in a
  footnote mark keeps its words); a tag's longer words are set tiny
  inside its pill.
- Round trips looked at: itin, ins, pack — right (the first save and
  the way back). A phrase over a raised mark, the rest: replaced by
  another number of words, they all went before the mark ("three
  places.¹ The repairs" → "four places. All of the repairs¹ were").
  The mark stays after the word it followed (`replaceAlong`'s `markAt`,
  from `unmarked`: the piece after the mark, as `wrapAt` is the lower
  row's first): the new words part where the old ones before the mark
  ended — at the same mark of punctuation, the nearest such to their
  share by words; at another one when the new words haven't that; by
  their share alone with none. "four places.¹ All of the repairs
  were", "several different places.¹ The repairs", "places,¹ and so the
  repairs". "replace" one by one takes it in one step and one undo
  (k1.mjs). fn.mjs: 45.
  Left: a phrase over a mark and on down to the next row isn't found
  (`wrapPass` takes its rows whole).
- An end-of-year tax certificate drawn as a grid of boxes (ReportLab
  on a canvas, scratch `mkp60.py` → p60.pdf: a tiny label in each box's
  corner over its value, values in Helvetica, bold and Courier, amounts
  at the right of their boxes, a row of centred heading cells, an
  address box of two lines), ten replacements: every value stays in
  its box (a long name narrowed, a long heading fitted in its cell),
  the amounts keep their right ends; svs / sv2 0. In find, put right:
  "total for year 42650" and "in this employment 38,400.00 5,166.00"
  weren't found — the label stands two points higher than the figures
  in the boxes beside it, so they were on no one row. Rows whose pieces
  aren't quite on one baseline are tried too (`nearRows`, with the
  rows' own in both passes: pieces within three tenths of the
  smaller's size of the first one's baseline, side by side, none over
  another; only a phrase that runs from one baseline to another counts
  there). Found, every piece marked, replaced along them. The counts of
  "the" / "and" / "of" on word, rl9, contract, sr, chrome4, news are
  still the hand count; big.pdf as fast (4.4s, 4.1s).
- Find as a person would, swept over the older forms and tables
  (`fq.mjs` with a label and its value, a row's cells, on pay, form2,
  gov, rem, stmt, quote, lab, mort, ins, itin, inv2, tkt, bill, ds,
  cert, badge: some eighty searches): nearly all found. What wasn't,
  put right: a table's row with a cell on two lines and the cells
  beside it set half-way down — itin.pdf's "SK 204" beside "London
  Heathrow (LHR)" / "Terminal 5", mort.pdf's "Total amount" / "payable"
  beside "£549,871.20", ds.pdf's "Coefficient of" / "performance"
  beside "4.62". `tallRows` (with `rowsOf` and `nearRows` in both row
  passes): two lines one under the other (starting together, 0.7–1.9
  sizes apart) and the pieces whose baseline lies between theirs, on
  the baseline most of them share, read along with the two lines in
  their place. Only a phrase that takes in a piece beside and one of
  the two lines counts, once, and not when another pass marked all its
  pieces already (`crosses`, for `nearRows` too: mort.pdf's "interest
  rate 4.69%" counted twice). The counts of "the" / "and" / "of" on six
  files and "the" / "a" / "1" on itin, mort, ds, lab, inv2, quote are
  the hand count; big.pdf as fast (4.4s, 4.0s).
  Left: a phrase replaced over such a row by another number of words
  goes all into the first piece (the value's cell left empty); a label
  over a value set a letter a box ("sort code 60 16 13"); "heating
  capacity 8.4 kw" where "(A7/W35)" stands between; bill.pdf's rate 7pt
  under its row.
- A label and its value replaced together by another number of words
  (`replaceAlong`'s `kinds`): where the phrase's pieces are words in
  some and figures in others — a table row's cells, a label and its
  amount — and the new words come as runs of words and of figures in
  the same order, each run goes where its kind stood (a run over
  several pieces shared among them by their words). They all went into
  the first piece: ds.pdf's "Coefficient of performance 4.62" →
  "Seasonal coefficient of performance 5.10" had "5.10" in the label's
  cell and the value's left empty. Now "Seasonal coefficient of" /
  "performance" and "5.10" in its place; p60.pdf's "Total for the tax
  year" + "43,000.00" in its box; quote.pdf's "Managed hosting,
  twenty-four months" + "24" + "21.00"; "replace" takes it in one step
  and one undo. A piece holding both (a code: "SK 204") or a phrase of
  words only goes as before. fn.mjs: 49.
- The find sweep, the rest of the older documents (rep2, tt, sr, cv,
  menu, receipt, prog, recipe, home, man: forty searches of a label and
  its value, a row's cells, a name and the line under it): all found
  but what isn't a run of neighbours (a row's first and last cell, a
  heading over its sub-heading) and one, put right: recipe.pdf's "225 g
  unsalted butter, softened" — the amount and the name on one row, the
  name's second line under it, and the method's lines level with them
  in the next column. As one row with the method's words the phrase
  broke off there. `partFlows` (with `flowsOf` in `wrapPass`): a row's
  parts, cut where its pieces stand over 1.5em apart, each with the
  part under it; a hit is taken once (`had`). Replaced by another
  number of words, each row takes its share ("250 g salted butter," /
  "at room temperature"). The hand counts on twelve files as they were;
  big.pdf 4.7s / 4.3s.
  The layout checks, not run for four find-only rounds: rb 19, swaps
  (8), chrome2 6, ls 4, ls2 0, ls3 0 — as they were.
- Close matches: when the words as typed are nowhere in the PDF (no
  line, no phrase down two lines or along a row), they're looked for once
  more with spaces and punctuation left out of the comparing on both
  sides (`loose` in findText.js's `fold` / `findIn`; three letters or
  numbers at least): a code typed without its spaces ("GB29NWBK" finds
  "GB29 NWBK 6016…"), a phrase without its brackets ("Hosting 12 months"
  finds "Hosting (12 months)" — the bracket shut right after the stretch
  goes with it), a date with other marks ("12.03.2024" finds
  "12/03/2024"). The stats say "· close matches N" ("close" sliding in:
  the word slide), and replace swaps the stretch found for the words as
  typed. Never when anything matches as typed.
- A word the page broke with a hyphen at a line's end ("…the infor-" /
  "mation architecture") is found whole ("information", alone or in a
  phrase; both lines marked) and replaced across the two (`brokenWord` in
  findText.js, through `replaceAcross`): the new words where it began, the
  hyphen gone; a hyphen of the word's own ("state-" / "of-the-art") is
  kept in the comparing. Only a line whose last half-word is in what's
  looked for is tried.
- A number's thousands are one number however they're set apart: "1250"
  finds "1,250.00", "1'250'000" and "11 345,49" (no-break / narrow space)
  and the other way round (`fold`: a comma, apostrophe or such a space
  between digits with exactly three digits after it is passed over; a
  plain space or a full stop isn't). With "whole words", "250" isn't whole
  in "1,250". A number typed plain takes the thousands of the one it
  replaces (`cased`): "1250" → "1300" makes "1,250.00" "1,300.00",
  "11345.49" → "12000.00" "12,000.00".
- While a PDF opens (every page is drawn first: 6.5s for 120 pages), the
  open button is at work (the button at work, `openingN`): the box stayed
  as it was with no sign anything had been picked. In the row of four
  icons only the plain icon buttons are held to 34px, not the input
  button (`:not(.btn-grow)`): with smart read's icon added, the empty
  editor's "open PDF" was crushed to a 34px speck. A spinner's room that
  shuts between renders tells its row (`row-resized`, FlipRow's `look`),
  so the button isn't eased again from its at-work width at the next
  render (it hopped 10px wider as the pages came in).
- And the stats say how many pages are still to draw ("· opening 83",
  the word slide, `openLeft`, a few times a second; the stats show for it
  with the box still empty: `stats` on `BoxRow`). Showing the first pages
  as the rest come in was looked at and left: the scan reading and smart
  read take the page list as it is when the PDF opens.
- Reading a line's colours from its page's picture (`colorsIn`) is most
  of a long replace all: 3,600 lines over 120 pages took 12.4s, now 7.1s
  (what's left is each page's picture being decoded once, ~35ms a page).
  Only the colours met in the box are wiped and gone through (not all
  32,768 each time); the ink isn't looked for when the PDF says it
  (`paperOnly`); its distances are put in order as numbers, not the
  pixels by a function. Every line's colours on five test PDFs (a scan
  among them) came out the same as before.
- Replace all over more than 200 lines is done in turns (a frame's worth
  of lines, then the page gets its frame), "replace all" at work meanwhile
  (the button at work) and still one undo step, made once it's all done: a
  line's colours are read from its page's picture, and 3,600 lines over
  120 pages held the page still for 8s. A change made by hand meanwhile
  is kept.
- "replace" (beside "replace all"; Enter in the replace box): the words in
  the line Enter went to are replaced and it goes on to the next; with
  none picked yet, the first press only goes to the first (shown before
  it's changed). One undo step each.
- There was a "copy text" button (every word on the pages as it reads
  now) and a "check next" one (on to the next read line that may be
  misread): both taken out — asked for by name, "makes no sense for those
  features". `allText` stays (page by page in reading order, a blank line
  between pages, lines on one row a tab apart) as `window.__pdfEditorText()`
  for the checks that read a page back; the amber marks and "· to check N"
  stay. Save PDF is alone under the stats again (the panel open, with the
  first change).
- The PDF editor's box takes most of the screen (`--box-room: 210px` on
  `.editor-drop`: 75% of a 390 × 844 phone, 69% at 375 × 667, 77% at
  430 × 932; it was ~51%, the size PDF tools and the image converter
  keep): the tabs and the description above it, its row and the stats
  under it, the page not scrolling while empty. The add text and find
  panels are below the fold, so the page glides down to one as it opens
  (`glidePage`: on the curve, pieces added on top, just far enough to
  show all of it with 24px to spare; shut, the glide to top brings the
  page back) — it opened out of sight, and only its button's outline said
  so. The save isn't: with a change to save the box is shorter by the
  save's row (`.has-save`, `--box-room: 269px`, its height easing with
  the row opening), so save PDF comes in on screen and the page never
  scrolls under a finger that's editing. At 320px wide the editor's
  four icons fit on one line (30px each, 4px apart, under 340px wide: they
  wrapped onto two), and an input button is never squeezed ("add images"
  was cut to "add imag" in the 104px middle).
  After its review: the page glides no further than keeps the line the
  panel is opened on (picked, or being typed in) under the tabs with its
  buttons (a line of yours near the box's top was carried off the screen
  as its panel came up: 31px instead of 209, the panel's foot then a
  scroll away); what a frame couldn't scroll yet, the page not that tall
  so far, is owed to the next (it stopped 13px short of its 24); the line
  just changed at the box's foot is glided back into view as the box
  shortens for the save (it was left 50px under the edge); and the box's
  height eases only as the save comes and goes (`save-easing`: eased
  always it trailed a window being resized, and a transition of height
  alone had switched off the box's own border and background easing).
  And after that one's: the easing is on from the very render the save
  comes or goes in (`settled`: set a render later, the height had changed
  with no transition on and snapped both ways — and the line, measured
  against a box already short, was scrolled 59px too far); only the line
  just changed is brought into view (picked and changed: a line picked
  earlier and left alone pulled the box 900px to itself on a replace
  all); and the page is held back only for add text's panel and a line
  in sight in the box (one scrolled out of it stopped the glide, and
  find opened out of sight again). Measured: the box 634 → 575px eased
  over the 450ms, the changed line 15px over its foot all the way.
  And once more: the easing stays on until 510ms after the last time the
  save came or went (`saveFlip`: undone 250ms after the first change, it
  came off mid-ease and the box jumped 47px); and the line gone on to by
  Tab or Shift + Enter, being typed in, is the one kept over the foot
  (it ended 59px under it).
  Left: find ↔ add swapped, the page goes up as one shuts and down again
  as the other opens.
- Two columns of print (a newsletter, a paper) are read one after the
  other, not row by row across both (`readingOrder`, `columnOrder`): copy
  text gave "left line ⇥ right line", and Tab, find's Enter and check next
  hopped from column to column. Only where it's plainly print: a gutter
  (25–75% across) no line of the block crosses, four lines or more each
  side, most of them four words or more and nearly as wide as their
  column (the middle width 60% of the widest), the two sides side by side
  (half of the shorter one's height shared) and their widths within 45%
  of each other. A form's labels and values, a table's cells and amounts,
  a receipt, a letter's two address blocks are none of that: their rows
  stay rows, a tab apart (the first try, by line count and width alone,
  split all of them). A page is taken block by block — parted by a line
  across the gutter (a heading) or a blank stretch over a line and a half
  — so a table under the columns keeps its rows. Not on pages with turned
  lines. Kept per list of items (`ORDERS`): the page is drawn again on
  every key, and working it out takes ~30ms for 1000 lines. Checked: a
  two-column PDF with a heading over it and a table under it, a scanned
  page of paragraphs over two columns, a spread of two pages; a ruled
  table, receipts and five other test pages copy the same text as before.
  Still taken for print: a table whose two columns are both sentences of
  four words or more.
  After a second review: each side may hold columns of its own
  (`inColumns`, three across read A, B, C — the second and third were
  left interleaved); a column's short end counts with three lines beside
  a full four; what stands on a heading's row (a
  page number beside the title) stays with it, not between the columns;
  rows are made first and then read along (`byRows`: a line within half
  a height of the row's last — pair by pair, three cells of a slightly
  tilted table had no one order, and came out by arrival). A third
  review: a line lying under one of the row's isn't on it (on a table
  tilted 1° and tightly set, each row's last cell reached the next row's
  first, and the table read column by column); the sides' own columns
  are looked for only in the gutter taken (for every gutter tried, four
  columns of 1000 lines took over a second; now ~20ms); and "columns go
  on under a break" was dropped — a three-row table of sentences or a
  form under two columns was split, and nothing in their shape tells
  them from a column's last lines, which read as rows again. Not done: a
  line dragged elsewhere is still ordered by where it was (`item.box`,
  not its drawn place).
- While scanned pages are read, the stats say how many are still to come
  ("· reading 2", the word slide, `readLeft`).
- Double-click an empty spot (or tap one with "add text" on) to add a line,
  in the size and font of the nearest line; left empty, it goes again.
- A line of yours (one added): the first tap selects it (outlined, its
  trash above it, the add text panel opened on it — font, match, bold,
  italic, size, the arrows and dragging all work on it, `selectLine`), the
  next tap types in it. The PDF's own lines open to type on the first tap.
- "add text" opens its own panel (the panel open; one panel at a time with
  find: the open one shuts first, then the other opens, `openPanel`, Ctrl + F
  too): one row of the font menu · match · bold · italic. The font menu is
  the instagram repo's import files menu (`FontMenu`): a button naming the
  font with a chevron that turns over, and a card popping in above it (the
  pop) listing every font in itself, grouped sans / serif / mono — auto (the
  nearby line's), the three standard PDF fonts, and free ones kept in
  /fonts/ (`src/textFonts.js`: Arial (Arimo), Inter, Roboto, Open Sans,
  Lato, Montserrat, Poppins, Georgia (Gelasio), Merriweather, Lora,
  Playfair, Garamond, Roboto Mono, Source Code; cut to Latin, ~25KB a
  style, kept by the service worker, never precached). The menu shows each
  name as a drawing of it in its font (`src/fontNames.js`, SVG paths made by
  `node scripts/font-names.mjs` — run it after changing the fonts — fetched
  as its own file once add text opens), so no font is loaded until one is
  picked: fetching and adding all 14 to the page restyled it (~300ms on a
  slowed phone, just as the menu was reached for). The card is laid out
  (see-through, on its own layer) once add text has opened and all is still,
  and pops in and out as a CSS transition the compositor runs alone (shown
  from nothing, its layout and paint came first, ~130ms, while the engine's
  pop waited). A font's file is loaded before a line takes it (never
  measured in the stand-in); saved, it's written into the PDF (fontkit,
  just the letters used). A tap anywhere else or Escape shuts the menu;
  picked by a tap, the keys stay in the line being typed. Match, bold and
  italic are icons (match a
  pipette, switched on and off, outlined while on: the line takes
  the look of the page's own line nearest where it is — font, size, bold /
  italic, ink — and covers what's under it in the colour around it, so it
  sits in like the PDF's words; `style.match` with the nearby line's look
  in `style.like`), a row of colours (a dot each: black, grey, red, blue,
  green, white, and the device's own picker for any other; `style.color`,
  over the nearby line's ink — pressed again it's off, match turns it
  off; a colour dragged about the picker is one undo step), size (− box +,
  taken on Enter / leaving it) and move (← ↑ ↓ →, Shift 10pt; held, an
  arrow keeps moving the line — after 0.4s, faster the longer it's held —
  shown as a drag is and one undo step once let go — the finger captured
  and no long-press menu, selection or scroll on the arrows (`.hold-btn`),
  which on a phone cancelled the hold; or drag the line on
  the page, or arrow keys on it). It works on the new line being
  typed, or the last one added / tapped (outlined); with none, it sets the
  look the next new line starts with (and each new line starts in the look
  last chosen). The look is the line's `style` in its change
  ({ font, bold, italic, underline, strike, mark, size, color, move: [right, up] }), drawn through
  `styled()` on screen and in the save alike, so they can't disagree; a
  change of look is one undo step (a drag one step, once let go), kept with
  the words while typing. Its buttons don't take the keys from the line being
  typed (desktop); a new line that lost them to the panel while empty isn't
  dropped. New lines cover nothing unless matched, on screen as in the PDF
  (moved, a patch showed as a box). A font other than the nearby one's, or bold / italic it
  hasn't, is a standard font (Times-Bold and so on).
- The PDF's own lines take a look too: the add text panel works on the
  line being typed, else the last one tapped — a new line or one of the
  PDF's (font, bold, italic, colour, size, the arrows; that one line can be
  dragged while add text is on — every line draggable, a page of text
  couldn't be scrolled by touch). Its words unchanged, the look alone is a
  change (`edit.text === item.str` with a `style`; put back, no change at
  all), coming and going at once (`TextItem`'s `instant`: nothing to
  blank). Moved or resized (`styled()`'s `moved`), its old words are
  covered where they were (a cover under it on screen, the patch at the old
  spot in the save unless they came out of the page) and the new ones are
  drawn apart, covering nothing; in another font or weight (`restyled`) it's
  no longer squeezed to the old words' room. Untouched and dragged, it's
  drawn as the change it'll be (`dragGhost`). Match is a new line's only;
  a picture of text takes font and colour, not size or place (it's covered
  whole where it is). Replace all keeps a line's look.
- Undo and redo glide a line to where and how large it was (`TextItem`'s
  `glide`, the editor's `undone` count; a step of the size − / + too): a
  drag, the arrows or a size taken back jumped. Browser animations added
  on top of where it's drawn — `translate` from the old spot's offset to
  none (`composite: 'add'`), `scale` from old size / new to 1
  (`accumulate`), about the corner it's held by — so a second undo mid-way
  carries on, and the line's own turn and squeeze stay its `transform`'s.
  Not its font size itself: a size can't be added to (a step up would be
  a negative one; the browser dropped it and only shrinking glided). Only
  a change within 150ms of an undo / redo glides: a drag follows the
  finger as it is.
  One of the PDF's own lines undone all the way (its look alone put
  back) keeps its changed words for the glide (`home`, `goingHome`): drawn
  where the line belongs, over a cover in the page's colour (`coverBg`),
  then gone — taken off at once, the page's own words showed there and
  nothing was seen to glide. A centred line is slid back by half its
  growth (its scale is about its drawn right end). The selected line's
  buttons glide with it (`LineDelete`: the same added `translate`, from
  where they were — they stood at the new spot 450ms before the line;
  another line picked, they're there at once — unless it's close by (under 120px: the new line from Shift + Enter, a copy), when they glide to it: they hopped the 10px; carried across the
  40px from the page's top where they go from over the line to under it,
  that shift is part of the glide); the old spot's cover doesn't.
  While it glides home the page's own words are covered where the line
  belongs by a still cover of its own (`TextItem` returns it beside the
  button): the gliding words' cover moves and grows with them, and the
  page's showed under a line coming back from elsewhere or smaller. Only
  an undo's glide holds the words (`due`): nudged back by the arrow keys
  there's no glide, and they'd linger 450ms for nothing.
  The line being typed in glides too (`LineInput`, the same `glideLine`):
  a phone opens a line to type on the first tap, and resized or moved
  there by the panel it jumped — which is where it was first tried, and
  "didn't work". Where each line was last drawn is kept by its id
  (`DRAWN`), not in the element: a line is an input while typed in and a
  button once it isn't, and a glide starts from where the line was,
  whichever drew it. Checked on an emulated phone with the buttons (not
  the keys): size steps while typing, then undo / redo once it's saved.
  The box's width glides as well, whenever its words or their look
  change (an undo, a redo, replace all, bold): a selected line's black
  outline — and the patch — snapped from one width to the other while the
  words faded through their blank (seen in a screen recording: an italic
  undone and redone on a selected line). `TextItem`'s `wide`: `width`
  animated from the share of the page it's drawn at to the new one (a
  share, so a zoom isn't a change), only when the words / font / size
  differ (`sig`: drawn again mid-glide, as on every key, it's left to
  finish); a line with no change is as wide as its box says, nothing
  measured; going, it glides at once to the width it'll have once gone
  and holds it. Text 83 ↔ 161px wide on an emulated phone: eased over the
  450ms both ways, with the fades.
  A line held by its right end or its middle glides too: narrower than
  its words, a box lets them out to the right whatever it's held by (an
  amount's words slid sideways as its box glided — for an hour those
  lines were left to snap), so the words are slid back by what hangs out
  (`w.run`: `translate` on the run, all of it held by the right end, half
  by the middle), on the same clock. A flush-right amount and a centred
  title, text made longer, undone and redone: the box eases, the words
  don't move a pixel. Not more than 24 lines in one go (`WIDE`: each is
  measured — lines as they're first drawn don't count, or a page of them
  used the 24 up and the rest had no width to glide from — and a replace all over 1000 lines took 0.7s in one frame on a
  desktop): past that they snap.
- The colour row ends in a magnifying glass (`picking`, the scan-search
  icon, switched on and off): with it on, a finger or the pointer on a
  page shows that spot in a round glass (`.pdf-loupe`: 11 of the page
  picture's dots across, each a square, a small frame on the middle one,
  the ring in its colour), over the finger (under it near the top); let
  go, that colour is the line's (`style.color`, one undo step) and the
  glass is put away. Escape or a tap off the pages puts it away too. The
  glass is moved and drawn from the pointer's own events, no state; it
  pops in and out as a CSS transition. The page doesn't scroll under the
  finger meanwhile (`html.pdf-picking`: `touch-action: none`). It reads
  the page's picture, so a change drawn over it isn't what's picked.
  The tap's own click is swallowed (kept for 400ms: on a phone it comes a
  moment after the finger lifts, and opened the line under it); a touch
  the phone takes back picks nothing; shutting add text puts it away.
  (The click is waited for only after a finger lifted on a page: put away
  by its button or Escape, the next tap within 400ms was lost.)
  A tap off the pages puts it away on its click, not as the finger goes
  down: the colours are a screen below the taller box, and the scroll
  back up to the PDF switched the glass off.
- Underline and strike through (icons after italic; `style.underline`,
  `style.strike`, any line): a rule 0.06em thick in the line's ink, its
  top 0.1em under the baseline / its middle 0.28em over it — CSS on screen
  (`ruleCss`, on the words' own span: a decoration doesn't reach into an
  inline-block), a filled bar as long as the words in the save, turned
  with them.
- Highlight (the marker icon after strike through; `style.mark`, not a
  picture of text): the line's box filled in marker yellow (`MARK`) behind
  its words — on screen the patch's colour, in the save a bar drawn before
  the words, as long as they are.
- Duplicate: a copy button beside the selected line's trash (they pop as
  one, `.pdf-line-tools`), or Ctrl + D (while typing too): a new line one
  line down (1.3 × its size, along its own down) in the same words and
  look, one undo step, selected in its turn. A copy of one of the PDF's
  lines is a new line as that one is drawn (its font and size baked in).
- Several lines pasted into the line being typed (an address, a list;
  `pasteLines`): the first goes in at the caret, the rest become new lines
  under it, one under the other in its look (blank ones dropped, 40 at
  most).
- The selected line's buttons stay on the page: under the line when it's
  within 40px of the page's top (over it, the edge cut them off; measured
  when the line changes, not per keystroke), and never past the right edge
  (`left: min(…, calc(100% - 104px))`). Three of them: trash · copy · new
  line under it (Shift + Enter's button, for a phone; on a saved line it
  opens a new one under it in its look).
- While typing, Ctrl + B / I / U switch bold, italic and underline (with
  the panel shut too). Shift + Enter saves the line and opens a new one
  under it in the same look (`nextLine`, `lineUnder`): line after line, as
  in a text box. A new line saved by Tab or Shift + Enter isn't taken for
  one left empty as the next opens (`justKept`: its change isn't in the
  state yet — it was thrown away).
- Pictures open too (the open button and dropping / pasting take any image
  the browser can show: JPG, PNG, WEBP, HEIC…): made a one-page PDF the
  picture's shape, A4's long side, drawn upright (`pictureToPdf`), then
  read as a scanned page.
- Scanned / photographed pages (one picture over most of the page, no text
  of its own) are read in the background once open (`readPage` in
  `src/ocr.js`): drawn ~5000px on the long side, made black on white
  (`src/inkWorker.js`, Sauvola's local threshold — the average and spread
  around each pixel, window ~1% of the page — off the page's thread; the old
  "darker than the average by 10" turned a noisy page's paper into specks:
  58% of words read on test scans, now 99.5%), read whole;
  lines split at gaps of ~5 letters (columns), junk dropped (words Tesseract
  isn't sure of unless long letter/number runs), and pieces whose words
  span several close rows re-found from the ink and re-read line by line.
  Each becomes a line to change, turned with the scan's tilt, in Courier
  when its letters all take the same room. The ink colour everywhere is a
  solid stroke's (75% of the way to the darkest inked pixel), not the
  darkest speck. Lines Tesseract wasn't sure of (mean confidence < 90) are
  then read again as close-ups (the page as drawn at 48, 32 and 72px
  letters, and black on white at 48) and the five readings vote letter by
  letter (`rereadLine`, `votedReading`, as for pictures), updating the line
  in place unless it's being changed. On a blurred, tilted, grey photo of a
  receipt this took the lines read exactly from 6 of 9 (the best whole
  reading kept "Cappuccing", "4.235", "JIE" for 1.18) to 9 of 9.
  A read line lying on the page's own text (a searchable scan) isn't added.
  A read line's colours come from the sharp scan it was read from, not the
  page on screen (small print's ink came out grey); a line already changed
  isn't re-worded by a later re-read. Letters and numbers mixed up inside a
  word are put right by the rest of it (`tidy`: "1O5" → "105", "C0MPANY"
  → "COMPANY").
  Light print on a dark ground (a dark page, a table's dark heading row)
  is read too: `inkWorker.js` tells the ground tile by tile (most of a
  tile in the darker half of its own range: dark ground), eased between
  tiles and only where the pixel's own neighbourhood is dark, and there
  the lighter pixels are the ink. A capital I read as l, | or [ at a
  word's start is put back (`capitalI`: "lllegal", "ltem", "[tem"; no word
  starts l + consonant). Measured on 13 made-up scans (fonts, sizes, grey,
  tilt, blur, dark, a dark band; scratch `ocr/eval.mjs`, read through
  "copy text"): 96.5% of words right before these two, 98.2% after (the
  dark page 56 → 63 of 64, the banded one 55 → 64); all but 4 of what's
  left is one made-up code of look-alikes ("O0I1l-5S8B-ZQ2G").
  A page photographed askew is straightened before it's read (`tiltOf`:
  the slope at which the ink's rows pile into the sharpest peaks, tried
  every half degree to 15° either way on a small copy, then every tenth;
  only over 1° and clearly better than flat; `straightened`: turned back
  on white, grown to hold its corners). Lines come back in the straightened
  picture's pixels, as `raw` and `ink` are (re-reads, colours), and
  `back()` puts them on the page — the editor's `toPdf` goes through it.
  Tilted 5°, a test page read 32 of 64 words; straightened, 63. An address
  read in two at its "@" is joined ("olivia.carter@ gmail.com"). A second,
  harder set (scratch `ocr/gen2.mjs`: low resolution, JPEG, a shadow,
  cream paper, perspective, 5° tilt, fixed-width, red): 89.7% → 94.7%.
  A whole-page reading Tesseract isn't sure of (letters' mean confidence
  under 87: small or low-resolution print, a JPEG) is tried again on the
  page as it was, not black on white, and the surer reading is kept (more
  letters, surer of them, by over 2%): the hard set 94.7% → 95.6%. Reading
  every page both ways would double the wait; clean pages score 88–93.
  A read line's typeface is told from the scan (`serifOf`): its longer
  words drawn in Helvetica and Times, upright and italic — capitals as
  tall as the scan's (24px copies), each word stretched to the room it
  takes there — and laid over the scan's ink; the kind that covers it best
  (shared ink over either's, less for how far it was stretched) is taken:
  serif by 3%, italic only by 12% (a wrong slant shows more). A line with
  under 10 letters to tell by goes with the page's other lines. So words
  replaced on a Times scan are written in Times (they were always
  Helvetica), italic print in italic. On the 23 test scans: every line's
  kind right on 22, 10 of 12 lines italic on the italic one, no italic
  anywhere else.
  A grainy photo is smoothed before it's made black on white
  (`inkWorker.js`: the usual step between pixels six apart says how
  grainy — next-door pixels say nothing once a small photo's drawn
  larger; over 5 grey levels each pixel becomes the average of the square
  around it, 3 / 5 / 7 wide): the grain's dots came out as ink and a page
  plain to the eye read as nothing. Made-up phone photos (scratch
  `ocr/gen3.mjs`, `gen4.mjs`: the page on a dark or grey table, tilted 3 /
  −7 / 12°, uneven light, grain, JPEG): 0 of 256 words before today's
  work (tilt, the dark table and grain each sank it), 250 now; three
  grainy pages 0 → 185 of 192. Clean scans measure no grain and are
  thresholded exactly as before.
  Fixed-width print (Courier) is told from one letter to the next
  (`monoByPitch`: in a fixed-width font the step between letters' middles
  never changes; in a proportional one it follows the letters' Helvetica
  widths), falling back to word widths when the letters can't tell (most
  capitals). A read line is sized by its font's capital height
  (`capHeightOf`; fixed-width also by its length, 0.6em a letter). A
  stand-in narrower than the original by over 6% is letter-spaced, not
  stretched (`fitWidth`: CSS `letter-spacing`, PDF `Tc`) — stretched, a
  letter-spaced typed name went fat and squat.
  Bold print is found by stroke thickness for its height against the page's
  usual (`strokeOf`); Courier only when word widths fit fixed-width letters
  better than proportional ones (a few plain words passed by letter count).
- A read line that may be misread is marked (`item.unsure`): underlined
  in amber on the page, counted in the stats ("· to check 2", the word
  slide), its title saying so. Until its close-ups have voted: a first
  reading under 75; after: fewer than half the readings gave the words it
  ended up with. Opened (or changed), it's no longer marked. (A "check next"
  button went through them in reading order; taken out.) On test scans
  it marked the look-alike code on a clean page, the two lines with
  mistakes on a page in perspective, 10 of 12 on 10px print (most wrong).
- Scans in French, German, Spanish, Italian, Portuguese and Dutch are read
  with their own letters and words (`@tesseract.js-data/*`, served from
  /ocr/ like English's, each ~1–3MB, fetched only once a page in it is
  met). No menu: the language is told from a page's first (English)
  reading by its little words (`languageOf`: le / der / el / il / o / de…,
  matched without accents; five or more, 12% of the words, a quarter more
  than any other language's, English included), and the page is read again
  as `eng+<it>` (`worker.reinitialize`); it stays for the lines and
  pictures read after, till a page says otherwise. Made-up invoices, words
  right before → after: French 59 → 66 of 67, German 53 → 63 of 64,
  Spanish 57 → 68 of 70, Italian 58 → 70 of 70 (it was "Miller" for
  Müller, "Compaiia", "Societa"). A PDF with text of its own says its
  language as it opens (`readingIn`, its first pages' words), so the
  pictures of text on it are read in it from the first; each PDF starts
  afresh in English. A page in several languages is read with them
  together (`languageOf` gives "deu+fra+ita", in one order always: those
  showing three little words no other language has; or, a line or two in
  each of many, the four most seen) — only when the other languages'
  little words, each counted once and leaving out those that are English
  words too ("per", "over", "com", "van", "am": `ENGLISH_TOO`), outnumber
  English's by a fifth and are 8% of the page: an English invoice's
  "per unit" and three .com addresses made it Portuguese and Italian.
  Tesseract's own sample sheet (eurotext.png: six languages, the first
  real picture tried), read with all six: "über", "„schnelle”", "rápida",
  "cão" right ("iber", "répida", "cdo" as English alone), at the cost of
  a slip or two six languages together bring ("faulem", "preguiçose");
  "marron rapido" still has no accents. Its English sample (phototest) read whole but for
  "is" → "Is". A currency sign or an & standing alone is kept
  ("8,50 €" lost its €). Other scripts (Arabic, Cyrillic, CJK) aren't read:
  the standard fonts couldn't write the new words either.
- A small picture is read enlarged sharply (a screenshot, a low-resolution
  scan: its own pixels — `dots`, from the PDF's image and how wide it's
  drawn — under two thirds of what it'd be read at): the page is drawn at
  the picture's own size and enlarged in `inkWorker.js` (`enlarged`:
  Lanczos, three lobes, rows then columns) on its way to black on white;
  `readPage(canvas, { grow })` returns everything in the enlarged picture's
  pixels and the editor takes the viewport that size. The browser's own
  enlarging blurred small strokes together: 10px print on a 700px
  screenshot read 51 of 64 test words, 62 this way. All sets after it
  (words right): clean 98.8%, hard 98.4%, photos 98.0%, the six other
  languages 99.5% (Portuguese 59 → 75 of 75, Dutch 67 → 71 of 71).
- "Rows run into one" (worked out again from the ink, `refine`) are told
  by words half as tall again as the lines around them (two each side),
  not as the page's usual print: on a page photographed at an angle the
  near side's print is larger all along, and its good lines were re-read
  from crops that cut their first letters ("hank you for your order",
  "legal"). The page in perspective: 60 → 63 of 64 words.
- Ruled lines are taken out before a scan is read (`inkWorker.js`: runs of
  ink three windows long and more, along rows and down columns — a
  table's grid, a box, a form's underlines): Tesseract takes a grid for a
  drawing and read nothing inside it. And a column of short cells one
  under the other (quantities: "2 / 6 / 1 / 3") came back as one upright
  nonsense word ("Ww rr ODN"): a piece far taller than the print is kept
  past the specks' cut, and when none of its rows reads like it but each
  reads surely on its own (`refine` returns them), they're its lines; a
  lone figure on a row with other pieces is kept too. A bordered test
  table: 13 of 45 words (only what's outside it) → 45, each row's cells in
  order in "copy text". A page of justified paragraphs over two columns:
  113 of 113.
  The rules taken out are far longer than a letter whatever the print's
  size (8 windows, 300px at least) and thin across (`THICK`): at 3 windows
  a small read area lost its letters' stems and dashes. A close-up's
  black-on-white copy keeps its rules (`inkCopy`).
- What a page's reading leaves out is read after it (`leftovers`): ink no
  read line covers, found on a small copy (a quarter-letter to a cell,
  made small by halves so a thin "1" isn't lost between pixels), in spots
  the size of a short piece of print, each read as a line of its own (and,
  failing that, as one character: an upright stroke alone is a 1) — kept
  only when it reads surely and stands on a row with print already read,
  of its size (a photo's shapes read as a sure "f" or "A" stand on no
  line). A table's lone figures in a picture on a page: none of 4 → all 4;
  no line added on any of the other test pages.
  A column of cells whose rows run together on the small copy (a row
  apart by under two cells: one tall spot, passed over) is taken row by
  row along the print read beside it, each row cut close above and below
  (`tight`), up to 120 spots. A public bank statement (tesseract.js's
  bill.png, the first real table tried): the cheque numbers and the first
  four debits were missing whole; now 5 of 7 numbers and all the debits
  are there. Still missing on it: two numbers, most of the "-" / "EX"
  marks after the balance. "31Jul2018" came out "3102018": its first
  reading, right and 89 sure, was outvoted by four close-ups 24 to 60
  sure (the dashed rule over it in their crop) — one reading 25 and more
  surer than every other, none of those agreeing with another, now stands
  as it is (`votedReading`). Not "less sure readings have no vote", the
  first try: that let one sure misread silence four that agreed, and
  moved the vote's anchor off the page's own reading. The sets after it:
  all as they were.
  (A spot is split only where its ink comes in bands with far less
  between, 40 rows a column at most: an upright stroke or a page's dark
  edge is inked all the way down, and each "row" read as a sure I.)
- How long a page's reading takes, on the build machine (headless
  Chromium, the library's first load included): lines on screen after
  4–4.6s, everything settled (close-ups, leftovers) by 4.6–5.7s, on a clean
  page, a grainy photo, a ruled table, 10px print, a French page and a 5°
  tilt alike. Not measured on a phone.
  An eight-page scanned PDF mixing them (plain, Times, tilted, dark, a
  ruled table, French, a photo on a table, 10px print): all read in 24s,
  about 3s a page, every page its lines (the French one in French, the
  English ones after it in English again).
  With the page's thread slowed four times (Chrome's CPU throttle; the
  reading itself runs in workers it doesn't slow, so a real phone is
  slower still): lines after 6.5–8.1s, settled by 8–10.3s.
- A made-up shop receipt (narrow, fixed-width, dashed rules, amounts at
  the right; scratch `ocr/gen6.mjs`): 47 of 47 words, 46 tilted 3° and
  blurred, 42 at screen resolution ("1.68" → "1" there).
- A read line's baseline and capital height take each word's letters into
  account (`bottomOf`, `topOf` in `readPage`): a word with a tail (g, p,
  y, a comma) reaches under the line by about a fifth of its box, one
  with no tall letter ("one", "sum") stands only as high as a small x. A
  table cell is often one word: "Description" came out a third too large,
  sat low and lost its bold.
- A read line keeps its wider gaps as several spaces (`readPage`: a gap
  well over the line's own space — its narrower gaps', a quarter of the
  way up them, not the middle one: in a table row most gaps are wide — is
  as many spaces as it's wide, 12 at most; with under three gaps to go
  by, only one over a letter and a half wide; a gap
  under a third of a letter is a word boxed in two and tells nothing; the
  line's own space is never taken as over 1.3 letters, so a row whose
  gaps are all wide keeps them (not where most of its words are one
  character: "I I I" would spread out): a receipt's "GREEN GROCER LTD" came
  out double-spaced): a table's
  narrow columns ("2  8.00  16.00") were joined by one space each and
  closed up to the left once the line was written again. The
  close-ups' vote gives its words the first reading's gaps back.
- While a line read off a scan or a picture is typed in, the scan's own
  words show just under the box that covers them (`.pdf-line-peek`: the
  page's picture cut to the line, a tilted line's whole straight box), to
  read against; nothing to tap.
- What counts as a scan to read: the page's pictures of any size (one, or
  the strips a scanner cuts a page into; each over 3% of the page) cover
  a fifth of it or more, and no more than six of the page's own lines lie
  on them (a fax's header and a stamp are printed over the scan itself) (a searchable scan has its words there already). It was "half
  the page, and two lines of text at most anywhere on it": a fax's header
  line, a scanning app's footer, a stamp or a typed note above the scan
  made its words untappable, and a scan pasted into a letter or a
  screenshot in a report was never read. Only the part the pictures take
  is drawn out and read (`scanBox`; `readAt` cuts it from the drawn page
  and puts lines back by its corner after `back()`).
- Searchable scans' invisible words (`3 Tr`) are cut on save but the line
  keeps its patch: the picture's words are still there.
- Letter-spaced words that pdf.js reads as "T r a c k e d" are joined; a
  space placed on its own carries the line on (wide word spacing) — not one
  over 1.5em wide: that's pdf.js spanning a column's gap (a table's label
  to its value), and carried over it, label and value were one line.
- A line's ink is the PDF's own fill colour, not the drawn page's pixels
  (`picturesOf` follows the page's text commands — where each run starts,
  moved on by its letters' widths — and each line takes the colour of the
  run starting at it: small print sampled paler). The background is still
  read from the page.
- An address read off a picture or a scan is put back together
  (`tidyAddress` in ocr.js): a known mail host a letter or two off
  ("gmall", "gaagle") before something read as "com" (" cam") becomes
  "@host.com", the "@" replacing what was read in its place ("gi", "fi",
  "id"; none added where nothing was), "noreply" put right. On the test
  headers the letters read right went from 91 / 93 / 99% to 98 / 98 / 100%
  (8 / 9 / 10px).
- Words in annotations are lines to change too (`annotItems`): a filled-in
  form field, a text box added in Preview / iPhone Markup — pdf.js leaves
  them out of the page's text (a receipt's number and memo, typed into its
  fields, couldn't be tapped). Their lines, start and size come from
  pdf.js's `textContent` / `textPosition` / `defaultAppearanceData`; saved
  changed, the annotation comes off the page (`dropAnnot`; a field's only
  box takes the field with it) and the words are written in its place, its
  unchanged lines written back as they were.
- Lines set flush right keep their right end (`markAligned`: a straight
  line whose right end lines up with other lines' right ends more than its
  start does with their starts — or as much, when it's a number: a column
  of amounts). "€120.00" made "€5.00" hung left of its column otherwise.
  On screen the line is held by its right edge (`right`, `text-align:
  right`, its squeeze about its right end); in the save its words are
  shifted by the room left over, as a right-to-left line's are.
  Centred lines keep their middle the same way (`align: 'center'`: the
  middle lines up with other lines' middles and neither end with theirs,
  or, alone, with the page's middle; held on screen by `left` at its
  middle and `translateX(-50%)`, shifted by half the room in the save).
- Smart read (the sparkles icon in the box row, outlined while on;
  `src/cloud.js`, `checkOne` in PdfEditor.jsx): a scanned page is read by
  the app first, on the device, as always — and that reading stands as it
  is offline, with no key, or when a check fails. Online with a key, each
  page read is then checked by Claude: the page drawn at the size Claude
  takes a picture at (`sizeFor`: 2576px, 4784 squares of 28px — so the
  places it gives are the picture's own pixels) goes with every line known
  on it ("number | left,top,right,bottom | text") to the Claude API, which
  gives back `fixes` (lines misread: their words put right in place,
  never one being changed or already changed) and `missed` (lines the
  app's reading left out: added as lines to change, in the page's usual
  typeface, sized by their box; none in other scripts, none lying on a
  line already there). A line checked is no longer "to check", and the
  close-ups' vote leaves it alone (`item.cloud`). "· checking N" in the
  stats while it lasts. The key is the person's own, typed into the
  icon's pop-up (what's sent is said there; on / off; forget key), kept
  on the device (`localStorage`), sent straight from the browser to
  api.anthropic.com (the SDK's `dangerouslyAllowBrowser`; the SDK is its
  own file, fetched at the first check). Refused, smart read goes off and
  the pop-up opens; no way through, the page is tried again once back
  online — or, while the device says it's online (wifi with no internet,
  the API blocked), after 4s and 8s more, then left with a word said
  (`offTries`: tried again at once each time, it sent a request every
  0.7s for as long as the PDF was open). Model `claude-opus-5-6`, effort low, its answer held to a
  schema, the API's own fallback on. Four icons in the row are 34px each
  (at 40 the fourth wrapped at 375 and 390 wide). Checked against a
  stand-in for the API only (scratch `t/smart.mjs`: the request's shape,
  fixes and missed lines applied, wrong key, dropped connection, key
  typed with a PDF open) — no key in the build session, so never yet
  against the real one, and nothing measured of how well it reads.
  Not sent: pages with text of their own and no scan, pictures of text
  (an email's header), and nothing from any other tab.
- Right-to-left lines (Hebrew) are written in drawn order (`visualOrder`),
  keeping their right end; Arabic needs shaping and isn't handled.

Undo / redo, the same in every tab (`src/useHistory.js`): the tab's state
kept as whole snapshots; typing in one box is one step per burst (same
group within 1s); Ctrl + Z / Ctrl + Shift + Z (or Ctrl + Y) while the tab is
open (`useUndoKeys`; text tabs take them in their boxes too, the browser's
own undo broke on text set by a conversion). What an undo can bring back
(an image, a page's file and picture) is let go only once no undo or redo
can reach it. PDF tools
keeps page pictures apart from the pages (id → url), so a snapshot taken
before a picture was drawn still shows it.

Which buttons go where:
- Under the box: getting things in and the result out (add / paste, save,
  copy, convert); with nothing in the box only the input button (paste /
  add / open) is there, the rest comes in with the first upload, acting on
  the whole tab (or the first item when none is picked). No button is
  filled (no black "main" button anywhere): all are the same plain button,
  outlined only while switched on. The input and the action icons sit in
  the box row's middle (input first); the saves (words) are their own row
  under the stats (and any options panel). Image converter add · copy, then
  save PNG (its format, the word swap); metadata editor add, then save photo
  ("s" slides in from the second photo, the button easing wider); PDF tools
  add · split (scissors), then save PDF ("save merged PDF" with several
  files) · save PNG; PDF editor open · add text · find · smart read (switched on and
  off, outlined while on), then save PDF (there only while
  there's a change to save: it slides in with the first and out when the
  last is undone); QR make paste, and under the code
  copy / save PNG · save SVG; case converter paste; QR scan
  (no box row) choose image · use camera. The case converter's buttons are fixed rows,
  the same on every screen (`.button-rows`): lowercase · UPPERCASE /
  Title Case · Sentence case / camelCase · snake_case / kebab-case · tidy
  spaces.
- A button gone green (done: copied, saved) stays green under the pointer
  (no black hover border), and nothing else flashes with it (the case
  converter's box no longer gets the black outline flash).
- The box row, right under the box: undo · redo | the input and action
  icons | the trash, the stats under it (see the box row above).
- No select all: tap cards to select; the trash takes the selection (or
  everything). Tools switched on and off are buttons under the box,
  outlined while on ("keep details"; the PDF editor's add text and find). There's no bottom bar
  (text diff, the last tab with one, was removed).
- Settings that change the result (format, size, quality, the QR error
  level) sit in the tab's options panel (the
  panel open, opening once there's something in the box), above the buttons.
- A picture's own controls stay on it as symbols: the card buttons
  (‹ › ⟲ ⟳ ×), the PDF editor's zoom − / + and the trash over its selected line.
- A button is either words or one icon, never both (except the input button
  while its box is empty: icon and word, shutting to the icon); the getting-file verb
  is always "save" (never "download"). Icons only where the symbol is
  universal: the input buttons (paste, add images / photos / PDFs, open a
  PDF, choose image), copy, undo / redo, the trash,
  split (scissors), the PDF editor's add text, find (magnifier) and smart
  read (sparkles), its
  panel's match (pipette) · bold · italic · underline · strike through ·
  highlight, the colour row's magnifying glass, the selected line's duplicate (two sheets and a plus) and new-line buttons, and the
  corner keyboard-shortcuts button; each has a title and aria-label.
  Everything else is words (the saves, reset, use camera, the cases). Every save button is "save" and what
  it saves, never "save as": file types in capitals (save PDF, save PNG,
  save SVG, save JPG), else the thing (save photos).

A tab switch starts one glide of the page on the curve from its first
frame (`tabGlide` in App.jsx), to where the page belongs once the new tab's
height lands; followed frame by frame from the resizes, it jittered on
iPhone and seemed to scroll up before the tabs moved.

Text is centred in its buttons by the font itself: 'Jakarta Centered'
(`src/assets/fonts/jakarta-centered.woff2`, first in `--font-body`) is Plus
Jakarta Sans with its letters drawn 0.09em higher in their line, line heights
and baselines unchanged — as it comes, the lowercase words sat ~1px under the
middle of every button, tab and pill (measured in pixels: now within ¼px).
Never nudge words with uneven padding or `top: 1px`; a new font gets raised
the same way (its glyphs, not its ascent/descent, which round per size and
change line heights). OFL: `src/assets/fonts/OFL.txt`.

The selected outline is the instagram repo's selected row: 1px border and
a 1px ring in the text colour (pure white in the dark), easing in and out
over 450ms.

A screen reader hears a stats line once per change: `Count`'s counting
number is `aria-hidden`, and the number it lands on is beside it, unseen
(`.sr-only`) — counting inside a live region, it changed the line's words
some 27 times a change. (So a stats line's `textContent` holds each number
twice.)

For a screen reader the page has a heading ("toolbox", unseen) and a
`main`; a switcher over panes (`panes` on `TabSwitcher`: the page's tabs,
converter / metadata editor, make / scan) names each pane by its tab; one
that's only a choice (format, scale, QR level) has no ids (its keys repeat
the tabs': "pdf").

In the dark the faint text (hints, placeholders: `--text-faint`) is
#83838c: 4.5:1 and over on the page, a box and a card (#71717a was 3.7–4.1).
A line in the PDF editor says its words to a screen reader ("Change: …").

A button gone green says so to a screen reader ("copied", "pasted",
"saved", "converted and copied": `useDoneFlags`' second argument, said
through the toast's unseen status line, `toolbox:say`).

Every stats line in the app is label first ("characters 3 · words 1", "pages 0 ·
files 0") so only the numbers change, counting.

The engine's "too small to move" cut-off is per kind of value: half a pixel for
sizes and slides, 0.002 for scale and opacity (a half-unit cut-off skipped
every 95% ↔ 100% scale).

Buttons are always `--button-gap` (6px, the instagram repo's) apart: button
rows, the settings row, the box row, card buttons, the zoom controls.

Spacing down a tab, the same everywhere (measured in every tab):
- 6px: between buttons, and between rows of one group (the case
  converter's rows, the icon row over the save row, the rows inside an options panel, find and replace).
- 10px: under a box to what belongs to it (the box row), and the description to its box; a text line under
  controls (the QR level's hint).
- 20px: between groups (the box row to the buttons or an options panel,
  the panel to the buttons, the buttons to a result box). Never fix a
  gap with margins on a panel that opens: they only count while it's
  drawn, so everything under it jumped 4px as find opened / shut (a panel
  clips only while it moves, so it needs no room for focus rings).

On a phone every tab fits the screen empty, without scrolling (checked
at 375 × 667, 390 × 844 and 430 × 932): the page ends 24px under its last
button (it kept 140px for a bottom bar on every tab and scrolled for it);
text boxes take what the screen has left (the case converter's
`calc(100dvh - 360px)`, QR
make's 112px, its code `--qr-size`). Only what opens below (results,
details, options) scrolls. The case converter never scrolls the page
(`html.no-scroll` while it's open, on screens 480px+ tall: a phone on its
side still scrolls to reach the buttons); its text scrolls inside its box,
which goes down to 120px to fit.

Rules that keep it smooth (each was a real bug):
- What's put away when it isn't in use: the QR camera as the page is
  hidden (another app, another browser tab: it went on filming behind
  it); the scan reader's worker after three minutes with nothing read
  (`restLater` in ocr.js: tens of MB kept for as long as the page was
  open after one scan; the next read starts a fresh one); an image kept
  only for an undo keeps its file, not its decoded copy.
- Idle, the app asks for no frames and runs no timers or animations, in
  any tab (checked in 20 states). The spinners in the save buttons' shut
  rooms turned for good out of sight; they turn only while their button is
  at work (`data-spin` on `.work-spin`, off once it has swooped away).
- A motion's clock starts on the first frame it's drawn in (the engine's
  pieces start at `null`, set by its next frame), not when it's asked for:
  the change that asks for it (cards added, a tab's buttons coming in) makes
  that frame slow, and timed from the ask the motion had run a quarter of
  its way by the first frame shown — it jumped, then eased. Motion asked
  for later in a frame the engine already stepped (a ResizeObserver: a
  row's button glide) starts on that same frame (`frameTime`): a frame
  behind the word sliding beside it, the centred row wobbled.
- Nothing scans a row's whole insides per frame: "is anything in here
  easing its width?" asks the engine's few moving things (`widthMovingIn`);
  `querySelectorAll('*')` on every button every frame took ~90ms of a slide
  on a phone. A row watching itself rewrap reads its buttons' spots in a
  ResizeObserver (after layout, free), not each frame after the engine
  wrote styles (a forced layout per frame); `FlipRow` toggles inline widths
  to measure only when one is set.
- No heavy drawing on every keystroke: QR make's code is drawn on screen at
  4px a square (scaled up crisp), the 1024px PNG only made to save / copy
  (drawn at 1024px per letter, it took most of a frame as buttons slid in).
- `prefersReducedMotion` keeps one media query (asked anew every motion).
- The page coming back into view (another app, the tab switcher) draws with
  transitions off for two frames, and so does a light / dark change (the
  inline script in `index.html`): iOS flips the scheme to snapshot the app,
  and every colour eased back as you returned — a flash. Fonts are served
  from the service worker's cache first (a reloaded page drew the stand-in
  font, then swapped).
- The metadata editor's rows are all one size: its value boxes are drawn by
  us (`appearance: none`), not iPhone's own date / choice boxes, and an
  empty box has no remove button at all (it slides in as you type). No example
  placeholders (grey "Apple" read as the photo's own value).
- A row/box measures positions against itself (`position: relative`), never
  against something that moves with the boxes above it.
- Nothing is measured while hidden (a closed panel measures 0px).
- A leaving copy is hidden before its motion styles are dropped.
- Heavy work (encoding an image) never runs on the page's thread while
  something moves (the size estimate runs in `estimateWorker.js`).
- Text being clipped while it resizes must not change its baseline.
- Nothing in a list is moved in the page while it moves on screen: the
  browser restarts a moved element's CSS animations and drops its
  transitions (PDF pages' pictures flickered on every reorder). `MotionList`
  places items with CSS `order` and fixes the page's order once still; a
  picture that fades in when loaded does it from script, once.
- The camera, stopped, keeps its last frame while it pops out (paused);
  its tracks stop once it's gone (stopped at once, it went black and
  seemed to snap away before the box eased shut).
- A hint centred over a box that eases is centred in the outer box, not
  the inner one that changes size at once (the QR hint jumped 24px).
- Focus handed on (a button gone under the keys: the trash emptying the
  box) goes to the first live button that isn't hidden away (`[inert]`,
  `aria-hidden`): sent to undo as it faded out, it was dropped to the page.
- A button lets go of focus only after a pointer click (`if (e.detail)
  e.currentTarget.blur()`): blurring on a keyboard press threw keyboard
  users back to the top. Never in a key handler (Enter in the PDF editor's
  text box blurs to save, unconditionally).
- A motion's target that can change while it runs is followed (a tab
  push's height, a word slide's width, via a ResizeObserver while moving);
  a ghost fades out from the opacity it's drawn at, never from 1.
- Every motion that can change again mid-way adds a piece on top (the
  engine; the count and the editor's zoom buttons do the same): restarted
  from where it's drawn, it stalls at zero speed, then rushes.
- Heavy work on the page's thread (a thumbnail, a picture's colours, the
  PDF editor's sharper redraw and scan reading) waits for `whenStill()`
  (engine.js) so it can't stall a frame mid-motion; it first looks a frame
  on (asked at once, the cards just set to come in hadn't started, and a
  PDF's first page was drawn as its card popped in). A list measures
  everything before it moves anything. The PDF editor decodes its first
  pages' pictures before showing them (decoded at first paint, that frame
  took ~100ms as its buttons and stats came in).
- Photos coming in (the image converter, the metadata editor): a card's
  small picture is made from the file itself (`makeThumb(img, file)`:
  `createImageBitmap(file, …)`, read and shrunk off the page's thread;
  only the width asked for, so a browser that doesn't turn the file as the
  photo says is told by the shape and the picture is used instead). From
  the picture, each big photo was decoded again on the page's thread: 16
  photos of 12MP held it still for 0.7s. Nor are those photos decoded as
  they come in (`loadImage(url, { decode: false })`: they're drawn only at
  a save; 48MB a 12MP photo, all at once): 24 of them were on screen after
  1.6s with a 1.2s frame, now 0.5s and no frame over 50ms. And the
  add button is at work meanwhile, in PDF tools too (the button at work,
  `useLate`: only once the reading has lasted 250ms — a spinner for work
  done at once flickered in and out).
- Opacity-only fades that need no following (the box row's sides, the
  stats, the font menu's pop) stay CSS transitions: the phone's compositor runs them through a
  busy page thread, where an engine fade would stall.
- A paste button (`readClipboard`, utils.js) reads the clipboard at once in
  the tap, and keeps the keys where they were (`keepFocus` on mousedown):
  pressed while its box had the keys, a phone's keyboard shut, the page
  moved up under the finger and the tap missed — it took several. Refused
  (the iPhone's own "Paste" bubble dismissed), it says so without opening
  the keyboard on a phone; an empty clipboard (or a picture) is said, not
  silently ignored. The iPhone's bubble itself can't be skipped: Safari asks
  every time a page reads the clipboard.
- Keyboard focus always shows (`:focus-visible`, 2px outline); text fields
  show theirs with their border.
- The PDF editor's zoom keeps the point under the fingers on the same spot
  of the same page (the space between pages doesn't scale); only pages near
  the view are redrawn sharper; a new PDF opens at the top, at 100%.

Files out and updates:
- Every save button saves through `saveFiles` (utils.js): the share sheet
  (Save to Files, AirDrop, any app) with every file as itself — several
  images, photos, split pages or page PNGs are that many files, never a
  zip; where a browser can't share files, each one is downloaded. A browser
  opens the sheet only just after a tap: a save that took longer (several
  images converted, a PDF built) shows a "ready to save" pop-up, and one
  more tap opens it. Cancelled, a button doesn't turn green.
- PDF tools: every page of one file → that file rearranged in place (forms,
  outline stay); otherwise each file's pages copied in one go (shared fonts
  and pictures once), their form fields listed again in the new file (a
  merged or split form stayed drawn but couldn't be filled in; of two
  files' fields with one name the first is kept). Pages left out are never
  kept in the file.
- The service worker serves /assets/ (hashed) from its cache first, never
  lets a 404 or a web page replace a good copy, keeps the previous build's
  cache for open tabs, and keeps cmaps / OCR files in `toolbox-runtime`.
  `loadLibrary` reloads only when the app really changed (never offline,
  never while saving).
