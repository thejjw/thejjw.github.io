import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { makeSamplePdf, makeSamplePng, makeSampleSvg } from './samples.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const manifest = JSON.parse(
  await readFile(path.join(repoRoot, 'artcraft', 'manifest.json'), 'utf8')
);
const siteBase = manifest.siteBase ?? '/';

/** How each application signals that it finished starting up. */
const READY = {
  photocraft: 'window.wasmBindings !== undefined',
  vectorcraft: 'window.wasmBindings !== undefined',
  cadcraft: 'window.wasmBindings !== undefined',
  gridcraft: 'window.wasmBindings !== undefined',
  deckcraft: 'window.wasmBindings !== undefined',
  pdfcraft: 'window.wasmBindings !== undefined',
  filmcraft: 'window.filmcraftLoad && window.filmcraftLoad.readyMs > 0',
  soundcraft: 'window.wasmBindings !== undefined',
  wordcraft: 'window.wasmBindings !== undefined',
};

/**
 * The operation every application can perform in a test.
 *
 * The click positions belong to the pinned upstream versions and to the
 * 1280x720 viewport of the test configuration. `changed` is the share of
 * the screen that has to differ afterwards.
 */
const OPERATIONS = {
  photocraft: {
    kind: 'drop',
    what: 'a PNG file',
    file: () => ({
      bytes: Array.from(makeSamplePng()),
      name: 'sample.png',
      type: 'image/png',
    }),
    changed: 0.05,
  },
  vectorcraft: {
    kind: 'drop',
    what: 'an SVG file',
    file: () => ({
      bytes: Array.from(makeSampleSvg()),
      name: 'sample.svg',
      type: 'image/svg+xml',
    }),
    changed: 0.05,
  },
  pdfcraft: {
    kind: 'drop',
    what: 'a PDF file',
    file: () => ({
      bytes: Array.from(makeSamplePdf()),
      name: 'sample.pdf',
      type: 'application/pdf',
    }),
    changed: 0.05,
  },
  cadcraft: {
    kind: 'sequence',
    what: 'the LINE command',
    steps: [
      { click: { x: 600, y: 688 } },
      { type: 'LINE' },
      { key: 'Enter' },
      { type: '100,100' },
      { key: 'Enter' },
      { type: '400,400' },
      { key: 'Enter' },
    ],
    changed: 0.01,
  },
  deckcraft: {
    kind: 'click',
    what: 'the second slide',
    at: { x: 85, y: 380 },
    changed: 0.05,
  },
  gridcraft: {
    kind: 'sequence',
    what: 'a value in cell A1',
    steps: [
      { click: { x: 70, y: 230 } },
      { type: '42' },
      { key: 'Enter' },
    ],
    region: { x: 0, y: 190, width: 420, height: 140 },
    changed: 0.003,
  },
  filmcraft: {
    kind: 'click',
    what: 'a clip in the timeline',
    at: { x: 670, y: 555 },
    // The inspector on the right fills in when a clip is selected. The
    // change is measured there, where it happens, instead of over the
    // whole window.
    region: { x: 1000, y: 50, width: 280, height: 300 },
    changed: 0.01,
  },
  soundcraft: {
    kind: 'sequence',
    what: 'the transport (Space)',
    steps: [{ key: 'Space' }],
    changed: 0.002,
  },
  wordcraft: {
    kind: 'click',
    what: 'the "Blank document" tile',
    at: { x: 300, y: 180 },
    changed: 0.05,
  },
};

