import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.bundle.min.mjs';
import { Tokenizer } from 'https://cdn.jsdelivr.net/npm/@huggingface/tokenizers@0.3.0/dist/tokenizers.mjs';

// Pin the tokenizer, graph signatures and external weights together.
const root = 'https://huggingface.co/LiquidAI/LFM3-VL-2B-ONNX/resolve/0c5aadd2510ffacb6ad7f6f5a3606ba658ac1e88/';
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
let tokenizer, decoder, vision, cache;
let stopped = false;

// Stream weights into one allocation; cache writes are optional in private windows.
async function download(path, size) {
  const url = root + path;
  const saved = await cache?.match(url);
  const response = saved ?? await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const writing = !saved && cache?.put(url, response.clone()).catch(() => {});
  if (!size) {
    await writing;
    return response;
  }
  const bytes = new Uint8Array(size);
  let offset = 0, last = 0;
  for await (const chunk of response.body) {
    bytes.set(chunk, offset);
    offset += chunk.length;
    if (performance.now() - last > 150) {
      postMessage({ status: `${saved ? 'Reading' : 'Downloading'} ${path.split('/')[1]}: ${Math.floor(offset / 1e6)} / ${Math.ceil(size / 1e6)} MB` });
      last = performance.now();
    }
  }
  await writing;
  if (offset !== size) {
    await cache?.delete(url);
    throw new Error(`Incomplete download: ${path}. Please retry.`);
  }
  return bytes;
}

// Load one graph at a time to limit peak memory during GPU initialization.
async function session(name, size) {
  const file = name + '.onnx';
  const graph = await (await download('onnx/' + file)).arrayBuffer();
  const path = file + '_data';
  const data = await download('onnx/' + path, size);
  postMessage({ status: `Starting ${name} on WebGPU...` });
  return ort.InferenceSession.create(graph, {
    executionProviders: [{ name: 'webgpu', enableMatmulFp32Accumulation: true }],
    externalData: [{ path, data }],
    // Reuse attention and convolution state on the device between tokens.
    preferredOutputLocation: name.startsWith('decoder') ? 'gpu-buffer' : 'cpu',
  });
}

// Group 16px patches in 2x2 blocks, repeating each RGB plane for two frames.
function pixels(image) {
  const area = image.width * image.height;
  const scale = Math.sqrt(Math.min(768 ** 2, Math.max(256 ** 2, area)) / area);
  const blocks = n => Math.max(1, Math.min(64, Math.round(n * scale / 32)));
  const w = blocks(image.width), h = blocks(image.height);
  const canvas = new OffscreenCanvas(w * 32, h * 32);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const data = new Float32Array(w * h * 4 * 1536);
  let i = 0;
  for (let block = 0; block < w * h; block++) {
    for (let patch = 0; patch < 4; patch++) {
      const x = (block % w) * 32 + (patch % 2) * 16;
      const y = Math.floor(block / w) * 32 + Math.floor(patch / 2) * 16;
      for (let c = 0; c < 3; c++) {
        for (let row = y; row < y + 16; row++) {
          let p = (row * canvas.width + x) * 4 + c;
          for (let col = 0; col < 16; col++, p += 4) data[i++] = rgba[p] / 127.5 - 1;
        }
        data.copyWithin(i, i - 256, i);
        i += 256;
      }
    }
  }
  return new ort.Tensor('float32', data, [h, w, 2, 2, 1536]);
}

// Start a fresh conversation with empty attention and convolution state.
function initialState() {
  const state = {};
  for (const name of decoder.inputNames) {
    if (name.startsWith('past_conv.')) {
      state[name] = new ort.Tensor('float16', new Uint16Array(2048 * 7), [1, 2048, 7]);
    } else if (name.startsWith('past_key_values.')) {
      state[name] = new ort.Tensor('float16', new Uint16Array(0), [1, 4, 0, 128]);
    }
  }
  return state;
}

