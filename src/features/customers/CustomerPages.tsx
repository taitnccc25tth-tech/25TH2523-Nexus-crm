import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  ChevronRight,
  Clock3,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  Tag,
  UsersRound,
} from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { EmptyState } from '../../components/feedback/States'
import {
  Alert,
  Badge,
  PageHeader,
  TableSkeleton,
  customerSegmentTone,
} from '../../components/ui'
import {
  CUSTOMER_SEGMENTS,
  createCustomer,
  displayDate,
  errorMessage,
  getCustomer,
  getCustomerActivity,
  listCustomerStaff,
  listCustomers,
  updateCustomer,
  type CustomerActivity,
  type CustomerInput,
  type CustomerRecord,
  type CustomerStaff,
  type CustomerSegment,
} from './customerData'
import './customers.css'

const PAGE_SIZE = 20

function isDuplicateError(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : ''
  return code.includes('already-exists')
}

function isPermissionError(error: unknown) {
  return (
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      String((error as { code: unknown }).code).includes('permission-denied')) ||
    (typeof error === 'string' && error.toLocaleLowerCase().includes('không có quyền'))
  )
}

export function CustomerListPage() {
  const { profile } = useAuth()
  const [customers, setCustomers] = useState<CustomerRecord[]>([])
  const [staff, setStaff] = useState<CustomerStaff[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [segment, setSegment] = useState('')
  const [tag, setTag] = useState('')
  const [assigned, setAssigned] = useState('')
  const [page, setPage] = useState(0)

  const load = useCallback(async () => {
    if (!profile) return
    setLoading(true)
    setError(null)
    try {
      const [records, staffRecords] = await Promise.all([
        listCustomers(profile.role === 'agent' ? profile.uid : null),
        listCustomerStaff(),
      ])
      setCustomers(records)
      setStaff(staffRecords)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [profile])

  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    setPage(0)
  }, [search, segment, tag, assigned])

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    const tagTerm = tag.trim().toLocaleLowerCase()
    return customers.filter((customer) => {
      const matchesSearch =
        !term ||
        [customer.fullName, customer.email, customer.phone, customer.company].some((value) =>
          value.toLocaleLowerCase().includes(term),
        )
      return (
        matchesSearch &&
        (!segment || customer.segment === segment) &&
        (!tagTerm ||
          customer.tags.some((value) => value.toLocaleLowerCase().includes(tagTerm))) &&
        (!assigned ||
          (assigned === '__unassigned'
            ? !customer.assignedAgentId
            : customer.assignedAgentId === assigned))
      )
    })
  }, [customers, search, segment, tag, assigned])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const pageItems = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const hasActiveFilters = Boolean(search || segment || tag || assigned)

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Customer Operations"
        title="Khách hàng"
        description="Hồ sơ, phân nhóm và lịch sử chăm sóc khách hàng trên PostgreSQL."
        meta={
          !loading && !error ? (
            <Badge tone="neutral" className="tabular-nums">
              {filtered.length} hồ sơ
            </Badge>
          ) : undefined
        }
        actions={
          <Link className="primary-button" to="/customers/new">
            <Plus size={16} />
            <span>Tạo khách hàng</span>
          </Link>
        }
      />

      <section
        className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-12"
        aria-label="Tìm kiếm và lọc khách hàng"
      >
        <div className="sm:col-span-2 lg:col-span-5">
          <label className="form-label" htmlFor="customer-search-input">
            Tìm kiếm
          </label>
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="customer-search-input"
              className="form-input pl-9"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Tên, email, số điện thoại, công ty..."
              aria-label="Tìm khách hàng"
            />
          </div>
        </div>

        <div className="lg:col-span-2">
          <label className="form-label" htmlFor="customer-segment-filter">
            Phân khúc
          </label>
          <select
            id="customer-segment-filter"
            className="form-select"
            value={segment}
            onChange={(event) => setSegment(event.target.value)}
          >
            <option value="">Tất cả</option>
            {CUSTOMER_SEGMENTS.map((value) => (
              <option key={value} value={value}>
                {segmentLabel(value)}
              </option>
            ))}
          </select>
        </div>

        <div className={profile?.role !== 'agent' ? 'lg:col-span-2' : 'lg:col-span-5'}>
          <label className="form-label" htmlFor="customer-tag-filter">
            Tag
          </label>
          <input
            id="customer-tag-filter"
            className="form-input"
            value={tag}
            onChange={(event) => setTag(event.target.value)}
            placeholder="Lọc theo tag..."
          />
        </div>

        {profile?.role !== 'agent' && (
          <div className="lg:col-span-3">
            <label className="form-label" htmlFor="customer-agent-filter">
              Nhân viên phụ trách
            </label>
            <select
              id="customer-agent-filter"
              className="form-select"
              value={assigned}
              onChange={(event) => setAssigned(event.target.value)}
            >
              <option value="">Tất cả nhân viên</option>
              {staff.map((person) => (
                <option key={person.uid} value={person.uid}>
                  {person.displayName}
                </option>
              ))}
              <option value="__unassigned">Chưa phân công</option>
            </select>
          </div>
        )}

        {hasActiveFilters && (
          <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 sm:col-span-2 lg:col-span-12">
            <span className="text-xs text-slate-500">
              Hiển thị <strong className="text-slate-800">{filtered.length}</strong> /{' '}
              {customers.length} khách hàng
            </span>
            <button
              className="ghost-button text-xs"
              type="button"
              onClick={() => {
                setSearch('')
                setSegment('')
                setTag('')
                setAssigned('')
              }}
            >
              Xóa bộ lọc
            </button>
          </div>
        )}
      </section>

      {error && (
        <Alert tone={isPermissionError(error) ? 'warning' : 'error'}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <strong className="font-semibold">
                {isPermissionError(error) ? 'Không có quyền truy cập' : 'Không tải được dữ liệu'}
              </strong>
              <p className="mt-0.5">{error}</p>
              {isPermissionError(error) && (
                <p className="mt-1 text-xs opacity-90">
                  Yêu cầu Rules cho phép nhân viên được ủy quyền đọc danh sách khách hàng và nhật ký
                  hoạt động.
                </p>
              )}
            </div>
            <button className="secondary-button" type="button" onClick={() => void load()}>
              Thử lại
            </button>
          </div>
        </Alert>
      )}

      <section aria-label="Danh sách khách hàng">
        {loading ? (
          <TableSkeleton rows={6} columns={6} />
        ) : error ? null : filtered.length === 0 ? (
          <div className="card py-12">
            <EmptyState
              icon={<UsersRound size={21} />}
              title={
                customers.length ? 'Không tìm thấy khách hàng phù hợp' : 'Chưa có khách hàng'
              }
              description={
                customers.length
                  ? 'Thử điều chỉnh từ khóa tìm kiếm hoặc xóa bộ lọc hiện tại.'
                  : 'Tạo hồ sơ đầu tiên để bắt đầu quản lý thông tin và lịch sử chăm sóc khách hàng.'
              }
              action={
                !customers.length ? (
                  <Link to="/customers/new" className="primary-button">
                    <Plus size={16} /> Tạo khách hàng
                  </Link>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="crm-table-wrap">
            <table className="crm-table min-w-[820px]">
              <thead>
                <tr>
                  <th>Khách hàng</th>
                  <th>Công ty</th>
                  <th>Phân khúc</th>
                  <th>Tags</th>
                  <th>Nhân viên phụ trách</th>
                  <th>Cập nhật</th>
                  <th className="w-10">
                    <span className="sr-only">Mở hồ sơ</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((customer) => {
                  const owner = staff.find((person) => person.uid === customer.assignedAgentId)
                  const visibleTags = customer.tags.slice(0, 3)
                  return (
                    <tr key={customer.id}>
                      <td>
                        <Link
                          className="group flex items-center gap-3"
                          to={`/customers/${customer.id}`}
                        >
                          <span className="customer-avatar">{initials(customer.fullName)}</span>
                          <span className="min-w-0">
                            <strong className="block truncate font-semibold text-slate-900 group-hover:text-indigo-600">
                              {customer.fullName}
                            </strong>
                            <small className="block truncate text-xs text-slate-500">
                              {customer.email}
                            </small>
                          </span>
                        </Link>
                      </td>
                      <td className="text-slate-700">{customer.company || '—'}</td>
                      <td>
                        <Badge tone={customerSegmentTone(customer.segment)}>
                          {segmentLabel(customer.segment)}
                        </Badge>
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          {visibleTags.length === 0 ? (
                            <span className="text-xs text-slate-400">—</span>
                          ) : (
                            <>
                              {visibleTags.map((value) => (
                                <span
                                  key={value}
                                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-600"
                                >
                                  {value}
                                </span>
                              ))}
                              {customer.tags.length > 3 && (
                                <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                  +{customer.tags.length - 3}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                      <td className="text-slate-700">
                        {owner?.displayName ??
                          (customer.assignedAgentId
                            ? 'Nhân viên không xác định'
                            : 'Chưa phân công')}
                      </td>
                      <td className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {displayDate(customer.updatedAt)}
                      </td>
                      <td>
                        <Link
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                          to={`/customers/${customer.id}`}
                          aria-label={`Mở ${customer.fullName}`}
                        >
                          <ChevronRight size={17} />
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500">
              <span className="tabular-nums">
                {filtered.length} khách hàng · trang {page + 1} / {pageCount}
              </span>
              <div className="flex items-center gap-2">
                <button
                  className="secondary-button min-h-8 px-3 text-xs"
                  type="button"
                  aria-label="Trang trước"
                  disabled={page === 0}
                  onClick={() => setPage((value) => value - 1)}
                >
                  <ArrowLeft size={14} /> Trước
                </button>
                <button
                  className="secondary-button min-h-8 px-3 text-xs"
                  type="button"
                  aria-label="Trang sau"
                  disabled={page + 1 >= pageCount}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Tiếp <ArrowRight size={14} />
                </button>
              </div>
            </footer>
          </div>
        )}
      </section>

      {customers.length >= 1000 && (
        <p className="text-xs text-slate-500">
          Đang hiển thị tối đa 1.000 hồ sơ theo giới hạn truy vấn hiện tại.
        </p>
      )}
    </section>
  )
}

export function CustomerCreatePage() {
  return <CustomerFormPage mode="create" />
}

export function CustomerEditPage() {
  const { id = '' } = useParams()
  return <CustomerFormPage mode="edit" customerId={id} />
}

export function CustomerDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [customer, setCustomer] = useState<CustomerRecord | null>(null)
  const [staff, setStaff] = useState<CustomerStaff[]>([])
  const [activity, setActivity] = useState<CustomerActivity[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      const [record, history, staffList] = await Promise.all([
        getCustomer(id),
        getCustomerActivity(id),
        listCustomerStaff(),
      ])
      setCustomer(record)
      setActivity(history)
      setStaff(staffList)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  if (loading) {
    return (
      <section className="space-y-5">
        <div className="skeleton h-6 w-48" />
        <TableSkeleton rows={4} columns={3} />
      </section>
    )
  }

  if (error) {
    return (
      <section className="space-y-4">
        <Alert tone={isPermissionError(error) ? 'warning' : 'error'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong className="font-semibold">
                {isPermissionError(error) ? 'Không có quyền truy cập' : 'Không tải được hồ sơ'}
              </strong>
              <p className="mt-0.5">{error}</p>
            </div>
            <button className="secondary-button" type="button" onClick={() => void load()}>
              Thử lại
            </button>
          </div>
        </Alert>
      </section>
    )
  }

  if (!customer) {
    return (
      <section className="card py-12">
        <EmptyState
          title="Không tìm thấy khách hàng"
          description="Hồ sơ có thể đã bị xóa hoặc đường dẫn không chính xác."
          action={
            <Link className="primary-button" to="/customers">
              Quay lại danh sách
            </Link>
          }
        />
      </section>
    )
  }

  const owner = staff.find((person) => person.uid === customer.assignedAgentId)

  return (
    <section className="space-y-6">
      <div className="page-heading">
        <div className="min-w-0 flex-1">
          <Link
            to="/customers"
            className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-indigo-600"
          >
            <ArrowLeft size={14} />
            <span>Danh sách khách hàng</span>
          </Link>
          <div className="flex flex-wrap items-center gap-4">
            <span className="customer-avatar large">{initials(customer.fullName)}</span>
            <div className="min-w-0">
              <div className="eyebrow">Hồ sơ khách hàng</div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="page-title">{customer.fullName}</h1>
                <Badge tone={customerSegmentTone(customer.segment)}>
                  {segmentLabel(customer.segment)}
                </Badge>
              </div>
              <p className="page-description mt-1">
                {customer.company || 'Cá nhân'} · {customer.email}
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link className="primary-button" to={`/customers/${id}/edit`}>
            <Pencil size={15} />
            <span>Chỉnh sửa hồ sơ</span>
          </Link>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <section className="card p-5 lg:col-span-5">
          <h2 className="panel-title">Thông tin khách hàng</h2>
          <p className="panel-subtitle">Chi tiết liên hệ và phân công phụ trách</p>

          <dl className="mt-4 divide-y divide-slate-100 text-sm">
            <div className="flex items-start justify-between gap-4 py-3">
              <dt className="flex items-center gap-2 text-slate-500">
                <Mail size={15} className="shrink-0 text-slate-400" /> Email
              </dt>
              <dd className="text-right font-medium text-slate-900 break-all">
                {customer.email || '—'}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4 py-3">
              <dt className="flex items-center gap-2 text-slate-500">
                <Phone size={15} className="shrink-0 text-slate-400" /> Điện thoại
              </dt>
              <dd className="text-right font-medium text-slate-900">{customer.phone || '—'}</dd>
            </div>
            <div className="flex items-start justify-between gap-4 py-3">
              <dt className="flex items-center gap-2 text-slate-500">
                <Building2 size={15} className="shrink-0 text-slate-400" /> Công ty
              </dt>
              <dd className="text-right font-medium text-slate-900">{customer.company || '—'}</dd>
            </div>
            <div className="flex items-start justify-between gap-4 py-3">
              <dt className="flex items-center gap-2 text-slate-500">
                <UsersRound size={15} className="shrink-0 text-slate-400" /> Phụ trách
              </dt>
              <dd className="text-right font-medium text-slate-900">
                {owner?.displayName ?? (customer.assignedAgentId || 'Chưa phân công')}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4 py-3">
              <dt className="flex items-center gap-2 text-slate-500">
                <Clock3 size={15} className="shrink-0 text-slate-400" /> Tạo lúc
              </dt>
              <dd className="text-right text-slate-700 tabular-nums">
                {displayDate(customer.createdAt)}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4 py-3">
              <dt className="flex items-center gap-2 text-slate-500">
                <Clock3 size={15} className="shrink-0 text-slate-400" /> Cập nhật
              </dt>
              <dd className="text-right text-slate-700 tabular-nums">
                {displayDate(customer.updatedAt)}
              </dd>
            </div>
          </dl>

          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">
              <Tag size={13} /> Tags
            </h3>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {customer.tags.length ? (
                customer.tags.map((value) => (
                  <span
                    key={value}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700"
                  >
                    {value}
                  </span>
                ))
              ) : (
                <span className="text-xs text-slate-400">Chưa có tag</span>
              )}
            </div>
          </div>
        </section>

        <section className="card p-5 lg:col-span-7">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="panel-title">Lịch sử hoạt động</h2>
              <p className="panel-subtitle">Nhật ký thay đổi được ghi nhận tự động bởi backend.</p>
            </div>
            <Badge tone="neutral" className="tabular-nums">
              {activity.length} sự kiện
            </Badge>
          </div>

          {activity.length ? (
            <ol className="customer-activity-list">
              {activity.map((event) => (
                <li key={event.id}>
                  <span className="customer-activity-marker">
                    <Clock3 size={14} />
                  </span>
                  <div className="min-w-0 flex-1 rounded-lg border border-slate-100 bg-slate-50/60 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm font-semibold text-slate-900">
                        {activityTitle(event)}
                      </strong>
                      <time className="text-xs text-slate-500 tabular-nums">
                        {displayDate(event.createdAt)}
                      </time>
                    </div>
                    {(event.summary || event.actorUid) && (
                      <p className="mt-1 text-xs text-slate-600">
                        {event.summary || `Người thực hiện: ${event.actorUid}`}
                      </p>
                    )}
                    {event.changes.length > 0 && (
                      <ul className="mt-2 space-y-1 border-t border-slate-200/70 pt-2 text-xs text-slate-700">
                        {event.changes.map((change, index) => (
                          <li key={`${event.id}-${index}`}>
                            <span className="font-semibold text-slate-800">
                              {fieldLabel(change.field)}:
                            </span>{' '}
                            <span className="text-slate-500">{formatChange(change.from)}</span> →{' '}
                            <span className="font-medium text-slate-900">
                              {formatChange(change.to)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <div className="mt-6 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-10 text-center text-sm text-slate-500">
              Chưa có hoạt động được ghi nhận.
            </div>
          )}
        </section>
      </div>

      {profile?.role === 'customer' && (
        <Alert tone="info">Bạn đang xem hồ sơ liên kết với tài khoản của mình.</Alert>
      )}
      <button
        className="customer-hidden-nav"
        onClick={() => navigate('/customers')}
        aria-label="Trở lại"
        type="button"
      >
        Trở lại
      </button>
    </section>
  )
}

function CustomerFormPage({
  mode,
  customerId,
}: {
  mode: 'create' | 'edit'
  customerId?: string
}) {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [staff, setStaff] = useState<CustomerStaff[]>([])
  const [form, setForm] = useState<CustomerInput>(() =>
    emptyCustomerInput(profile?.role === 'agent' ? profile.uid : null),
  )
  const [loading, setLoading] = useState(mode === 'edit')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitting = useRef(false)
  const [duplicatePrompt, setDuplicatePrompt] = useState(false)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const [staffList, customer] = await Promise.all([
          listCustomerStaff(),
          mode === 'edit' && customerId ? getCustomer(customerId) : Promise.resolve(null),
        ])
        if (!active) return
        setStaff(staffList)
        if (mode === 'edit') {
          if (!customer) throw new Error('Không tìm thấy hồ sơ khách hàng.')
          setForm(fromCustomer(customer))
        }
      } catch (cause) {
        if (active) setError(errorMessage(cause))
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [mode, customerId])

  function change<K extends keyof CustomerInput>(key: K, value: CustomerInput[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  async function submit(event: FormEvent<HTMLFormElement> | null, confirmDuplicate = false) {
    event?.preventDefault()
    if (submitting.current || saving) return
    submitting.current = true
    setSaving(true)
    setError(null)
    setDuplicatePrompt(false)
    try {
      if (mode === 'create') {
        const createdId = await createCustomer(form, confirmDuplicate)
        navigate(`/customers/${createdId}`, { replace: true })
      } else if (customerId) {
        await updateCustomer(customerId, form)
        navigate(`/customers/${customerId}`, { replace: true })
      }
    } catch (cause) {
      if (isDuplicateError(cause)) setDuplicatePrompt(true)
      else setError(errorMessage(cause))
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  const backHref = mode === 'edit' && customerId ? `/customers/${customerId}` : '/customers'

  if (loading) {
    return (
      <section className="mx-auto max-w-4xl space-y-5">
        <div className="skeleton h-6 w-52" />
        <TableSkeleton rows={4} columns={2} />
      </section>
    )
  }

  return (
    <section className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        eyebrow="Customer Operations"
        title={mode === 'create' ? 'Tạo khách hàng' : 'Chỉnh sửa khách hàng'}
        description={
          mode === 'create'
            ? 'Thông tin sẽ được lưu trên PostgreSQL qua backend bảo mật.'
            : 'Mọi thay đổi sẽ được ghi vào lịch sử hoạt động của hồ sơ.'
        }
        backTo={backHref}
        backLabel={mode === 'edit' ? 'Quay lại hồ sơ' : 'Danh sách khách hàng'}
      />

      {error && (
        <Alert tone={isPermissionError(error) ? 'warning' : 'error'}>
          <strong className="font-semibold">
            {isPermissionError(error) ? 'Không có quyền truy cập' : 'Không thể lưu hồ sơ'}
          </strong>
          <p className="mt-0.5">{error}</p>
        </Alert>
      )}

      <form className="card space-y-6 p-6" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="form-label" htmlFor="cust-fullname">
              Họ và tên <span className="text-rose-600">*</span>
            </label>
            <input
              id="cust-fullname"
              className="form-input"
              required
              maxLength={120}
              value={form.fullName}
              onChange={(event) => change('fullName', event.target.value)}
              autoComplete="name"
            />
          </div>

          <div>
            <label className="form-label" htmlFor="cust-email">
              Email <span className="text-rose-600">*</span>
            </label>
            <input
              id="cust-email"
              className="form-input"
              required
              type="email"
              maxLength={254}
              value={form.email}
              onChange={(event) => change('email', event.target.value)}
              autoComplete="email"
            />
          </div>

          <div>
            <label className="form-label" htmlFor="cust-phone">
              Số điện thoại
            </label>
            <input
              id="cust-phone"
              className="form-input"
              type="tel"
              maxLength={40}
              value={form.phone}
              onChange={(event) => change('phone', event.target.value)}
              autoComplete="tel"
            />
          </div>

          <div>
            <label className="form-label" htmlFor="cust-company">
              Công ty
            </label>
            <input
              id="cust-company"
              className="form-input"
              maxLength={160}
              value={form.company}
              onChange={(event) => change('company', event.target.value)}
              autoComplete="organization"
            />
          </div>

          <div>
            <label className="form-label" htmlFor="cust-segment">
              Phân khúc
            </label>
            <select
              id="cust-segment"
              className="form-select"
              value={form.segment}
              onChange={(event) => change('segment', event.target.value as CustomerSegment)}
            >
              {CUSTOMER_SEGMENTS.map((value) => (
                <option key={value} value={value}>
                  {segmentLabel(value)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="form-label" htmlFor="cust-assignee">
              Nhân viên phụ trách
            </label>
            <select
              id="cust-assignee"
              className="form-select"
              value={form.assignedAgentId ?? ''}
              onChange={(event) => change('assignedAgentId', event.target.value || null)}
            >
              <option value="">Chưa phân công</option>
              {staff.map((person) => (
                <option key={person.uid} value={person.uid}>
                  {person.displayName}
                  {person.teamId ? ` · ${person.teamId}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="form-label" htmlFor="cust-tags">
              Tags
            </label>
            <input
              id="cust-tags"
              className="form-input"
              maxLength={500}
              value={form.tags.join(', ')}
              onChange={(event) => change('tags', parseTags(event.target.value))}
              placeholder="khách hàng mới, ưu tiên"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Phân tách các tag bằng dấu phẩy (tối đa 20 tag).
            </p>
          </div>
        </div>

        {duplicatePrompt && (
          <Alert tone="warning">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <strong className="font-semibold">Phát hiện khách hàng trùng</strong>
                <p className="mt-0.5">
                  Email hoặc số điện thoại đã tồn tại trong hệ thống. Bạn có muốn tạo hồ sơ mới với
                  thông tin này không?
                </p>
              </div>
              <button
                className="primary-button"
                type="button"
                disabled={saving}
                onClick={() => void submit(null, true)}
              >
                Vẫn tạo khách hàng
              </button>
            </div>
          </Alert>
        )}

        <footer className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 pt-5">
          <Link className="secondary-button" to={backHref}>
            Hủy
          </Link>
          <button className="primary-button" type="submit" disabled={saving}>
            {saving
              ? 'Đang lưu…'
              : mode === 'create'
                ? 'Tạo khách hàng'
                : 'Lưu thay đổi'}
          </button>
        </footer>
      </form>
    </section>
  )
}

function emptyCustomerInput(assignedAgentId: string | null): CustomerInput {
  return {
    fullName: '',
    email: '',
    phone: '',
    company: '',
    tags: [],
    segment: 'standard',
    assignedAgentId,
  }
}

function fromCustomer(customer: CustomerRecord): CustomerInput {
  const segment = CUSTOMER_SEGMENTS.includes(customer.segment as CustomerSegment)
    ? (customer.segment as CustomerSegment)
    : 'standard'
  return {
    fullName: customer.fullName,
    email: customer.email,
    phone: customer.phone,
    company: customer.company,
    tags: customer.tags,
    segment,
    assignedAgentId: customer.assignedAgentId,
  }
}

function parseTags(value: string): string[] {
  return [...new Set(value.split(',').map((tag) => tag.trim()).filter(Boolean))].slice(0, 20)
}

function segmentLabel(segment: string): string {
  const labels: Record<string, string> = {
    trial: 'Dùng thử',
    standard: 'Tiêu chuẩn',
    vip: 'VIP',
    enterprise: 'Doanh nghiệp',
  }
  return labels[segment] ?? segment
}

function initials(value: string): string {
  return (
    value
      .trim()
      .split(/\s+/)
      .slice(-2)
      .map((part) => part.charAt(0))
      .join('')
      .toLocaleUpperCase() || 'KH'
  )
}

function activityTitle(event: CustomerActivity): string {
  return event.type === 'customer_created' ? 'Tạo hồ sơ khách hàng' : 'Cập nhật hồ sơ khách hàng'
}

function fieldLabel(field: string): string {
  const labels: Record<string, string> = {
    fullName: 'Họ tên',
    email: 'Email',
    phone: 'Điện thoại',
    company: 'Công ty',
    segment: 'Phân khúc',
    tags: 'Tags',
    assignedAgentId: 'Nhân viên phụ trách',
  }
  return labels[field] ?? field
}

function formatChange(value: unknown): string {
  if (value == null || value === '') return '—'
  if (Array.isArray(value)) return value.join(', ') || '—'
  return String(value)
}
