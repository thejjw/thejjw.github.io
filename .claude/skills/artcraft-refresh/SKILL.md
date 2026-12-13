---
name: artcraft-refresh
description: Check or refresh the ArtCraft browser apps, discovery catalog and deployment tooling in thejjw.github.io. Use for ArtCraft release checks, catalog reviews, upgrades or failed weekly update runs.
---

# ArtCraft refresh

Read "Refreshing the suite" in `artcraft/README.md` for the per-app commands.
Run them from the nested `thejjw.github.io` repository.

## Establish scope

- For an audit, report findings without editing files. For changes, use a
  purpose-based branch and commit each app upgrade separately. Only push
  when the user explicitly authorizes it.
- Unset `GITHUB_TOKEN` and `GITHUB_REPOSITORY` in the checker process to avoid
  opening an issue. Run `node scripts/artcraft/check-updates.mjs`. Investigate
  unexpected "no release found" results because API failures give that
  message too.
- The checker covers only `apps` in `artcraft/manifest.json`. Preserve the
  hosting selection unless the user changes it. For discovery, compare
  [the official catalog](https://getartcraft.com/apps) with the
  [upstream app list](https://github.com/storytold/photocraft#the-crafting-apps).
  Put additional repository links in `catalog`. Check for duplicate IDs,
  renamed projects and broken links. A web ZIP alone does not imply hosting.
- For tooling updates, check the [Node release schedule](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json),
  action release notes and Playwright compatibility. Keep unrelated tooling
  changes out of app-only refreshes.

## Verify releases and size

- Compare each downloaded ZIP and the manifest pin against the exact asset
  line in `<repo>/releases/download/<tag>/SHA256SUMS.txt`. Fetch that list
  directly. The cache key for the checksum list omits the version, and
  `fetch.mjs --force` refreshes only the ZIP. A missing entry silently skips
  the upstream comparison. Investigate missing entries or mismatches.
- Check existing holds against upstream issues and the latest archive.
  For [PhotoCraft #10017](https://github.com/storytold/photocraft/issues/10017),
  check that relative snippet imports in `app/photocraft-web.js` resolve
  inside the archive. Confirm startup in a browser before lifting the hold.
- Follow the README build sequence in order. Wait for `npm run build` to
  finish before assembling and measuring. Old files in `dist/` can mislead,
  especially after moving a hosted app to the catalog. Verify its directory
  is absent from the fresh build.
- Measure the entire assembled site in decimal bytes against the default
  950,000,000-byte budget. Use unpacked sizes for estimates. If over budget,
  report the shortfall and compare intermediate tags or retained pins before
  asking about tradeoffs. Keep the budget and hosting selection intact
  unless the user directs otherwise.
- Run `npm run artcraft:validate` and `npm run artcraft:smoke`. Playwright
  starts the local server when `ARTCRAFT_BASE_URL` is unset. Check both
  startup and a real operation per app, plus desktop and mobile discovery.
  Pin the newest working release and document a hold for a broken build.
- Update the inventory, manifest notes and both tables in
  `artcraft/COMPATIBILITY.md` from measured sizes and smoke results.
  Avoid unrelated formatting changes.

## After an authorized push

- Use `gh run list -R thejjw/thejjw.github.io --commit <sha>`. This fork can
  default to the upstream repository in GitHub CLI. Follow both `Deploy`
  and the subsequent `ArtCraft smoke tests` with
  `gh run watch <id> -R thejjw/thejjw.github.io --exit-status`.
- A separate branch-based Pages deployment can race `Deploy`. After both
  finish, verify the domain in `CNAME` directly. Check that `/crafting/`
  matches the manifest's launch links, versions and repository links, and
  that large WebAssembly files return HTTP 200 with `application/wasm`.
  If the raw repository is live, report the conflict before changing Pages
  settings. A successful build alone does not establish what is live.
