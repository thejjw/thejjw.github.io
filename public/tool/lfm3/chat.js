import { maxImages, maxTurns, prepareImage, readChat, saveChat } from './transcript.js';

const $ = id => document.getElementById(id);
const question = $('question'), thread = $('messages'), scroll = $('scroll');
const files = new Map();
let turns = [], attachment, worker, pending, reply;
let supported = false, busy = false, generating = false;
const bytes = n => n >= 1e6 ? `${(n / 1e6).toFixed(2)} MB` : `${n.toLocaleString()} B`;

function report(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function controls(active = false) {
  busy = active;
  for (const id of ['new', 'import', 'choose', 'sample', 'clear', 'remove', 'question']) $(id).disabled = active;
  $('send').disabled = active || !supported;
  $('send').hidden = !!pending;
  $('stop').hidden = !pending;
  $('export').disabled = active || !turns.length;
  $('unload').disabled = active || !worker;
  $('welcome').hidden = !!pending || !!turns.length;
  $('count').textContent = turns.length;
  $('images').textContent = bytes(turns.reduce((n, turn) => n + (turn.image?.blob.size || 0), 0));
}

function inspect(show) {
  document.body.classList.toggle('inspect', show);
  $('toggle').setAttribute('aria-expanded', String(show));
  $('toggle').textContent = show ? 'Chat' : 'Stats';
}
$('toggle').onclick = () => inspect(!document.body.classList.contains('inspect'));

function memory() {
  const heap = performance.memory;
  $('heap').textContent = heap ? bytes(heap.usedJSHeapSize) : 'Unavailable';
  $('limit').textContent = heap ? bytes(heap.jsHeapSizeLimit) : 'Unavailable';
}
memory();
setInterval(() => { if (!document.hidden && $('stats').offsetWidth) memory(); }, 2500);
$('measure').hidden = !(crossOriginIsolated && performance.measureUserAgentSpecificMemory);
$('measure').onclick = async () => {
  $('measure').disabled = true;
  try {
    $('page').textContent = bytes((await performance.measureUserAgentSpecificMemory()).bytes);
  } catch {
    $('page').textContent = 'Unavailable';
  } finally {
    $('measure').disabled = false;
  }
};

function showFiles() {
  let total = 0, cached = 0;
  $('files').replaceChildren();
  for (const file of files.values()) {
    total += file.bytes;
    if (file.cached) cached += file.bytes;
    const li = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = file.name;
    li.append(name, document.createElement('br'), `${bytes(file.bytes)} · ${file.cached ? 'model cache' : 'fetch'}`);
    $('files').append(li);
  }
  $('total').textContent = total ? `${bytes(total)} loaded · ${bytes(cached)} from model cache` : 'None loaded';
}

function clearStats() {
  for (const id of ['input', 'visual', 'output', 'rate', 'latency', 'state']) $(id).textContent = '—';
  $('notice').hidden = true;
}

function showImage(element, image) {
  if (element.src) URL.revokeObjectURL(element.src);
  if (image) element.src = URL.createObjectURL(image.blob);
  else element.removeAttribute('src');
}

function attach(image) {
  attachment = image;
  $('attachment').hidden = !image;
  showImage($('attachment').querySelector('img'), image);
}

function message(user, text, image) {
  const article = document.createElement('article');
  article.className = user ? 'user' : 'assistant';
  const author = document.createElement('strong');
  author.textContent = user ? 'You' : 'LFM3';
  const content = document.createElement('p');
  content.textContent = text;
  article.append(author);
  if (image) {
    const img = new Image();
    img.alt = 'Attached image';
    showImage(img, image);
    article.append(img);
  }
  if (!user) {
    const copy = document.createElement('button');
    copy.textContent = 'Copy';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(content.textContent);
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
      } catch { report('Clipboard unavailable. Select the reply to copy it.', true); }
    };
    article.append(copy);
  }
  article.append(content);
  thread.append(article);
  return content;
}

function render() {
  for (const img of thread.querySelectorAll('img')) URL.revokeObjectURL(img.src);
  thread.replaceChildren();
  for (const turn of turns) {
    message(true, turn.question, turn.image);
    message(false, turn.answer);
    if (turn.partial) thread.lastChild.querySelector('strong').textContent = 'LFM3 · partial';
  }
  scroll.scrollTop = scroll.scrollHeight;
}

function replaceChat(next) {
  if ((turns.length || attachment || question.value) && !confirm('Replace this chat and draft? Export first to keep a copy.')) return;
  turns = next;
  attach(null);
  question.value = '';
  clearStats();
  inspect(false);
  controls();
  render();
  report(next.length ? 'Chat imported. Send a message to continue.' : 'New chat.');
  question.focus();
}
$('new').onclick = () => replaceChat([]);

