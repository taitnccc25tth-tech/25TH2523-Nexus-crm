import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calculateCompoundedChurnMetric,
  calculateCompoundedChurnRate,
  calculateMonthlyChurnRate,
  calculateQuarterlyCohortChurn,
  isCustomerActiveAt,
  type CustomerChurnRecord,
  type CustomerLifecycleRecord,
} from '../src/customers/churnCalculation.js'
import {
  buildLifecycleIntervals,
  inferCustomerStatus,
  isExpiredTrial,
  type CustomerEventRecord,
} from '../src/customers/customerDomain.js'
import {
  customerInputSchema,
  isValidStatusTransition,
  updateCustomerInputSchema,
} from '../src/customers/customerValidation.js'

test('TC-01: Churn cơ bản — 100 đầu kỳ, 5 churn -> 5.00%', () => {
  const janStart = new Date('2026-01-01T00:00:00.000Z')
  const janEnd = new Date('2026-01-31T23:59:59.999Z')

  const customers: CustomerChurnRecord[] = []
  for (let i = 1; i <= 100; i++) {
    const isChurned = i <= 5
    customers.push({
      id: `cust-${i}`,
      segment: 'standard',
      customerStatus: isChurned ? 'churned' : 'active',
      createdAt: new Date('2025-10-01T00:00:00.000Z'),
      activatedAt: new Date('2025-10-01T00:00:00.000Z'),
      churnedAt: isChurned ? new Date('2026-01-15T12:00:00.000Z') : null,
    })
  }

  const metric = calculateMonthlyChurnRate(customers, janStart, janEnd, '2026-01')

  assert.equal(metric.startActiveCount, 100)
  assert.equal(metric.churnedCount, 5)
  assert.equal(metric.newCustomersCount, 0)
  assert.equal(metric.churnRatePercent, 5.0)
  assert.equal(metric.hasSufficientData, true)
  assert.equal(metric.endActiveCount, 95)
})

test('TC-02: Chống pha loãng mẫu số — 100 đầu kỳ, 50 mới, 5 cũ churn -> 5.00% (5/100)', () => {
  const janStart = new Date('2026-01-01T00:00:00.000Z')
  const janEnd = new Date('2026-01-31T23:59:59.999Z')

  const customers: CustomerChurnRecord[] = []
  for (let i = 1; i <= 100; i++) {
    const isChurned = i <= 5
    customers.push({
      id: `old-${i}`,
      segment: 'standard',
      customerStatus: isChurned ? 'churned' : 'active',
      createdAt: new Date('2025-11-01T00:00:00.000Z'),
      activatedAt: new Date('2025-11-01T00:00:00.000Z'),
      churnedAt: isChurned ? new Date('2026-01-20T10:00:00.000Z') : null,
    })
  }
  for (let i = 1; i <= 50; i++) {
    customers.push({
      id: `new-${i}`,
      segment: 'standard',
      customerStatus: 'active',
      createdAt: new Date('2026-01-10T00:00:00.000Z'),
      activatedAt: new Date('2026-01-10T00:00:00.000Z'),
      churnedAt: null,
    })
  }

  const metric = calculateMonthlyChurnRate(customers, janStart, janEnd)

  assert.equal(metric.startActiveCount, 100)
  assert.equal(metric.newCustomersCount, 50)
  assert.equal(metric.churnedCount, 5)
  // Churn rate vẫn là 5/100 = 5.0%, không bị pha loãng thành 5/150 = 3.33%
  assert.equal(metric.churnRatePercent, 5.0)
  assert.equal(metric.endActiveCount, 145)
})

test('TC-03: Không có churn — 100 đầu kỳ, 0 churn -> 0.00%', () => {
  const febStart = new Date('2026-02-01T00:00:00.000Z')
  const febEnd = new Date('2026-02-28T23:59:59.999Z')

  const customers: CustomerChurnRecord[] = []
  for (let i = 1; i <= 100; i++) {
    customers.push({
      id: `cust-${i}`,
      segment: 'vip',
      customerStatus: 'active',
      createdAt: new Date('2025-12-01T00:00:00.000Z'),
      activatedAt: new Date('2025-12-01T00:00:00.000Z'),
      churnedAt: null,
    })
  }

  const metric = calculateMonthlyChurnRate(customers, febStart, febEnd)
  assert.equal(metric.startActiveCount, 100)
  assert.equal(metric.churnedCount, 0)
  assert.equal(metric.churnRatePercent, 0.0)
})