// Greedy decoding with the model's repetition penalty. Never emit media slots.
function nextToken(scores, seen) {
  for (const id of seen) scores[id] *= scores[id] < 0 ? 1.1 : 1 / 1.1;
  let best = 0;
  for (let i = 1; i < scores.length; i++) {
    if (scores[i] > scores[best] && i !== 125030 && i !== 125029) best = i;
  }
  return best;
}

async function answer(image, question) {
  postMessage({ ready: true, status: 'Reading image...' });
  const { image_features } = await vision.run({ pixel_values: pixels(image) });
  const prompt = '<|startoftext|><|im_start|>user\n<|vision_start|>' +
    '<|image|>'.repeat(image_features.dims[0]) + '<|vision_end|>' + question +
    '<|im_end|>\n<|im_start|>assistant\n<think></think>';
  const { ids: tokens } = tokenizer.encode(prompt, { add_special_tokens: false });
  const state = initialState();
  const cacheNames = Object.keys(state).map(name => [
    name, name.replace('past_key_values.', 'present.').replace('past_conv.', 'present_conv.'),
  ]);
  const empty = new ort.Tensor('float32', new Float32Array(0), [0, 2048]);
  const keep = new ort.Tensor('int64', [1n], [1]);
  const generated = [], seen = new Set();
  let past = 0, row = 0;
  postMessage({ status: 'Writing answer...' });
  while (!stopped && generated.length < 512) {
    // WebGPU prefill is limited to 1,024 tokens. ScatterND needs exactly
    // the feature rows for the image placeholders in the current chunk.
    const ids = past < tokens.length ? tokens.slice(past, past + 1024) : [generated.at(-1)];
    const start = row;
    for (const id of ids) if (id === 125030) row++;
    const features = row === start ? empty : new ort.Tensor('float32',
      image_features.data.subarray(start * 2048, row * 2048), [row - start, 2048]);
    const total = past + ids.length;
    const outputs = await decoder.run({
      ...state,
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      attention_mask: new ort.Tensor('int64', new BigInt64Array(total).fill(1n), [1, total]),
      position_ids: new ort.Tensor('int64', BigInt64Array.from(ids, (_, i) => BigInt(past + i)), [1, ids.length]),
      image_features: features,
      video_features: empty,
      logits_to_keep: keep,
    });
    for (const [input, output] of cacheNames) {
      state[input].dispose();
      state[input] = outputs[output];
    }
    past = total;
    const scores = past >= tokens.length ? await outputs.logits.getData() : null;
    outputs.logits.dispose();
    if (!scores) continue;
    const id = nextToken(scores, seen);
    if (id === 124900) break;
    generated.push(id);
    seen.add(id);
    postMessage({ text: tokenizer.decode(generated, { skip_special_tokens: true }) });
  }
  for (const tensor of Object.values(state)) tensor.dispose();
  postMessage({ done: true, stopped, status: stopped ? 'Stopped. Model ready.' :
    generated.length === 512 ? 'Stopped at 512 tokens.' : 'Model ready.' });
}

// Keep the loaded sessions when stopping generation, but not during download.
self.onmessage = async ({ data: { image, question, stop } }) => {
  stopped = !!stop;
  if (stopped) return;
  try {
    if (!decoder) {
      postMessage({ status: 'Loading tokenizer...' });
      cache = await self.caches?.open('lfm3-weights').catch(() => undefined);
      if (cache) {
        for (const request of await cache.keys()) {
          if (!request.url.startsWith(root)) await cache.delete(request);
        }
      }
      const json = async path => (await download(path)).json();
      tokenizer = new Tokenizer(await json('tokenizer.json'), await json('tokenizer_config.json'));
      vision = await session('vision_encoder_q8', 196153344);
      decoder = await session('decoder_q4f16', 1314248704);
    }
    await answer(image, question);
  } catch (error) {
    postMessage({ error: error.message || String(error) });
  }
};
