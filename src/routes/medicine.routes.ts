import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import {
  CreateMedicineSchema,
  MedicineSchema,
  MedicineSearchQuerySchema,
} from '../schemas/medicine.js';
import { recordAuditLog } from '../services/audit.service.js';
import type { AppVariables } from '../types/hono.js';

export const medicineRoutes = new OpenAPIHono<{ Variables: AppVariables }>();

medicineRoutes.use('*', requireAuth);

interface MedicineRow {
  id: string;
  clinic_id: string | null;
  brand_name: string;
  generic_name: string;
  drug_class: string;
  strength: string;
  dosage_form: z.infer<typeof MedicineSchema>['dosageForm'];
  manufacturer: string;
  default_dosage: string;
  default_duration: string;
  default_meal_timing: string;
}

function mapMedicine(row: MedicineRow) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    brandName: row.brand_name,
    genericName: row.generic_name,
    drugClass: row.drug_class,
    strength: row.strength,
    dosageForm: row.dosage_form,
    manufacturer: row.manufacturer,
    defaultDosage: row.default_dosage,
    defaultDuration: row.default_duration,
    defaultMealTiming: row.default_meal_timing,
  };
}

const searchMedicinesRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Medicines'],
  summary: 'Autocomplete search across seeded & clinic medicines',
  security: [{ BearerAuth: [] }],
  request: { query: MedicineSearchQuerySchema },
  responses: {
    200: { description: 'Medicines', content: { 'application/json': { schema: z.array(MedicineSchema) } } },
  },
});

medicineRoutes.openapi(searchMedicinesRoute, async (c) => {
  const auth = c.get('auth');
  const { q, limit } = c.req.valid('query');
  const search = q?.trim();

  const res = search
    ? await pool.query<MedicineRow>(
        `SELECT * FROM medicines
         WHERE is_active = TRUE
           AND (clinic_id IS NULL OR clinic_id = $1)
           AND (brand_name ILIKE $2 OR generic_name ILIKE $2 OR drug_class ILIKE $2)
         ORDER BY
           CASE WHEN brand_name ILIKE $3 THEN 0 ELSE 1 END,
           brand_name ASC
         LIMIT $4`,
        [auth.clinicId, `%${search}%`, `${search}%`, limit]
      )
    : await pool.query<MedicineRow>(
        `SELECT * FROM medicines
         WHERE is_active = TRUE
           AND (clinic_id IS NULL OR clinic_id = $1)
         ORDER BY brand_name ASC
         LIMIT $2`,
        [auth.clinicId, limit]
      );

  return c.json(res.rows.map(mapMedicine), 200);
});

const createMedicineRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Medicines'],
  summary: 'Add a custom clinic medicine to catalog',
  security: [{ BearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: CreateMedicineSchema } } } },
  responses: {
    201: { description: 'Created', content: { 'application/json': { schema: MedicineSchema } } },
  },
});

medicineRoutes.openapi(createMedicineRoute, async (c) => {
  const auth = c.get('auth');
  const body = c.req.valid('json');

  const res = await pool.query<MedicineRow>(
    `INSERT INTO medicines (
      clinic_id, brand_name, generic_name, drug_class, strength,
      dosage_form, manufacturer, default_dosage, default_duration, default_meal_timing
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING *`,
    [
      auth.clinicId,
      body.brandName,
      body.genericName,
      body.drugClass,
      body.strength,
      body.dosageForm,
      body.manufacturer,
      body.defaultDosage,
      body.defaultDuration,
      body.defaultMealTiming,
    ]
  );

  const med = mapMedicine(res.rows[0]!);
  await recordAuditLog({
    clinicId: auth.clinicId,
    actorId: auth.doctorId,
    actorRole: auth.role,
    entityType: 'medicine',
    entityId: med.id,
    action: 'CUSTOM_MEDICINE_CREATED',
  });

  return c.json(med, 201);
});