test('TC-04: Mẫu số bằng 0 — 0 đầu kỳ -> 0.00%, hasSufficientData: false, không NaN/Infinity', () => {
  const marStart = new Date('2026-03-01T00:00:00.000Z')
  const marEnd = new Date('2026-03-31T23:59:59.999Z')

  const customers: CustomerChurnRecord[] = []
  const metric = calculateMonthlyChurnRate(customers, marStart, marEnd)

  assert.equal(metric.startActiveCount, 0)
  assert.equal(metric.churnedCount, 0)
  assert.equal(metric.churnRatePercent, 0.0)
  assert.equal(metric.hasSufficientData, false)
  assert.equal(Number.isNaN(metric.churnRatePercent), false)
  assert.equal(Number.isFinite(metric.churnRatePercent), true)
})

test('TC-05: Reactivation không âm tử số — 4 churn, 2 quay lại từ kỳ trước -> Churn 4.00%, Reactivated = 2', () => {
  const marStart = new Date('2026-03-01T00:00:00.000Z')
  const marEnd = new Date('2026-03-31T23:59:59.999Z')

  const lifecycles: CustomerLifecycleRecord[] = []

  // 100 khách active đầu kỳ, trong đó 4 khách churn trong tháng 3
  for (let i = 1; i <= 100; i++) {
    const isChurn = i <= 4
    lifecycles.push({
      customerId: `c-${i}`,
      intervals: [
        {
          startAt: new Date('2025-10-01T00:00:00.000Z'),
          endAt: isChurn ? new Date('2026-03-15T00:00:00.000Z') : null,
        },
      ],
    })
  }

  // 2 khách từng churn từ kỳ trước (ví dụ churn tháng 1), giờ quay lại (reactivate) trong tháng 3
  for (let i = 1; i <= 2; i++) {
    lifecycles.push({
      customerId: `reactivated-${i}`,
      intervals: [
        {
          startAt: new Date('2025-05-01T00:00:00.000Z'),
          endAt: new Date('2026-01-15T00:00:00.000Z'),
        },
        {
          startAt: new Date('2026-03-10T00:00:00.000Z'),
          endAt: null,
        },
      ],
    })
  }

  const metric = calculateMonthlyChurnRate(lifecycles, marStart, marEnd)

  assert.equal(metric.startActiveCount, 100)
  assert.equal(metric.churnedCount, 4)
  // Reactivated là chỉ số riêng, không trừ âm vào churnedCount!
  assert.equal(metric.reactivatedCount, 2)
  assert.equal(metric.churnRatePercent, 4.0)
})

test('TC-06: Dữ liệu mâu thuẫn — churned thiếu churnedAt bị loại khỏi phép tính và tăng malformedRecordCount', () => {
  const janStart = new Date('2026-01-01T00:00:00.000Z')
  const janEnd = new Date('2026-01-31T23:59:59.999Z')

  const customers: CustomerChurnRecord[] = [
    {
      id: 'valid-active',
      segment: 'standard',
      customerStatus: 'active',
      createdAt: new Date('2025-12-01T00:00:00.000Z'),
      activatedAt: new Date('2025-12-01T00:00:00.000Z'),
      churnedAt: null,
    },
    {
      id: 'malformed-churned-no-date',
      segment: 'standard',
      customerStatus: 'churned',
      createdAt: new Date('2025-12-01T00:00:00.000Z'),
      activatedAt: new Date('2025-12-01T00:00:00.000Z'),
      churnedAt: null, // Lỗi cấu trúc: churned nhưng không có churnedAt
    },
  ]

  const metric = calculateMonthlyChurnRate(customers, janStart, janEnd)
  assert.equal(metric.startActiveCount, 1)
  assert.equal(metric.malformedRecordCount, 1)
  assert.equal(metric.churnRatePercent, 0.0)
})

test('TC-07: Mới + churn cùng kỳ — 100 đầu kỳ, 20 mới, 3/20 churn trong kỳ -> 5/100 = 5.00%, 3 khách mới vắng mặt ở cả tử & mẫu', () => {
  const janStart = new Date('2026-01-01T00:00:00.000Z')
  const janEnd = new Date('2026-01-31T23:59:59.999Z')

  const lifecycles: CustomerLifecycleRecord[] = []

  // 100 khách đầu kỳ, 5 khách churn trong kỳ
  for (let i = 1; i <= 100; i++) {
    lifecycles.push({
      customerId: `old-${i}`,
      intervals: [
        {
          startAt: new Date('2025-10-01T00:00:00.000Z'),
          endAt: i <= 5 ? new Date('2026-01-20T00:00:00.000Z') : null,
        },
      ],
    })
  }

  // 20 khách mới gia nhập ngày 05/01/2026, trong đó 3 khách churn ngay ngày 25/01/2026
  for (let i = 1; i <= 20; i++) {
    lifecycles.push({
      customerId: `new-${i}`,
      intervals: [
        {
          startAt: new Date('2026-01-05T00:00:00.000Z'),
          endAt: i <= 3 ? new Date('2026-01-25T00:00:00.000Z') : null,
        },
      ],
    })
  }

  const metric = calculateMonthlyChurnRate(lifecycles, janStart, janEnd)

  assert.equal(metric.startActiveCount, 100)
  assert.equal(metric.newCustomersCount, 20)
  // Chỉ 5 khách thuộc C_start mới tính vào churnedCount. 3 khách mới churn cùng kỳ không nằm trong C_start
  assert.equal(metric.churnedCount, 5)
  assert.equal(metric.churnRatePercent, 5.0)
})

