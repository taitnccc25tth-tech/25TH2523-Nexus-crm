import { z } from 'zod'
import {
  CUSTOMER_SEGMENTS,
  CUSTOMER_STATUSES,
  CUSTOMER_TRANSITION_REASONS,
  isValidPhone,
  type CustomerStatus,
} from './customerDomain.js'

/**
 * Standard customer profile fields editable via standard updateCustomer.
 * Per constraint P1, lifecycle fields are STRICTLY EXCLUDED from this set.
 */
export const customerProfileFields = {
  fullName: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  phone: z
    .string()
    .trim()
    .max(40)
    .refine((value) => isValidPhone(value), { message: 'INVALID_PHONE' })
    .default(''),
  company: z.string().trim().max(160).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  segment: z.enum(CUSTOMER_SEGMENTS).default('standard'),
  assignedAgentId: z.string().trim().min(1).max(128).nullable().default(null),
}

export const customerLifecycleFields = {
  customerStatus: z.enum(CUSTOMER_STATUSES).optional(),
  activatedAt: z.coerce.date().nullable().optional(),
  churnedAt: z.coerce.date().nullable().optional(),
  subscriptionEndAt: z.coerce.date().nullable().optional(),
}

/**
 * Cross-field lifecycle validation rules (v2.1):
 * - 'lead': any segment permitted (including trial or prospect standard/vip/enterprise);
 *   activatedAt and churnedAt must be null/empty.
 * - 'active' | 'suspended': segment must be in ['standard', 'vip', 'enterprise'],
 *   activatedAt must be provided, churnedAt must be null/empty.
 * - 'churned': segment must be in ['standard', 'vip', 'enterprise'],
 *   activatedAt must be provided, churnedAt must be provided.
 */
export function validateCustomerLifecycle(
  data: {
    segment?: string
    customerStatus?: string
    activatedAt?: Date | null
    churnedAt?: Date | null
    subscriptionEndAt?: Date | null
  },
  ctx: z.RefinementCtx,
): void {
  if (!data.customerStatus) return

  // 1. Lead: can be any segment, activatedAt === null, churnedAt === null
  if (data.customerStatus === 'lead') {
    if (data.activatedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'LEAD_STATUS_CANNOT_HAVE_ACTIVATED_AT',
        path: ['activatedAt'],
      })
    }
    if (data.churnedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'LEAD_STATUS_CANNOT_HAVE_CHURNED_AT',
        path: ['churnedAt'],
      })
    }
  }

  // 2. Active or Suspended: segment must be paid tier, activatedAt !== null, churnedAt === null
  if (data.customerStatus === 'active' || data.customerStatus === 'suspended') {
    if (data.segment === 'trial') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'PAID_STATUS_CANNOT_HAVE_TRIAL_SEGMENT',
        path: ['segment'],
      })
    }
    if (!data.activatedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'PAID_STATUS_REQUIRES_ACTIVATED_AT',
        path: ['activatedAt'],
      })
    }
    if (data.churnedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ACTIVE_OR_SUSPENDED_CANNOT_HAVE_CHURNED_AT',
        path: ['churnedAt'],
      })
    }
  }

  // 3. Churned: segment must be paid tier, activatedAt !== null, churnedAt !== null
  if (data.customerStatus === 'churned') {
    if (data.segment === 'trial') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'TRIAL_CANNOT_CHURN_USE_LEAD_OR_EXPIRED',
        path: ['segment'],
      })
    }
    if (!data.activatedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'CHURNED_STATUS_REQUIRES_ACTIVATED_AT',
        path: ['activatedAt'],
      })
    }
    if (!data.churnedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'CHURNED_STATUS_REQUIRES_CHURNED_AT',
        path: ['churnedAt'],
      })
    }
  }
}

