import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  Archive,
  BookOpen,
  FilePlus2,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Search,
  Tag,
  X,
} from 'lucide-react'
import { EmptyState } from '../../components/feedback/States'
import {
  Alert,
  Badge,
  PageHeader,
  TableSkeleton,
  kbStatusLabel,
  kbStatusTone,
} from '../../components/ui'
import { useAuth } from '../auth/AuthContext'
import { apiGet, apiPatch, apiPost } from '../../lib/api'
import { parseApiDate, type TimestampInput } from '../../lib/timestamps'
import type { UserRole } from '../../types/auth'

type ArticleStatus = 'draft' | 'published' | 'archived'
type ArticleInputStatus = Exclude<ArticleStatus, 'archived'>

interface KnowledgeArticle {
  id: string
  title: string
  content: string
  category: string
  keywords: string[]
  status: ArticleStatus
  createdAt: Date | null
  updatedAt: Date | null
}

interface ArticleForm {
  title: string
  content: string
  category: string
  keywords: string
  status: ArticleInputStatus
}

interface CallableError extends Error {
  code?: string
  details?: unknown
}

const emptyForm: ArticleForm = {
  title: '',
  content: '',
  category: 'general',
  keywords: '',
  status: 'draft',
}

function isRoleAllowed(role: UserRole | undefined, allowed: UserRole[]): boolean {
  return Boolean(role && allowed.includes(role))
}

function toDate(value: unknown): Date | null {
  return parseApiDate(value as TimestampInput)
}

function parseArticle(id: string, raw: Record<string, unknown>): KnowledgeArticle | null {
  const status = raw.status
  if (
    typeof raw.title !== 'string' ||
    typeof raw.content !== 'string' ||
    typeof raw.category !== 'string' ||
    !Array.isArray(raw.keywords) ||
    !raw.keywords.every((keyword: unknown) => typeof keyword === 'string') ||
    (status !== 'draft' && status !== 'published' && status !== 'archived')
  )
    return null
  return {
    id,
    title: raw.title,
    content: raw.content,
    category: raw.category,
    keywords: raw.keywords,
    status,
    createdAt: toDate(raw.createdAt),
    updatedAt: toDate(raw.updatedAt),
  }
}

function callableErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as CallableError).code ?? '')
      : ''
  const details =
    typeof error === 'object' && error !== null && 'details' in error
      ? String((error as CallableError).details ?? '')
      : ''
  const message = error instanceof Error ? error.message : ''
  const reason = `${message} ${details}`
  if (code.includes('permission-denied'))
    return 'Backend từ chối thao tác. Chỉ quản trị viên và quản lý được tạo, sửa hoặc lưu trữ bài viết.'
  if (code.includes('unauthenticated')) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
  if (code.includes('not-found'))
    return 'Bài viết không còn tồn tại. Tải lại danh sách trước khi tiếp tục.'
  if (code.includes('invalid-argument') || reason.includes('INVALID_ARTICLE_INPUT'))
    return 'Dữ liệu bài viết không hợp lệ. Kiểm tra độ dài tiêu đề, nội dung, danh mục và từ khóa.'
  if (code.includes('functions/unavailable') || code.includes('functions/internal'))
    return `Không thể gọi API quản lý bài viết${message ? `: ${message}` : '.'}`
  if (error instanceof Error && error.message) return error.message
  return 'Không thể hoàn tất thao tác với kho kiến thức.'
}

function formatDate(value: Date | null): string {
  if (!value) return 'Chưa có ngày'
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(value)
}

