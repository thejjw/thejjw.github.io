// Return independent raw blocks: the codec reuses its WASM memory on each call.
function encodeLz4Block(codec, bytes) {
  const encoded = codec.encodeBlock(bytes, 0);
  if (encoded) return encoded.slice();

  // With no matches the codec can decline to compress. One final sequence
  // of literals is still a valid block, including a zero extension at 15.
  const length = bytes.length;
  const extra = length < 15 ? 0 : 1 + Math.floor((length - 15) / 255);
  const block = new Uint8Array(1 + extra + length);
  block[0] = Math.min(length, 15) << 4;
  if (extra) {
    block.fill(255, 1, extra);
    block[extra] = (length - 15) % 255;
  }
  block.set(bytes, 1 + extra);
  return block;
}
