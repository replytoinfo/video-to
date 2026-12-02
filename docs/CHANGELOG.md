# Changelog

## 2026-12-02 — feat(ui): "What's new?" button with changelog dialog

### Added
- Header button "What's new?" (icon only below `sm`) opens a dialog with user-facing release notes: `src/components/WhatsNew.tsx`, data in `src/data/whatsNew.ts` (entry id + date + translation keys), texts en/ru/uk in `LanguageContext.tsx` (`whatsNewTitle`, `whatsNew_<date>_<slug>_N`)
- Coral square marker on the button until the newest entry id matches `localStorage['whatsNewSeen']` (written when the dialog opens; storage errors are ignored)

## 2026-12-02 — fix(hdr): MOV→MP4 converts HLG to SDR via lut3d

### Fix
- MOV→MP4 now tone-maps iPhone HLG HDR to SDR with the same `lut3d` table as GIF/CUT (`prepareHlgToneMap` once per file, `HLG_MP4_ARGS`)
- HLG input skips stream copy (it kept HLG pixels and tags) and goes straight to libx264 re-encode; on failure it falls back to the plain re-encode without the LUT (`console.warn`). Non-HLG input: ffmpeg commands unchanged
- Review fixes: HLG is decided by the first `Video:` line only (covers/second streams don't enable tone mapping); the cube is validated before use (`LUT_3D_SIZE 33`, ≥900 000 bytes) so an SPA `index.html` or a truncated file falls back to the old path; one shared `defaultFFmpegLogger`; MOV→MP4 no longer has a total-time limit (see below)
- MOV→MP4 stall watchdog instead of the 10/40 min limit: the error `movToMp4ErrorTimeout` appears only after 5 min with no ffmpeg log/progress line and no step change; it does not abort ffmpeg and keeps the input locked until `ffmpeg.run` finishes (if it fires before the first `ffmpeg.run`, i.e. core load / file read / probe / cube download hangs, the attempt is cancelled, the loaded ffmpeg is unloaded, the input is unlocked and a late result is ignored); if ffmpeg resumes or finishes, the error is cleared and the finished file is always downloaded (the old "late result is dropped" logic is removed). A second drop during a conversion is ignored before the extension check (the shown error stays); re-selecting the same file works (input value is cleared); the cube download has a 30 s limit (`LUT_FETCH_TIMEOUT_MS`, then the old path); the ffmpeg instance is unloaded (`exit()`) after each conversion
- Long-video warning: `probeInput` (`hdrToneMap.ts`) reads `Duration:` from the same `ffmpeg -i` run as the HLG check; estimate = duration × 0.6 (SDR) or × 2.5 (HLG); above 3 min a warning with the estimated minutes is shown during the conversion, only when a re-encode is expected (HLG, `.mp4` input, or a non-HLG `.mov` whose stream copy failed) (`movToMp4LongVideoWarning`, en/ru/uk)
- Checked in Node wasm on a full 16.8 s 1080p60 HLG clip: 39 s, h264 yuv420p bt709, 1080x1920, audio kept, YAVG 131.4 / SATAVG 22.1 on the first second (Apple SDR render: 132.8 / 22.4), MAE vs Apple 2.5–3.2

## 2026-12-02 — refactor!: Remove HDR section deleted

### Removed
- "NO HDR" tab (`RemoveHDRConverter`), its translations (en/ru/uk), tooltip, CSS and mentions in README/PRODUCT
- Reason: the section copied the stream and wiped metadata tags, it never removed HDR (the pixels stayed HLG). Replaced by automatic HLG→SDR tone mapping (`lut3d`) in GIF, CUT and MOV→MP4
- `hdrOf` translation key is kept: `VideoCutter` uses it ("video 1 of N")

## 2026-12-02 — fix(hdr): HLG→SDR tone mapping in GIF and CUT

### Fix
- iPhone HDR videos (HEVC 10-bit, HLG `arib-std-b67`, BT.2020) came out washed-out and over-bright after Video→GIF and CUT; SDR videos were fine, so the bug looked random
- Cause: ffmpeg wrote HLG values into 8-bit without an HDR→SDR conversion (`-pix_fmt yuv420p` / GIF palette), the only "correction" was `eq=contrast=1.1:saturation=1.1`; the wasm core (ffmpeg 4.3, ffmpeg.wasm 0.10) has no `zscale` (built without libzimg), so the usual zscale+tonemap chain is impossible
- New `src/utils/hdrToneMap.ts` + 3D LUT `public/luts/hlg2sdr.cube` (33³, HLG/BT.2020 → SDR/BT.709, 970 KB) applied with the `lut3d` filter. HLG is detected by `arib-std-b67` in the `Video:` line of the `ffmpeg -i` log; non-HLG input keeps the old commands, any detect/LUT-load error falls back to the old path with `console.warn` — `videoToGif.ts`, `video/VideoCutter.tsx`
- GIF chain: `scale=...:in_color_matrix=bt2020,format=gbrp10le,lut3d=...:interp=tetrahedral` before palettegen/paletteuse (no `eq`); CUT: `scale=in_color_matrix=bt2020,format=gbrp10le,lut3d=...,scale=out_color_matrix=bt709,format=yuv420p` + `-colorspace/-color_primaries/-color_trc bt709` tags
- Result on a 1080p60 HLG clip: mean RGB error vs the Apple `avconvert` SDR render dropped from ~31–33 to ~2.5 (0–255 scale); YAVG 166→136 (Apple 137.5), SATAVG 13.5→23.2 (Apple 23.6)
- Cost: GIF ~+33% time; CUT of 1080p60 ~4x slower (≈12 s per 5 s segment in the browser)

### Known limitations
- HLG only; HDR10/PQ (`smpte2084`) is not handled
- LUT is fitted to a single clip
- HLG outside .mov/.mp4 (mkv, webm, …) is re-encoded to libx264 before GIF, loses the tag and stays washed-out
- MOV→MP4 and Remove HDR tabs don't use the LUT (same problem there)
- Safari (CDN core) and segments >~7 s at 1080p60 not tested

## 2026-09-28 — fix(i18n): корректное мн. число в ZIP toast'ах

### Fix
- `t(key, count)` теперь выбирает суффикс через `Intl.PluralRules` (en/ru/uk) вместо жёсткого `{count}`-replace — «из 1 файла», а не «из 1 файлов» — `downloadUtils.ts`, `LanguageContext.tsx`
- Safari-фолбэк без ZIP (`zipManager.ts`): «Download 1 file» вместо «Download 1 Files»

## 2026-09-28 — i18n: toast notifications + UI polish, 404 dark theme

### i18n
- Translated all remaining hardcoded toast notifications (en/ru/uk): upload, conversion, download, ZIP creation, FFmpeg loading/errors — `ConversionButton.tsx`, `VideoItem.tsx`, `VideoUploader.tsx`, `video/GifPreview.tsx`, `video/SequentialConversion.tsx`, `video/VideoCutter.tsx`, `contexts/FFmpegContext.tsx`, `utils/downloadUtils.ts`, `utils/videoResizer.ts`
- `downloadUtils.ts` functions now take an optional `t: Translate` param (defaults to identity) threaded through `downloadSingleGif` → `downloadAllGifs` → `createDownloadDialog` / `downloadAsZip`; `FFmpegContext.tsx` reads `t` via a ref so language changes don't retrigger the FFmpeg load effect
- Translated CUT tab, Browse buttons, aria-labels, pluralization, unified uk terminology (`3ce6251`)
- Fixed filename overlapping the toolbar, ZIP buttons now full-width on mobile, 404 page dark theme (`2d06713`)

## 2026-09-28 — FFmpeg: load local core instead of always CDN

### Fix
- `ffmpegUtils.ts` hardcoded the unpkg.com CDN `corePath` for every browser, even though `public/ffmpeg-core.{js,wasm,worker.js}` (byte-identical to `@ffmpeg/core@0.10.0` on unpkg) are copied into `dist/` by `vite-plugin-static-copy` and served locally with 200 in production
- Now: Safari/WebKit (`isSafariBrowser()`) → CDN always (blob URL restrictions); everyone else → local `/ffmpeg-core.js`, with one automatic retry against the CDN core if the local load throws
- Dropped `wasmPath`/`workerPath` options — the browser runtime in `@ffmpeg/ffmpeg@0.10.1` ignores them and always derives both from `corePath` (`getCreateFFmpegCore.js`)

## 2026-09-28 — QA fixes: overlap, i18n, tsconfig

### UI
- Footer: `fixed` → normal flow block (`py-4 flex justify-center`), moved inside the page's flex column so it sits at the bottom without covering content (`src/components/Footer.tsx`, `src/App.tsx`)
- ThemeToggle/LanguageSwitcher wrapper: `fixed top-4 right-4` → `absolute` inside a `relative` page wrapper, no longer covers content on scroll; added `pt-16 sm:pt-0` to the header so the buttons don't overlap the `.PRO` logo on mobile (`src/App.tsx`, `src/components/video/VideoHeader.tsx`)
- DOWNLOAD AS ZIP / DOWNLOAD ALL buttons in "Converted GIFs" now wrap (`flex-wrap`, `flex-1 sm:flex-none`, truncated labels) instead of overflowing the card on 390px (`src/components/video/DownloadOptions.tsx`)
- Height input no longer receives the literal string `"Auto"` (invalid for `type="number"`) — empty value + `placeholder` instead (`src/components/ConversionSettings.tsx`)
- Fixed pre-existing typo `t("downloadAsZip")` → `t("downloadAsZIP")` in `GifPreview.tsx` (wrong casing meant the key never resolved)

### i18n
- Added missing keys `videoCutter`, `processingComplete`, `settingsHelpText`, `qualityTooltip`, `fpsTooltip` (en/ru/uk)
- Extracted and translated (en/ru/uk) all hardcoded strings in MOV→MP4, IMG→JPG, VID→JPG and NO HDR converters, and the 404 page — titles, buttons, drop zones, toasts, error messages
- `document.documentElement.lang` now syncs with the selected language (`src/contexts/LanguageContext.tsx`)

### Tooling
- `tsconfig.app.json`: `target`/`lib` ES2020 → ES2022 — fixes 7 TS2554 errors on `new Error(msg, { cause })` (two-arg `Error` ctor lives in ES2022 lib); target browsers already require SharedArrayBuffer + COOP/COEP, so ES2022 support is a given

## 2026-09-28 — react-router v7 migration + ESLint flat config

### Security
- react-router-dom 6.30.6 → react-router 7.18.4 (dropped the `-dom` package per official v7 guidance), closes remaining Dependabot alerts #1/#3 (deserializeErrors injection, open redirect) — 0 open alerts now
- Removed the now-unused `ajv >=6.14.0 <7.0.0` override (was pinned for `@eslint/eslintrc` under old ESLint 8; absent from the dependency tree since the flat-config migration)

### Tooling
- Added `eslint.config.js` (flat config) for ESLint 10, fixed unused-vars and missing `cause` lint errors (see `fix(lint)` commit)

## 2026-09-28 — Dependabot Security Fixes

### Security
- react-router-dom 6.30.4 → 6.30.6 (open redirect leading to XSS, GHSA-jjmj-jmhj-qwj2), pulls react-router 6.30.4 → 6.30.6 transitively
- browserslist 4.28.2 → 4.29.1, baseline-browser-mapping 2.10.29 → 2.11.26 (DoS on invalid input)
- postcss-selector-parser deduped to 6.1.4 across all consumers (DoS) via new override `postcss-selector-parser: ^6.1.3`
- react-router alerts #1/#3 (arbitrary constructor injection via `deserializeErrors()`, open redirect via backslash) remain open — the fix ships only in react-router 7.18.0, a major upgrade from the 6.x line react-router-dom currently uses; not applied here, needs a deliberate v7 migration decision

## 2026-05-04 — Design Facelift + Vite 8

### Palette & Visual
- Replaced acid yellow `HSL(54,100%,50%)` with warm amber `HSL(40,80%,52%)`
- Tinted all neutrals warm (backgrounds, borders, shadows)
- Accent: hot pink → coral `HSL(350,75%,58%)`
- Renamed CSS variables: `--neo-yellow` → `--neo-amber`, `--neo-pink` → `--neo-coral`, etc.
- All hardcoded `hsl()` in components replaced with CSS variable references

### UX Fixes
- Removed `user-select: none` (users can now copy text)
- Fixed ThemeToggle positioning (was left-4, now grouped with LanguageSwitcher in top-right)
- Footer: brutal-box style with floating position (was `rounded-full backdrop-blur`)
- Upload zone: fixed hover flicker (border-dashed no longer toggles to solid)
- RemoveHDRConverter: same drop zone fix
- `min-h-screen` → `min-h-[100dvh]` for iOS Safari

### Performance
- `transition-all` → specific properties in brutal-box, buttons, components
- Dot pattern moved from `body` to `body::before` (fixed, no scroll repaint)
- Tab content fade-in animation (150ms)

### i18n
- Upload zone translated: `uploadYourVideos`, `dropIt`, `dragDropMultiple`, `dragDropSingle`, `browseFiles` for ru/uk/en

### VideoToJpgConverter
- Removed purple gradient text heading → neobrutalism uppercase
- Removed purple gradient button → brutal button with shadow

### Vite Upgrade (5.4.21 → 8.0.10)
- 2x faster builds (Rolldown bundler): 1.8s → 700ms
- `vite-plugin-static-copy` 3.4.0 → 4.1.0
- `@vitejs/plugin-react-swc` 3.x → 4.3.0
- `manualChunks` converted from object to function (Rolldown requirement)

### Security
- Added `.github/dependabot.yml` (npm + github-actions, weekly)
- npm overrides: `glob >=10.5.0`, `ajv >=6.14.0 <7`
- Closed all 10 Dependabot alerts → 0 open

### Documentation
- Created `PRODUCT.md` (brand context for design tools)
- Updated `CLAUDE.md` with design system, new stack info
- Created `docs/CHANGELOG.md`, `docs/TROUBLESHOOTING.md`