test('TC-08: Churn + tái kích CÙNG kỳ — X churn 10/M, tái kích 20/M -> X in tử số M và X in C_start(M+1)', () => {
  const mayStart = new Date('2026-05-01T00:00:00.000Z')
  const mayEnd = new Date('2026-05-31T23:59:59.999Z')
  const junStart = new Date('2026-06-01T00:00:00.000Z')
  const junEnd = new Date('2026-06-30T23:59:59.999Z')

  // Khách hàng X có 2 intervals:
  // I1: active từ 2025, churned ngày 10/05/2026
  // I2: tái kích hoạt ngày 20/05/2026, đang mở
  const customerX: CustomerLifecycleRecord = {
    customerId: 'cust-X',
    intervals: [
      {
        startAt: new Date('2025-10-01T00:00:00.000Z'),
        endAt: new Date('2026-05-10T12:00:00.000Z'),
      },
      {
        startAt: new Date('2026-05-20T12:00:00.000Z'),
        endAt: null,
      },
    ],
  }

  const mayMetric = calculateMonthlyChurnRate([customerX], mayStart, mayEnd)
  assert.equal(mayMetric.startActiveCount, 1)
  assert.equal(mayMetric.churnedCount, 1) // X thuộc tử số tháng 5
  assert.equal(mayMetric.reactivatedCount, 1)

  const junMetric = calculateMonthlyChurnRate([customerX], junStart, junEnd)
  assert.equal(junMetric.startActiveCount, 1) // X thuộc C_start tháng 6
  assert.equal(junMetric.churnedCount, 0)
})

test('TC-09: Tái kích từ kỳ trước — X churn Feb, tái kích Mar -> X in C_start(Apr); số liệu Feb không đổi khi tính lại', () => {
  const febStart = new Date('2026-02-01T00:00:00.000Z')
  const febEnd = new Date('2026-02-28T23:59:59.999Z')
  const aprStart = new Date('2026-04-01T00:00:00.000Z')
  const aprEnd = new Date('2026-04-30T23:59:59.999Z')

  const customerX: CustomerLifecycleRecord = {
    customerId: 'cust-X',
    intervals: [
      {
        startAt: new Date('2025-10-01T00:00:00.000Z'),
        endAt: new Date('2026-02-15T00:00:00.000Z'),
      },
      {
        startAt: new Date('2026-03-10T00:00:00.000Z'),
        endAt: null,
      },
    ],
  }

  // Tháng 2: X active đầu kỳ và churn trong kỳ
  const febMetric = calculateMonthlyChurnRate([customerX], febStart, febEnd)
  assert.equal(febMetric.startActiveCount, 1)
  assert.equal(febMetric.churnedCount, 1)

  // Tháng 4: X đã quay lại từ tháng 3 và đang active đầu tháng 4
  const aprMetric = calculateMonthlyChurnRate([customerX], aprStart, aprEnd)
  assert.equal(aprMetric.startActiveCount, 1)
  assert.equal(aprMetric.churnedCount, 0)
})

test('TC-10: Biên churnedAt = 00:00:00 đầu kỳ -> Gán vào kỳ trước (cửa sổ (P_start, P_end])', () => {
  const janStart = new Date('2026-01-01T00:00:00.000Z')
  const janEnd = new Date('2026-01-31T23:59:59.999Z')
  const febStart = new Date('2026-02-01T00:00:00.000Z')
  const febEnd = new Date('2026-02-28T23:59:59.999Z')

  // Khách hàng churn đúng 00:00:00.000Z ngày 01/02/2026
  const customerBorder: CustomerLifecycleRecord = {
    customerId: 'cust-border',
    intervals: [
      {
        startAt: new Date('2025-10-01T00:00:00.000Z'),
        endAt: new Date('2026-02-01T00:00:00.000Z'),
      },
    ],
  }

  // Kiểm tra tính activeAt tại 01/02 00:00:00: t < endAt là false
  assert.equal(isCustomerActiveAt(customerBorder, febStart), false)

  // Gán vào kỳ trước (tháng 1): endAt thuộc (2026-01-01, 2026-02-01]
  const janMetric = calculateMonthlyChurnRate(
    [customerBorder],
    janStart,
    new Date('2026-02-01T00:00:00.000Z'),
  )
  assert.equal(janMetric.startActiveCount, 1)
  assert.equal(janMetric.churnedCount, 1)

  // Kỳ tháng 2: không thuộc C_start(febStart) và không churn trong tháng 2
  const febMetric = calculateMonthlyChurnRate([customerBorder], febStart, febEnd)
  assert.equal(febMetric.startActiveCount, 0)
  assert.equal(febMetric.churnedCount, 0)
})

