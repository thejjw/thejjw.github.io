import { readFile, unlink, writeFile } from 'node:fs/promises';

// Keep both vendored builds intact, but publish only one English OCR model.
const tools = new URL('../dist/tool/', import.meta.url);
const model = 'assets/tesseract/lang-data/eng.traineddata.gz';
const shared = new URL(`gchqcc/${model}`, tools);
const duplicate = new URL(`gchqcc_zstd/${model}`, tools);
const moduleUrl = new URL('gchqcc_zstd/modules/OCR.js', tools);

if (!(await readFile(shared)).equals(await readFile(duplicate))) {
  throw new Error('CyberChef OCR models differ; cannot share language data');
}

const source = await readFile(moduleUrl, 'utf8');
const updated = source.replace(
  'langPath:`${s}tesseract/lang-data`',
  'langPath:`${self.docURL}/../gchqcc/assets/tesseract/lang-data`',
);
if (updated === source) {
  throw new Error('Cannot locate the CyberChef zstd OCR language path');
}
await writeFile(moduleUrl, updated);
await unlink(duplicate);