/** Collect the failures of a page: script errors and missing files. */
function watch(page, app) {
  const errors = [];
  const failed = [];
  // Upstream asks for these files only when they are there; a host that
  // does not have them answers with a 404 and the app carries on.
  const optional = ['fonts/manifest.txt', ...(app.optionalAssets ?? [])];
  const isOptional = (url) =>
    optional.some((name) => url && url.endsWith(name));

  page.on('pageerror', (error) => errors.push(`page error: ${error}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (isOptional(message.location()?.url)) return;
    errors.push(`console: ${message.text()}`);
  });
  page.on('response', (response) => {
    if (response.status() < 400) return;
    if (isOptional(response.url())) return;
    failed.push(`${response.status()} ${response.url()}`);
  });
  return { errors, failed };
}

/** Drop a file on the canvas, the way a user drags one into the window. */
async function dropFile(page, file) {
  await page.evaluate(({ bytes, name, type }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], name, { type }));
    const canvas = document.querySelector('canvas');
    for (const kind of ['dragenter', 'dragover', 'drop']) {
      canvas.dispatchEvent(
        new DragEvent(kind, {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        })
      );
    }
  }, file);
}

/**
 * The share of pixels that differ between two screenshots. The browser
 * decodes them, so the test needs no image library.
 */
async function pixelDifference(helper, before, after) {
  return helper.evaluate(
    async ({ first, second }) => {
      const load = (data) =>
        new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = `data:image/png;base64,${data}`;
        });
      const firstImage = await load(first);
      const secondImage = await load(second);
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(firstImage.width, secondImage.width);
      canvas.height = Math.min(firstImage.height, secondImage.height);
      const context = canvas.getContext('2d');
      context.drawImage(firstImage, 0, 0);
      const before = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height
      ).data;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(secondImage, 0, 0);
      const after = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height
      ).data;
      let different = 0;
      for (let index = 0; index < before.length; index += 4) {
        if (
          before[index] !== after[index] ||
          before[index + 1] !== after[index + 1] ||
          before[index + 2] !== after[index + 2]
        ) {
          different += 1;
        }
      }
      return different / (canvas.width * canvas.height);
    },
    { first: before.toString('base64'), second: after.toString('base64') }
  );
}

test.describe('landing page', () => {
  test('distinguishes hosted tools from repository links on mobile and desktop', async ({ page }) => {
    await page.goto(`${siteBase}crafting/`);
    const ids = await page.locator('[data-app]').evaluateAll((cards) =>
      cards.map((card) => card.dataset.app)
    );
    expect(new Set(ids).size).toBe(manifest.apps.length + manifest.catalog.length);
    await expect(page.locator('.lede')).toContainText(
      `Launch ${manifest.apps.length} open-source tools in your browser or explore ${manifest.catalog.length} more projects on GitHub`
    );
    await expect(page.locator('.catalog-card .launch, .grid:empty')).toHaveCount(0);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 720 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  });

  test('lists every application with a working launch link', async ({
    page,
    request,
  }) => {
    const response = await page.goto(`${siteBase}crafting/`);
    expect(response?.status()).toBe(200);
    await expect(page.locator('h1')).toHaveText('ArtCraft Creative Suite');

    const cards = page.locator('.card');
    await expect(cards).toHaveCount(manifest.apps.length);

    const tools = await page.locator('.group h2').allTextContents();
    expect(tools).toEqual(manifest.categories.map((category) => category.name));

    for (const category of manifest.categories) {
      const group = page.locator(`.group[data-category="${category.id}"]`);
      await expect(group).toBeVisible();
      const names = await group
        .locator('.card')
        .evaluateAll((elements) => elements.map((element) => element.dataset.app));
      expect(names, `${category.id} applications`).toEqual(
        manifest.apps
          .filter((app) => app.category === category.id)
          .map((app) => app.id)
      );
    }

    for (const app of manifest.apps) {
      const card = page.locator(`.card[data-app="${app.id}"]`);
      await expect(card).toBeVisible();
      await expect(card.locator('h3')).toHaveText(app.name);
      await expect(card.locator('.badge.version')).toHaveText(`v${app.version}`);
      await expect(
        page.locator(`.group[data-category="${app.category}"] .card[data-app="${app.id}"]`)
      ).toHaveCount(1);

      const launch = card.locator('a.launch');
      await expect(launch).toHaveAttribute('href', `${siteBase}${app.id}/`);
      await expect(
        card.getByRole('link', { name: 'Source' })
      ).toHaveAttribute('href', app.repo);
      await expect(card.getByRole('link', { name: 'Source' })).toHaveAttribute(
        'rel',
        'nofollow noopener noreferrer'
      );
      await expect(
        card.getByRole('link', { name: 'Release notes' })
      ).toHaveAttribute('rel', 'nofollow noopener noreferrer');

      const entry = await request.get(`${siteBase}${app.id}/`);
      expect(entry.status(), `${app.id} entry point`).toBe(200);
    }

    const catalog = page.locator('.catalog-card');
    await expect(catalog).toHaveCount(manifest.catalog.length);

    for (const entry of manifest.catalog) {
      const card = page.locator(`.catalog-card[data-app="${entry.id}"]`);
      await expect(card).toBeVisible();
      await expect(card.locator('h3')).toHaveText(entry.name);
      await expect(
        page.locator(
          `.group[data-category="${entry.category}"] .catalog-card[data-app="${entry.id}"]`
        )
      ).toHaveCount(1);
      const github = card.getByRole('link', { name: 'GitHub' });
      await expect(github).toHaveAttribute('href', entry.repo);
      await expect(github).toHaveAttribute(
        'rel',
        'nofollow noopener noreferrer'
      );
    }

    await expect(
      page.locator('footer a[href="https://github.com/storytold"]')
    ).toHaveAttribute('rel', 'nofollow noopener noreferrer');
  });
});

for (const app of manifest.apps) {
  test.describe(app.name, () => {
    test('starts up and renders', async ({ page }) => {
      const { errors, failed } = watch(page, app);
      const response = await page.goto(`${siteBase}${app.id}/`);
      expect(response?.status()).toBe(200);

      await page.waitForFunction(READY[app.id], undefined, { timeout: 180000 });

      const canvas = page.locator('canvas').first();
      await expect(canvas).toBeVisible();
      const size = await canvas.evaluate((element) => ({
        width: element.width,
        height: element.height,
      }));
      expect(size.width).toBeGreaterThan(0);
      expect(size.height).toBeGreaterThan(0);

      expect(failed, 'missing assets').toEqual([]);
      expect(errors, 'script errors').toEqual([]);
    });

    test('performs a real operation', async ({ page }) => {
      const operation = OPERATIONS[app.id];
      const { errors } = watch(page, app);
      await page.goto(`${siteBase}${app.id}/`);
      await page.waitForFunction(READY[app.id], undefined, { timeout: 180000 });

      const helper = await page.context().newPage();
      const shot = (clip) => page.screenshot(clip ? { clip } : {});
      const before = await shot(operation.region);
      if (operation.kind === 'drop') {
        await dropFile(page, operation.file());
      } else if (operation.kind === 'click') {
        await page.mouse.click(operation.at.x, operation.at.y);
      } else {
        for (const step of operation.steps) {
          if (step.click) await page.mouse.click(step.click.x, step.click.y);
          else if (step.type)
            await page.keyboard.type(step.type, { delay: 50 });
          else if (step.key) await page.keyboard.press(step.key);
          else if (step.wait) await page.waitForTimeout(step.wait);
        }
      }
      await page.waitForTimeout(8000);
      const after = await shot(operation.region);
      const difference = await pixelDifference(helper, before, after);
      await helper.close();
      // Reported so COMPATIBILITY.md's "Measured change" column can be
      // refreshed from a run against new pins.
      console.log(`${app.id}: measured change ${Number((difference * 100).toPrecision(2))} %`);
      expect(
        difference,
        `${app.id} did not react to ${operation.what}`
      ).toBeGreaterThan(operation.changed);

      expect(errors, 'script errors').toEqual([]);
    });
  });
}
