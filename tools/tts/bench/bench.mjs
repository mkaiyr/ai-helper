// Замер инференса Piper kk_KZ в Chromium через onnxruntime-web (WASM). Этап H1.
// Запускается в ОТДЕЛЬНОЙ папке (onnxruntime-web не входит в зависимости проекта):
//   npm i onnxruntime-web; скопировать сюда bench.mjs и ids.py;
//   python ids.py <папка моделей> <samples/tts/phrases.json>   → ids.json (фонемы фразы kk23)
//   node bench.mjs <папка моделей>                              → results.json
// Путь к Playwright ниже указан на node_modules проекта — поправьте под свою машину.
// Замедление процессора (Emulation.setCPUThrottlingRate) — лишь приближение к телефону, не замена реальному устройству.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'file:///c:/Users/user/Desktop/AI%20helper/node_modules/playwright/index.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const MODELS = process.argv[2];
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.html': 'text/html' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const file = p.startsWith('/models/') ? path.join(MODELS, p.slice(8)) : path.join(DIR, p);
  fs.readFile(file, (e, d) => {
    if (e) { res.writeHead(404).end(); return; }
    // COOP/COEP — включают многопоточный WASM (SharedArrayBuffer), как сделали бы на хостинге.
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
    res.end(d);
  });
});
fs.writeFileSync(path.join(DIR, 'index.html'), '<!doctype html><title>bench</title>');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const results = [];
for (const throttle of [1, 4]) {
  for (const threads of [1, 4]) {
    const page = await browser.newPage();
    await page.goto(base + 'index.html');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    for (const model of ['kk_KZ-raya-x_low', 'kk_KZ-issai-high']) {
      const r = await page.evaluate(async ({ model, threads }) => {
        const ort = await import('/node_modules/onnxruntime-web/dist/ort.min.mjs');
        ort.env.wasm.wasmPaths = '/node_modules/onnxruntime-web/dist/';
        ort.env.wasm.numThreads = threads;
        const meta = (await (await fetch('/ids.json')).json())[model];
        const t0 = performance.now();
        const session = await ort.InferenceSession.create('/models/' + model + '.onnx', { executionProviders: ['wasm'] });
        const load = performance.now() - t0;
        const ids = BigInt64Array.from(meta.ids.map(BigInt));
        const feeds = {
          input: new ort.Tensor('int64', ids, [1, ids.length]),
          input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
          scales: new ort.Tensor('float32', Float32Array.from(meta.scales), [3])
        };
        if (meta.inputs.includes('sid')) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([4n]), [1]);
        await session.run(feeds); // прогрев
        const t1 = performance.now();
        const out = await session.run(feeds);
        const infer = performance.now() - t1;
        const samples = Object.values(out)[0].data.length;
        return { load_ms: Math.round(load), infer_ms: Math.round(infer), audio_s: +(samples / meta.rate).toFixed(2), crossOriginIsolated };
      }, { model, threads });
      results.push({ model, cpu_slowdown: throttle, threads, ...r, rtf: +(r.infer_ms / 1000 / r.audio_s).toFixed(3) });
      console.log(JSON.stringify(results.at(-1)));
    }
    await page.close();
  }
}
await browser.close();
server.close();
fs.writeFileSync(path.join(DIR, 'results.json'), JSON.stringify(results, null, 2));
