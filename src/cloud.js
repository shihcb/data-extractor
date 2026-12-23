// Smart read: a scanned page's reading checked by Claude (the PDF editor).
// The app reads the page itself first (Tesseract, on the device: ocr.js) and
// that reading always stands on its own — offline, or with no key, nothing
// here runs. Online with a key, the page's picture and the lines found go to
// the Claude API: it puts misread words right and finds the lines missed.
//
// The key is the person's own, typed into the app and kept on this device
// (localStorage); requests go straight from the browser to api.anthropic.com.
// The SDK is fetched only when a page is first checked.

const KEY = 'claude_key';
const ON = 'smart_read';
export const MODEL = 'claude-opus-5-6';

const stored = (name) => { try { return localStorage.getItem(name) || ''; } catch { return ''; } };
const store = (name, value) => { try { if (value) localStorage.setItem(name, value); else localStorage.removeItem(name); } catch { /* (private mode: kept for this visit only) */ } };

let key = stored(KEY);
let on = stored(ON) === '1';
export const cloudKey = () => key;
export const setCloudKey = (value) => { key = (value || '').trim(); store(KEY, key); if (!key) setSmart(false); };
export const smartOn = () => on && !!key;
export const setSmart = (value) => { on = !!value; store(ON, on ? '1' : ''); };

// The size Claude takes a picture at (2576px on its long side and 4784
// "visual tokens" of 28px squares at most): sent at that size, the places it
// gives are the picture's own pixels. (Halves round to the even neighbour,
// as the API's do.)
const roundEven = (x) => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 ? r - 1 : r; };
export function sizeFor(width, height, maxEdge = 2576, maxTokens = 4784) {
  const fits = (w, h) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge
    && Math.ceil(w / 28) * Math.ceil(h / 28) <= maxTokens;
  if (fits(width, height)) return [width, height];
  if (height > width) { const [h, w] = sizeFor(height, width, maxEdge, maxTokens); return [w, h]; }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundEven(mid / aspect), 1))) lo = mid; else hi = mid;
  }
  return [lo, Math.max(roundEven(lo / aspect), 1)];
}

// Why a page couldn't be checked: 'key' (refused: wrong, or out of credit),
// 'offline' (no way through: tried again once back), 'busy' (the API's own
// trouble or its rate limit), 'answer' (nothing usable came back)
export class CloudError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

const SYSTEM = `You check an OCR engine's reading of a scanned or photographed page, for an editor in which people change the page's words in place. Your corrections become the text people see and search, so what matters is that each line says exactly what is printed.

You get the page's picture and the lines the engine found, one per row as: number | left,top,right,bottom | text. The box is in pixels of this picture, from its top-left corner.

Give back two lists.

fixes: every listed line whose text is not exactly what is printed in its box, with its number and the right text. Leave out the lines that are already right. Transcribe, never edit: keep the page's own spelling, capitals, punctuation, accents and mistakes. A run of several spaces inside a listed line stands for a wide gap (the columns of a table): keep those runs where they are and change only the characters around them.

missed: every line of print or handwriting on the page that no listed line covers, with its text and its box in absolute pixels of this picture, tight around the ink. One entry per line as the eye reads it; cells of a table that stand far apart are an entry each. Only what you can read with confidence, and nothing for logos, stamps' borders or decoration. The editor can only write left-to-right Latin letters, so leave out lines in other scripts.`;

const SCHEMA = {
  type: 'object',
  properties: {
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, text: { type: 'string' } },
        required: ['n', 'text'],
        additionalProperties: false,
      },
    },
    missed: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          left: { type: 'integer' },
          top: { type: 'integer' },
          right: { type: 'integer' },
          bottom: { type: 'integer' },
        },
        required: ['text', 'left', 'top', 'right', 'bottom'],
        additionalProperties: false,
      },
    },
  },
  required: ['fixes', 'missed'],
  additionalProperties: false,
};

// One page: `jpeg` its picture (base64, `width` × `height`, already the size
// sizeFor gives), `lines` what's known on it ({ box: [left, top, right,
// bottom] in that picture's pixels, text }). → { fixes: [{ n, text }],
// missed: [{ text, left, top, right, bottom }] }, n counting `lines` from 0.
export async function checkPage({ jpeg, width, height, lines }) {
  if (!key) throw new CloudError('key', 'no key');
  const [{ default: Anthropic }, { betaJSONSchemaOutputFormat }] = await Promise.all([
    import('@anthropic-ai/sdk'),
    import('@anthropic-ai/sdk/helpers/beta/json-schema'),
  ]).catch(() => { throw new CloudError('offline'); });
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const rows = lines.map((l, n) => `${n} | ${l.box.map(Math.round).join(',')} | ${l.text}`).join('\n');
  let res;
  try {
    res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // (a page the model declines is tried on the fallback the API picks)
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaJSONSchemaOutputFormat(SCHEMA) },
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg } },
          { type: 'text', text: `The picture is ${width} × ${height} pixels.\n\nLines found:\n${rows || '(none)'}` },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new CloudError('key', err.message);
    if (err instanceof Anthropic.BadRequestError) throw new CloudError('answer', err.message);
    if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError) throw new CloudError('busy', err.message);
    if (err instanceof Anthropic.APIConnectionError) throw new CloudError('offline', err.message);
    if (err instanceof Anthropic.APIError) throw new CloudError('answer', err.message);
    // (an answer cut off or off the schema: the SDK's own JSON error)
    throw new CloudError('answer', err?.message);
  }
  const out = res.parsed_output;
  if (res.stop_reason !== 'end_turn' || !out) throw new CloudError('answer', res.stop_reason);
  return {
    fixes: (out.fixes || []).filter(f => Number.isInteger(f.n) && f.n >= 0 && f.n < lines.length && typeof f.text === 'string'),
    missed: (out.missed || []).filter(m => m.text && m.right > m.left && m.bottom > m.top),
  };
}
