import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { ErrorResponseSchema, UuidParamSchema } from '../schemas/common.js';
import {
  CreatePatientSchema,
  PatientSchema,
  PatientSearchQuerySchema,
  UpdatePatientSchema,
} from '../schemas/patient.js';
import { recordAuditLog } from '../services/audit.service.js';
import type { AppVariables } from '../types/hono.js';

export const patientRoutes = new OpenAPIHono<{ Variables: AppVariables }>();

patientRoutes.use('*', requireAuth);

interface PatientRow {
  id: string;
  clinic_id: string;
  full_name: string;
  date_of_birth: string | null;
  age_years: number | null;
  gender: 'male' | 'female' | 'other';
  phone: string;
  blood_group: string | null;
  allergies: string[];
  chronic_conditions: string[];
  notes: string;
  created_at: Date;
  updated_at: Date;
}

function mapPatient(row: PatientRow) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    fullName: row.full_name,
    dateOfBirth: row.date_of_birth ? String(row.date_of_birth).slice(0, 10) : null,
    ageYears: row.age_years,
    gender: row.gender,
    phone: row.phone,
    bloodGroup: row.blood_group,
    allergies: Array.isArray(row.allergies) ? row.allergies : [],
    chronicConditions: Array.isArray(row.chronic_conditions) ? row.chronic_conditions : [],
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const listPatientsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Patients'],
  summary: 'Search or list patients in the clinic',
  security: [{ BearerAuth: [] }],
  request: { query: PatientSearchQuerySchema },
  responses: {
    200: { description: 'Patient list', content: { 'application/json': { schema: z.array(PatientSchema) } } },
  },
});

patientRoutes.openapi(listPatientsRoute, async (c) => {
  const auth = c.get('auth');
  const { q, limit } = c.req.valid('query');
  const search = q?.trim();

  const res = search
    ? await pool.query<PatientRow>(
        `SELECT * FROM patients
         WHERE clinic_id = $1
           AND (full_name ILIKE $2 OR phone ILIKE $2)
         ORDER BY updated_at DESC
         LIMIT $3`,
        [auth.clinicId, `%${search}%`, limit]
      )
    : await pool.query<PatientRow>(
        `SELECT * FROM patients
         WHERE clinic_id = $1
         ORDER BY updated_at DESC
         LIMIT $2`,
        [auth.clinicId, limit]
      );

  return c.json(res.rows.map(mapPatient), 200);
});

const createPatientRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Patients'],
  summary: 'Create a new patient record',
  security: [{ BearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: CreatePatientSchema } } } },
  responses: {
    201: { description: 'Created', content: { 'application/json': { schema: PatientSchema } } },
  },
});

patientRoutes.openapi(createPatientRoute, async (c) => {
  const auth = c.get('auth');
  const body = c.req.valid('json');

  const res = await pool.query<PatientRow>(
    `INSERT INTO patients (
      clinic_id, created_by_doctor_id, full_name, date_of_birth, age_years,
      gender, phone, blood_group, allergies, chronic_conditions, notes
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)
    RETURNING *`,
    [
      auth.clinicId,
      auth.doctorId,
      body.fullName,
      body.dateOfBirth ?? null,
      body.ageYears ?? null,
      body.gender,
      body.phone,
      body.bloodGroup ?? null,
      JSON.stringify(body.allergies),
      JSON.stringify(body.chronicConditions),
      body.notes,
    ]
  );

  const patient = mapPatient(res.rows[0]!);
  await recordAuditLog({
    clinicId: auth.clinicId,
    actorId: auth.doctorId,
    actorRole: auth.role,
    entityType: 'patient',
    entityId: patient.id,
    action: 'PATIENT_CREATED',
  });

  return c.json(patient, 201);
});

