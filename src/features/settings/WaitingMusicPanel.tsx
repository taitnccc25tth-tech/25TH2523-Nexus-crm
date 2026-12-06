import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import {
  CheckCircle2,
  FileAudio,
  LoaderCircle,
  Music,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react'
import { Alert, Badge } from '../../components/ui'
import {
  deleteWaitingMusicConfig,
  loadAdminWaitingMusicConfig,
  resolveWaitingMusicUrl,
  toggleWaitingMusicEnabled,
  uploadAndSaveWaitingMusic,
} from '../voice/waitingMusicApi'
import {
  WAITING_MUSIC_CONFIG,
  formatAudioDuration,
  formatFileSize,
  formatWaitingMusicError,
  validateWaitingMusicFileFull,
  type WaitingMusicMetadata,
} from '../voice/waitingMusicConfig'

interface StagedAudioSelection {
  file: File
  objectUrl: string
  normalizedMime: string
  durationSeconds: number
}

function formatUpdatedAt(date: Date | null): string {
  if (!date) return 'Chưa có'
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function formatMimeLabel(mime: string | null): string {
  if (!mime) return '—'
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3 (audio/mpeg)'
  if (mime.includes('wav')) return 'WAV (audio/wav)'
  if (mime.includes('ogg')) return 'OGG (audio/ogg)'
  return mime
}

/**
 * Admin Settings -> Call Settings -> Waiting Music Panel.
 * Uses an isolated Admin preview <audio> instance that never shares state
 * with the Customer voice-calling waiting music controller.
 */
export function WaitingMusicPanel() {
  const [config, setConfig] = useState<WaitingMusicMetadata | null>(null)
  const [savedAudioUrl, setSavedAudioUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [staged, setStaged] = useState<StagedAudioSelection | null>(null)
  const [validatingFile, setValidatingFile] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [mutating, setMutating] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  // Isolated Admin Preview Audio State
  const [previewPlaying, setPreviewPlaying] = useState(false)
  const [previewCurrentSec, setPreviewCurrentSec] = useState(0)
  const [previewDurationSec, setPreviewDurationSec] = useState(0)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)
  const uploadAbortRef = useRef<AbortController | null>(null)
  const stagedUrlRef = useRef<string | null>(null)
  const mountedRef = useRef(true)

  const stopPreview = useCallback(() => {
    const audio = previewAudioRef.current
    if (audio) {
      audio.pause()
      try {
        audio.currentTime = 0
      } catch {
        // ignore if audio metadata not loaded yet
      }
    }
    setPreviewPlaying(false)
    setPreviewCurrentSec(0)
  }, [])

  const clearStaged = useCallback(() => {
    if (stagedUrlRef.current) {
      URL.revokeObjectURL(stagedUrlRef.current)
      stagedUrlRef.current = null
    }
    setStaged(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }, [])

  const applyLoadedConfig = useCallback(async (next: WaitingMusicMetadata) => {
    if (!mountedRef.current) return
    setConfig(next)
    if (next.previewUrl) {
      setSavedAudioUrl(next.previewUrl)
    } else if (next.storagePath) {
      try {
        const url = await resolveWaitingMusicUrl(next.storagePath)
        if (mountedRef.current) setSavedAudioUrl(url)
      } catch {
        if (mountedRef.current) setSavedAudioUrl(null)
      }
    } else {
      setSavedAudioUrl(null)
    }
  }, [])

  const refreshConfig = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const next = await loadAdminWaitingMusicConfig()
      await applyLoadedConfig(next)
    } catch (cause) {
      if (mountedRef.current) {
        setLoadError(formatWaitingMusicError(cause))
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false)
      }
    }
  }, [applyLoadedConfig])

  useEffect(() => {
    mountedRef.current = true
    const audioElement = previewAudioRef.current
    let cancelled = false
    void (async () => {
      try {
        const next = await loadAdminWaitingMusicConfig()
        if (cancelled || !mountedRef.current) return
        await applyLoadedConfig(next)
      } catch (cause) {
        if (!cancelled && mountedRef.current) {
          setLoadError(formatWaitingMusicError(cause))
        }
      } finally {
        if (!cancelled && mountedRef.current) {
          setLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
      mountedRef.current = false
      uploadAbortRef.current?.abort()
      if (audioElement) {
        audioElement.pause()
        audioElement.src = ''
      }
      if (stagedUrlRef.current) {
        URL.revokeObjectURL(stagedUrlRef.current)
        stagedUrlRef.current = null
      }
    }
  }, [applyLoadedConfig])

  // Determine active preview source: newly staged file takes precedence over saved file
  const activePreviewUrl = staged?.objectUrl ?? savedAudioUrl
  const activePreviewName = staged?.file.name ?? config?.originalFileName ?? null
  const activePreviewDurationHint = staged?.durationSeconds ?? config?.durationSeconds ?? 0

  // Sync preview audio element source whenever the preview URL changes
  useEffect(() => {
    const audio = previewAudioRef.current
    if (!audio) return
    audio.pause()
    audio.src = activePreviewUrl ?? ''
    if (activePreviewUrl) {
      audio.load()
    }
  }, [activePreviewUrl])

  const processSelectedFile = useCallback(
    async (file: File | undefined) => {
      if (!file || uploading || mutating) return
      stopPreview()
      clearStaged()
      setError(null)
      setSuccess(null)
      setConfirmDelete(false)
      setValidatingFile(true)

      try {
        const result = await validateWaitingMusicFileFull(file)
        if (!mountedRef.current) return
        if (!result.valid || !result.normalizedMime || !result.durationSeconds) {
          setError(result.error ?? 'Tệp âm thanh không hợp lệ.')
          return
        }
        const objectUrl = URL.createObjectURL(file)
        stagedUrlRef.current = objectUrl
        setStaged({
          file,
          objectUrl,
          normalizedMime: result.normalizedMime,
          durationSeconds: result.durationSeconds,
        })
      } finally {
        if (mountedRef.current) {
          setValidatingFile(false)
        }
      }
    },
    [clearStaged, mutating, stopPreview, uploading],
  )

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    void processSelectedFile(file)
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    if (!uploading && !mutating) {
      setDragOver(true)
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragOver(false)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragOver(false)
    if (uploading || mutating) return
    const file = event.dataTransfer.files?.[0]
    void processSelectedFile(file)
  }

  async function handleUploadStaged() {
    if (!staged || uploading || mutating) return
    stopPreview()
    setError(null)
    setSuccess(null)
    setConfirmDelete(false)
    setUploading(true)
    setUploadProgress(0)

    const abortCtrl = new AbortController()
    uploadAbortRef.current = abortCtrl

    try {
      const updated = await uploadAndSaveWaitingMusic(staged.file, {
        normalizedMime: staged.normalizedMime,
        durationSeconds: staged.durationSeconds,
        onProgress: (pct) => {
          if (mountedRef.current) setUploadProgress(pct)
        },
        signal: abortCtrl.signal,
      })
      if (!mountedRef.current) return
      clearStaged()
      await applyLoadedConfig(updated)
      setSuccess(
        `Đã lưu tệp nhạc chờ “${updated.originalFileName ?? ''}” (phiên bản v${updated.version}).`,
      )
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatWaitingMusicError(cause))
      }
    } finally {
      uploadAbortRef.current = null
      if (mountedRef.current) {
        setUploading(false)
        setUploadProgress(0)
      }
    }
  }

  function handleCancelUpload() {
    uploadAbortRef.current?.abort()
  }

  async function handleToggleEnabled() {
    if (!config || !config.storagePath || uploading || mutating) return
    setError(null)
    setSuccess(null)
    setConfirmDelete(false)
    setMutating(true)
    try {
      const updated = await toggleWaitingMusicEnabled(!config.enabled)
      if (!mountedRef.current) return
      setConfig(updated)
      setSuccess(updated.enabled ? 'Đã bật nhạc chờ cuộc gọi.' : 'Đã tắt nhạc chờ cuộc gọi.')
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatWaitingMusicError(cause))
      }
    } finally {
      if (mountedRef.current) {
        setMutating(false)
      }
    }
  }

  async function handleConfirmDelete() {
    if (!config?.storagePath || uploading || mutating) return
    stopPreview()
    setError(null)
    setSuccess(null)
    setMutating(true)
    try {
      const updated = await deleteWaitingMusicConfig()
      if (!mountedRef.current) return
      setConfig(updated)
      setSavedAudioUrl(null)
      setConfirmDelete(false)
      setSuccess('Đã tắt và xóa tệp nhạc chờ hiện tại an toàn.')
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatWaitingMusicError(cause))
      }
    } finally {
      if (mountedRef.current) {
        setMutating(false)
      }
    }
  }

  async function handleTogglePreviewPlay() {
    const audio = previewAudioRef.current
    if (!audio || !activePreviewUrl) return
    setPreviewError(null)
    if (previewPlaying) {
      audio.pause()
      setPreviewPlaying(false)
      return
    }
    try {
      await audio.play()
      setPreviewPlaying(true)
    } catch {
      setPreviewPlaying(false)
      setPreviewError('Trình duyệt không thể phát thử tệp âm thanh này.')
    }
  }

  function handleSeekPreview(event: ChangeEvent<HTMLInputElement>) {
    const audio = previewAudioRef.current
    const targetSec = Number(event.target.value)
    if (!audio || !Number.isFinite(targetSec)) return
    audio.currentTime = targetSec
    setPreviewCurrentSec(targetSec)
  }

  const busy = uploading || mutating || validatingFile
  const hasSavedAudio = Boolean(config?.storagePath)

  return (
    <section
      className="card space-y-5 p-6"
      aria-labelledby="waiting-music-heading"
      data-testid="admin-waiting-music-panel"
    >
      {/* Header & Enable Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="min-w-0 flex-1">
          <div className="eyebrow">Cài đặt cuộc gọi · Call Settings</div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2
              id="waiting-music-heading"
              className="panel-title flex items-center gap-2 text-base"
            >
              <Music size={17} className="text-indigo-600" />
              <span>Nhạc chờ cuộc gọi</span>
            </h2>
            {!loading && config && (
              <Badge tone={config.enabled ? 'success' : 'neutral'} dot>
                {config.enabled ? 'Đang bật' : 'Đang tắt'}
              </Badge>
            )}
          </div>
          <p className="panel-subtitle mt-1">
            Cấu hình tệp âm thanh khách hàng sẽ nghe trong lúc chờ nhân viên tiếp nhận cuộc gọi
            thoại.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            className="secondary-button min-h-9 px-3 text-xs"
            onClick={() => void refreshConfig()}
            disabled={loading || busy}
            title="Tải lại cấu hình"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={Boolean(config?.enabled)}
            aria-label="Bật hoặc tắt nhạc chờ cuộc gọi"
            data-testid="waiting-music-toggle-btn"
            disabled={loading || busy || !hasSavedAudio}
            onClick={() => void handleToggleEnabled()}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-45 ${
              config?.enabled ? 'bg-indigo-600' : 'bg-slate-200'
            }`}
            title={
              !hasSavedAudio
                ? 'Tải lên tệp nhạc chờ trước khi bật'
                : config?.enabled
                  ? 'Tắt nhạc chờ'
                  : 'Bật nhạc chờ'
            }
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                config?.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Status Alerts */}
      {loadError && <Alert tone="error">{loadError}</Alert>}
      {error && (
        <Alert tone="error" className="text-sm">
          <span data-testid="waiting-music-error">{error}</span>
        </Alert>
      )}
      {success && (
        <Alert tone="success" className="text-sm">
          <span data-testid="waiting-music-success">{success}</span>
        </Alert>
      )}

      {loading ? (
        <div className="flex items-center gap-2.5 py-6 text-sm text-slate-500" role="status">
          <LoaderCircle size={17} className="animate-spin text-indigo-600" />
          <span>Đang tải cấu hình nhạc chờ…</span>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Active Saved Audio Info */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    hasSavedAudio
                      ? 'bg-indigo-100 text-indigo-600'
                      : 'bg-slate-200/70 text-slate-500'
                  }`}
                >
                  <FileAudio size={19} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="truncate text-sm font-semibold text-slate-900"
                      data-testid="waiting-music-current-filename"
                    >
                      {hasSavedAudio
                        ? config?.originalFileName
                        : 'Chưa cấu hình tệp nhạc chờ'}
                    </span>
                    {hasSavedAudio && config && (
                      <Badge tone="indigo" className="tabular-nums">
                        v{config.version}
                      </Badge>
                    )}
                  </div>
                  {hasSavedAudio && config ? (
                    <dl className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 tabular-nums">
                      <span>Định dạng: {formatMimeLabel(config.contentType)}</span>
                      <span>Dung lượng: {formatFileSize(config.sizeBytes)}</span>
                      <span>Thời lượng: {formatAudioDuration(config.durationSeconds)}</span>
                      <span>Cập nhật: {formatUpdatedAt(config.updatedAt)}</span>
                    </dl>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500">
                      Khi chưa có tệp nhạc chờ hoặc đang tắt, cuộc gọi của khách hàng vẫn hoạt động
                      bình thường.
                    </p>
                  )}
                </div>
              </div>

              {hasSavedAudio && !confirmDelete && (
                <button
                  type="button"
                  className="danger-button min-h-9 px-3 text-xs"
                  disabled={busy}
                  onClick={() => {
                    setError(null)
                    setSuccess(null)
                    setConfirmDelete(true)
                  }}
                  data-testid="waiting-music-delete-btn"
                >
                  <Trash2 size={14} />
                  <span>Xóa tệp nhạc chờ</span>
                </button>
              )}
            </div>

            {confirmDelete && (
              <div
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900"
                role="alert"
                data-testid="waiting-music-delete-confirm"
              >
                <p className="font-medium">
                  Xác nhận tắt nhạc chờ và xóa tệp “{config?.originalFileName}” khỏi máy chủ lưu
                  trữ? Các cuộc gọi đang diễn ra sẽ không bị gián đoạn.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="secondary-button min-h-8 px-3 text-xs"
                    disabled={mutating}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    className="danger-button min-h-8 px-3 text-xs"
                    disabled={mutating}
                    onClick={() => void handleConfirmDelete()}
                    data-testid="waiting-music-confirm-delete-btn"
                  >
                    {mutating ? (
                      <LoaderCircle size={13} className="animate-spin" />
                    ) : (
                      <Trash2 size={13} />
                    )}
                    <span>{mutating ? 'Đang xóa…' : 'Xác nhận xóa'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Isolated Admin Audio Preview Player */}
          {activePreviewUrl && (
            <div
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              data-testid="waiting-music-preview-player"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <Volume2 size={15} className="text-indigo-600" />
                  <span>
                    Nghe thử (Admin):{' '}
                    <strong className="text-slate-900">{activePreviewName}</strong>
                  </span>
                  {staged && <Badge tone="warning">Chưa lưu</Badge>}
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {formatAudioDuration(previewCurrentSec)} /{' '}
                  {formatAudioDuration(previewDurationSec || activePreviewDurationHint)}
                </span>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  className="secondary-button min-h-9 w-9 shrink-0 px-0"
                  onClick={() => void handleTogglePreviewPlay()}
                  aria-label={previewPlaying ? 'Tạm dừng nghe thử' : 'Phát nghe thử'}
                  data-testid="waiting-music-preview-play-btn"
                >
                  {previewPlaying ? <Pause size={15} /> : <Play size={15} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(previewDurationSec || activePreviewDurationHint, 1)}
                  step={0.1}
                  value={Math.min(
                    previewCurrentSec,
                    Math.max(previewDurationSec || activePreviewDurationHint, 1),
                  )}
                  onChange={handleSeekPreview}
                  aria-label="Tiến độ phát nghe thử nhạc chờ"
                  className="h-1.5 flex-1 cursor-pointer accent-indigo-600"
                />
              </div>

              {previewError && <p className="mt-2 text-xs text-rose-600">{previewError}</p>}
            </div>
          )}

          {/* Upload / Replace Dropzone */}
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
              dragOver
                ? 'border-indigo-500 bg-indigo-50/70'
                : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={WAITING_MUSIC_CONFIG.ACCEPT_ATTRIBUTE}
              className="sr-only"
              id="waiting-music-file-input"
              data-testid="waiting-music-file-input"
              disabled={busy}
              onChange={handleFileInputChange}
            />

            <div className="mx-auto flex max-w-md flex-col items-center">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                {validatingFile ? (
                  <LoaderCircle size={19} className="animate-spin" />
                ) : (
                  <Upload size={19} />
                )}
              </span>

              <p className="mt-3 text-sm font-medium text-slate-800">
                {validatingFile
                  ? 'Đang kiểm tra định dạng và thời lượng âm thanh…'
                  : hasSavedAudio
                    ? 'Kéo thả tệp mới để thay thế nhạc chờ hoặc chọn từ máy tính'
                    : 'Kéo thả tệp âm thanh vào đây hoặc chọn từ máy tính'}
              </p>

              <p className="mt-1 text-xs text-slate-500">
                Hỗ trợ MP3, WAV, OGG · Tối đa{' '}
                {formatFileSize(WAITING_MUSIC_CONFIG.MAX_SIZE_BYTES)} · Thời lượng tối đa{' '}
                {Math.floor(WAITING_MUSIC_CONFIG.MAX_DURATION_SECONDS / 60)} phút
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <label
                  htmlFor="waiting-music-file-input"
                  className={`secondary-button cursor-pointer ${
                    busy ? 'pointer-events-none opacity-55' : ''
                  }`}
                >
                  <Upload size={14} />
                  <span>{hasSavedAudio ? 'Chọn tệp thay thế' : 'Chọn tệp âm thanh'}</span>
                </label>
              </div>
            </div>
          </div>

          {/* Staged Selection Ready to Save */}
          {staged && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4"
              data-testid="waiting-music-staged-card"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <CheckCircle2 size={16} className="shrink-0 text-emerald-600" />
                  <span className="truncate">{staged.file.name}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">
                  {formatMimeLabel(staged.normalizedMime)} · {formatFileSize(staged.file.size)} ·{' '}
                  {formatAudioDuration(staged.durationSeconds)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!uploading ? (
                  <>
                    <button
                      type="button"
                      className="secondary-button min-h-9 px-3 text-xs"
                      onClick={() => {
                        stopPreview()
                        clearStaged()
                      }}
                    >
                      <X size={14} />
                      <span>Bỏ chọn</span>
                    </button>
                    <button
                      type="button"
                      className="primary-button min-h-9 px-4 text-xs"
                      onClick={() => void handleUploadStaged()}
                      data-testid="waiting-music-upload-submit-btn"
                    >
                      <Upload size={14} />
                      <span>{hasSavedAudio ? 'Thay thế & lưu nhạc chờ' : 'Tải lên & lưu nhạc chờ'}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="danger-button min-h-9 px-3 text-xs"
                    onClick={handleCancelUpload}
                  >
                    <X size={14} />
                    <span>Hủy tải lên</span>
                  </button>
                )}
              </div>

              {uploading && (
                <div className="w-full space-y-1.5 pt-1" role="status" aria-live="polite">
                  <div className="flex items-center justify-between text-xs font-medium text-indigo-800 tabular-nums">
                    <span>
                      {uploadProgress < 100
                        ? 'Đang tải tệp lên máy chủ lưu trữ…'
                        : 'Đang xác thực và lưu cấu hình trên máy chủ…'}
                    </span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-100">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Isolated Admin-only preview <audio> element */}
      <audio
        ref={previewAudioRef}
        preload="metadata"
        className="hidden"
        onLoadedMetadata={(event) => {
          const dur = event.currentTarget.duration
          if (Number.isFinite(dur) && dur > 0) {
            setPreviewDurationSec(dur)
          }
        }}
        onTimeUpdate={(event) => {
          setPreviewCurrentSec(event.currentTarget.currentTime)
        }}
        onEnded={() => {
          setPreviewPlaying(false)
          setPreviewCurrentSec(0)
        }}
        onError={() => {
          if (activePreviewUrl) {
            setPreviewPlaying(false)
            setPreviewError('Không thể tải tệp âm thanh nghe thử.')
          }
        }}
      />
    </section>
  )
}
