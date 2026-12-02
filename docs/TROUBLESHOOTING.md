# Troubleshooting

## `npm run dev` crashes with `createFFmpeg` export error

**Symptom**: White screen, console shows `does not provide an export named 'createFFmpeg'`

**Cause**: FFmpeg v0.10.x is a CommonJS module. Vite dev mode uses native ESM and can't resolve named exports from CJS.

**Fix**: Use production preview instead:
```bash
npm run build && npm run preview
```
This is a known limitation of FFmpeg v0.10.x + Vite ESM. Production build (Rolldown) handles CJS→ESM correctly.

## Build fails with `manualChunks is not a function`

**Cause**: Vite 8 uses Rolldown which requires `manualChunks` as a function, not an object.

**Fix**: In `vite.config.ts`, ensure manualChunks is a function:
```ts
manualChunks(id) {
  if (id.includes('react-dom') || id.includes('react/')) return 'vendor';
  if (id.includes('@radix-ui/')) return 'ui';
  // ...
}
```

## FFmpeg hangs on MOV conversion

**Cause**: HEVC/H.265 codec requires re-encoding, not stream copy.

**Fix**: MovToMp4.tsx has a 4-level fallback system. Do not modify the fallback chain.

## Safari: FFmpeg fails to load

**Cause**: Safari/WebKit has blob URL restrictions for WASM.

**Fix**: `ffmpegUtils.ts` detects WebKit (`isSafariBrowser()` from `browserUtils.ts`) and always uses the CDN core (unpkg.com) for it, skipping the local path entirely. Do not remove browser detection.

## Chrome/Edge/Firefox also loading FFmpeg from unpkg instead of local files

**Cause**: `ffmpegUtils.ts` used to hardcode the CDN `corePath` for every browser ("Простая стратегия для dev режима"), even though `public/ffmpeg-core.{js,wasm,worker.js}` are copied into `dist/` by `vite-plugin-static-copy` and served locally in production.

**Fix**: Non-Safari browsers now get `corePath: '/ffmpeg-core.js'`. If `ffmpeg.load()` with the local path throws, `createFFmpegInstance` logs a warning and retries once with a fresh `createFFmpeg` instance pointed at the CDN core. Only pass `corePath` — `wasmPath`/`workerPath` are ignored by the browser runtime in `@ffmpeg/ffmpeg@0.10.1` (`getCreateFFmpegCore.js` always derives them from `corePath` via string replace).

## ZIP download shows "Array buffer allocation failed"

**Cause**: Too many files or total size exceeds browser memory.

**Fix**: `downloadUtils.ts` has limits (500 files, 20GB) and auto-fallback to individual downloads.

## ESLint crashes after `npm install`

**Cause**: `ajv` override too broad (v8 incompatible with ESLint 8).

**Fix**: Ensure `package.json` overrides constrain ajv to v6: `"ajv": ">=6.14.0 <7.0.0"`

## HEIC files don't convert on Windows

**Cause**: Not all HEIC encoders are supported by every library.

**Fix**: `ImgToJpgConverter.tsx` uses a 3-level cascade: heic-to → heic2any → browser native.

## HEVC videos: cutting produces 0 KB segments

**Symptom**: Process starts and immediately finishes with 0 KB segments, especially with iPhone videos.

**Cause**: iPhone MP4 files use HEVC (H.265). FFmpeg WASM re-encoding at 1080p/CRF18 exceeds WASM memory (~1GB limit) for large files (100MB+). Also, Chrome can't preview HEVC via `<video>` element.

**Fix** (2026-06-18): VideoCutter uses original resolution + ultrafast + CRF 23:
- `ultrafast` preset = minimal encoder buffers (key factor for WASM memory)
- CRF 23 = standard quality, nearly indistinguishable from original
- No downscaling - preserves original resolution
- Works directly with HEVC input (no need to convert first)

**Rejected approaches**:
- Stream copy (`-c copy`): fast but produces black first frames (HEVC reference frame issue)
- `preset faster` + CRF 18: exceeds WASM memory for files >100MB (too many reference frames + lookahead)
- 720p downscale: unnecessary - the memory issue was from preset/CRF, not resolution
- Duration fallback via FFmpeg `setProgress`: Chrome CAN read MP4 container metadata for HEVC, so this wasn't needed

