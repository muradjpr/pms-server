import { z } from '@hono/zod-openapi';

export const TemplateItemSchema = z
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
  .openapi('TemplateItem');

export const PrescriptionTemplateSchema = z
  .object({
    id: z.string().uuid(),
    clinicId: z.string().uuid(),
    doctorId: z.string().uuid(),
    name: z.string(),
    category: z.string(),
    chiefComplaints: z.string(),
    provisionalDiagnosis: z.string(),
    clinicalNotes: z.string(),
    advice: z.string(),
    items: z.array(TemplateItemSchema),
    isSharedWithClinic: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('PrescriptionTemplate');

export const CreateTemplateSchema = z
  .object({
    name: z.string().min(2).max(160),
    category: z.string().max(100).default('General'),
    chiefComplaints: z.string().max(2000).default(''),
    provisionalDiagnosis: z.string().max(500).default(''),
    clinicalNotes: z.string().max(2000).default(''),
    advice: z.string().max(2000).default(''),
    items: z.array(TemplateItemSchema).min(1),
    isSharedWithClinic: z.boolean().default(false),
  })
  .openapi('CreateTemplateRequest');
