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
