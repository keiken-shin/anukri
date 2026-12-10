// Phase 0, T0.2: measure the EFFECTIVE context window.
//
// Axis 1 (measure-context.mjs) asks "does the KV cache fit in VRAM".
// Axis 2 (this script) asks "can the model still find a fact in there".
// A window that fits but cannot be recalled from is not usable context.
//
// Method: fill the prompt to a target fraction of num_ctx with distinct
// filler lines, plant one fact at a given depth, then ask for it back.
// A hit is an exact substring match of the planted code. No model grades it.
//
// It also reports the real chars-per-token ratio, taken from the
// prompt_eval_count Ollama returns. That is the calibration constant for
// decision D2 in the restructure plan.
//
// Usage: node scripts/gate/measure-recall.mjs <model> <num_ctx>[,<num_ctx>...]
// Example: node scripts/gate/measure-recall.mjs qwen3.8:27b 8192,32768
// Stdlib only.

const HOST = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
const MODEL = process.argv[2] || 'qwen3.8:27b';
const SIZES = (process.argv[3] || '8192,32768').split(',').map((s) => parseInt(s.trim(), 10));
const DEPTHS = [0.1, 0.5, 0.9]; // where in the filler the fact is planted
const FILL = 0.75; // fraction of num_ctx to fill, leaving room for the answer
const CODE = '7Q4-XK92';
const NEEDLE = `The access code for the north gate is ${CODE}.`;
const QUESTION = 'What is the access code for the north gate?';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body, timeoutMs = 900000) {
  const res = await fetch(HOST + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// Distinct, boring lines. Distinct so the model cannot collapse them,
// boring so none of them competes with the needle.
function fillerLines(n) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    out.push(`Record ${String(i).padStart(6, '0')}: routine warehouse entry, no action needed.`);
  }
  return out;
}

function buildHaystack(targetChars, depth) {
  // each filler line is about 70 characters
  const lineCount = Math.max(10, Math.ceil(targetChars / 70));
  const lines = fillerLines(lineCount);
  const at = Math.min(lines.length - 1, Math.max(0, Math.floor(lineCount * depth)));
  lines.splice(at, 0, NEEDLE);
  return lines.join('\n');
}

const SCHEMA = {
  type: 'object',
  properties: { code: { type: 'string' } },
  required: ['code'],
};

async function ask(num_ctx, depth, constrained) {
  const targetChars = Math.floor(num_ctx * FILL * 4); // chars/4 estimate, corrected below
  const haystack = buildHaystack(targetChars, depth);
  const user = `${haystack}\n\n${QUESTION}${constrained ? '' : ' Answer with the code only.'}`;

  const body = {
    model: MODEL,
    messages: [{ role: 'user', content: user }],
    stream: false,
    keep_alive: '5m',
    // think:false matters. This model reasons before it answers, and the
    // reasoning lands in message.thinking, not message.content. A small
    // num_predict is spent entirely on reasoning, the call stops with
    // done_reason "length", and content comes back empty. That produced a
    // false 0% on the first run of this script. Retrieval needs no reasoning,
    // so turn it off and keep the budget generous.
    think: false,
    options: { num_ctx, temperature: 0, num_predict: 128 },
  };
  if (constrained) body.format = SCHEMA;

  const t0 = Date.now();
  const r = await post('/api/chat', body);
  const wallMs = Date.now() - t0;

  const raw = r.message?.content ?? '';
  let answer = raw;
  let parsed = true;
  if (constrained) {
    try {
      answer = JSON.parse(raw).code ?? '';
    } catch {
      parsed = false;
      answer = raw;
    }
  }

  return {
    hit: String(answer).includes(CODE),
    parsed,
    doneReason: r.done_reason ?? null, // "length" here means the answer was cut off, not missed

    promptChars: user.length,
    promptTokens: r.prompt_eval_count ?? null,
    charsPerToken: r.prompt_eval_count ? +(user.length / r.prompt_eval_count).toFixed(2) : null,
    wallMs,
    answer: String(answer).slice(0, 80),
  };
}

const rows = [];

console.log(`model: ${MODEL}`);
console.log(`sizes: ${SIZES.join(', ')}  fill: ${FILL}  depths: ${DEPTHS.join(', ')}`);
console.log('');

for (const num_ctx of SIZES) {
  for (const constrained of [false, true]) {
    for (const depth of DEPTHS) {
      let row;
      try {
        const r = await ask(num_ctx, depth, constrained);
        row = { num_ctx, constrained, depth, ...r };
      } catch (e) {
        row = { num_ctx, constrained, depth, error: String(e.message).slice(0, 140) };
      }
      rows.push(row);
      const label = `ctx ${String(num_ctx).padStart(6)} ${constrained ? 'schema' : 'plain '} depth ${depth}`;
      if (row.error) {
        console.log(`${label}: ERROR ${row.error}`);
      } else {
        console.log(
          `${label}: ${row.hit ? 'HIT ' : 'MISS'}` +
            ` tokens ${row.promptTokens}` +
            ` chars/tok ${row.charsPerToken}` +
            ` ${row.wallMs}ms` +
            (row.doneReason === 'length' ? ' [TRUNCATED]' : '') +
            (row.parsed ? '' : ' [JSON PARSE FAILED]') +
            (row.hit ? '' : ` got "${row.answer}"`)
        );
      }
      await sleep(500);
    }
  }
}

const ok = rows.filter((r) => !r.error);
const ratios = ok.map((r) => r.charsPerToken).filter(Boolean);
const summary = {
  model: MODEL,
  measuredAt: new Date().toISOString(),
  hitRatePlain: ok.filter((r) => !r.constrained).length
    ? +(ok.filter((r) => !r.constrained && r.hit).length / ok.filter((r) => !r.constrained).length).toFixed(2)
    : null,
  hitRateSchema: ok.filter((r) => r.constrained).length
    ? +(ok.filter((r) => r.constrained && r.hit).length / ok.filter((r) => r.constrained).length).toFixed(2)
    : null,
  schemaParseFailures: ok.filter((r) => r.constrained && !r.parsed).length,
  charsPerTokenMean: ratios.length ? +(ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(2) : null,
};

console.log('');
console.log('--- SUMMARY ---');
console.log(JSON.stringify(summary, null, 2));
console.log('--- ROWS ---');
console.log(JSON.stringify(rows, null, 2));