test('TC-11: Thống kê Quý != Tổng monthly — Strict Cohort (9.00%) != Tổng (7.72%) != Compounded (7.52%)', () => {
  const q1Start = new Date('2026-01-01T00:00:00.000Z')
  const q1End = new Date('2026-03-31T23:59:59.999Z')

  // Tháng 1: 100 active, 2 churn -> 2.00%
  // Tháng 2: 118 active, 4 churn -> 3.39%
  // Tháng 3: 129 active, 3 churn -> 2.33%
  const monthlyData = [
    { startActiveCount: 100, churnedCount: 2 },
    { startActiveCount: 118, churnedCount: 4 },
    { startActiveCount: 129, churnedCount: 3 },
  ]

  // Tổng đại số không chuẩn: (2 + 4 + 3) / (100 + 118 + 129) = 9 / 347 = 2.59%
  // Hoặc tổng các tỷ lệ: 2.00 + 3.39 + 2.33 = 7.72%
  const totalRate = Math.round((2.0 + 3.39 + 2.33) * 100) / 100
  assert.equal(totalRate, 7.72)

  // Compounded Churn Rate tính từ counts nguyên mẫu
  const compounded = calculateCompoundedChurnRate(monthlyData)
  assert.equal(compounded, 7.52)

  // Strict Cohort Churn: 100 khách đầu quý, trong đó 9 khách thuộc nhóm 100 này churn trong quý
  const cohortCustomers: CustomerLifecycleRecord[] = []
  for (let i = 1; i <= 100; i++) {
    cohortCustomers.push({
      customerId: `cohort-${i}`,
      intervals: [
        {
          startAt: new Date('2025-10-01T00:00:00.000Z'),
          endAt: i <= 9 ? new Date('2026-03-15T00:00:00.000Z') : null,
        },
      ],
    })
  }
  const cohortMetric = calculateQuarterlyCohortChurn(cohortCustomers, q1Start, q1End)
  assert.equal(cohortMetric.cohortChurnRatePercent, 9.0)

  // Xác minh 3 con số khác biệt nhau
  assert.notEqual(cohortMetric.cohortChurnRatePercent, totalRate)
  assert.notEqual(cohortMetric.cohortChurnRatePercent, compounded)
  assert.notEqual(totalRate, compounded)
})

test('TC-12: Suspended đầu kỳ churn trong kỳ — 100 active + 10 suspended đầu kỳ, 2 suspended churn -> Tử số 2, mẫu số 110, churn = 1.82%', () => {
  const janStart = new Date('2026-01-01T00:00:00.000Z')
  const janEnd = new Date('2026-01-31T23:59:59.999Z')

  const customers: CustomerLifecycleRecord[] = []

  // 100 khách active đầu kỳ, 0 khách churn
  for (let i = 1; i <= 100; i++) {
    customers.push({
      customerId: `active-${i}`,
      customerStatus: 'active',
      intervals: [
        {
          startAt: new Date('2025-10-01T00:00:00.000Z'),
          endAt: null,
        },
      ],
    })
  }

  // 10 khách suspended đầu kỳ (interval mở từ trước), trong đó 2 khách churn trong tháng 1
  for (let i = 1; i <= 10; i++) {
    const isChurn = i <= 2
    customers.push({
      customerId: `suspended-${i}`,
      customerStatus: isChurn ? 'churned' : 'suspended',
      intervals: [
        {
          startAt: new Date('2025-08-01T00:00:00.000Z'),
          endAt: isChurn ? new Date('2026-01-15T00:00:00.000Z') : null,
        },
      ],
    })
  }

  const metric = calculateMonthlyChurnRate(customers, janStart, janEnd)

  assert.equal(metric.startActiveCount, 110) // 100 active + 10 suspended
  assert.equal(metric.churnedCount, 2)
  // 2 / 110 = 1.818...% -> 1.82%
  assert.equal(metric.churnRatePercent, 1.82)
})

