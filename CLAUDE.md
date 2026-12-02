# Video-to Project

## Overview
**Video-to.pro** - Client-side video conversion app using FFmpeg WASM v0.10.x

**Stack**: React 18, TypeScript, Tailwind CSS 3.4, Radix UI, FFmpeg WASM v0.10.x, Vite 8
**Design**: Neobrutalism (Archivo Black + JetBrains Mono, warm amber palette, hard shadows)

## Documentation

| Task | Document |
|------|----------|
| Project context, constraints | CLAUDE.md (this file) |
| Brand, users, design principles | docs/PRODUCT.md |
| Changes history | docs/CHANGELOG.md |
| Known issues & fixes | docs/TROUBLESHOOTING.md |

## Commands
```bash
npm run dev     # Development server (localhost:8080)
npm run build   # Production build (~700ms with Rolldown)
npm run lint    # ESLint check
npm run preview # Preview production build
```

## Features
- Video to GIF (with segments support; iPhone HLG HDR tone-mapped to SDR)
- MOV to MP4 (4-level fallback for HEVC/H.265)
- Video to JPG frame extraction
- IMG to JPG (HEIC support via heic-to + heic2any)
- Video cutting/segmentation
- Sequential batch conversion
- ZIP download (500 files, 20GB limit)
- i18n: English, Russian, Ukrainian

## Critical Rules

### DO NOT UPDATE
- **FFmpeg**: Only v0.10.x! v0.11+ breaks WASM

### ESLint
- Actually installed: **v10** (flat config only). See `eslint.config.js`
- `@typescript-eslint/no-unused-vars` ignores `_`-prefixed names (codebase convention for intentionally unused catch/args)
- `react-hooks/set-state-in-effect` and `react-hooks/purity` (new in react-hooks v7 recommended-latest) downgraded to warn: real hits are FFmpeg-loading/tab-visibility effects and render-time `Date.now()`/`Math.random()`; fixing needs an effect-timing refactor, not a lint-config change

### DO NOT MODIFY (without understanding why)
- `vite.config.ts` - manualChunks must be function (Rolldown), external function critical
- `ffmpegUtils.ts` - browser detection required for Safari CDN fallback
- `MovToMp4.tsx` - 4-level system prevents hangs

### FFmpeg API (v0.10.x)
```javascript
import { createFFmpeg, fetchFile } from '@ffmpeg/ffmpeg'
const ffmpeg = createFFmpeg({ log: true })
await ffmpeg.load()
ffmpeg.FS('writeFile', 'input.mp4', await fetchFile(file))
await ffmpeg.run('-i', 'input.mp4', 'output.gif')  // spread args, NOT array
const data = ffmpeg.FS('readFile', 'output.gif')
```

**Known issue**: `npm run dev` crashes with `createFFmpeg` export error (Vite ESM vs CJS). Use `npm run build && npm run preview` for testing.

## Key Files
- `src/index.css` - CSS variables, neobrutalism tokens (`--neo-*`, `--brutal-*`)
- `src/utils/ffmpegUtils.ts` - FFmpeg init + CDN fallback for Safari
- `src/utils/videoToGif.ts` - Main conversion logic
- `src/utils/downloadUtils.ts` - ZIP with OOM protection
- `src/data/whatsNew.ts` - user-facing changelog shown by What's new button; add an entry + 3 translations per release
- `src/utils/hdrToneMap.ts` - HLG detection + `lut3d` filter chains for GIF/CUT
- `public/luts/hlg2sdr.cube` - 33³ LUT, HLG/BT.2020 → SDR/BT.709
- `src/components/converters/MovToMp4.tsx` - 4-level HEVC fallback
- `src/contexts/LanguageContext.tsx` - i18n translations (en/ru/uk)
- `netlify.toml` - COOP/COEP headers for SharedArrayBuffer
- `docs/PRODUCT.md` - Brand context for design tools (impeccable)

## Design System

