import {
  maxImages,
  maxTurns,
  prepareImage,
  readChat,
  saveChat,
} from './transcript.js';
import {
  chats,
  createChat,
  remove,
  restore,
  save,
  select,
} from './sessions.js';
import {
  decoderBytes,
  defaultInput,
  inputLimits,
  replyLimit,
  stateBytes,
  visionBytes,
} from './context.js';

// Imported answers and model output are untrusted. Never enable raw HTML or
// remote Markdown images, which could send conversation data off the page.
const markdown = window
  .markdownit?.({
    html: false,
    highlight(code, language) {
      if (!window.hljs || code.length > 16384) return '';
      const result = hljs.getLanguage(language)
        ? hljs.highlight(code, { language, ignoreIllegals: true })
        : hljs.highlightAuto(code, [
            'javascript',
            'python',
            'bash',
            'json',
            'sql',
            'css',
            'xml',
          ]);
      return `<pre><code class="hljs">${result.value}</code></pre>`;
    },
  })
  .disable('image');
if (markdown) markdown.validateLink = (url) => /^https?:\/\//i.test(url);

function copyButton(label, getText) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = async () => {
    const text = getText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
      setTimeout(() => {
        button.textContent = label;
      }, 1500);
    } catch {
      report('Clipboard unavailable. Select the text to copy it.', true);
    }
  };
  return button;
}

function showAnswer(element, text) {
  if (!markdown) {
    element.className = 'plain';
    element.textContent = text;
    return;
  }
  element.className = 'markdown';
  element.innerHTML = markdown.render(text);
  for (const block of element.querySelectorAll('pre')) {
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    block.replaceWith(wrapper);
    wrapper.append(
      copyButton('Copy code', () => block.textContent),
      block,
    );
  }
  for (const link of element.querySelectorAll('a')) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
}

const $ = (id) => document.getElementById(id);
const question = $('question'),
  thread = $('messages'),
  scroll = $('scroll');
const files = new Map();
const theme = $('theme');
theme.value = document.documentElement.style.colorScheme || 'system';
theme.onchange = () => {
  document.documentElement.style.colorScheme =
    theme.value === 'system' ? '' : theme.value;
  try {
    localStorage.setItem('lfm3.theme', theme.value);
  } catch {
    report('Theme applied for this tab only.');
  }
};
let current,
  turns = [],
  attachment,
  worker,
  pending,
  reply,
  lastPaint = 0;
let supported = false,
  busy = false,
  generating = false;