/**
 * State Transition Matrix validator (TC-15):
 * lead -> active (customer_activated, toSegment != 'trial')
 * active -> suspended (customer_suspended)
 * suspended -> active (customer_resumed)
 * active -> churned (customer_churned)
 * suspended -> churned (customer_churned)
 * churned -> active (customer_reactivated)
 * Mọi transition khác: REJECT
 */
export function isValidStatusTransition(
  fromStatus: CustomerStatus,
  toStatus: CustomerStatus,
  toSegment?: string,
): { valid: boolean; reason?: string } {
  if (fromStatus === toStatus) return { valid: true }

  if (fromStatus === 'lead') {
    if (toStatus === 'active') {
      if (toSegment === 'trial') {
        return { valid: false, reason: 'ACTIVATED_CUSTOMER_CANNOT_REMAIN_TRIAL' }
      }
      return { valid: true }
    }
    return { valid: false, reason: `INVALID_TRANSITION_FROM_LEAD_TO_${toStatus.toUpperCase()}` }
  }

  if (fromStatus === 'active') {
    if (toStatus === 'suspended' || toStatus === 'churned') {
      return { valid: true }
    }
    return { valid: false, reason: `INVALID_TRANSITION_FROM_ACTIVE_TO_${toStatus.toUpperCase()}` }
  }

  if (fromStatus === 'suspended') {
    if (toStatus === 'active' || toStatus === 'churned') {
      return { valid: true }
    }
    return { valid: false, reason: `INVALID_TRANSITION_FROM_SUSPENDED_TO_${toStatus.toUpperCase()}` }
  }

  if (fromStatus === 'churned') {
    if (toStatus === 'active') {
      return { valid: true }
    }
    return { valid: false, reason: `INVALID_TRANSITION_FROM_CHURNED_TO_${toStatus.toUpperCase()}` }
  }

  return { valid: false, reason: 'UNKNOWN_STATUS_TRANSITION' }
}

const baseCustomerInputSchema = z
  .object({
    ...customerProfileFields,
    ...customerLifecycleFields,
  })
  .strict()

export const customerInputSchema = baseCustomerInputSchema.superRefine(validateCustomerLifecycle)

export const createCustomerInputSchema = baseCustomerInputSchema
  .extend({ confirmDuplicate: z.boolean().default(false) })
  .strict()
  .superRefine(validateCustomerLifecycle)

/**
 * Constraint P1: updateCustomerInputSchema STRICTLY excludes lifecycle fields.
 * Any attempt to pass customerStatus, activatedAt, churnedAt, subscriptionEndAt
 * is rejected by .strict() validation.
 */
export const updateCustomerInputSchema = z
  .object({
    customerId: z.string().trim().min(1).max(128),
    confirmDuplicate: z.boolean().default(false),
    ...customerProfileFields,
  })
  .strict()

/**
 * Dedicated schema for state transitions (P1).
 */
export const transitionCustomerStatusInputSchema = z
  .object({
    customerId: z.string().trim().min(1).max(128),
    newStatus: z.enum(CUSTOMER_STATUSES),
    newSegment: z.enum(CUSTOMER_SEGMENTS).optional(),
    transitionReason: z.enum(CUSTOMER_TRANSITION_REASONS).optional(),
    effectiveAt: z.coerce.date().optional(),
  })
  .strict()

/**
 * Dedicated schema for extending trial (P2).
 */
export const extendTrialInputSchema = z
  .object({
    customerId: z.string().trim().min(1).max(128),
    additionalDays: z.number().int().min(1).max(90),
    reason: z.string().trim().max(200).optional(),
  })
  .strict()

export type CustomerInput = z.infer<typeof customerInputSchema>
export type CreateCustomerInput = z.infer<typeof createCustomerInputSchema>
export type UpdateCustomerInput = z.infer<typeof updateCustomerInputSchema>
export type TransitionCustomerStatusInput = z.infer<typeof transitionCustomerStatusInputSchema>
export type ExtendTrialInput = z.infer<typeof extendTrialInputSchema>
