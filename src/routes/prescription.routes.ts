import crypto from 'node:crypto';
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { PoolClient } from 'pg';
import { pool, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { ErrorResponseSchema, UuidParamSchema } from '../schemas/common.js';
import {
  CancelPrescriptionSchema,
  CreatePrescriptionSchema,
  PrescriptionListQuerySchema,
  PrescriptionSchema,
  SafetyCheckRequestSchema,
  SafetyWarningSchema,
} from '../schemas/prescription.js';
import { recordAuditLog } from '../services/audit.service.js';
import { evaluatePrescriptionSafety, type SafetyWarning } from '../services/safety.service.js';
import type { AppVariables } from '../types/hono.js';

export const prescriptionRoutes = new OpenAPIHono<{ Variables: AppVariables }>();

prescriptionRoutes.use('*', requireAuth);

function generateReferenceCode(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RX-${datePart}-${randPart}`;
}

async function fetchPrescriptionWithItems(
  client: PoolClient,
  prescriptionId: string,
  clinicId: string
): Promise<z.infer<typeof PrescriptionSchema> | null> {
  const rxRes = await client.query<any>(
    `SELECT * FROM prescriptions WHERE id = $1 AND clinic_id = $2`,
    [prescriptionId, clinicId]
  );
  const rx = rxRes.rows[0];
  if (!rx) return null;

  const itemsRes = await client.query<any>(
    `SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC`,
    [prescriptionId]
  );

  return {
    id: rx.id,
    referenceCode: rx.reference_code,
    clinicId: rx.clinic_id,
    doctorId: rx.doctor_id,
    patientId: rx.patient_id,
    clonedFromId: rx.cloned_from_id,
    status: rx.status,
    clientOfflineId: rx.client_offline_id,
    chiefComplaints: rx.chief_complaints,
    vitals: rx.vitals ?? {},
    provisionalDiagnosis: rx.provisional_diagnosis,
    clinicalNotes: rx.clinical_notes,
    advice: rx.advice,
    followUpDate: rx.follow_up_date ? String(rx.follow_up_date).slice(0, 10) : null,
    followUpNotes: rx.follow_up_notes,
    safetyWarnings: Array.isArray(rx.safety_warnings) ? rx.safety_warnings : [],
    safetyAcknowledged: rx.safety_acknowledged,
    doctorSnapshot: rx.doctor_snapshot,
    patientSnapshot: rx.patient_snapshot,
    items: itemsRes.rows.map((it) => ({
      id: it.id,
      medicineId: it.medicine_id,
      sortOrder: it.sort_order,
      brandName: it.brand_name,
      genericName: it.generic_name,
      drugClass: it.drug_class,
      strength: it.strength,
      dosageForm: it.dosage_form,
      dosageFrequency: it.dosage_frequency,
      duration: it.duration,
      mealTiming: it.meal_timing,
      instructions: it.instructions,
    })),
    issuedAt: rx.issued_at ? new Date(rx.issued_at).toISOString() : null,
    cancelledAt: rx.cancelled_at ? new Date(rx.cancelled_at).toISOString() : null,
    cancellationReason: rx.cancellation_reason,
    createdAt: new Date(rx.created_at).toISOString(),
    updatedAt: new Date(rx.updated_at).toISOString(),
  };
}

async function buildSnapshots(client: PoolClient, doctorId: string, patientId: string, clinicId: string) {
  const docRes = await client.query<any>(
    `SELECT d.id, d.full_name, d.specialty, d.qualifications, d.license_number,
            d.phone, d.signature_text, d.signature_image_url,
            c.name AS clinic_name, c.address AS clinic_address, c.phone AS clinic_phone, c.email AS clinic_email
     FROM doctors d
     JOIN clinics c ON c.id = d.clinic_id
     WHERE d.id = $1 AND d.clinic_id = $2`,
    [doctorId, clinicId]
  );
  const patRes = await client.query<any>(
    `SELECT id, full_name, date_of_birth, age_years, gender, phone, blood_group, allergies, chronic_conditions
     FROM patients
     WHERE id = $1 AND clinic_id = $2`,
    [patientId, clinicId]
  );

  if (!docRes.rows[0]) throw new AppError(404, 'DOCTOR_NOT_FOUND', 'Doctor not found');
  if (!patRes.rows[0]) throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');

  const d = docRes.rows[0];
  const p = patRes.rows[0];

  return {
    doctorSnapshot: {
      id: d.id,
      fullName: d.full_name,
      specialty: d.specialty,
      qualifications: d.qualifications,
      licenseNumber: d.license_number,
      phone: d.phone,
      signatureText: d.signature_text,
      signatureImageUrl: d.signature_image_url,
      clinicName: d.clinic_name,
      clinicAddress: d.clinic_address,
      clinicPhone: d.clinic_phone,
      clinicEmail: d.clinic_email,
    },
    patientSnapshot: {
      id: p.id,
      fullName: p.full_name,
      dateOfBirth: p.date_of_birth ? String(p.date_of_birth).slice(0, 10) : null,
      ageYears: p.age_years,
      gender: p.gender,
      phone: p.phone,
      bloodGroup: p.blood_group,
      allergies: Array.isArray(p.allergies) ? p.allergies : [],
      chronicConditions: Array.isArray(p.chronic_conditions) ? p.chronic_conditions : [],
    },
  };
}

const safetyCheckRoute = createRoute({
  method: 'post',
  path: '/safety-check',
  tags: ['Prescriptions'],
  summary: 'Check allergy and duplicate-therapy warnings before saving',
  security: [{ BearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: SafetyCheckRequestSchema } } } },
  responses: {
    200: {
      description: 'Safety evaluation result',
      content: { 'application/json': { schema: z.object({ warnings: z.array(SafetyWarningSchema) }) } },
    },
  },
});

prescriptionRoutes.openapi(safetyCheckRoute, async (c) => {
  const auth = c.get('auth');
  const { patientId, items } = c.req.valid('json');

  const warnings = await withTransaction(async (client) => {
    const pRes = await client.query<{ allergies: string[] }>(
      `SELECT allergies FROM patients WHERE id = $1 AND clinic_id = $2`,
      [patientId, auth.clinicId]
    );
    if (!pRes.rows[0]) throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');

    return evaluatePrescriptionSafety(client, {
      clinicId: auth.clinicId,
      patientId,
      patientAllergies: Array.isArray(pRes.rows[0].allergies) ? pRes.rows[0].allergies : [],
      items,
    });
  });

  return c.json({ warnings }, 200);
});

const listPrescriptionsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Prescriptions'],
  summary: 'List prescriptions with optional patient, status, or upcoming follow-up filters',
  security: [{ BearerAuth: [] }],
  request: { query: PrescriptionListQuerySchema },
  responses: {
    200: { description: 'Prescriptions', content: { 'application/json': { schema: z.array(PrescriptionSchema) } } },
  },
});

prescriptionRoutes.openapi(listPrescriptionsRoute, async (c) => {
  const auth = c.get('auth');
  const { patientId, status, followUpUpcoming, limit } = c.req.valid('query');

  const conditions: string[] = ['clinic_id = $1'];
  const params: unknown[] = [auth.clinicId];

  if (patientId) {
    params.push(patientId);
    conditions.push(`patient_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }
  if (followUpUpcoming) {
    conditions.push(`follow_up_date IS NOT NULL AND follow_up_date >= CURRENT_DATE AND status = 'issued'`);
  }

  params.push(limit);
  const orderBy = followUpUpcoming ? 'follow_up_date ASC' : 'created_at DESC';

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{ id: string }>(
      `SELECT id FROM prescriptions WHERE ${conditions.join(' AND ')} ORDER BY ${orderBy} LIMIT $${params.length}`,
      params
    );
    const list = [];
    for (const r of rows.rows) {
      const full = await fetchPrescriptionWithItems(client, r.id, auth.clinicId);
      if (full) list.push(full);
    }
    return list;
  });

  return c.json(result, 200);
});

const createPrescriptionRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Prescriptions'],
  summary: 'Create a draft or issued prescription with safety checks & immutable snapshots',
  security: [{ BearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: CreatePrescriptionSchema } } } },
  responses: {
    201: { description: 'Created', content: { 'application/json': { schema: PrescriptionSchema } } },
    409: { description: 'Safety acknowledgment required', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

prescriptionRoutes.openapi(createPrescriptionRoute, async (c) => {
  const auth = c.get('auth');
  const body = c.req.valid('json');

  if (body.status === 'issued' && !['doctor', 'admin'].includes(auth.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Only doctors can issue signed prescriptions');
  }

  const created = await withTransaction(async (client) => {
    // Idempotent check for offline sync retries
    if (body.clientOfflineId) {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM prescriptions WHERE doctor_id = $1 AND client_offline_id = $2`,
        [auth.doctorId, body.clientOfflineId]
      );
      if (existing.rows[0]) {
        return fetchPrescriptionWithItems(client, existing.rows[0].id, auth.clinicId);
      }
    }

    const { doctorSnapshot, patientSnapshot } = await buildSnapshots(
      client,
      auth.doctorId,
      body.patientId,
      auth.clinicId
    );

    const warnings: SafetyWarning[] = await evaluatePrescriptionSafety(client, {
      clinicId: auth.clinicId,
      patientId: body.patientId,
      patientAllergies: patientSnapshot.allergies,
      items: body.items.map((i) => ({
        brandName: i.brandName,
        genericName: i.genericName,
        drugClass: i.drugClass,
      })),
    });

    if (body.status === 'issued' && warnings.length > 0 && !body.safetyAcknowledged) {
      throw new AppError(
        409,
        'SAFETY_ACKNOWLEDGMENT_REQUIRED',
        'Prescription has allergy or duplicate-therapy alerts that require explicit doctor acknowledgment',
        { warnings }
      );
    }

    const referenceCode = generateReferenceCode();
    const isIssued = body.status === 'issued';

    const rxRes = await client.query<{ id: string }>(
      `INSERT INTO prescriptions (
        reference_code, clinic_id, doctor_id, patient_id, cloned_from_id,
        status, client_offline_id, chief_complaints, vitals, provisional_diagnosis,
        clinical_notes, advice, follow_up_date, follow_up_notes,
        safety_warnings, safety_acknowledged, safety_acknowledged_at,
        doctor_snapshot, patient_snapshot, issued_at
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9::jsonb, $10,
        $11, $12, $13, $14,
        $15::jsonb, $16, $17,
        $18::jsonb, $19::jsonb, $20
      ) RETURNING id`,
      [
        referenceCode,
        auth.clinicId,
        auth.doctorId,
        body.patientId,
        body.clonedFromId ?? null,
        body.status,
        body.clientOfflineId ?? null,
        body.chiefComplaints,
        JSON.stringify(body.vitals ?? {}),
        body.provisionalDiagnosis,
        body.clinicalNotes,
        body.advice,
        body.followUpDate ?? null,
        body.followUpNotes,
        JSON.stringify(warnings),
        body.safetyAcknowledged,
        body.safetyAcknowledged ? new Date() : null,
        isIssued ? JSON.stringify(doctorSnapshot) : null,
        isIssued ? JSON.stringify(patientSnapshot) : null,
        isIssued ? new Date() : null,
      ]
    );

    const prescriptionId = rxRes.rows[0]!.id;

    for (let idx = 0; idx < body.items.length; idx++) {
      const item = body.items[idx]!;
      await client.query(
        `INSERT INTO prescription_items (
          prescription_id, medicine_id, sort_order, brand_name, generic_name,
          drug_class, strength, dosage_form, dosage_frequency, duration,
          meal_timing, instructions
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          prescriptionId,
          item.medicineId ?? null,
          idx,
          item.brandName,
          item.genericName,
          item.drugClass,
          item.strength,
          item.dosageForm,
          item.dosageFrequency,
          item.duration,
          item.mealTiming,
          item.instructions,
        ]
      );
    }

    await recordAuditLog(
      {
        clinicId: auth.clinicId,
        actorId: auth.doctorId,
        actorRole: auth.role,
        entityType: 'prescription',
        entityId: prescriptionId,
        action: isIssued ? 'PRESCRIPTION_ISSUED' : 'PRESCRIPTION_DRAFT_SAVED',
        metadata: {
          referenceCode,
          itemCount: body.items.length,
          safetyWarningCount: warnings.length,
          safetyAcknowledged: body.safetyAcknowledged,
          offlineSynced: Boolean(body.clientOfflineId),
        },
      },
      client
    );

    return fetchPrescriptionWithItems(client, prescriptionId, auth.clinicId);
  });

  return c.json(created!, 201);
});

const getPrescriptionRoute = createRoute({
  method: 'get',
  path: '/{id}',
  tags: ['Prescriptions'],
  summary: 'Get a single prescription by ID',
  security: [{ BearerAuth: [] }],
  request: { params: UuidParamSchema },
  responses: {
    200: { description: 'Prescription', content: { 'application/json': { schema: PrescriptionSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

prescriptionRoutes.openapi(getPrescriptionRoute, async (c) => {
  const auth = c.get('auth');
  const { id } = c.req.valid('param');

  const rx = await withTransaction((client) => fetchPrescriptionWithItems(client, id, auth.clinicId));
  if (!rx) {
    throw new AppError(404, 'PRESCRIPTION_NOT_FOUND', 'Prescription not found');
  }
  return c.json(rx, 200);
});

const cancelPrescriptionRoute = createRoute({
  method: 'post',
  path: '/{id}/cancel',
  tags: ['Prescriptions'],
  summary: 'Cancel an issued or draft prescription with audit reason',
  security: [{ BearerAuth: [] }],
  middleware: [requireRole('doctor', 'admin')] as const,
  request: {
    params: UuidParamSchema,
    body: { content: { 'application/json': { schema: CancelPrescriptionSchema } } },
  },
  responses: {
    200: { description: 'Cancelled', content: { 'application/json': { schema: PrescriptionSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

prescriptionRoutes.openapi(cancelPrescriptionRoute, async (c) => {
  const auth = c.get('auth');
  const { id } = c.req.valid('param');
  const { reason } = c.req.valid('json');

  const updated = await withTransaction(async (client) => {
    const res = await client.query<{ reference_code: string }>(
      `UPDATE prescriptions
       SET status = 'cancelled',
           cancelled_at = NOW(),
           cancellation_reason = $3,
           updated_at = NOW()
       WHERE id = $1 AND clinic_id = $2 AND status <> 'cancelled'
       RETURNING reference_code`,
      [id, auth.clinicId, reason]
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'PRESCRIPTION_NOT_FOUND', 'Prescription not found or already cancelled');
    }

    await recordAuditLog(
      {
        clinicId: auth.clinicId,
        actorId: auth.doctorId,
        actorRole: auth.role,
        entityType: 'prescription',
        entityId: id,
        action: 'PRESCRIPTION_CANCELLED',
        metadata: { referenceCode: res.rows[0].reference_code, reason },
      },
      client
    );

    return fetchPrescriptionWithItems(client, id, auth.clinicId);
  });

  return c.json(updated!, 200);
});

const getAuditRoute = createRoute({
  method: 'get',
  path: '/{id}/audit',
  tags: ['Prescriptions'],
  summary: 'Get audit trail for a prescription',
  security: [{ BearerAuth: [] }],
  request: { params: UuidParamSchema },
  responses: {
    200: {
      description: 'Audit logs',
      content: {
        'application/json': {
          schema: z.array(
            z.object({
              id: z.string().uuid(),
              action: z.string(),
              actorRole: z.string(),
              metadata: z.record(z.string(), z.unknown()),
              createdAt: z.string(),
            })
          ),
        },
      },
    },
  },
});

prescriptionRoutes.openapi(getAuditRoute, async (c) => {
  const auth = c.get('auth');
  const { id } = c.req.valid('param');
  const res = await pool.query<{
    id: string;
    action: string;
    actor_role: string;
    metadata: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT id, action, actor_role, metadata, created_at
     FROM audit_logs
     WHERE clinic_id = $1 AND entity_type = 'prescription' AND entity_id = $2
     ORDER BY created_at DESC`,
    [auth.clinicId, id]
  );

  return c.json(
    res.rows.map((r) => ({
      id: r.id,
      action: r.action,
      actorRole: r.actor_role,
      metadata: r.metadata ?? {},
      createdAt: new Date(r.created_at).toISOString(),
    })),
    200
  );
});
