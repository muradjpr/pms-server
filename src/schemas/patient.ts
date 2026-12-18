import { z } from '@hono/zod-openapi';

export const PatientSchema = z
  .object({
    id: z.string().uuid(),
    clinicId: z.string().uuid(),
    fullName: z.string(),
    dateOfBirth: z.string().nullable(),
    ageYears: z.number().int().nullable(),
    gender: z.enum(['male', 'female', 'other']),
    phone: z.string(),
    bloodGroup: z.string().nullable(),
    allergies: z.array(z.string()),
    chronicConditions: z.array(z.string()),
    notes: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Patient');

export const CreatePatientSchema = z
  .object({
    fullName: z.string().min(1).max(160),
    dateOfBirth: z.string().nullable().optional(),
    ageYears: z.number().int().min(0).max(150).nullable().optional(),
    gender: z.enum(['male', 'female', 'other']),
    phone: z.string().max(40).default(''),
    bloodGroup: z.string().max(10).nullable().optional(),
    allergies: z.array(z.string().min(1).max(100)).default([]),
    chronicConditions: z.array(z.string().min(1).max(120)).default([]),
    notes: z.string().max(2000).default(''),
  })
  .openapi('CreatePatientRequest');

export const UpdatePatientSchema = CreatePatientSchema.partial().openapi('UpdatePatientRequest');

export const PatientSearchQuerySchema = z.object({
  q: z.string().optional().openapi({ param: { name: 'q', in: 'query' } }),
  limit: z.coerce.number().int().min(1).max(100).default(25).openapi({ param: { name: 'limit', in: 'query' } }),
});
