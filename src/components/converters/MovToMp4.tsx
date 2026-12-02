import React, { useState, useCallback, DragEvent } from 'react'
import { createFFmpegInstance, defaultFFmpegLogger } from '../../utils/ffmpegUtils'
import { fetchFile, type FFmpeg } from '@ffmpeg/ffmpeg'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import ProgressBar from '@/components/common/ProgressBar'
import { Upload, FileVideo, AlertTriangle } from 'lucide-react'
import { generateRandomFileName } from '@/utils/downloadUtils'
import { prepareInput, HLG_MP4_ARGS } from '@/utils/hdrToneMap'
import { useLanguage } from '@/contexts/LanguageContext'

// Ошибка показывается, если ffmpeg 5 минут не выдавал ни строки лога/прогресса;
// конвертацию это не прерывает: готовый файл отдаётся всегда
const STALL_TIMEOUT_MS = 5 * 60 * 1000
// Секунд конвертации на секунду видео (замер на 1080p60, на слабых устройствах дольше)
const SEC_PER_VIDEO_SEC = 0.6
const SEC_PER_VIDEO_SEC_HLG = 2.5 // lut3d тяжелее обычного перекодирования
const LONG_VIDEO_ESTIMATE_SEC = 180

const MovToMp4 = () => {
  const { t } = useLanguage()
  const [isLoading, setIsLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [loadingStep, setLoadingStep] = useState('')
  const [isDragOver, setIsDragOver] = useState(false)
  const [estimateMinutes, setEstimateMinutes] = useState<number | null>(null)

  const handleFileConversion = useCallback(async (file: File) => {
    // drop-зона не блокируется атрибутом disabled: вторая конвертация в разгар первой недопустима
    if (!file || isLoading) return
    setIsLoading(true)
    setProgress(0)
    setError(null)
    
    // Сторож зависания: сбрасывается на каждой активности ffmpeg и смене шага
    let stalled = false
    let runStarted = false // боевой ffmpeg.run ещё не вызывался — сброс isLoading безопасен
    let cancelled = false // попытка брошена сторожем до старта конвертации: её результат игнорируется
    let usedFfmpeg: FFmpeg | undefined
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const markActivity = () => {
      if (cancelled) return
      clearTimeout(stallTimer)
      if (stalled) {
        stalled = false
        setError(null)
      }
      stallTimer = setTimeout(() => {
        stalled = true
        setError(t('movToMp4ErrorTimeout'))
        if (!runStarted) {
          cancelled = true
          setIsLoading(false)
          try { usedFfmpeg?.exit() } catch (_) { /* не загружен или уже выгружен */ }
        } // иначе isLoading не трогаем: ffmpeg.run ещё идёт
      }, STALL_TIMEOUT_MS)
    }
    const setStep = (step: string) => {
      setLoadingStep(step)
      markActivity()
    }
    markActivity()

    try {
      setStep(t('movToMp4StepInit'))
      const ffmpeg = await createFFmpegInstance()
      usedFfmpeg = ffmpeg
      if (cancelled) return
      setProgress(10)

      // FFmpeg v0.10.x doesn't have .on() method, set progress manually
      setProgress(25)

      setStep(t('movToMp4StepProcessingFile'))
      const ext = file.name.toLowerCase().endsWith('.mp4') ? 'mp4' : 'mov'
      const input = `input.${ext}`
      const output = 'output.mp4'
      
      setProgress(50)
      const inputData = await fetchFile(file)
      if (cancelled) return
      ffmpeg.FS('writeFile', input, inputData)
      
      setStep(t('movToMp4StepConverting'))
      setProgress(75)
      
      const isAlreadyMp4 = file.name.toLowerCase().endsWith('.mp4')

      // HLG (iPhone HDR) → SDR через lut3d: определяем один раз на файл
      const { isHlg, durationSec } = await prepareInput(ffmpeg, input)
      if (cancelled) return
      // prepareInput в finally ставит defaultFFmpegLogger — свой логгер только после него
      ffmpeg.setLogger((msg) => {
        markActivity()
        defaultFFmpegLogger(msg)
      })
      const warnIfLong = (secPerVideoSec: number) => {
        if (durationSec !== undefined && durationSec * secPerVideoSec > LONG_VIDEO_ESTIMATE_SEC) {
          setEstimateMinutes(Math.ceil(durationSec * secPerVideoSec / 60))
        }
      }
      // у не-HLG .mov первым идёт stream copy (секунды) — предупреждаем, только если дойдёт до перекодирования
      if (isHlg) warnIfLong(SEC_PER_VIDEO_SEC_HLG)
      else if (isAlreadyMp4) warnIfLong(SEC_PER_VIDEO_SEC)
      runStarted = true // дальше сразу боевой ffmpeg.run
      const reencode = (hdrArgs: string[]) => ffmpeg.run(
        '-i', input,
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-crf', '23',
        '-c:a', 'aac',
        '-movflags', '+faststart',
        '-avoid_negative_ts', 'make_zero',
        '-fflags', '+genpts',
        '-max_muxing_queue_size', '1024',
        ...hdrArgs,
        output
      )

      if (isHlg) {
        // HLG: stream copy оставил бы HLG-пиксели, сразу перекодируем с таблицей
        try {
          console.log('HLG input: re-encoding to SDR with lut3d...')
          await reencode(HLG_MP4_ARGS)
          console.log('Re-encoding with tone mapping successful')
        } catch (toneMapError) {
          console.warn('Tone-mapped re-encoding failed, re-encoding without tone mapping...', toneMapError)
          try { ffmpeg.FS('unlink', output) } catch (_) { /* file may not exist */ }
          await reencode([])
          console.log('Re-encoding successful')
        }
      } else if (!isAlreadyMp4) {
        // MOV→MP4: try stream copy first, fallback to re-encoding
        try {
          console.log('Attempting stream copy for MOV file...')
          await ffmpeg.run(
            '-i', input,
            '-c:v', 'copy',
            '-c:a', 'copy',
            '-movflags', '+faststart',
            '-avoid_negative_ts', 'make_zero',
            output
          )
          console.log('Stream copy successful')
        } catch (streamCopyError) {
          console.log('Stream copy failed, trying re-encoding...', streamCopyError)
          try { ffmpeg.FS('unlink', output) } catch (_) { /* file may not exist */ }

          warnIfLong(SEC_PER_VIDEO_SEC)
          await reencode([])
          console.log('Re-encoding successful')
        }
      } else {
        // MP4 HEVC→H.264: always re-encode
        console.log('Re-encoding MP4 (likely HEVC) to H.264...')
        await reencode([])
        console.log('Re-encoding successful')
      }
      
      setError(null) // конвертация закончилась — снимаем ошибку сторожа, если она была
      setStep(t('movToMp4StepPreparing'))
      setProgress(90)
      const data = ffmpeg.FS('readFile', output)
      ffmpeg.FS('unlink', input)
      ffmpeg.FS('unlink', output)
      const blob = new Blob([data], { type: 'video/mp4' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = generateRandomFileName('mp4')
      a.click()
      URL.revokeObjectURL(url)
      setStep(t('movToMp4StepComplete'))
    } catch (err: any) {
      if (cancelled) return
      console.error('Conversion error:', err)

      // Provide more specific error messages
      if (err.message?.includes('hevc') || err.message?.includes('HEVC')) {
        setError(t('movToMp4ErrorHevc'))
      } else if (err.message?.includes('timeout')) {
        setError(t('movToMp4ErrorTimeoutRetry'))
      } else {
        setError(`${t('movToMp4ErrorPrefix')} ${err.message}`)
      }
    } finally {
      clearTimeout(stallTimer)
      // результат к этому моменту прочитан; экземпляр у MovToMp4 свой (createFFmpegInstance не кеширует)
      try { usedFfmpeg?.exit() } catch (_) { /* не загружен или уже выгружен */ }
      // при cancelled состояние уже принадлежит новой попытке
      if (!cancelled) {
        setEstimateMinutes(null)
        setIsLoading(false)
        setProgress(0)
        setLoadingStep('')
      }
    }
  }, [t, isLoading])

  const handleDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(true)
  }, [])

  const handleDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)
  }, [])

  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)
    if (isLoading) return // идёт конвертация: не затираем показанную ошибку
    
    const files = Array.from(e.dataTransfer.files)
    const videoFile = files.find(file => {
      const name = file.name.toLowerCase()
      return name.endsWith('.mov') || name.endsWith('.mp4')
    })

    if (videoFile) {
      handleFileConversion(videoFile)
    } else {
      setError(t('movToMp4ErrorInvalidDrop'))
    }
  }, [handleFileConversion, isLoading, t])

  return (
    <div className="space-y-6 p-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileVideo className="h-5 w-5" />
            {t('movToMp4Title')}
          </CardTitle>
          <CardDescription>
            {t('movToMp4Description')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          
          <div className="space-y-4">
            <div 
              className={`flex items-center justify-center rounded-lg p-8 transition-colors bg-secondary/30 ${
                isDragOver 
                  ? 'border-2 border-dashed border-primary bg-primary/10' 
                  : 'hover:bg-secondary/50'
              }`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <label className="cursor-pointer text-center w-full">
                <input
                  type="file"
                  accept=".mov,.mp4"
                  onChange={e => {
                    const file = e.target.files?.[0]
                    e.target.value = '' // позволяет выбрать тот же файл ещё раз
                    if (file) handleFileConversion(file)
                  }}
                  disabled={isLoading}
                  className="hidden"
                />
                <div className="space-y-2">
                  <Upload className={`h-8 w-8 mx-auto ${
                    isDragOver ? 'text-primary' : 'text-muted-foreground'
                  }`} />
                  <p className={`text-sm ${
                    isDragOver ? 'text-primary' : 'text-muted-foreground'
                  }`}>
                    {isLoading
                      ? t('processing')
                      : isDragOver
                        ? t('movToMp4DropActive')
                        : t('movToMp4DropDefault')
                    }
                  </p>
                </div>
              </label>
            </div>

            {isLoading && estimateMinutes !== null && (
              <Alert className="border-orange-200 bg-orange-50">
                <AlertTriangle className="h-4 w-4 text-orange-600" />
                <AlertDescription className="text-orange-800">
                  {t('movToMp4LongVideoWarning', estimateMinutes)}
                </AlertDescription>
              </Alert>
            )}

            {isLoading && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span>{loadingStep}</span>
                  <span>{progress}%</span>
                </div>
                <ProgressBar value={progress} />
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export default MovToMp4
