# Home Page Performance Notes

All numbers are measured against the Electron production build (`out/main/index.js` + `out/renderer/index.html`) in a `1280x800` window with Echo backend active on `127.0.0.1:5000`, audio playing (`Sheru Bhai Trance`, 4 active `<canvas>` surfaces including `EchoAudioReactiveBlobs`), and Chromium DevTools CDP `Tracing` + `Profiler` (`100us` sampling) + `requestAnimationFrame` / `PerformanceObserver` instrumentation.

## Step 0 Baseline (pre-Phase 1)

### (a) Scrolling Home for ~5s with audio playing (`maxScroll = 807px`)
- **Total frames**: `339`
- **Average FPS / Frame time**: `55.9 fps` (`17.89 ms` avg, `16.80 ms` p95, `250.00 ms` max)
- **Dropped frames**: `7` frames `> 24ms`, `5` frames `> 33.4ms`
- **Main-thread Long Tasks (>= 50ms)**: `0` (`webLongTasks: 0`, `RunTask >= 50ms: 0`; frame spikes came from combined Paint/Layout + compositor stall up to `250ms`)
- **Main-thread trace totals**:
  - Main-thread busy (`RunTask`): `1495.04 ms`
  - Scripting: `1019.53 ms` (`FireAnimationFrame`: `462.20 ms`)
  - Paint / Composite: `654.67 ms`
  - Layout / Style: `209.42 ms`
- **Top 5 JS/DOM self-time functions**:
  1. `step` (scroll rAF driver setting `scrollTop` forcing layout/paint invalidation) - `180.98 ms`
  2. `get scrollWidth` (forced synchronous layout width reads on shelves/scrollable text) - `17.88 ms`
  3. `setAttribute` (scrollbar / DOM attribute writes during scroll) - `13.13 ms`
  4. `G` (`assets/index-CnPc-ohs.js:260` - timeline / playback helper) - `7.82 ms`
  5. `getByteFrequencyData` (WebAudio FFT read in `EchoAudioReactiveBlobs`) - `4.48 ms`

### (b) Navigating away (`#/favorites`) and back to Home (`#/`) (`navDurationMs = 1870 ms`)
- **Total frames**: `191`
- **Average FPS / Frame time**: `57.3 fps` (`17.45 ms` avg, `16.80 ms` p95, `116.70 ms` max)
- **Dropped frames**: `4` frames `> 24ms`, `2` frames `> 33.4ms`
- **Main-thread Long Tasks (>= 50ms)**: `0` (`webLongTasks: 0`, `RunTask >= 50ms: 0`)
- **Main-thread trace totals**:
  - Main-thread busy (`RunTask`): `891.38 ms`
  - Scripting: `613.10 ms` (`FireAnimationFrame`: `261.10 ms`)
  - Paint / Composite: `333.54 ms`
  - Layout / Style: `126.38 ms`
- **Top 5 JS/DOM self-time functions**:
  1. `get scrollWidth` (forced layout reflows during shelf/text mount & `ResizeObserver`) - `82.84 ms`
  2. `getContext` (canvas context acquisition across backdrop/blobs/hero) - `28.66 ms`
  3. `toDataURL` (`createPrimaryBackdropDataUrl` canvas export on Favorites hero) - `16.95 ms`
  4. `focus` - `8.85 ms`
  5. `setAttribute` - `7.34 ms`

### Baseline Console Observations
- `5` console errors logged during navigation: `1` HTTP `502` resource response and `4` CSP `connect-src` errors from `fetch('data:image/png;base64,...')` inside `fetchSquareSource` when `Favorites` passed a data URL backdrop.
- `baseline-top.png` and `baseline-scroll450.png` saved under scratch perf folder for Phase 2 visual diff comparisons.

## Phase 1 (Logic-Only Optimizations - 8 Separate Commits on `feat/lyrics-rewrite`)

