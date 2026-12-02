import type { FFmpeg } from '@ffmpeg/ffmpeg'
import { defaultFFmpegLogger } from './ffmpegUtils'

// В wasm-ядре нет zscale, зато есть lut3d: куб переводит HLG (bt2020) в SDR (bt709).
// Куб сгенерирован один раз (public/luts/hlg2sdr.cube, 33^3); входной yuv надо
// конвертировать в gbrp10le с in_color_matrix=bt2020 до lut3d.
// ceiling: только HLG, LUT подогнан под один ролик → отдельный куб для PQ / переподгонка на наборе сцен
const LUT_URL = '/luts/hlg2sdr.cube'
const LUT_NAME = 'hlg2sdr.cube'
// Настоящий куб — 970 330 байт; меньше — обрезанный ответ прокси
const LUT_MIN_BYTES = 900_000
const LUT_FETCH_TIMEOUT_MS = 30_000

const HLG_LUT_FILTER = `format=gbrp10le,lut3d=file=${LUT_NAME}:interp=tetrahedral`

// Фрагмент для GIF: ставится сразу после scale (в него добавляется in_color_matrix=bt2020)
export const HLG_GIF_SCALE_OPTS = ':in_color_matrix=bt2020'
export const HLG_GIF_LUT_FILTER = HLG_LUT_FILTER

// Аргументы для нарезки MP4: SDR bt709 с тегами
export const HLG_MP4_ARGS = [
  '-vf', `scale=in_color_matrix=bt2020,${HLG_LUT_FILTER},scale=out_color_matrix=bt709,format=yuv420p`,
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'
]

export interface InputProbe {
  isHlg: boolean
  // секунды из строки "Duration: HH:MM:SS.xx"; нет, если ffmpeg написал N/A
  durationSec?: number
}

const DURATION_RE = /^\s*Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/

// Один запуск `ffmpeg -i`: HLG-вход и длительность из одного лога.
// HLG: в логе строка "Video: ... (tv, bt2020nc/bt2020/arib-std-b67)".
// Решает первая строка Video: — ffmpeg берёт первый видеопоток, обложки и вторые потоки не в счёт
export const probeInput = async (ffmpeg: FFmpeg, inputName: string): Promise<InputProbe> => {
  const probe: InputProbe = { isHlg: false }
  let videoSeen = false
  ffmpeg.setLogger(({ message }) => {
    if (probe.durationSec === undefined) {
      const m = DURATION_RE.exec(message)
      if (m) probe.durationSec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
    }
    if (videoSeen || !message.includes('Video:')) return
    videoSeen = true
    probe.isHlg = message.includes('arib-std-b67')
  })
  try {
    // без выходного файла ffmpeg только печатает инфо о входе
    await ffmpeg.run('-i', inputName)
  } catch {
    // «ошибка» без выхода — нормально, лог уже собран
  } finally {
    // у ffmpeg 0.10 нет getLogger — возвращаем тот же логгер, что в ffmpegUtils
    ffmpeg.setLogger(defaultFFmpegLogger)
  }
  return probe
}

export const detectHlg = async (ffmpeg: FFmpeg, inputName: string): Promise<boolean> =>
  (await probeInput(ffmpeg, inputName)).isHlg

const lutLoaded = new WeakSet<FFmpeg>()

export const ensureHlgLut = async (ffmpeg: FFmpeg): Promise<string> => {
  if (lutLoaded.has(ffmpeg)) return LUT_NAME
  const res = await fetch(LUT_URL, { signal: AbortSignal.timeout(LUT_FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HLG LUT load failed: ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  // SPA-редирект отдаёт index.html с кодом 200, прокси — обрезанный файл: lut3d на таком падает
  if (bytes.length < LUT_MIN_BYTES || !new TextDecoder().decode(bytes.subarray(0, 4096)).includes('LUT_3D_SIZE 33')) {
    throw new Error(`HLG LUT is not a valid cube (${bytes.length} bytes)`)
  }
  ffmpeg.FS('writeFile', LUT_NAME, bytes)
  lutLoaded.add(ffmpeg)
  return LUT_NAME
}

// isHlg: вход HLG и куб загружен; при любой ошибке false (конвертация идёт по старому пути).
// durationSec — из того же запуска ffmpeg -i
export const prepareInput = async (ffmpeg: FFmpeg, inputName: string): Promise<InputProbe> => {
  let probe: InputProbe = { isHlg: false }
  try {
    probe = await probeInput(ffmpeg, inputName)
    if (probe.isHlg) await ensureHlgLut(ffmpeg)
    return probe
  } catch (error) {
    console.warn('HDR tone mapping unavailable, using the default path:', error)
    return { ...probe, isHlg: false }
  }
}

export const prepareHlgToneMap = async (ffmpeg: FFmpeg, inputName: string): Promise<boolean> =>
  (await prepareInput(ffmpeg, inputName)).isHlg