// Serialize local file operations as well as generation; failed imports keep the draft.
async function action(task) {
  if (busy) return;
  controls(true);
  try { await task(); }
  catch (error) { report(error.message, true); }
  finally { controls(); }
}
$('import').onclick = () => $('json').click();
$('json').onchange = event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) action(async () => replaceChat(await readChat(file)));
};
$('export').onclick = () => action(async () => {
  await saveChat(turns);
  report('Exported completed turns and images as unencrypted JSON.');
});
$('choose').onclick = () => $('file').click();
$('remove').onclick = () => { attach(null); question.focus(); };
function addImage(source) {
  action(async () => {
    if (turns.filter(turn => turn.image).length >= maxImages) throw new Error(`Start a new chat after ${maxImages} images.`);
    if (source instanceof File && !['image/png', 'image/jpeg', 'image/webp'].includes(source.type)) {
      throw new Error('Choose a PNG, JPEG or WebP file.');
    }
    attach(await prepareImage(source));
    if (!question.value) question.value = 'Describe this image.';
    report(files.has('vision_encoder_q8.onnx_data') ? 'Image attached.' : 'Images require an additional 196 MB vision encoder.');
  }).then(() => question.focus());
}
$('sample').onclick = () => addImage($('sample').querySelector('img'));
$('file').onchange = event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) addImage(file);
};
question.onpaste = event => {
  if (event.clipboardData.files.length) {
    event.preventDefault();
    addImage(event.clipboardData.files[0]);
  }
};

function unload() {
  worker?.terminate();
  worker = null;
  files.clear();
  showFiles();
}
$('unload').onclick = () => { unload(); controls(); report('Model unloaded. Chat retained.'); };
$('clear').onclick = () => action(async () => {
  await caches.delete('lfm3-weights');
  unload();
  report('Model unloaded and cache cleared.');
});

// Only commit a pair when it has an answer. Otherwise restore the unsent draft.
function finish(status, error = false, partial = false) {
  if (!error && pending.answer?.trim()) {
    pending.partial = partial;
    turns.push(pending);
    if (partial) reply.parentElement.querySelector('strong').textContent = 'LFM3 · partial';
  } else {
    question.value = pending.question;
    attach(pending.image);
    render();
    if (!error && !partial) status = 'No answer returned. Try again.';
  }
  pending = reply = null;
  generating = false;
  controls();
  report(status, error);
  question.focus({ preventScroll: true });
}

function failed(reason) {
  unload();
  const message = `Unable to run LFM3: ${reason}`;
  if (pending) return finish(message, true);
  controls();
  report(message, true);
}
$('stop').onclick = () => {
  if (generating) {
    worker.postMessage({ stop: true });
    report('Stopping...');
  } else {
    unload();
    finish('Loading stopped.', false, true);
  }
};

function receive({ data }) {
  if (data.error) return failed(data.error);
  if (data.rejected) return finish(data.rejected, true);
  if (data.file) {
    files.set(data.file.name, data.file);
    showFiles();
  }
  if (data.ready) {
    generating = true;
    $('input').textContent = data.input.toLocaleString();
    $('visual').textContent = data.imageTokens.toLocaleString();
    $('notice').hidden = !data.omitted;
    $('notice').textContent = `Context limit: ${data.omitted} oldest turn(s) excluded from this reply.`;
  }
  if (data.done) return finish(data.status, false, data.stopped || data.capped);
  if (data.status) report(data.status);
  if (data.output) {
    if (!pending.answer) report('Writing reply...');
    const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    pending.answer = reply.textContent = data.text;
    $('output').textContent = data.output;
    $('latency').textContent = `${(data.latency / 1000).toFixed(2)} s`;
    $('rate').textContent = data.rate ? `${data.rate.toFixed(1)} tok/s` : '—';
    $('state').textContent = bytes(data.stateBytes);
    if (follow) scroll.scrollTop = scroll.scrollHeight;
  }
}

question.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    question.form.requestSubmit();
  }
};
question.form.onsubmit = event => {
  event.preventDefault();
  if (busy || !supported) return;
  const text = question.value.trim();
  if (!text) return report('Write a message first.', true);
  if (turns.length >= maxTurns) return report('Chat full. Export it and start a new chat.', true);
  pending = { question: text, image: attachment };
  question.value = '';
  attach(null);
  clearStats();
  controls(true);
  message(true, text, pending.image);
  reply = message(false, '');
  scroll.scrollTop = scroll.scrollHeight;
  $('stop').focus();
  report('Preparing conversation...');
  try {
    worker ??= new Worker('./inference.js', { type: 'module' });
    worker.onerror = event => failed(event.message || 'Check your connection and retry.');
    worker.onmessage = receive;
    worker.postMessage({ turns: [...turns, pending] });
  } catch (error) { failed(error.message); }
};

controls(true);
try {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  supported = adapter?.features.has('shader-f16') && adapter.limits.maxStorageBufferBindingSize >= 262144000 && adapter.limits.maxBufferSize >= 262144000;
} catch { /* The browser can deny GPU access. */ }
controls();
if (!supported) $('requirements').textContent = 'Requires WebGPU with shader-f16 and 250 MiB buffers. Try Chrome or Edge with hardware acceleration.';
report('');