const bytes = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)} MB` : `${n.toLocaleString()} B`;

const context = $('context');
let bufferLimit = 0;
for (const limit of inputLimits) {
  const label =
    limit === defaultInput
      ? ' (default)'
      : limit > defaultInput
        ? ' (experimental)'
        : '';
  context.add(new Option(limit.toLocaleString() + label, String(limit)));
}
context.value = String(defaultInput);
try {
  const saved = Number(localStorage.getItem('lfm3.inputLimit'));
  if (inputLimits.includes(saved)) context.value = String(saved);
} catch {
  /* Retain the default in storage-restricted browsers. */
}

function budget() {
  const limit = Number(context.value);
  const total = limit + replyLimit;
  const state = stateBytes(total);
  const vision =
    attachment ||
    pending?.image ||
    files.has('vision_encoder_q8.onnx_data') ||
    turns.some((turn) => turn.image);
  const weights = decoderBytes + (vision ? visionBytes : 0);
  const estimate = weights + 2 * state;
  const ram = navigator.deviceMemory;
  $('positions').textContent =
    `${limit.toLocaleString()} input + ${replyLimit} reply = ${total.toLocaleString()} tokens maximum.`;
  $('projected').textContent = bytes(state);
  $('working').textContent = bytes(estimate);
  $('weights').textContent =
    `Includes ${bytes(weights)} of ${vision ? 'decoder and vision' : 'decoder'} weight files. State grows by 22 KiB per token plus fixed convolution history. Short chats use less.`;
  $('device').textContent =
    `Reported system RAM: ${ram ? `about ${ram} GiB` : 'unavailable'}. WebGPU single-buffer ceiling: ${bufferLimit ? bytes(bufferLimit) : 'unavailable'}.`;
  // Coarse system RAM is a pressure signal, not an allocation guarantee.
  const pressure = ram && estimate > (ram * 1024 ** 3) / 3;
  const aboveDefault = limit > defaultInput;
  $('guidance').classList.toggle(
    'warning',
    !supported || pressure || aboveDefault,
  );
  if (!supported) {
    $('guidance').textContent =
      'Compatible WebGPU adapter unavailable. Changing context cannot enable WebGPU.';
  } else if (pressure) {
    $('guidance').textContent =
      `This estimate exceeds a third of the reported ${ram} GiB of system RAM. Try 2,048 first or use a device with more memory.`;
  } else if (aboveDefault) {
    $('guidance').textContent =
      'Experimental. Long chats can be slow or exhaust GPU memory. Increase one step at a time and lower the limit if generation fails.';
  } else {
    $('guidance').textContent =
      'Start at 8,192. Lower this if replies slow down or memory runs low. Raise it only if you need more history.';
  }
}
context.onchange = () => {
  budget();
  try {
    localStorage.setItem('lfm3.inputLimit', context.value);
  } catch {
    $('guidance').textContent += ' Saved for this tab only.';
  }
};

function report(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function controls(active = false) {
  busy = active;
  for (const id of [
    'new',
    'import',
    'choose',
    'sample',
    'clear',
    'remove',
    'question',
    'threads',
  ])
    $(id).disabled = active;
  $('sessions').inert = active;
  context.disabled = active;
  if ($('stats').open) budget();
  $('send').disabled = active || !supported;
  $('send').hidden = !!pending;
  $('stop').hidden = !pending;
  $('export').disabled = active || !turns.length;
  $('unload').disabled = active || !worker;
  $('welcome').hidden = !!pending || !!turns.length;
  $('count').textContent = turns.length;
  $('images').textContent = bytes(
    turns.reduce((n, turn) => n + (turn.image?.blob.size || 0), 0),
  );
}

function browse(show) {
  document.body.classList.toggle('browsing', show);
  $('threads').setAttribute('aria-expanded', String(show));
  $('threads').textContent = show ? 'Back' : 'Chats';
}
$('threads').onclick = () =>
  browse(!document.body.classList.contains('browsing'));
$('toggle').onclick = () => {
  memory();
  budget();
  $('stats').showModal();
};
$('close').onclick = () => $('stats').close();

function memory() {
  const heap = performance.memory;
  $('heap').textContent = heap ? bytes(heap.usedJSHeapSize) : 'Unavailable';
  $('limit').textContent = heap ? bytes(heap.jsHeapSizeLimit) : 'Unavailable';
}
setInterval(() => {
  if (!document.hidden && $('stats').open) memory();
}, 2500);
$('measure').hidden = !(
  crossOriginIsolated && performance.measureUserAgentSpecificMemory
);
$('measure').onclick = async () => {
  $('measure').disabled = true;
  try {
    $('page').textContent = bytes(
      (await performance.measureUserAgentSpecificMemory()).bytes,
    );
  } catch {
    $('page').textContent = 'Unavailable';
  } finally {
    $('measure').disabled = false;
  }
};

function showFiles() {
  let total = 0,
    cached = 0;
  $('files').replaceChildren();
  for (const file of files.values()) {
    total += file.bytes;
    if (file.cached) cached += file.bytes;
    const li = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = file.name;
    li.append(
      name,
      document.createElement('br'),
      `${bytes(file.bytes)} · ${file.cached ? 'model cache' : 'fetch'}`,
    );
    $('files').append(li);
  }
  $('total').textContent = total
    ? `${bytes(total)} loaded · ${bytes(cached)} from model cache`
    : 'None loaded';
}

function clearStats() {
  for (const id of ['input', 'visual', 'output', 'rate', 'latency', 'state'])
    $(id).textContent = '—';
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

function message(user, turn) {
  const text = user ? turn.question : turn.answer || '';
  const article = document.createElement('article');
  article.className = user ? 'user' : 'assistant';
  const author = document.createElement('strong');
  author.textContent = user ? 'You' : 'LFM3';
  const content = document.createElement(user ? 'p' : 'div');
  if (user) content.textContent = text;
  else showAnswer(content, text);
  article.append(author);
  if (user && turn.image) {
    const img = new Image();
    img.alt = 'Attached image';
    showImage(img, turn.image);
    article.append(img);
  }
  if (!user) article.append(copyButton('Copy', () => turn.answer));
  article.append(content);
  thread.append(article);
  return content;
}

function render() {
  for (const img of thread.querySelectorAll('img'))
    URL.revokeObjectURL(img.src);
  thread.replaceChildren();
  for (const turn of turns) {
    message(true, turn);
    message(false, turn);
    if (turn.partial)
      thread.lastChild.querySelector('strong').textContent = 'LFM3 · partial';
  }
  scroll.scrollTop = scroll.scrollHeight;
}

function listChats() {
  const list = $('sessions');
  list.replaceChildren();
  const ordered = chats();
  if (!ordered.includes(current)) ordered.unshift(current);
  for (const chat of ordered) {
    const row = document.createElement('div');
    row.className = 'session';
    const title =
      chat.title || chat.turns[0]?.question || chat.draft || 'New chat';
    const button = document.createElement('button');
    button.textContent = title;
    button.title = title;
    button.onclick = () => action(() => switchTo(chat));
    row.append(button);
    if (chat === current) {
      button.setAttribute('aria-current', 'true');
      const rename = document.createElement('button');
      rename.textContent = 'Rename';
      rename.onclick = () =>
        action(async () => {
          const name = prompt('Chat name', title)?.trim();
          if (!name) return;
          chat.title = name.slice(0, 100);
          await persist();
        });
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.onclick = () =>
        action(async () => {
          if (!confirm('Delete this chat and its images from this browser?'))
            return;
          const next = await remove(chat);
          openChat(next);
        });
      row.append(rename, del);
    }
    list.append(row);
  }
}

async function persist() {
  current.draft = question.value;
  current.attachment = attachment;
  await save(current);
  select(current);
  listChats();
}

function openChat(chat) {
  current = chat;
  turns = chat.turns;
  attach(chat.attachment);
  question.value = chat.draft;
  clearStats();
  browse(false);
  select(chat);
  listChats();
  $('welcome').hidden = !!turns.length;
  render();
  report('');
}

async function switchTo(chat) {
  if (current.draft !== question.value || current.attachment !== attachment)
    await persist();
  if (chat !== current) openChat(chat);
  else browse(false);
}
$('new').onclick = () => action(() => switchTo(createChat()));

// Serialize local file operations as well as generation; failed imports keep the draft.
async function action(task) {
  if (busy) return;
  controls(true);
  try {
    await task();
  } catch (error) {
    report(error.message, true);
  } finally {
    controls();
  }
}
$('import').onclick = () => $('json').click();
$('json').onchange = (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file)
    action(async () => {
      const imported = createChat(await readChat(file));
      await switchTo(imported);
      await persist();
      report('Chat imported as a separate thread.');
    });
};
$('export').onclick = () =>
  action(async () => {
    await saveChat(turns);
    report('Exported completed turns and images as unencrypted JSON.');
  });
$('choose').onclick = () => $('file').click();
$('remove').onclick = () => {
  attach(null);
  question.focus();
};
function addImage(source) {
  action(async () => {
    if (turns.filter((turn) => turn.image).length >= maxImages)
      throw new Error(`Start a new chat after ${maxImages} images.`);
    if (
      source instanceof File &&
      !['image/png', 'image/jpeg', 'image/webp'].includes(source.type)
    ) {
      throw new Error('Choose a PNG, JPEG or WebP file.');
    }
    attach(await prepareImage(source));
    if (!question.value) question.value = 'Describe this image.';
    report(
      files.has('vision_encoder_q8.onnx_data')
        ? 'Image attached.'
        : 'Images require an additional 196 MB vision encoder.',
    );
  }).then(() => question.focus());
}
$('sample').onclick = () => addImage($('sample').querySelector('img'));
$('file').onchange = (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) addImage(file);
};
question.onpaste = (event) => {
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
$('unload').onclick = () => {
  unload();
  controls();
  report('Model unloaded. Chat retained.');
};
$('clear').onclick = () =>
  action(async () => {
    await caches.delete('lfm3-weights');
    unload();
    report('Model unloaded and cache cleared.');
  });

// Only commit a pair when it has an answer. Otherwise restore the unsent draft.
async function finish(status, error = false, partial = false) {
  $('stop').hidden = true;
  if (!error && pending.answer?.trim()) {
    const follow =
      scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    showAnswer(reply, pending.answer);
    if (follow) scroll.scrollTop = scroll.scrollHeight;
    pending.partial = partial;
    turns.push(pending);
    await persist();
    if (partial)
      reply.parentElement.querySelector('strong').textContent =
        'LFM3 · partial';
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
    $('notice').textContent =
      `Context limit: ${data.omitted} oldest turn(s) excluded from this reply.`;
  }
  if (data.done) return finish(data.status, false, data.stopped || data.capped);
  if (data.status) report(data.status);
  if (data.output) {
    if (!pending.answer) report('Writing reply...');
    const follow =
      scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    pending.answer = data.text;
    const now = performance.now();
    if (data.output === 1 || now - lastPaint >= 100) {
      showAnswer(reply, data.text);
      lastPaint = now;
    }
    $('output').textContent = data.output;
    $('latency').textContent = `${(data.latency / 1000).toFixed(2)} s`;
    $('rate').textContent = data.rate ? `${data.rate.toFixed(1)} tok/s` : '—';
    $('state').textContent = bytes(data.stateBytes);
    if (follow) scroll.scrollTop = scroll.scrollHeight;
  }
}

question.onkeydown = (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    question.form.requestSubmit();
  }
};
question.form.onsubmit = (event) => {
  event.preventDefault();
  if (busy || !supported) return;
  const text = question.value.trim();
  if (!text) return report('Write a message first.', true);
  if (turns.length >= maxTurns)
    return report('Chat full. Export it and start a new chat.', true);
  pending = { question: text, image: attachment };
  question.value = '';
  attach(null);
  clearStats();
  controls(true);
  message(true, pending);
  reply = message(false, pending);
  scroll.scrollTop = scroll.scrollHeight;
  $('stop').focus();
  report('Preparing conversation...');
  try {
    worker ??= new Worker('./inference.js?context=1', { type: 'module' });
    worker.onerror = (event) =>
      failed(event.message || 'Check your connection and retry.');
    worker.onmessage = receive;
    worker.postMessage({
      turns: [...turns, pending],
      inputLimit: Number(context.value),
      bufferLimit,
    });
  } catch (error) {
    failed(error.message);
  }
};

controls(true);
openChat(await restore());
try {
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: 'high-performance',
  });
  if (adapter)
    bufferLimit = Math.min(
      adapter.limits.maxStorageBufferBindingSize,
      adapter.limits.maxBufferSize,
    );
  supported = adapter?.features.has('shader-f16') && bufferLimit >= 262144000;
} catch {
  /* The browser can deny GPU access. */
}
controls();
if (!supported)
  $('requirements').textContent =
    'Requires WebGPU with shader-f16 and 250 MiB buffers. Try Chrome or Edge with hardware acceleration.';
report('');