Commits applied:
1. `c7580cfc` - `perf(ui): remove blob rAF allocations and pause when hidden`
2. `207f0baf` - `perf(ui): cache local home baseline and defer cold recompute`
3. `e4a714ab` - `perf(ui): reduce loadHomeFeed state churn and add abort support`
4. `c2525724` - `perf(ui): hydrate home durations lazily near viewport`
5. `6fa428b8` - `perf(ui): stagger and dedupe artist card prefetches`
6. `04196a57` - `perf(ui): load above-fold home artwork eagerly and defer below-fold`
7. `b99b57fc` - `perf(ui): narrow home player selectors and memoize list items`
8. `74b29b5c` - `perf(ui): throttle scroll and resize observers with animation frames`

### React Fiber Profiler Verification (Task 7 on `dev:live`, counting swapped `PerformedWork` fibers)
- **Play/Pause toggle (`toggle_play_pause_2`, Pause `Sheru Bhai Trance`)**:
  - `1` commit total: `EchoAudioReactiveBlobs` (`1`, `0.2 ms`), `JumpBackInSection` (`1`, `0.5 ms`).
  - `EchoHomeView: 0`, `EchoHomeHeader: 0`, `HomeSongListSection: 0`, `HomeSongRow: 0`, `HomeCollectionGridSection: 0`, `HomeCollectionCard: 0`.
- **Track change (`next_track`)**:
  - `3` commits total: `EchoAudioReactiveBlobs` (`3`, `0.3 + 0.3 + 0.4 ms`), `EchoHomeHeader` (`2`, `0.5 + 0.8 ms`), `StaticHeroBackdrop` (`2`), `JumpBackInSection` (`1`, `0.4 ms`).
  - `EchoHomeView: 0`, `HomeSongListSection: 0`, `HomeSongRow: 0`, `HomeCollectionGridSection: 0`, `HomeCollectionCard: 0`.
- **100ms playback timestamp ticks**: `0` re-renders across Home components.

### Post-Phase-1 Trace (`task-28895`, audio active across entire scroll, toasts hidden)
- **(a) Scrolling Home for ~5s (`maxScroll = 807px`)**:
  - **Total frames**: `353` (`53.5 fps`, `18.69 ms` avg, `16.80 ms` p95, `383.30 ms` max)
  - **Dropped frames**: `9` `> 24ms`, `8` `> 33.4ms`
  - **Main-thread Long Tasks (>= 50ms)**: `0` (`webLongTasks: 0`, `RunTask >= 50ms: 0`)
  - **Main-thread trace totals**: `RunTask: 1858.09 ms`, `Scripting: 1304.25 ms` (`FireAnimationFrame: 571.72 ms`), `Paint / Composite: 729.83 ms`, `Layout / Style: 254.89 ms`
  - **Top JS/DOM self-time**: `step` `231.07 ms`, `get scrollWidth` `27.69 ms`, `(anonymous) native` `16.22 ms`, `setAttribute` `14.87 ms`, `listener (preload/index.js:349)` `12.93 ms`, `G` `8.86 ms`, `o` `5.93 ms`, `qp` `5.50 ms`
  - Notable change: `getByteFrequencyData` dropped completely out of Top 8 (blobs pause immediately off-screen during scroll). Paint/Composite (`729.83 ms`) and cold below-fold lazy decoding/duration hydration (`maxFrameMs: 383.30 ms`) remain the primary scroll cost targeted by Phase 2.
