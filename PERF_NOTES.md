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
