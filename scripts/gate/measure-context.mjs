// Phase 0, T0.2: measure the real usable context window.
//
// Axis 1 (this script): does the KV cache for a given num_ctx fit in VRAM,
// or does Ollama offload layers to CPU? Ollama allocates the KV cache at
// load time from num_ctx, so a one-token generation is enough to measure it.
// /api/ps reports `size` (total resident) and `size_vram` (the part on GPU);
// size > size_vram means it spilled to CPU.
//
// Usage: node scripts/gate/measure-context.mjs [model]
// Stdlib only. Node 18+ for built-in fetch.

const HOST = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
const MODEL = process.argv[2] || 'qwen3.8:27b';
const SIZES = [8192, 16384, 32768, 65536, 131072, 262144];

const GB = 1024 ** 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body, timeoutMs = 600000) {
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

async function get(path) {
  const res = await fetch(HOST + path, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function unload() {
  try {
    await post('/api/generate', { model: MODEL, keep_alive: 0 }, 60000);
  } catch {
    // an unload of a model that is not loaded is not an error we care about
  }
  await sleep(3000);
}

function findLoaded(ps) {
  return (ps.models || []).find((m) => m.name === MODEL || m.model === MODEL);
}

const rows = [];

console.log(`model: ${MODEL}`);
console.log(`host:  ${HOST}`);
console.log('');

for (const num_ctx of SIZES) {
  await unload();

  const t0 = Date.now();
  let resp;
  try {
    resp = await post('/api/chat', {
      model: MODEL,
      messages: [{ role: 'user', content: 'Say OK.' }],
      stream: false,
      keep_alive: '90s',
      options: { num_ctx, temperature: 0, num_predict: 4 },
    });
  } catch (e) {
    rows.push({ num_ctx, status: 'REFUSED', note: String(e.message).slice(0, 120) });
    console.log(`num_ctx ${num_ctx}: REFUSED - ${String(e.message).slice(0, 120)}`);
    continue;
  }
  const wallMs = Date.now() - t0;

  const loaded = findLoaded(await get('/api/ps'));
  if (!loaded) {
    rows.push({ num_ctx, status: 'NOT RESIDENT', wallMs });
    console.log(`num_ctx ${num_ctx}: answered but not resident in /api/ps`);
    continue;
  }

  const total = loaded.size;
  const vram = loaded.size_vram;
  const spill = Math.max(0, total - vram);
  const onGpuPct = total > 0 ? Math.round((vram / total) * 100) : 0;
  // eval_duration is nanoseconds
  const tps = resp.eval_count && resp.eval_duration
    ? resp.eval_count / (resp.eval_duration / 1e9)
    : null;

  rows.push({
    num_ctx,
    status: spill === 0 ? 'FITS' : 'SPILLED',
    totalGB: +(total / GB).toFixed(2),
    vramGB: +(vram / GB).toFixed(2),
    spillGB: +(spill / GB).toFixed(2),
    onGpuPct,
    wallMs,
    tps: tps ? +tps.toFixed(1) : null,
  });

  console.log(
    `num_ctx ${String(num_ctx).padStart(7)}: ${spill === 0 ? 'FITS   ' : 'SPILLED'}` +
      ` total ${(total / GB).toFixed(2)}GB` +
      ` vram ${(vram / GB).toFixed(2)}GB` +
      ` onGPU ${onGpuPct}%` +
      ` load+gen ${wallMs}ms` +
      (tps ? ` gen ${tps.toFixed(1)} tok/s` : '')
  );
}

await unload();

console.log('');
console.log('--- JSON ---');
console.log(JSON.stringify({ model: MODEL, measuredAt: new Date().toISOString(), rows }, null, 2));