- **(b) Navigating away (`#/favorites`) and back to Home (`#/`) (`navDurationMs = 1891 ms`, earlier `task-28812` `1887 ms`)**:
  - **`task-28895`**: `199` frames (`56.3 fps`, `17.75 ms` avg, `16.80 ms` p95, `133.20 ms` max), `6` `> 24ms`, `2` `> 33.4ms`, `0` Long Tasks, `RunTask: 986.76 ms`, `Scripting: 728.85 ms` (`rafMs: 296.43 ms`), `Paint: 352.20 ms`, `Layout: 166.22 ms`.
  - **`task-28812`**: `197` frames (`56.6 fps`, `17.68 ms` avg, `16.80 ms` p95, `133.30 ms` max), `5` `> 24ms`, `3` `> 33.4ms`, `0` Long Tasks, `RunTask: 910.84 ms`, `Scripting: 389.50 ms` (`rafMs: 148.77 ms`), `Paint: 361.37 ms`, `Layout: 137.27 ms` (`get scrollWidth` absent from Top 8).
- **Clean reference screenshots**: `phase1-top.png` and `phase1-scroll450.png` (saved in scratch perf folder).

## Phase 2 (Isolated Branches Off `feat/lyrics-rewrite` - Unmerged, Awaiting Approval)

Every Phase 2 change was implemented and built on its own branch off `976e8996` and benchmarked against clean Phase 1 (`phase1-top.png`, `phase1-scroll450.png`, `task-28895`). None of these branches are merged into `feat/lyrics-rewrite`.

### A. Floating Player Bar Translucent Surface (`perf/phase2-a-floating-player`, commit `0aae874e`)
- **Change**: Replaced `backdrop-filter: blur(12px) saturate(135%)` on `.floating` in `player-bar.module.css` with a dual-stop translucent linear gradient (`86%-92%` dark, `90%-94%` light).
- **Trace vs Phase 1**:
  - Scroll 5s: `53.3 fps` (`18.76 ms` avg, `350.00 ms` max), `10` `>24ms` (`8` `>33.4ms`), `0` Long Tasks, `RunTask: 1965.01 ms`, `Scripting: 1172.36 ms`, `Paint: 726.55 ms`, `Layout: 255.52 ms`.
  - Nav away/back: `55.8 fps` (`17.93 ms` avg, `133.30 ms` max), `8` `>24ms` (`2` `>33.4ms`), `0` Long Tasks, `Scripting: 740.27 ms`, `Paint: 358.25 ms`, `Layout: 165.32 ms`.
- **Visual Diff (`phase2a-scroll450.png` vs `phase1-scroll450.png`)**:
  - Floating bar ROI (`[140, 700, 945, 763]`): `meanAbsDelta: 3.36`, `maxChannelDelta: 25`, `47.14%` >2 delta, `14.70%` >8 delta, `0.06%` >20 delta. Underlying album card text edges remain sharp instead of frosted behind the transport controls.

### B. Pre-Rendered Small-Canvas Hero Glow (`perf/phase2-b-hero-canvas`, commit `f9923ea8`)
- **Change**: Removed CSS `filter: blur(44px)` on `.hero-glow` (`static-hero-backdrop.module.css`); rendered the radial+linear `--hero-color` glow once per `(heroColor, theme)` onto a `64x32` offscreen canvas blurred at `3.4px` (`static-hero-backdrop.tsx`), keeping `.hero-backdrop` size, position, `mask-image`, and `::after` fade unchanged.
- **Trace vs Phase 1**:
  - Scroll 5s: `53.7 fps` (`18.61 ms` avg, `383.40 ms` max), `11` `>24ms` (`6` `>33.4ms`), `0` Long Tasks, `RunTask: 2028.51 ms`, `Scripting: 1235.69 ms`, `Paint: 746.64 ms`, `Layout: 261.91 ms`.
  - Nav away/back: `56.4 fps` (`17.74 ms` avg, `116.70 ms` max), `7` `>24ms` (`3` `>33.4ms`), `0` Long Tasks, `Scripting: 693.69 ms`, `Paint: 358.62 ms`, `Layout: 166.80 ms`.
- **Visual Diff (`phase2b-top.png` vs `phase1-top.png`)**:
  - Unobstructed hero wash ROI (`[420, 42, 725, 290]`, avoiding morning/afternoon greeting width delta): `meanAbsDelta: 1.21`, `maxChannelDelta: 15`, `18.21%` >2 delta, `5.53%` >8 delta, `0.00%` >20 delta. Visually indistinguishable in screenshot inspection.

