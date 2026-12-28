# Compatibility and limitations

How the assessment was made: every upstream repository was read (README,
`HOSTING.md` in the release archive, the release assets and the checksums),
the pinned release archive was downloaded and unpacked, and the result was
run in headless Chromium against a local server that behaves like GitHub
Pages.

## Matrix

| Application | Version | Release archive | WebAssembly                                                   | Isolation headers | Subdirectory             | Runtime                                 | Status             |
| ----------- | ------- | --------------- | ------------------------------------------------------------- | ----------------- | ------------------------ | --------------------------------------- | ------------------ |
| PhotoCraft  | 0.24.6  | 33.4 MiB        | 33.2 MiB, gzipped and split into parts                        | not needed        | supported, relative URLs | WebGPU or WebGL2                        | deployed, verified |
| PdfCraft    | 0.23.2  | 47.2 MiB        | 111.2 MiB, plus 3.2 MiB OCR worker and 2.4 and 9.3 MiB models | not needed        | supported, relative URLs | WebGPU or WebGL2                        | deployed, verified |
| SoundCraft  | 0.21.0  | 11.4 MiB        | 29.9 MiB, one file                                            | not needed        | supported, relative URLs | WebGPU or WebGL2, WebAudio for playback | deployed, verified |
| WordCraft   | 0.22.0  | 43.8 MiB        | 127.1 MiB, one file                                           | not needed        | supported, relative URLs | WebGPU or WebGL2                        | deployed, verified |

The [sixteen additional projects](README.md) link to GitHub and have no
local build to test.

None of the pinned applications requires cross-origin isolation. PdfCraft
recommends `Cross-Origin-Opener-Policy: same-origin` for additional protection
when following links. GitHub Pages cannot set that header. PdfCraft itself
opens document links with `noopener`.

## GitHub Pages constraints and how they are met

| Constraint                 | Result                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static hosting only        | Every application is a static site. Files you open stay in the browser.                                                                                 |
| No custom response headers | The applications do not need any. Upstream's `.htaccess` and `_headers` files are omitted from the build.                                               |
| WebAssembly content type   | GitHub Pages serves `.wasm` as `application/wasm`, which the streaming compiler needs. Verified on the live site.                                       |
| Unknown paths must be 404  | GitHub Pages answers unknown paths with 404, which is what upstream asks for, so a missing file is visible instead of hidden behind the portfolio page. |
| Largest file               | WordCraft ships a 127.1 MiB WebAssembly module in the Pages artifact.                                                                                   |
| Site size limit            | `npm run artcraft:validate` checks the assembled site against a 950 MB budget.                                                                          |
| Caching                    | GitHub Pages caches files with a stable name for a few minutes. A hard reload bypasses the cached copy.                                                 |
| Subdirectory deployment    | All applications load their assets through relative URLs, so they work under `/photocraft/` and the other paths.                                        |

## What the tests cover

The Playwright suite (`artcraft/tests`) checks, for every application:

- the entry point answers with 200,
- the application finishes starting up,
- the canvas is visible and has a size,
- no script errors are logged,
- no asset returns an error status,
- the landing page lists every application and every launch link works.

Every application also performs one real operation, and the test fails when
the measured area does not change:

| Application | Operation                                           | Measured change      |
| ----------- | --------------------------------------------------- | -------------------- |
| PhotoCraft  | drop a PNG on the canvas, the image opens           | 42 % of the screen   |
| PdfCraft    | drop a PDF on the canvas, the document opens        | 31 % of the screen   |
| SoundCraft  | press Space, the transport starts                   | 0.46 % of the screen |
| WordCraft   | click the "Blank document" tile, the document opens | 83 % of the screen   |

The percentages are the values the last run of the suite reported against the
pinned builds at 1280x720 with SwiftShader.

The click positions belong to the pinned versions and to the 1280x720
viewport of the test configuration. A version bump can move them, and the
test then says so.

SoundCraft and WordCraft are tested through their transport and start
screen respectively, rather than by opening a document.

## What the tests cannot cover

- **WebGPU.** Headless Chromium has no GPU adapter, so the tests exercise the
  WebGL2 and software rasterizer paths. The WebGPU path needs a browser with
  a working driver.
- **Audio.** SoundCraft's WebAudio playback only starts after a
  user gesture, so the headless run proves the transport reacts but not that
  sound is audible.
- **The file picker.** The tests drop a file onto the canvas instead of
  using the operating system's file dialog.
- **Downloads and exports.** Saving a file goes through the browser's
  download flow, which a test cannot inspect.
- **Local storage.** WordCraft keeps its preferences in the
  browser's storage, as its `HOSTING.md` states; a fresh browser profile
  starts with defaults.
- **Performance.** Software rendering is far slower than a GPU; the timings
  in the logs of the test run say nothing about real hardware.

## Known limitations of this deployment

- PhotoCraft 0.24.6 needs its bundled `snippets/` directory beside both the
  boot loader and the editor. Staging supplies the missing `app/snippets/`
  copy without modifying upstream code ([packaging issue](https://github.com/storytold/photocraft/issues/10017)).
- The applications are community deployments of upstream projects. Upstream
  publishes the official binaries; this site only republishes the release
  builds of the tagged versions.
- GitHub Pages serves the site from its own CDN, so the first visit after an
  update can still be served from the cache for a few minutes.
- The site is served from the custom domain `jjw.is-a.dev`, which redirects
  from `thejjw.github.io`. Both addresses work.
