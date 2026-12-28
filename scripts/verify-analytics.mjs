import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const distDirectory = fileURLToPath(new URL('../dist', import.meta.url));
const loaderPattern =
  /https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=([^\s"'&<>]*)/g;
const configPattern = /gtag\(\s*['"]config['"]\s*,\s*['"]([^'"]*)['"]\s*\)/g;
const measurementIdPattern = /^G-[A-Z0-9]+$/;

/** Extracts every measurement ID used by a pattern in an HTML document. */
function extractIds(html, pattern) {
  return [...html.matchAll(pattern)].map((match) => match[1]);
}

const indexFile = path.join(distDirectory, 'index.html');
const indexHtml = await readFile(indexFile, 'utf8');
const indexLoaderIds = extractIds(indexHtml, loaderPattern);
const indexConfigIds = extractIds(indexHtml, configPattern);

const enabled = indexLoaderIds.length > 0 || indexConfigIds.length > 0;
if (
  enabled &&
  (indexLoaderIds.length !== 1 ||
    indexConfigIds.length !== 1 ||
    !measurementIdPattern.test(indexLoaderIds[0]) ||
    indexLoaderIds[0] !== indexConfigIds[0])
) {
  throw new Error('index.html must load and configure one matching Google tag');
}

const measurementId = indexLoaderIds[0];

// Vite copies public/tool verbatim. Apply the homepage's tag to the published
// copies only, including vendored pages that are replaced during upgrades.
const tagPattern =
  /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-[A-Z0-9]+"><\/script>\s*<script>\s*window\.dataLayer\s*=[^<]*?<\/script>/;
const tag = indexHtml.match(tagPattern)?.[0] ?? '';
if (enabled && !tag) throw new Error('Cannot locate the homepage Google tag');

// Tool URLs can contain user input, recipes or shared mixes. Report the path
// rather than the query string or fragment for the initial page view.
const toolTag = tag.replace(
  "gtag('config',",
  "gtag('set', 'page_location', location.origin + location.pathname);\n  gtag('config',",
);
const tools = path.join(distDirectory, 'tool');
const pages = (await readdir(tools, { recursive: true })).filter(
  (name) => !name.startsWith(`lib${path.sep}`) && /\.html?$/i.test(name),
);
if (!pages.length) throw new Error('No tool pages found in dist/tool');

for (const name of pages) {
  const file = path.join(tools, name);
  const html = await readFile(file, 'utf8');
  const updated = html
    .replace(tagPattern, '')
    .replace(/<head\b[^>]*>/i, (head) => head + toolTag);
  const loaders = extractIds(updated, loaderPattern);
  const configs = extractIds(updated, configPattern);
  if (
    loaders.length !== indexLoaderIds.length ||
    configs.length !== indexConfigIds.length ||
    loaders[0] !== measurementId ||
    configs[0] !== measurementId
  ) {
    throw new Error(`${name} must match the homepage Google Analytics configuration`);
  }
  if (updated !== html) await writeFile(file, updated);
}

console.log(`Verified Google Analytics (${measurementId ?? 'disabled'}) on the homepage and ${pages.length} tool pages.`);