### C. Remove `will-change: transform, opacity` on Blobs (`perf/phase2-c-blob-willchange`, commit `c84046cb`)
- **Change**: Removed `will-change: transform, opacity` from `.blob` in `echo-audio-reactive-blobs.module.css`.
- **Trace vs Phase 1**:
  - Scroll 5s: `52.9 fps` (`18.90 ms` avg, `383.30 ms` max), `10` `>24ms` (`6` `>33.4ms`), `0` Long Tasks, `Scripting: 1160.39 ms`, `Paint: 694.46 ms`, `Layout: 222.04 ms`.
  - Nav away/back: `55.3 fps` (`18.09 ms` avg, `150.00 ms` max), `7` `>24ms` (`4` `>33.4ms`), **`1` Long Task (`51.59 ms`, `webLongTasks: [51]`)**, `Scripting: 812.08 ms`, `Paint: 367.18 ms`, `Layout: 174.52 ms`.
- **Visual Diff**: Unchanged (`top_heroWashUnobstructed` `meanAbsDelta: 0`), **not recommended** because keeping `will-change` prevents layer promotion churn and a `51.59 ms` nav long task.

### D. Cap Blob Canvas `devicePixelRatio` at `1.5` (`perf/phase2-d-blob-dpr`, commit `79faca35`)
- **Change**: Changed `Math.min(2, window.devicePixelRatio || 1)` to `Math.min(1.5, window.devicePixelRatio || 1)` in `echo-audio-reactive-blobs.tsx`.
- **Trace vs Phase 1**:
  - Test monitor runs at `window.devicePixelRatio = 1`, so runtime pixels on this display match `1x` identically (`Scroll 5s`: `52.8 fps`, `18.95 ms` avg, `13` `>24ms`, `0` Long Tasks, `Paint: 753.57 ms`; `Nav`: `55.0 fps`, `18.19 ms` avg, `0` Long Tasks).
  - HiDPI verification (`--force-device-scale-factor=2`): verified canvases bake at `1.5x` (`159x159`, `219x219`, `279x279`) instead of `2x`, saving `~43.8%` offscreen canvas pixels on 2x Windows/Retina/Linux HiDPI screens.

### E. `content-visibility: auto` on Below-Fold Song List Sections (`perf/phase2-e-content-visibility`, commit `ca5dcef6`)
- **Change**: Added `.song-list-section` (`content-visibility: auto; contain-intrinsic-size: auto var(--song-list-intrinsic-height, 278px);`) on `HomeSongListSection` using `38 + ceil(visibleSongs / columns) * 60`.
- **Trace & Height Verification**:
  - Scroll 5s: `53.5 fps` (`18.68 ms` avg, `366.60 ms` max), `11` `>24ms` (`6` `>33.4ms`), `0` Long Tasks, `Scripting: 1176.99 ms`, `Paint: 742.56 ms`, `Layout: 234.15 ms`.
  - Nav away/back: `54.2 fps` (`18.46 ms` avg, `150.10 ms` max), `11` `>24ms` (`4` `>33.4ms`), `0` Long Tasks, `Scripting: 514.72 ms`, `Paint: 364.85 ms`, `Layout: 167.31 ms`.
  - Seeded song-history DOM check (`eprobe4`): `scrollHeightBefore === scrollHeightAfter === 2115 px` once rendered, though initial intrinsic estimate (`158 px` for 2 rows at `songColumns = 3`) differed by `59 px` from actual CSS `@container` 2-column height (`217 px`) because `resolveSongListColumns` uses `el.clientWidth` (border-box including `.main` padding) while CSS `@container echo-home (width <= 980px)` checks content-box width. Needs padding-adjusted column estimation or `ResizeObserver` height sync before merging if approved.
