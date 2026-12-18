import { z } from '@hono/zod-openapi';

export const VitalsSchema = z
  .object({
    bp: z.string().max(30).optional(),
    pulse: z.string().max(20).optional(),
    temp: z.string().max(20).optional(),
    spo2: z.string().max(20).optional(),
    weightKg: z.number().min(0).max(500).nullable().optional(),
    heightCm: z.number().min(0).max(300).nullable().optional(),
    bmi: z.number().min(0).max(100).nullable().optional(),
  })
  .openapi('Vitals');

export const PrescriptionItemInputSchema = z
  .object({
    medicineId: z.string().uuid().nullable().optional(),
    brandName: z.string().min(1).max(180),
    genericName: z.string().min(1).max(180),
    drugClass: z.string().max(140).default(''),
    strength: z.string().max(80).default(''),
    dosageForm: z.string().max(40).default('tablet'),
    dosageFrequency: z.string().min(1).max(80),
    duration: z.string().min(1).max(60),
    mealTiming: z.string().max(40).default('After meal'),
    instructions: z.string().max(500).default(''),
  })
  .openapi('PrescriptionItemInput');

export const SafetyWarningSchema = z
  .object({
    type: z.enum(['allergy', 'duplicate_therapy', 'recent_active_therapy']),
    severity: z.enum(['high', 'medium']),
    medicineName: z.string(),
    detail: z.string(),
  })
  .openapi('SafetyWarning');

export const CreatePrescriptionSchema = z
  .object({
    patientId: z.string().uuid(),
    clonedFromId: z.string().uuid().nullable().optional(),
    clientOfflineId: z.string().max(80).nullable().optional(),
    status: z.enum(['draft', 'issued']).default('issued'),
    chiefComplaints: z.string().max(3000).default(''),
    vitals: VitalsSchema.default({}),
    provisionalDiagnosis: z.string().max(1000).default(''),
    clinicalNotes: z.string().max(3000).default(''),
    advice: z.string().max(3000).default(''),
    followUpDate: z.string().nullable().optional(),
    followUpNotes: z.string().max(1000).default(''),
    safetyAcknowledged: z.boolean().default(false),
    items: z.array(PrescriptionItemInputSchema).min(1),
  })
  .openapi('CreatePrescriptionRequest');

export const CancelPrescriptionSchema = z
  .object({
    reason: z.string().min(3).max(500),
  })
  .openapi('CancelPrescriptionRequest');

export const SafetyCheckRequestSchema = z
  .object({
    patientId: z.string().uuid(),
    items: z.array(
      z.object({
        brandName: z.string(),
        genericName: z.string(),
        drugClass: z.string().default(''),
      })
    ),
  })
  .openapi('SafetyCheckRequest');

export const PrescriptionSchema = z
  .object({
    id: z.string().uuid(),
    referenceCode: z.string(),
    clinicId: z.string().uuid(),
    doctorId: z.string().uuid(),
    patientId: z.string().uuid(),
    clonedFromId: z.string().uuid().nullable(),
    status: z.enum(['draft', 'issued', 'cancelled']),
    clientOfflineId: z.string().nullable(),
    chiefComplaints: z.string(),
    vitals: VitalsSchema,
    provisionalDiagnosis: z.string(),
    clinicalNotes: z.string(),
    advice: z.string(),
    followUpDate: z.string().nullable(),
    followUpNotes: z.string(),
    safetyWarnings: z.array(SafetyWarningSchema),
    safetyAcknowledged: z.boolean(),
    doctorSnapshot: z.record(z.string(), z.unknown()).nullable(),
    patientSnapshot: z.record(z.string(), z.unknown()).nullable(),
    items: z.array(
      PrescriptionItemInputSchema.extend({
        id: z.string().uuid(),
        sortOrder: z.number().int(),
      })
    ),
    issuedAt: z.string().nullable(),
    cancelledAt: z.string().nullable(),
    cancellationReason: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Prescription');

export const PrescriptionListQuerySchema = z.object({
  patientId: z.string().uuid().optional().openapi({ param: { name: 'patientId', in: 'query' } }),
  status: z.enum(['draft', 'issued', 'cancelled']).optional().openapi({ param: { name: 'status', in: 'query' } }),
  followUpUpcoming: z.coerce.boolean().optional().openapi({ param: { name: 'followUpUpcoming', in: 'query' } }),
  limit: z.coerce.number().int().min(1).max(100).default(30).openapi({ param: { name: 'limit', in: 'query' } }),
});