test('TC-13: Trial loại tuyệt đối — 500 trial (gồm hết hạn), 100 active, 3 churn -> 3/100 = 3.00%; trial không xuất hiện ở bất kỳ đâu', () => {
  const janStart = new Date('2026-01-01T00:00:00.000Z')
  const janEnd = new Date('2026-01-31T23:59:59.999Z')

  const customers: CustomerChurnRecord[] = []

  // 100 khách trả phí (3 churn)
  for (let i = 1; i <= 100; i++) {
    customers.push({
      id: `paid-${i}`,
      segment: 'standard',
      customerStatus: i <= 3 ? 'churned' : 'active',
      createdAt: new Date('2025-10-01T00:00:00.000Z'),
      activatedAt: new Date('2025-10-01T00:00:00.000Z'),
      churnedAt: i <= 3 ? new Date('2026-01-15T00:00:00.000Z') : null,
    })
  }

  // 500 khách trial (bao gồm trial hết hạn)
  for (let i = 1; i <= 500; i++) {
    customers.push({
      id: `trial-${i}`,
      segment: 'trial',
      customerStatus: 'lead',
      createdAt: new Date('2025-12-01T00:00:00.000Z'),
      activatedAt: null,
      churnedAt: null,
    })
  }

  const metric = calculateMonthlyChurnRate(customers, janStart, janEnd)

  assert.equal(metric.startActiveCount, 100)
  assert.equal(metric.churnedCount, 3)
  assert.equal(metric.unconvertedTrialDropoffCount, 500)
  assert.equal(metric.churnRatePercent, 3.0)
})

test('TC-14: Trial convert giữa kỳ — Trial tạo T1, convert kích hoạt 15/T3, churn T5 -> Không thuộc C_start(T3); thuộc C_start(T4)', () => {
  const t3Start = new Date('2026-03-01T00:00:00.000Z')
  const t3End = new Date('2026-03-31T23:59:59.999Z')
  const t4Start = new Date('2026-04-01T00:00:00.000Z')
  const t4End = new Date('2026-04-30T23:59:59.999Z')

  const customerConvert: CustomerLifecycleRecord = {
    customerId: 'cust-converted',
    segment: 'standard',
    customerStatus: 'active',
    intervals: [
      {
        startAt: new Date('2026-03-15T10:00:00.000Z'),
        endAt: new Date('2026-05-20T00:00:00.000Z'),
      },
    ],
  }

  // Tháng 3: khách convert giữa tháng -> không thuộc C_start(T3)
  const t3Metric = calculateMonthlyChurnRate([customerConvert], t3Start, t3End)
  assert.equal(t3Metric.startActiveCount, 0)
  assert.equal(t3Metric.newCustomersCount, 1)
  assert.equal(t3Metric.churnedCount, 0)

  // Tháng 4: khách đã active trước ngày 01/04 -> thuộc C_start(T4)
  const t4Metric = calculateMonthlyChurnRate([customerConvert], t4Start, t4End)
  assert.equal(t4Metric.startActiveCount, 1)
  assert.equal(t4Metric.churnedCount, 0)
})

test('TC-15: Transition bất hợp lệ bị chặn — lead -> churned, active -> lead, trial mang status churned bị Zod & Transition validator reject', () => {
  // 1. Zod Schema: lead với mọi segment hợp lệ khi activatedAt và churnedAt bằng null
  const validEnterpriseLead = customerInputSchema.safeParse({
    fullName: 'Enterprise Prospect',
    email: 'ep@example.com',
    phone: '',
    company: 'Big Corp',
    tags: [],
    segment: 'enterprise',
    assignedAgentId: null,
    customerStatus: 'lead',
  })
  assert.equal(validEnterpriseLead.success, true)

  // 2. Zod Schema: Trial không thể mang status churned
  const invalidTrialChurn = customerInputSchema.safeParse({
    fullName: 'Trial Churn',
    email: 'tc@example.com',
    phone: '',
    company: '',
    tags: [],
    segment: 'trial',
    assignedAgentId: null,
    customerStatus: 'churned',
    activatedAt: new Date('2026-01-01T00:00:00.000Z'),
    churnedAt: new Date('2026-01-15T00:00:00.000Z'),
  })
  assert.equal(invalidTrialChurn.success, false)

  // 3. Status Transition Matrix validator
  // lead -> active (hợp lệ khi đổi sang paid segment)
  assert.equal(isValidStatusTransition('lead', 'active', 'standard').valid, true)
  // lead -> active nhưng giữ nguyên trial (bị từ chối)
  assert.equal(isValidStatusTransition('lead', 'active', 'trial').valid, false)
  // lead -> churned (bị từ chối)
  assert.equal(isValidStatusTransition('lead', 'churned').valid, false)
  // active -> lead (bị từ chối)
  assert.equal(isValidStatusTransition('active', 'lead').valid, false)
  // active -> suspended (hợp lệ)
  assert.equal(isValidStatusTransition('active', 'suspended').valid, true)
  // suspended -> active (hợp lệ)
  assert.equal(isValidStatusTransition('suspended', 'active').valid, true)
  // suspended -> churned (hợp lệ)
  assert.equal(isValidStatusTransition('suspended', 'churned').valid, true)
  // churned -> active (hợp lệ)
  assert.equal(isValidStatusTransition('churned', 'active').valid, true)
  // churned -> suspended (bị từ chối)
  assert.equal(isValidStatusTransition('churned', 'suspended').valid, false)
})

