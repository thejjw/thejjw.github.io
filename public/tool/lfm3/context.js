// LFM3-VL-2B's 128,000 positions include the generated reply.
export const replyLimit = 512;
export const defaultInput = 8192;
export const inputLimits = [
  1024,
  2048,
  4096,
  defaultInput,
  16384,
  32768,
  65536,
  128000 - replyLimit,
];
export const decoderBytes = 1314248704;
export const visionBytes = 196153344;

// Logical FP16 state: 13 convolution histories and 11 full-length K/V pairs.
// The sliding attention mask does not shorten the exported present tensors.
export function stateBytes(positions) {
  const conv = 13 * 2048 * 7;
  const kv = 11 * 2 * 4 * 128 * positions;
  return (conv + kv) * 2;
}

// Bound a materialized [16 heads, chunk, total] attention matrix even when
// the GPU cannot use flash attention. Never exceed the tested 512-token chunk.
export function prefillSize(past, bufferLimit) {
  const bytesPerRow = 16 * (past + 512) * 4;
  const rows = Math.floor(Math.min(bufferLimit, 256 * 1024 ** 2) / bytesPerRow);
  return Math.min(512, 2 ** Math.floor(Math.log2(rows)));
}