const getPatientRoute = createRoute({
  method: 'get',
  path: '/{id}',
  tags: ['Patients'],
  summary: 'Get patient details with recent visit summary',
  security: [{ BearerAuth: [] }],
  request: { params: UuidParamSchema },
  responses: {
    200: {
      description: 'Patient with visit history',
      content: {
        'application/json': {
          schema: PatientSchema.extend({
            visits: z.array(
              z.object({
                id: z.string().uuid(),
                referenceCode: z.string(),
                status: z.string(),
                provisionalDiagnosis: z.string(),
                followUpDate: z.string().nullable(),
                issuedAt: z.string().nullable(),
                createdAt: z.string(),
                itemCount: z.number().int(),
              })
            ),
          }),
        },
      },
    },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

patientRoutes.openapi(getPatientRoute, async (c) => {
  const auth = c.get('auth');
  const { id } = c.req.valid('param');

  const pRes = await pool.query<PatientRow>(
    `SELECT * FROM patients WHERE id = $1 AND clinic_id = $2`,
    [id, auth.clinicId]
  );
  if (!pRes.rows[0]) {
    throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');
  }

  const visitsRes = await pool.query<{
    id: string;
    reference_code: string;
    status: string;
    provisional_diagnosis: string;
    follow_up_date: string | null;
    issued_at: Date | null;
    created_at: Date;
    item_count: string;
  }>(
    `SELECT p.id, p.reference_code, p.status, p.provisional_diagnosis,
            p.follow_up_date, p.issued_at, p.created_at,
            COUNT(pi.id)::text AS item_count
     FROM prescriptions p
     LEFT JOIN prescription_items pi ON pi.prescription_id = p.id
     WHERE p.clinic_id = $1 AND p.patient_id = $2
     GROUP BY p.id
     ORDER BY p.created_at DESC
     LIMIT 25`,
    [auth.clinicId, id]
  );

  return c.json(
    {
      ...mapPatient(pRes.rows[0]),
      visits: visitsRes.rows.map((v) => ({
        id: v.id,
        referenceCode: v.reference_code,
        status: v.status,
        provisionalDiagnosis: v.provisional_diagnosis,
        followUpDate: v.follow_up_date ? String(v.follow_up_date).slice(0, 10) : null,
        issuedAt: v.issued_at ? v.issued_at.toISOString() : null,
        createdAt: v.created_at.toISOString(),
        itemCount: Number(v.item_count),
      })),
    },
    200
  );
});

const updatePatientRoute = createRoute({
  method: 'patch',
  path: '/{id}',
  tags: ['Patients'],
  summary: 'Update patient details',
  security: [{ BearerAuth: [] }],
  request: {
    params: UuidParamSchema,
    body: { content: { 'application/json': { schema: UpdatePatientSchema } } },
  },
  responses: {
    200: { description: 'Updated', content: { 'application/json': { schema: PatientSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

patientRoutes.openapi(updatePatientRoute, async (c) => {
  const auth = c.get('auth');
  const { id } = c.req.valid('param');
  const body = c.req.valid('json');

  const res = await pool.query<PatientRow>(
    `UPDATE patients
     SET full_name = COALESCE($3, full_name),
         date_of_birth = CASE WHEN $4::boolean THEN $5 ELSE date_of_birth END,
         age_years = CASE WHEN $6::boolean THEN $7 ELSE age_years END,
         gender = COALESCE($8, gender),
         phone = COALESCE($9, phone),
         blood_group = CASE WHEN $10::boolean THEN $11 ELSE blood_group END,
         allergies = COALESCE($12::jsonb, allergies),
         chronic_conditions = COALESCE($13::jsonb, chronic_conditions),
         notes = COALESCE($14, notes),
         updated_at = NOW()
     WHERE id = $1 AND clinic_id = $2
     RETURNING *`,
    [
      id,
      auth.clinicId,
      body.fullName ?? null,
      body.dateOfBirth !== undefined,
      body.dateOfBirth ?? null,
      body.ageYears !== undefined,
      body.ageYears ?? null,
      body.gender ?? null,
      body.phone ?? null,
      body.bloodGroup !== undefined,
      body.bloodGroup ?? null,
      body.allergies !== undefined ? JSON.stringify(body.allergies) : null,
      body.chronicConditions !== undefined ? JSON.stringify(body.chronicConditions) : null,
      body.notes ?? null,
    ]
  );

  if (!res.rows[0]) {
    throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');
  }

  await recordAuditLog({
    clinicId: auth.clinicId,
    actorId: auth.doctorId,
    actorRole: auth.role,
    entityType: 'patient',
    entityId: id,
    action: 'PATIENT_UPDATED',
  });

  return c.json(mapPatient(res.rows[0]), 200);
});