test('TC-16: Làm tròn từ số nguyên — Compounded của 2/100, 4/118, 3/129 ra đúng 7.52%, không phải 7.53%', () => {
  const monthlyData = [
    { startActiveCount: 100, churnedCount: 2 },
    { startActiveCount: 118, churnedCount: 4 },
    { startActiveCount: 129, churnedCount: 3 },
  ]

  const compounded = calculateCompoundedChurnRate(monthlyData)
  // Tính chính xác: 1 - (1 - 2/100) * (1 - 4/118) * (1 - 3/129) = 1 - 0.9247656... = 7.5234% -> 7.52%
  assert.equal(compounded, 7.52)
  assert.notEqual(compounded, 7.53)
})

test('Helper: isExpiredTrial tính đúng hạn dùng thử mà không cần enum thứ 5', () => {
  const now = new Date('2026-03-01T00:00:00.000Z')

  // Tạo cách đây 20 ngày -> đã hết hạn
  const expired = isExpiredTrial(
    {
      segment: 'trial',
      customerStatus: 'lead',
      createdAt: new Date('2026-02-09T00:00:00.000Z'),
    },
    14,
    now,
  )
  assert.equal(expired, true)

  // Tạo cách đây 5 ngày -> còn hạn
  const activeTrial = isExpiredTrial(
    {
      segment: 'trial',
      customerStatus: 'lead',
      createdAt: new Date('2026-02-24T00:00:00.000Z'),
    },
    14,
    now,
  )
  assert.equal(activeTrial, false)

  // Không phải segment trial -> false
  const standardLead = isExpiredTrial(
    {
      segment: 'standard',
      customerStatus: 'lead',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    },
    14,
    now,
  )
  assert.equal(standardLead, false)
})

test('Helper: buildLifecycleIntervals trích xuất chuẩn xác intervals từ append-only events', () => {
  const events: CustomerEventRecord[] = [
    {
      type: 'customer_created',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
    },
    {
      type: 'customer_activated',
      effectiveAt: new Date('2025-02-01T00:00:00.000Z'),
    },
    {
      type: 'customer_suspended',
      effectiveAt: new Date('2025-06-01T00:00:00.000Z'),
    },
    {
      type: 'customer_resumed',
      effectiveAt: new Date('2025-07-01T00:00:00.000Z'),
    },
    {
      type: 'customer_churned',
      effectiveAt: new Date('2025-10-01T00:00:00.000Z'),
    },
    {
      type: 'customer_reactivated',
      effectiveAt: new Date('2026-01-15T00:00:00.000Z'),
    },
  ]

  const { intervals, hasIntegrityError } = buildLifecycleIntervals(events)
  assert.equal(hasIntegrityError, false)
  assert.equal(intervals.length, 2)

  // Interval 1: 01/02/2025 -> 01/10/2025
  assert.equal(intervals[0].startAt.toISOString(), '2025-02-01T00:00:00.000Z')
  assert.equal(intervals[0].endAt?.toISOString(), '2025-10-01T00:00:00.000Z')

  // Interval 2: 15/01/2026 -> đang mở (null)
  assert.equal(intervals[1].startAt.toISOString(), '2026-01-15T00:00:00.000Z')
  assert.equal(intervals[1].endAt, null)
})

test('Helper: Safe Default / Lazy Backfill cho khách hàng cũ', () => {
  const legacyTrial = inferCustomerStatus({
    segment: 'trial',
    customerStatus: null,
    createdAt: new Date('2025-06-01T00:00:00.000Z'),
  })
  assert.equal(legacyTrial.customerStatus, 'lead')
  assert.equal(legacyTrial.activatedAt, null)
  assert.equal(legacyTrial.churnedAt, null)
  assert.equal(legacyTrial.isBackfilled, true)
  assert.equal(legacyTrial.isMalformed, false)

  const legacyPaid = inferCustomerStatus({
    segment: 'vip',
    customerStatus: null,
    createdAt: new Date('2025-08-15T00:00:00.000Z'),
  })
  assert.equal(legacyPaid.customerStatus, 'active')
  assert.equal(legacyPaid.activatedAt?.toISOString(), new Date('2025-08-15T00:00:00.000Z').toISOString())
  assert.equal(legacyPaid.churnedAt, null)
  assert.equal(legacyPaid.isBackfilled, true)
  assert.equal(legacyPaid.isMalformed, false)
})


test('TC-17: Anomaly detection — Chuỗi event kích hoạt 2 lần không có churn (DOUBLE_ACTIVATION_WITHOUT_CHURN)', () => {
  const events: CustomerEventRecord[] = [
    {
      type: 'customer_activated',
      effectiveAt: new Date('2025-01-01T00:00:00.000Z'),
    },
    {
      type: 'customer_activated', // Lỗi: kích hoạt đúp khi chưa churn
      effectiveAt: new Date('2025-03-01T00:00:00.000Z'),
    },
  ]

  const extracted = buildLifecycleIntervals(events)
  assert.equal(extracted.hasIntegrityError, true)
  assert.equal(extracted.errorReason, 'DOUBLE_ACTIVATION_WITHOUT_CHURN')
  assert.equal(extracted.intervals.length, 0)
})

