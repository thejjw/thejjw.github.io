// Bounds apply to both new and imported chats so every export can be reopened.
export const maxTurns = 256;
export const maxImages = 12;
const prefix = 'data:image/png;base64,';

// Resize once. The very same PNG is displayed, sent to the worker and exported.
export async function prepareImage(source) {
  const bitmap = await createImageBitmap(source);
  const area = bitmap.width * bitmap.height;
  const scale = Math.sqrt(Math.min(768 ** 2, Math.max(256 ** 2, area)) / area);
  const dimension = (n) =>
    32 * Math.max(1, Math.min(64, Math.round((n * scale) / 32)));
  const canvas = document.createElement('canvas');
  canvas.width = dimension(bitmap.width);
  canvas.height = dimension(bitmap.height);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve));
  if (!blob) throw new Error('Unable to encode this image.');
  return { blob, rows: (canvas.width * canvas.height) / 1024 };
}

// Check the PNG header before handing any imported bytes to the image decoder.
async function readImage(data) {
  const invalid = new Error('Invalid or oversized PNG in chat.');
  if (
    typeof data !== 'string' ||
    !data.startsWith(prefix) ||
    data.length > 4_000_000
  )
    throw invalid;
  const bytes = Uint8Array.from(atob(data.slice(prefix.length)), (c) =>
    c.charCodeAt(0),
  );
  const header = new DataView(bytes.buffer);
  if (
    bytes.length < 33 ||
    header.getBigUint64(0) !== 0x89504e470d0a1a0an ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  )
    throw invalid;
  const w = header.getUint32(16),
    h = header.getUint32(20);
  if (
    !w ||
    !h ||
    w % 32 ||
    h % 32 ||
    w > 2048 ||
    h > 2048 ||
    w * h > 640 * 1024
  )
    throw invalid;
  const blob = new Blob([bytes], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const valid = bitmap.width === w && bitmap.height === h;
  bitmap.close();
  if (!valid) throw invalid;
  return { blob, rows: (w * h) / 1024 };
}

// Only accept complete question/answer pairs. Roles cannot be supplied by a file.
export async function readChat(file) {
  if (file.size > 64 * 1024 ** 2)
    throw new Error('Chat files must be under 64 MiB.');
  const data = JSON.parse(await file.text());
  if (
    data?.format !== 'lfm3-chat' ||
    data.version !== 1 ||
    !Array.isArray(data.turns) ||
    !data.turns.length ||
    data.turns.length > maxTurns
  )
    throw new Error('Unsupported chat format or version.');
  const turns = [];
  let images = 0;
  for (const item of data.turns) {
    if (
      typeof item?.question !== 'string' ||
      !item.question.trim() ||
      item.question.length > 4096 ||
      typeof item.answer !== 'string' ||
      !item.answer.trim() ||
      item.answer.length > 16384
    ) {
      throw new Error('Invalid question or answer in chat.');
    }
    const turn = {
      question: item.question,
      answer: item.answer,
      partial: item.partial === true,
    };
    if (item.image !== undefined) {
      if (++images > maxImages)
        throw new Error(`Maximum ${maxImages} images per chat.`);
      turn.image = await readImage(item.image);
    }
    turns.push(turn);
  }
  return turns;
}

// Save plain JSON, not browser-specific GPU state or transient object URLs.
export async function saveChat(turns) {
  const records = [];
  for (const { question, answer, partial, image } of turns) {
    const record = { question, answer, partial };
    if (image) {
      record.image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(image.blob);
      });
    }
    records.push(record);
  }
  const json = JSON.stringify({
    format: 'lfm3-chat',
    version: 1,
    turns: records,
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([json], { type: 'application/json' }),
  );
  link.download = `lfm3-${Date.now()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