## iPhone HDR video looks washed-out / over-bright after GIF, CUT or MOV→MP4

**Symptom**: Video shot on iPhone in HDR (HEVC 10-bit, HLG, BT.2020, Dolby Vision 8.4) comes out pale and blown-out after Video→GIF, CUT or MOV→MP4. SDR videos are fine, so it looks random.

**Cause**: ffmpeg writes HLG values into 8-bit (`-pix_fmt yuv420p` / GIF palette) without an HDR→SDR conversion. The wasm core (ffmpeg 4.3, ffmpeg.wasm 0.10) has no `zscale` (no libzimg), so the standard zscale+tonemap chain is not available. The old `eq=contrast=1.1:saturation=1.1` only made it worse.

**Fix** (2026-12-02): `src/utils/hdrToneMap.ts` detects HLG (`arib-std-b67` in the `Video:` line of the `ffmpeg -i` log) and applies the `lut3d` filter with `public/luts/hlg2sdr.cube` (33³, HLG/BT.2020 → SDR/BT.709). Chains: see `HLG_GIF_*` / `HLG_MP4_ARGS` in `hdrToneMap.ts`. Non-HLG input and any detect/LUT-load error use the old commands (`console.warn`).

**Diagnose**:
- `ffprobe -show_streams file.mov` → `color_transfer=arib-std-b67`, `pix_fmt=yuv420p10le`
- Browser console: the ffmpeg command for an HLG file must contain `lut3d`; no `lut3d` → detection or LUT load failed

**Limitations**:
- HLG only; HDR10/PQ (`smpte2084`) is not handled
- LUT is fitted to one clip (Apple `avconvert` SDR render as reference)
- HLG in mkv/webm etc. is re-encoded to libx264 before GIF, loses the tag and stays washed-out
- MOV→MP4 (2026-12-02): HLG input skips stream copy (it would keep HLG pixels) and is re-encoded with the LUT; a failed LUT encode falls back to the plain re-encode. Full 16.8 s 1080p60 clip: ~39 s in Node wasm, no OOM
- The cube is validated after fetch (`LUT_3D_SIZE 33`, ≥900 000 bytes); an HTML page served with 200 or a truncated file → `console.warn` and the old path. HLG is read from the first `Video:` line only
- MOV→MP4 has no total-time limit: a stall watchdog shows `movToMp4ErrorTimeout` after 5 min without any ffmpeg log/progress line, but ffmpeg keeps running, the input stays locked and the finished file is always downloaded (the error is cleared); if the watchdog fires before the first conversion `ffmpeg.run` (core load / file read / `ffmpeg -i` probe / cube download hang), the attempt is cancelled, its ffmpeg instance is unloaded and the input unlocked; the cube download itself is limited to 30 s (then the old path with `console.warn`). Expected time: ≈0.6 s per second of video (SDR), ≈2.5 s (HLG, lut3d); above ~3 min a long-video warning is shown (only for expected re-encodes; a non-HLG `.mov` first tries a fast stream copy)
- Slower: GIF ~+33%, CUT of 1080p60 ~4x. Safari and segments >~7 s at 1080p60 not tested

**Dead end**: Mediabunny/WebCodecs does no tone mapping — it keeps the HLG tags in 8-bit H.264, and tags are useless for GIF. Replacing ffmpeg does not solve this.

## Netlify deploy fails with exit code 2

**Symptom**: Build fails with "Build script returned non-zero exit code: 2"

**Cause**: `NODE_VERSION` in `netlify.toml` is too old. Vite 8 requires Node `^20.19 || >=22.12`, ESLint 10 requires `^20.19 || ^22.13`.

**Fix**: Set `NODE_VERSION = "22"` in `netlify.toml`.

## Upload zone flickers on hover

**Cause**: `transition-all` animating `border-style` (dashed→solid is a discrete property, can't interpolate).

**Fix**: Keep border-dashed always, only change background on hover. Use specific transition properties instead of `transition-all`.