test('TC-18: Anomaly detection — Churn mồ côi không có activation trước đó (ORPHAN_CHURN_WITHOUT_ACTIVE_INTERVAL)', () => {
  const events: CustomerEventRecord[] = [
    {
      type: 'customer_churned', // Lỗi: churn mà chưa từng activate
      effectiveAt: new Date('2025-05-01T00:00:00.000Z'),
    },
  ]

  const extracted = buildLifecycleIntervals(events)
  assert.equal(extracted.hasIntegrityError, true)
  assert.equal(extracted.errorReason, 'ORPHAN_CHURN_WITHOUT_ACTIVE_INTERVAL')
  assert.equal(extracted.intervals.length, 0)
})

test('P1 Constraint: updateCustomerInputSchema strictly từ chối 4 trường lifecycle', () => {
  // Cập nhật profile thông thường hợp lệ
  const validProfileUpdate = customerInputSchema.safeParse({
    fullName: 'John Doe',
    email: 'john@example.com',
    phone: '',
    company: 'Nexus Corp',
    tags: ['vip'],
    segment: 'vip',
    assignedAgentId: null,
  })
  assert.equal(validProfileUpdate.success, true)

  // Cố tình ghi customerStatus qua updateCustomer -> BỊ TỪ CHỐI BỞI ZOD
  const illegalStatusUpdate = updateCustomerInputSchema.safeParse({
    customerId: 'cust-123',
    fullName: 'John Doe',
    email: 'john@example.com',
    phone: '',
    company: '',
    tags: [],
    segment: 'vip',
    assignedAgentId: null,
    customerStatus: 'active', // Bị cấm theo P1!
  })
  assert.equal(illegalStatusUpdate.success, false)

  // Cố tình ghi churnedAt qua updateCustomer -> BỊ TỪ CHỐI BỞI ZOD
  const illegalChurnedAtUpdate = updateCustomerInputSchema.safeParse({
    customerId: 'cust-123',
    fullName: 'John Doe',
    email: 'john@example.com',
    phone: '',
    company: '',
    tags: [],
    segment: 'vip',
    assignedAgentId: null,
    churnedAt: new Date(), // Bị cấm theo P1!
  })
  assert.equal(illegalChurnedAtUpdate.success, false)
})

test('P2 & P4: Gia hạn trial (totalExtensionDays) và Compounded thừa kế hasSufficientData: false', () => {
  // P2: Gia hạn trial thêm 10 ngày
  const now = new Date('2026-03-01T00:00:00.000Z')
  const createdAt = new Date('2026-02-09T00:00:00.000Z') // 20 ngày trước

  // Không gia hạn: 20 > 14 -> hết hạn
  assert.equal(isExpiredTrial({ segment: 'trial', customerStatus: 'lead', createdAt }, 14, 0, now), true)
  // Đã gia hạn 10 ngày: 20 < 24 -> còn hạn
  assert.equal(isExpiredTrial({ segment: 'trial', customerStatus: 'lead', createdAt }, 14, 10, now), false)

  // P4: Compounded thừa kế hasSufficientData: false nếu có tháng thiếu dữ liệu
  const compoundedWithMissing = calculateCompoundedChurnMetric([
    { startActiveCount: 100, churnedCount: 2, hasSufficientData: true },
    { startActiveCount: 0, churnedCount: 0, hasSufficientData: false }, // Tháng thiếu dữ liệu!
  ])
  assert.equal(compoundedWithMissing.hasSufficientData, false)
})

test('TC-19: Churn 100% — toàn bộ C_start rời bỏ -> 100.00%, endActiveCount = 0', () => {
  const start = new Date('2026-04-01T00:00:00.000Z')
  const end = new Date('2026-04-30T23:59:59.999Z')
  const customers: CustomerChurnRecord[] = Array.from({ length: 5 }, (_, idx) => ({
    id: `all-churn-${idx}`,
    segment: 'standard',
    customerStatus: 'churned',
    activatedAt: new Date('2025-12-01T00:00:00.000Z'),
    churnedAt: new Date('2026-04-15T00:00:00.000Z'),
  }))
  const metric = calculateMonthlyChurnRate(customers, start, end, '2026-04')
  assert.equal(metric.startActiveCount, 5)
  assert.equal(metric.churnedCount, 5)
  assert.equal(metric.churnRatePercent, 100.0)
  assert.equal(metric.endActiveCount, 0)
  assert.equal(metric.hasSufficientData, true)
})

