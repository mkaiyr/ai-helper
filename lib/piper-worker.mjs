/* Web Worker: казахская речь Piper (onnxruntime-web, WASM, один поток) прямо в браузере.
 * Сообщения:  {type:'load', voice}  → {type:'loaded'} | {type:'error', code}
 *             {type:'synth', id, text} → {type:'audio', id, pcm: Float32Array, rate} | {type:'error', id, code}
 * Файлы (модель, движок) берутся из кэша aliya-media; если их там нет — загружаются и кладутся туда.
 */
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { phonemize, toIds } from './g2p-kk.mjs';
import { normalizeKk } from './normalize-kk.mjs';

const MEDIA = 'aliya-media';
const base = new URL('../', import.meta.url);
let session = null, config = null, loadedVoice = null;

async function cached(path) {
  const url = new URL(path, base).href;
  const cache = await caches.open(MEDIA);
  let res = await cache.match(url);
  if (!res) {
    res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw Object.assign(new Error('http ' + res.status), { code: 'download' });
    await cache.put(url, res.clone());
  }
  return res;
}

async function load(voice) {
  if (session && loadedVoice === voice) return;
  const [wasm, model, cfg] = await Promise.all([
    cached('vendor/ort/ort-wasm-simd-threaded.wasm').then(r => r.arrayBuffer()),
    cached(`models/kk-${voice}.onnx`).then(r => r.arrayBuffer()),
    cached(`models/kk-${voice}.json`).then(r => r.json())
  ]);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.wasmPaths = new URL('vendor/ort/', base).href;
  session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
  config = cfg; loadedVoice = voice;
}

async function synth(text, lengthScale = 1) {
  const ph = phonemize(normalizeKk(text));
  if (!ph.replace(/[\s,.!?;:]/g, '')) return new Float32Array(0);
  const ids = toIds(ph, config.phoneme_id_map);
  const inf = config.inference || {};
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) * Math.min(1.6, Math.max(0.6, lengthScale)), inf.noise_w ?? 0.8]), [3])
  };
  const out = await session.run(feeds);
  const pcm = Float32Array.from(Object.values(out)[0].data);
  // Как в piper: выравниваем громкость по пику (модель выдаёт тихий сигнал).
  let peak = 0;
  for (const x of pcm) peak = Math.max(peak, Math.abs(x));
  const k = 0.9 / Math.max(0.01, peak);
  for (let i = 0; i < pcm.length; i++) pcm[i] *= k;
  return pcm;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') { await load(data.voice); self.postMessage({ type: 'loaded', voice: data.voice }); }
    if (data.type === 'synth') {
      if (!session) throw Object.assign(new Error('not loaded'), { code: 'notLoaded' });
      const pcm = await synth(data.text, data.lengthScale);
      self.postMessage({ type: 'audio', id: data.id, pcm, rate: config.audio.sample_rate }, [pcm.buffer]);
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: data.id, code: e.code || 'engine', message: String(e.message || e) });
  }
};