### Color Palette (Warm Amber Neobrutalism)
```
Light mode:
  --primary: 40 80% 52%     (warm amber)
  --accent: 350 75% 58%     (coral)
  --background: 38 30% 96%  (warm cream)
  --foreground: 20 10% 8%   (off-black)
  --border: 20 10% 8%       (matches foreground)

Dark mode:
  --primary: 40 80% 52%     (same amber)
  --accent: 350 70% 60%     (lighter coral)
  --background: 25 8% 9%    (warm dark)
  --foreground: 38 25% 93%  (warm white)

Neo accent colors: --neo-amber, --neo-coral, --neo-sky, --neo-lime,
                   --neo-orange, --neo-lavender, --neo-teal
```

### Fonts
- Headlines: `Archivo Black` (Google Fonts)
- Body/mono: `JetBrains Mono` (Google Fonts)

### Neobrutalism Tokens
- `--brutal-border: 3px solid` / `--brutal-border-thin: 2px solid`
- `--brutal-shadow: 4px 4px 0` / `--brutal-shadow-sm: 2px 2px 0` / `--brutal-shadow-lg: 6px 6px 0`
- `--radius: 0px` (no rounded corners)
- Utility classes: `.brutal-box`, `.brutal-box-accent`, `.brutal-box-pink`, etc.

## Browser Compatibility
- **Chrome/Edge/Firefox**: Local WASM files (`/ffmpeg-core.js` from `public/`), local fails → CDN fallback (one retry)
- **Safari/WebKit**: Always CDN (unpkg.com) due to blob errors, never tries local
- **SharedArrayBuffer**: Requires COOP/COEP headers
- **iOS Safari**: `min-h-[100dvh]` for correct viewport height

## Architecture Notes

### MOV to MP4 Fallback Chain
1. Stream copy (fastest, no re-encoding)
2. Fast re-encode (veryfast preset)
3. Conservative re-encode (slow preset)
4. Maximum compatibility (baseline profile)

HLG (iPhone HDR) input skips step 1: re-encode (libx264 ultrafast) with `lut3d` tone mapping to SDR first; if that fails, plain re-encode without the LUT.

### HEIC Conversion Chain
1. heic-to (libheif 1.20.2) - best Windows support
2. heic2any (fallback) - Mac HEIC compatibility
3. Browser native (last resort) - Windows 11+

### HDR (HLG) tone mapping
- wasm core has no `zscale`, so HLG→SDR is done with `lut3d` + `public/luts/hlg2sdr.cube`; HLG detected by `arib-std-b67` in the `ffmpeg -i` log (`hdrToneMap.ts`). Non-HLG input and any detect/LUT error → old commands
- Used by Video→GIF, CUT and MOV→MP4 (GIF ~+33% time, 1080p60 CUT ~4x slower; MOV→MP4 always re-encodes HLG, no stream copy)
- Limits: HLG only (no HDR10/PQ), LUT fitted to one clip, HLG in mkv/webm loses its tag before GIF. Mediabunny doesn't tone-map — see docs/TROUBLESHOOTING.md

### ZIP System
- Limit: 500 files, 20GB max
- Sequential file processing (prevents OOM)
- Auto-fallback to individual downloads
- Safari: simplified file-saver logic

## Performance
- Build: ~700ms (Vite 8 + Rolldown)
- Stream copy: 10-50x faster for compatible files
- Sequential FFmpeg execution (one command at a time)
- MOV→MP4: no total-time limit; stall watchdog (5 min without ffmpeg output → error, file still delivered when done) + long-video warning (`MovToMp4.tsx`)
- Memory: OOM protection + forced cleanup
- Video limit: 1GB max file size
- Dot pattern on `body::before` (fixed, no scroll repaint)

## Security
- Dependabot: configured (.github/dependabot.yml)
- npm overrides: glob >=10.5.0, esbuild ^0.28.0, postcss-selector-parser ^6.1.3 (patched transitive deps)
- tailwindcss pinned to ^3.4.0 (project uses v3 syntax; ^4.x in package.json was a bug)
- 2026-09-28: closed all 6 open Dependabot alerts (react-router-dom → react-router 7.18.4 migration, browserslist, baseline-browser-mapping, postcss-selector-parser). 0 open alerts