test('TC-20: Mốc thời gian đảo ngược (churnedAt < activatedAt) -> isMalformed = true, loại khỏi tỷ lệ', () => {
  const start = new Date('2026-04-01T00:00:00.000Z')
  const end = new Date('2026-04-30T23:59:59.999Z')
  const customers: CustomerChurnRecord[] = [
    {
      id: 'valid-c',
      segment: 'standard',
      customerStatus: 'active',
      activatedAt: new Date('2026-01-01T00:00:00.000Z'),
      churnedAt: null,
    },
    {
      id: 'inverted-dates',
      segment: 'standard',
      customerStatus: 'churned',
      activatedAt: new Date('2026-03-20T00:00:00.000Z'),
      churnedAt: new Date('2026-03-10T00:00:00.000Z'),
    },
  ]
  const metric = calculateMonthlyChurnRate(customers, start, end, '2026-04')
  assert.equal(metric.startActiveCount, 1)
  assert.equal(metric.churnedCount, 0)
  assert.equal(metric.malformedRecordCount, 1)
  assert.equal(metric.churnRatePercent, 0)
})

test('TC-21: Khách mới gia nhập và churn trong cùng kỳ -> không làm sai endActiveCount', () => {
  const start = new Date('2026-05-01T00:00:00.000Z')
  const end = new Date('2026-05-31T23:59:59.999Z')
  const customers: CustomerChurnRecord[] = [
    {
      id: 'base-active',
      segment: 'standard',
      customerStatus: 'active',
      activatedAt: new Date('2026-01-01T00:00:00.000Z'),
      churnedAt: null,
    },
    {
      id: 'join-and-churn',
      segment: 'standard',
      customerStatus: 'churned',
      activatedAt: new Date('2026-05-05T00:00:00.000Z'),
      churnedAt: new Date('2026-05-20T00:00:00.000Z'),
    },
  ]
  const metric = calculateMonthlyChurnRate(customers, start, end, '2026-05')
  assert.equal(metric.startActiveCount, 1)
  assert.equal(metric.newCustomersCount, 1)
  assert.equal(metric.churnedCount, 0)
  assert.equal(metric.endActiveCount, 1)
})

test('TC-22: Cửa sổ kỳ không hợp lệ (periodEnd < periodStart) -> trả về an toàn hasSufficientData = false', () => {
  const start = new Date('2026-06-30T00:00:00.000Z')
  const end = new Date('2026-06-01T00:00:00.000Z')
  const monthly = calculateMonthlyChurnRate([], start, end, '2026-06')
  assert.equal(monthly.hasSufficientData, false)
  assert.equal(monthly.churnRatePercent, 0)
  const quarterly = calculateQuarterlyCohortChurn([], start, end, '2026-Q2')
  assert.equal(quarterly.hasSufficientData, false)
  assert.equal(quarterly.cohortChurnRatePercent, 0)
})

test('TC-23: Nhiều chu kỳ churn/tái kích trong cùng 1 kỳ -> churnedCount không vượt C_start (<=100%)', () => {
  const start = new Date('2026-07-01T00:00:00.000Z')
  const end = new Date('2026-07-31T23:59:59.999Z')
  const customer: CustomerLifecycleRecord = {
    customerId: 'multi-cycle',
    intervals: [
      { startAt: new Date('2026-01-01T00:00:00.000Z'), endAt: new Date('2026-07-05T00:00:00.000Z') },
      { startAt: new Date('2026-07-10T00:00:00.000Z'), endAt: new Date('2026-07-25T00:00:00.000Z') },
    ],
  }
  const metric = calculateMonthlyChurnRate([customer], start, end, '2026-07')
  assert.equal(metric.startActiveCount, 1)
  assert.equal(metric.churnedCount, 1)
  assert.equal(metric.churnRatePercent, 100.0)
  assert.equal(metric.endActiveCount, 0)
})

test('TC-24: Tập rỗng và chỉ có trial -> hasSufficientData = false, compounded không đủ dữ liệu', () => {
  const start = new Date('2026-08-01T00:00:00.000Z')
  const end = new Date('2026-08-31T23:59:59.999Z')
  const trialOnly: CustomerChurnRecord[] = [
    { id: 't1', segment: 'trial', customerStatus: 'lead', createdAt: new Date('2026-07-01T00:00:00.000Z') },
    { id: 't2', segment: 'trial', customerStatus: 'lead', createdAt: new Date('2026-07-10T00:00:00.000Z') },
  ]
  const mEmpty = calculateMonthlyChurnRate([], start, end, '2026-08')
  const mTrial = calculateMonthlyChurnRate(trialOnly, start, end, '2026-08')
  assert.equal(mEmpty.hasSufficientData, false)
  assert.equal(mTrial.hasSufficientData, false)
  assert.equal(mTrial.unconvertedTrialDropoffCount, 2)
  assert.equal(mTrial.churnRatePercent, 0)
  assert.equal(calculateCompoundedChurnMetric([]).hasSufficientData, false)
})
