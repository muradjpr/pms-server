import { z } from '@hono/zod-openapi';

export const DosageFormEnum = z.enum([
  'tablet',
  'capsule',
  'syrup',
  'injection',
  'drops',
  'inhaler',
  'ointment',
  'suspension',
  'other',
]);

export const MedicineSchema = z
  .object({
    id: z.string().uuid(),
    clinicId: z.string().uuid().nullable(),
    brandName: z.string(),
    genericName: z.string(),
    drugClass: z.string(),
    strength: z.string(),
    dosageForm: DosageFormEnum,
    manufacturer: z.string(),
    defaultDosage: z.string(),
    defaultDuration: z.string(),
    defaultMealTiming: z.string(),
  })
  .openapi('Medicine');

export const CreateMedicineSchema = z
  .object({
    brandName: z.string().min(1).max(180),
    genericName: z.string().min(1).max(180),
    drugClass: z.string().max(140).default(''),
    strength: z.string().max(80).default(''),
    dosageForm: DosageFormEnum.default('tablet'),
    manufacturer: z.string().max(160).default(''),
    defaultDosage: z.string().max(80).default('1+0+1'),
    defaultDuration: z.string().max(60).default('5 days'),
    defaultMealTiming: z.string().max(40).default('After meal'),
  })
  .openapi('CreateMedicineRequest');

export const MedicineSearchQuerySchema = z.object({
  q: z.string().optional().openapi({ param: { name: 'q', in: 'query' } }),
  limit: z.coerce.number().int().min(1).max(50).default(20).openapi({ param: { name: 'limit', in: 'query' } }),
});
