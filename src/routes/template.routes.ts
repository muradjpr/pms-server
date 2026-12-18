import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { ErrorResponseSchema, UuidParamSchema } from '../schemas/common.js';
import {
  CreateTemplateSchema,
  PrescriptionTemplateSchema,
} from '../schemas/template.js';
import { recordAuditLog } from '../services/audit.service.js';
import type { AppVariables } from '../types/hono.js';

export const templateRoutes = new OpenAPIHono<{ Variables: AppVariables }>();

templateRoutes.use('*', requireAuth);

interface TemplateRow {
  id: string;
  clinic_id: string;
  doctor_id: string;
  name: string;
  category: string;
  chief_complaints: string;
  provisional_diagnosis: string;
  clinical_notes: string;
  advice: string;
  items: unknown[];
  is_shared_with_clinic: boolean;
  created_at: Date;
  updated_at: Date;
}

function mapTemplate(row: TemplateRow) {
  const rawItems = Array.isArray(row.items) ? row.items : [];
  const items = rawItems.map((it: any) => ({
    medicineId: it.medicineId ?? it.medicine_id ?? null,
    brandName: it.brandName ?? it.brand_name ?? '',
    genericName: it.genericName ?? it.generic_name ?? '',
    drugClass: it.drugClass ?? it.drug_class ?? '',
    strength: it.strength ?? '',
    dosageForm: it.dosageForm ?? it.dosage_form ?? 'tablet',
    dosageFrequency: it.dosageFrequency ?? it.dosage_frequency ?? '1+0+1',
    duration: it.duration ?? '5 days',
    mealTiming: it.mealTiming ?? it.meal_timing ?? 'After meal',
    instructions: it.instructions ?? '',
  }));

  return {
    id: row.id,
    clinicId: row.clinic_id,
    doctorId: row.doctor_id,
    name: row.name,
    category: row.category,
    chiefComplaints: row.chief_complaints,
    provisionalDiagnosis: row.provisional_diagnosis,
    clinicalNotes: row.clinical_notes,
    advice: row.advice,
    items,
    isSharedWithClinic: row.is_shared_with_clinic,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const listTemplatesRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Templates'],
  summary: 'List reusable prescription templates for the doctor or clinic',
  security: [{ BearerAuth: [] }],
  responses: {
    200: { description: 'Templates', content: { 'application/json': { schema: z.array(PrescriptionTemplateSchema) } } },
  },
});

templateRoutes.openapi(listTemplatesRoute, async (c) => {
  const auth = c.get('auth');
  const res = await pool.query<TemplateRow>(
    `SELECT * FROM prescription_templates
     WHERE clinic_id = $1 AND (doctor_id = $2 OR is_shared_with_clinic = TRUE)
     ORDER BY category ASC, name ASC`,
    [auth.clinicId, auth.doctorId]
  );
  return c.json(res.rows.map(mapTemplate), 200);
});

const createTemplateRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Templates'],
  summary: 'Save a reusable prescription template',
  security: [{ BearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: CreateTemplateSchema } } } },
  responses: {
    201: { description: 'Created', content: { 'application/json': { schema: PrescriptionTemplateSchema } } },
  },
});

templateRoutes.openapi(createTemplateRoute, async (c) => {
  const auth = c.get('auth');
  const body = c.req.valid('json');

  const res = await pool.query<TemplateRow>(
    `INSERT INTO prescription_templates (
      clinic_id, doctor_id, name, category, chief_complaints,
      provisional_diagnosis, clinical_notes, advice, items, is_shared_with_clinic
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
    RETURNING *`,
    [
      auth.clinicId,
      auth.doctorId,
      body.name,
      body.category,
      body.chiefComplaints,
      body.provisionalDiagnosis,
      body.clinicalNotes,
      body.advice,
      JSON.stringify(body.items),
      body.isSharedWithClinic,
    ]
  );

  const tpl = mapTemplate(res.rows[0]!);
  await recordAuditLog({
    clinicId: auth.clinicId,
    actorId: auth.doctorId,
    actorRole: auth.role,
    entityType: 'template',
    entityId: tpl.id,
    action: 'TEMPLATE_CREATED',
  });

  return c.json(tpl, 201);
});

const deleteTemplateRoute = createRoute({
  method: 'delete',
  path: '/{id}',
  tags: ['Templates'],
  summary: 'Delete a prescription template',
  security: [{ BearerAuth: [] }],
  request: { params: UuidParamSchema },
  responses: {
    200: { description: 'Deleted', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

templateRoutes.openapi(deleteTemplateRoute, async (c) => {
  const auth = c.get('auth');
  const { id } = c.req.valid('param');
  const res = await pool.query(
    `DELETE FROM prescription_templates WHERE id = $1 AND doctor_id = $2 RETURNING id`,
    [id, auth.doctorId]
  );
  if (res.rows.length === 0) {
    throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found or not owned by you');
  }
  return c.json({ ok: true }, 200);
});
