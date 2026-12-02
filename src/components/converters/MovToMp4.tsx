import React, { useState, useCallback, DragEvent } from 'react'
import { createFFmpegInstance } from '../../utils/ffmpegUtils'
import { fetchFile } from '@ffmpeg/ffmpeg'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import ProgressBar from '@/components/common/ProgressBar'
import { Upload, FileVideo } from 'lucide-react'
import { generateRandomFileName } from '@/utils/downloadUtils'
import { prepareHlgToneMap, HLG_MP4_ARGS } from '@/utils/hdrToneMap'
import { useLanguage } from '@/contexts/LanguageContext'

const CONVERSION_TIMEOUT_MS = 600000 // 10 minutes timeout for large HEVC files
// HLG с lut3d перекодируется ~4x медленнее обычного (≈2.3 с на секунду 1080p60 против ≈0.6)
const HDR_TIMEOUT_FACTOR = 4

const MovToMp4 = () => {
  const { t } = useLanguage()
  const [isLoading, setIsLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [loadingStep, setLoadingStep] = useState('')
  const [isDragOver, setIsDragOver] = useState(false)

  const handleFileConversion = useCallback(async (file: File) => {
    if (!file) return
    setIsLoading(true)
    setProgress(0)
    setError(null)
    
    // Create a timeout to prevent infinite hanging
    let timedOut = false
    let timeoutId: ReturnType<typeof setTimeout>
    const startTimeout = (ms: number) => {
      clearTimeout(timeoutId)
      timeoutId = setTimeout(() => {
        timedOut = true
        setError(t('movToMp4ErrorTimeout'))
        setIsLoading(false)
      }, ms)
    }
    startTimeout(CONVERSION_TIMEOUT_MS)

    try {
      setLoadingStep(t('movToMp4StepInit'))
      const ffmpeg = await createFFmpegInstance()
      setProgress(10)

      // FFmpeg v0.10.x doesn't have .on() method, set progress manually
      setProgress(25)

      setLoadingStep(t('movToMp4StepProcessingFile'))
      const ext = file.name.toLowerCase().endsWith('.mp4') ? 'mp4' : 'mov'
      const input = `input.${ext}`
      const output = 'output.mp4'
      
      setProgress(50)
      ffmpeg.FS('writeFile', input, await fetchFile(file))
      
      setLoadingStep(t('movToMp4StepConverting'))
      setProgress(75)
      
      const isAlreadyMp4 = file.name.toLowerCase().endsWith('.mp4')

      // HLG (iPhone HDR) → SDR через lut3d: определяем один раз на файл
      const isHlg = await prepareHlgToneMap(ffmpeg, input)
      if (isHlg) startTimeout(CONVERSION_TIMEOUT_MS * HDR_TIMEOUT_FACTOR)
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

          await reencode([])
          console.log('Re-encoding successful')
        }
      } else {
        // MP4 HEVC→H.264: always re-encode
        console.log('Re-encoding MP4 (likely HEVC) to H.264...')
        await reencode([])
        console.log('Re-encoding successful')
      }
      
      if (timedOut) return // ошибка таймаута уже показана — не скачиваем файл задним числом

      setLoadingStep(t('movToMp4StepPreparing'))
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
      setLoadingStep(t('movToMp4StepComplete'))

      clearTimeout(timeoutId) // Clear timeout on success
    } catch (err: any) {
      console.error('Conversion error:', err)
      clearTimeout(timeoutId) // Clear timeout on error

      // Provide more specific error messages
      if (err.message?.includes('hevc') || err.message?.includes('HEVC')) {
        setError(t('movToMp4ErrorHevc'))
      } else if (err.message?.includes('timeout')) {
        setError(t('movToMp4ErrorTimeoutRetry'))
      } else {
        setError(`${t('movToMp4ErrorPrefix')} ${err.message}`)
      }
    } finally {
      setIsLoading(false)
      setProgress(0)
      setLoadingStep('')
    }
  }, [t])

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
  }, [handleFileConversion, t])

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
                  onChange={e => handleFileConversion(e.target.files?.[0] as File)}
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