export function KnowledgeBasePage() {
  const { user, profile } = useAuth()
  const isStaff = isRoleAllowed(profile?.role, ['admin', 'manager', 'agent'])
  const canManage = isRoleAllowed(profile?.role, ['admin', 'manager'])
  const [articles, setArticles] = useState<KnowledgeArticle[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [invalidCount, setInvalidCount] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<ArticleForm>(emptyForm)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<ArticleStatus | 'all'>('all')

  const loadArticles = useCallback(async () => {
    setLoadError(null)
    setLoading(true)
    if (!user || !profile?.isActive) {
      setLoadError('Bạn cần đăng nhập bằng tài khoản đang hoạt động để đọc kho kiến thức.')
      setLoading(false)
      return
    }

    try {
      const data = await apiGet<{ articles: Array<Record<string, unknown>> }>(
        '/api/knowledge-articles',
      )
      const parsed = data.articles.map((article) =>
        parseArticle(String(article.id ?? ''), article),
      )
      const validArticles = parsed
        .filter((article): article is KnowledgeArticle => article !== null)
        .sort((left, right) => left.title.localeCompare(right.title))
      setArticles(validArticles)
      setInvalidCount(parsed.length - validArticles.length)
    } catch (cause) {
      const code =
        typeof cause === 'object' && cause !== null && 'code' in cause ? String(cause.code) : ''
      if (code.includes('permission-denied')) {
        setLoadError('Máy chủ từ chối đọc bài viết. Hãy kiểm tra quyền truy cập của tài khoản.')
      } else {
        setLoadError(
          cause instanceof Error
            ? `Không thể tải bài viết: ${cause.message}`
            : 'Không thể tải bài viết từ máy chủ.',
        )
      }
    } finally {
      setLoading(false)
    }
  }, [profile?.isActive, user])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadArticles()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadArticles])

  const closeEditor = useCallback(() => {
    if (submitting) return
    setEditorOpen(false)
    setEditingId(null)
    setSubmitError(null)
  }, [submitting])

  useEffect(() => {
    if (!editorOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') closeEditor()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editorOpen, closeEditor])

  const visibleArticles = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase()
    return articles.filter((article) => {
      const matchesStatus = statusFilter === 'all' || article.status === statusFilter
      const searchable =
        `${article.title} ${article.content} ${article.category} ${article.keywords.join(' ')}`.toLocaleLowerCase()
      return matchesStatus && (!normalized || searchable.includes(normalized))
    })
  }, [articles, search, statusFilter])

  function startCreate() {
    setEditingId(null)
    setForm(emptyForm)
    setSubmitError(null)
    setEditorOpen(true)
  }

  function startEdit(article: KnowledgeArticle) {
    setEditingId(article.id)
    setForm({
      title: article.title,
      content: article.content,
      category: article.category,
      keywords: article.keywords.join(', '),
      status: article.status === 'archived' ? 'draft' : article.status,
    })
    setSubmitError(null)
    setEditorOpen(true)
  }

  function validateForm(): string | null {
    const title = form.title.trim()
    const content = form.content.trim()
    const category = form.category.trim() || 'general'
    const keywords = form.keywords
      .split(',')
      .map((keyword) => keyword.trim())
      .filter(Boolean)
    if (title.length < 3 || title.length > 200) return 'Tiêu đề phải từ 3 đến 200 ký tự.'
    if (content.length < 10 || content.length > 20_000)
      return 'Nội dung phải từ 10 đến 20.000 ký tự.'
    if (category.length < 1 || category.length > 60) return 'Danh mục phải từ 1 đến 60 ký tự.'
    if (keywords.length > 20) return 'Mỗi bài viết có thể có tối đa 20 từ khóa.'
    if (keywords.some((keyword) => keyword.length > 60)) return 'Mỗi từ khóa tối đa 60 ký tự.'
    return null
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitError(null)
    const validationError = validateForm()
    if (validationError) {
      setSubmitError(validationError)
      return
    }
    if (!canManage) {
      setSubmitError('Tài khoản hiện tại chỉ được đọc bài viết, không được thay đổi nội dung.')
      return
    }
    if (!user || !profile?.isActive) {
      setSubmitError('Cần có phiên đăng nhập đang hoạt động để lưu bài viết.')
      return
    }

    const keywords = [
      ...new Set(
        form.keywords
          .split(',')
          .map((keyword) => keyword.trim())
          .filter(Boolean),
      ),
    ]
    const input = {
      title: form.title.trim(),
      content: form.content.trim(),
      category: form.category.trim() || 'general',
      keywords,
      status: form.status,
    }
    setSubmitting(true)
    try {
      if (editingId) {
        await apiPatch(`/api/knowledge-articles/${encodeURIComponent(editingId)}`, input)
      } else {
        await apiPost('/api/knowledge-articles', input)
      }
      setEditorOpen(false)
      setEditingId(null)
      setForm(emptyForm)
      await loadArticles()
    } catch (cause) {
      setSubmitError(callableErrorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  async function archiveArticle(article: KnowledgeArticle) {
    if (!canManage) {
      setSubmitError('Tài khoản hiện tại không được phép lưu trữ bài viết.')
      return
    }
    if (
      !window.confirm(
        `Lưu trữ bài viết “${article.title}”? Bài viết sẽ không còn được dùng làm nguồn trả lời.`,
      )
    )
      return
    setSubmitError(null)
    setSubmitting(true)
    try {
      await apiPost(`/api/knowledge-articles/${encodeURIComponent(article.id)}/archive`)
      await loadArticles()
    } catch (cause) {
      setSubmitError(callableErrorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Controlled Knowledge Source"
        title="Kho kiến thức"
        description="Nội dung quản lý tập trung trên PostgreSQL. Chỉ bài viết đã xuất bản được Trợ lý AI sử dụng làm căn cứ."
        meta={
          !loading && !loadError ? (
            <Badge tone="neutral" className="tabular-nums">
              {visibleArticles.length} bài viết
            </Badge>
          ) : undefined
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadArticles()}
              disabled={loading}
              className="secondary-button"
              aria-label="Tải lại bài viết"
              title="Tải lại"
            >
              {loading ? <LoaderCircle className="animate-spin" size={15} /> : <RefreshCw size={15} />}
              <span className="hidden sm:inline">Làm mới</span>
            </button>
            {canManage && (
              <button type="button" onClick={startCreate} className="primary-button">
                <FilePlus2 size={15} />
                <span>Bài viết mới</span>
              </button>
            )}
          </>
        }
      />

      {!profile?.isActive && (
        <Alert tone="error">
          Không có hồ sơ người dùng đang hoạt động. Quyền đọc kho kiến thức chưa được xác nhận.
        </Alert>
      )}
      {profile?.isActive && !canManage && (
        <Alert tone="info">
          {isStaff
            ? 'Quyền đọc nhân viên: hiển thị cả bản nháp và bài đã lưu trữ. Quyền chỉnh sửa chỉ dành cho quản trị viên và quản lý.'
            : 'Chế độ đọc: chỉ bài viết đã xuất bản được truy vấn và hiển thị.'}
        </Alert>
      )}
      {submitError && !editorOpen && <Alert tone="error">{submitError}</Alert>}

      <section className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            size={15}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="form-input pl-9"
            placeholder="Tìm tiêu đề, nội dung, danh mục hoặc từ khóa…"
            aria-label="Tìm bài viết"
          />
        </div>

        {isStaff && (
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lọc trạng thái bài viết">
            {(['all', 'published', 'draft', 'archived'] as const).map((statusOption) => {
              const active = statusFilter === statusOption
              return (
                <button
                  key={statusOption}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(statusOption)}
                  className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {statusOption === 'all' ? 'Tất cả' : kbStatusLabel(statusOption)}
                </button>
              )
            })}
          </div>
        )}
      </section>

      {loading ? (
        <TableSkeleton rows={4} columns={3} />
      ) : loadError ? (
        <Alert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{loadError}</span>
            <button type="button" onClick={() => void loadArticles()} className="secondary-button">
              Thử tải lại
            </button>
          </div>
        </Alert>
      ) : articles.length === 0 ? (
        <div className="card py-12">
          <EmptyState
            icon={<BookOpen size={21} />}
            title="Chưa có bài viết hiển thị"
            description={
              isStaff
                ? 'Tạo bài viết đầu tiên để cung cấp nguồn tri thức thật cho Trợ lý AI.'
                : 'Chưa có bài viết nào được xuất bản hoặc tài khoản chưa có quyền đọc.'
            }
            action={
              canManage ? (
                <button type="button" onClick={startCreate} className="primary-button">
                  <FilePlus2 size={15} /> Tạo bài viết
                </button>
              ) : undefined
            }
          />
        </div>
      ) : visibleArticles.length === 0 ? (
        <div className="card py-12">
          <EmptyState
            icon={<Search size={20} />}
            title="Không tìm thấy bài viết phù hợp"
            description="Thử thay đổi từ khóa tìm kiếm hoặc chọn bộ lọc trạng thái khác."
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {visibleArticles.map((article) => (
            <article
              className="card flex flex-col p-5 transition-all hover:border-slate-300 hover:shadow-sm"
              key={article.id}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <Badge tone={kbStatusTone(article.status)} dot>
                      {kbStatusLabel(article.status)}
                    </Badge>
                    <Badge tone="neutral">{article.category}</Badge>
                  </div>
                  <h2 className="break-words text-base font-semibold leading-6 text-slate-900">
                    {article.title}
                  </h2>
                </div>
                {canManage && (
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => startEdit(article)}
                      aria-label={`Sửa ${article.title}`}
                      title="Sửa"
                    >
                      <Pencil size={14} />
                    </button>
                    {article.status !== 'archived' && (
                      <button
                        type="button"
                        className="icon-button text-rose-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                        onClick={() => void archiveArticle(article)}
                        disabled={submitting}
                        aria-label={`Lưu trữ ${article.title}`}
                        title="Lưu trữ"
                      >
                        <Archive size={14} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <p className="mt-3 line-clamp-4 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">
                {article.content}
              </p>

              {article.keywords.length > 0 && (
                <ul className="mt-4 flex flex-wrap items-center gap-1.5">
                  <li className="text-slate-400" aria-hidden="true">
                    <Tag size={12} />
                  </li>
                  {article.keywords.map((keyword) => (
                    <li
                      key={keyword}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-600"
                    >
                      {keyword}
                    </li>
                  ))}
                </ul>
              )}

              <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5 mt-4 text-xs text-slate-500">
                <span className="tabular-nums">Cập nhật: {formatDate(article.updatedAt)}</span>
                <span className="font-mono text-[11px] text-slate-400" title={`Article ID: ${article.id}`}>
                  ID: {article.id.slice(0, 12)}
                </span>
              </footer>
            </article>
          ))}
        </div>
      )}

      {invalidCount > 0 && !loading && !loadError && (
        <Alert tone="warning">
          {invalidCount} tài liệu không đúng schema knowledge_articles và đã được ẩn.
        </Alert>
      )}

      {editorOpen && canManage && (
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-xs"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeEditor()
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="article-editor-title"
            className="my-auto w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
          >
            <header className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-6 py-4">
              <div>
                <div className="eyebrow mb-1">Chỉ quản trị viên / quản lý</div>
                <h2 id="article-editor-title" className="text-base font-semibold text-slate-900">
                  {editingId ? 'Chỉnh sửa bài viết' : 'Tạo bài viết mới'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                disabled={submitting}
                className="icon-button"
                aria-label="Đóng biểu mẫu"
              >
                <X size={16} />
              </button>
            </header>

            <form className="space-y-4 p-6" onSubmit={handleSave}>
              {submitError && <Alert tone="error">{submitError}</Alert>}

              <div>
                <label className="form-label" htmlFor="kb-title">
                  Tiêu đề <span className="text-rose-600">*</span>
                </label>
                <input
                  id="kb-title"
                  required
                  minLength={3}
                  maxLength={200}
                  value={form.title}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, title: event.target.value }))
                  }
                  className="form-input"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="form-label" htmlFor="kb-category">
                    Danh mục
                  </label>
                  <input
                    id="kb-category"
                    maxLength={60}
                    value={form.category}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, category: event.target.value }))
                    }
                    className="form-input"
                  />
                </div>
                <div>
                  <label className="form-label" htmlFor="kb-status">
                    Trạng thái
                  </label>
                  <select
                    id="kb-status"
                    value={form.status}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        status: event.target.value as ArticleInputStatus,
                      }))
                    }
                    className="form-select"
                  >
                    <option value="draft">Bản nháp</option>
                    <option value="published">Xuất bản</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="form-label" htmlFor="kb-keywords">
                  Từ khóa{' '}
                  <span className="font-normal text-slate-400">
                    (phân cách bằng dấu phẩy, tối đa 20)
                  </span>
                </label>
                <input
                  id="kb-keywords"
                  value={form.keywords}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      keywords: event.target.value.slice(0, 1_500),
                    }))
                  }
                  className="form-input"
                  placeholder="hoàn tiền, đổi trả, thanh toán"
                />
              </div>

              <div>
                <label className="form-label" htmlFor="kb-content">
                  Nội dung <span className="text-rose-600">*</span>
                </label>
                <textarea
                  id="kb-content"
                  required
                  minLength={10}
                  maxLength={20_000}
                  rows={8}
                  value={form.content}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      content: event.target.value.slice(0, 20_000),
                    }))
                  }
                  className="form-textarea"
                />
                <span className="mt-1 block text-right text-xs text-slate-400 tabular-nums">
                  {form.content.length.toLocaleString('vi-VN')} / 20.000
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                <span className="text-xs text-slate-500">
                  Bài xuất bản sẽ trở thành nguồn căn cứ cho câu trả lời AI.
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={closeEditor}
                    disabled={submitting}
                    className="secondary-button"
                  >
                    Hủy
                  </button>
                  <button type="submit" disabled={submitting} className="primary-button">
                    {submitting && <LoaderCircle className="animate-spin" size={15} />}
                    <span>{submitting ? 'Đang lưu…' : 'Lưu bài viết'}</span>
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  )
}
