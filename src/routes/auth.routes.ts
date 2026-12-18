import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import bcrypt from 'bcryptjs';
import { pool, withTransaction } from '../db/pool.js';
import {
  hashToken,
  requireAuth,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import {
  AuthTokensResponseSchema,
  DoctorProfileSchema,
  LoginSchema,
  RefreshTokenSchema,
  RegisterSchema,
  UpdateProfileSchema,
} from '../schemas/auth.js';
import { ErrorResponseSchema } from '../schemas/common.js';
import { recordAuditLog } from '../services/audit.service.js';
import type { AppVariables, UserRole } from '../types/hono.js';

export const authRoutes = new OpenAPIHono<{ Variables: AppVariables }>();

interface DoctorRow {
  id: string;
  clinic_id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role: UserRole;
  specialty: string;
  qualifications: string;
  license_number: string;
  phone: string;
  signature_text: string;
  signature_image_url: string | null;
  is_active: boolean;
  clinic_name: string;
  clinic_address: string;
  clinic_phone: string;
  clinic_email: string | null;
}

function mapDoctorProfile(row: DoctorRow) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    specialty: row.specialty,
    qualifications: row.qualifications,
    licenseNumber: row.license_number,
    phone: row.phone,
    signatureText: row.signature_text,
    signatureImageUrl: row.signature_image_url,
    clinic: {
      id: row.clinic_id,
      name: row.clinic_name,
      address: row.clinic_address,
      phone: row.clinic_phone,
      email: row.clinic_email,
    },
  };
}

async function fetchDoctorById(doctorId: string): Promise<DoctorRow | null> {
  const res = await pool.query<DoctorRow>(
    `SELECT d.*, c.name AS clinic_name, c.address AS clinic_address,
            c.phone AS clinic_phone, c.email AS clinic_email
     FROM doctors d
     JOIN clinics c ON c.id = d.clinic_id
     WHERE d.id = $1`,
    [doctorId]
  );
  return res.rows[0] ?? null;
}

const registerRoute = createRoute({
  method: 'post',
  path: '/register',
  tags: ['Auth'],
  summary: 'Register a new doctor & clinic',
  request: {
    body: { content: { 'application/json': { schema: RegisterSchema } } },
  },
  responses: {
    201: { description: 'Registered', content: { 'application/json': { schema: AuthTokensResponseSchema } } },
    409: { description: 'Email exists', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

authRoutes.openapi(registerRoute, async (c) => {
  const body = c.req.valid('json');
  const existing = await pool.query(`SELECT id FROM doctors WHERE email = $1`, [body.email.toLowerCase()]);
  if (existing.rows.length > 0) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(body.password, 10);

  const doctorId = await withTransaction(async (client) => {
    const clinicRes = await client.query<{ id: string }>(
      `INSERT INTO clinics (name, address, phone) VALUES ($1, $2, $3) RETURNING id`,
      [body.clinicName, body.clinicAddress, body.clinicPhone]
    );
    const clinicId = clinicRes.rows[0]!.id;

    const docRes = await client.query<{ id: string }>(
      `INSERT INTO doctors (
        clinic_id, email, password_hash, full_name, role, specialty,
        qualifications, license_number, phone, signature_text
      ) VALUES ($1, $2, $3, $4, 'doctor', $5, $6, $7, $8, $9)
      RETURNING id`,
      [
        clinicId,
        body.email.toLowerCase(),
        passwordHash,
        body.fullName,
        body.specialty,
        body.qualifications,
        body.licenseNumber,
        body.phone,
        body.signatureText || body.fullName,
      ]
    );

    const newDoctorId = docRes.rows[0]!.id;
    await recordAuditLog(
      {
        clinicId,
        actorId: newDoctorId,
        actorRole: 'doctor',
        entityType: 'doctor',
        entityId: newDoctorId,
        action: 'DOCTOR_REGISTERED',
      },
      client
    );
    return newDoctorId;
  });

  const row = (await fetchDoctorById(doctorId))!;
  const accessToken = await signAccessToken({
    doctorId: row.id,
    clinicId: row.clinic_id,
    email: row.email,
    role: row.role,
    fullName: row.full_name,
  });
  const refreshToken = await signRefreshToken(row.id);

  await pool.query(
    `INSERT INTO refresh_tokens (doctor_id, token_hash, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
    [row.id, hashToken(refreshToken)]
  );

  return c.json({ accessToken, refreshToken, doctor: mapDoctorProfile(row) }, 201);
});

const loginRoute = createRoute({
  method: 'post',
  path: '/login',
  tags: ['Auth'],
  summary: 'Authenticate doctor and issue JWT tokens',
  request: {
    body: { content: { 'application/json': { schema: LoginSchema } } },
  },
  responses: {
    200: { description: 'Authenticated', content: { 'application/json': { schema: AuthTokensResponseSchema } } },
    401: { description: 'Invalid credentials', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

authRoutes.openapi(loginRoute, async (c) => {
  const { email, password } = c.req.valid('json');
  const res = await pool.query<DoctorRow>(
    `SELECT d.*, c.name AS clinic_name, c.address AS clinic_address,
            c.phone AS clinic_phone, c.email AS clinic_email
     FROM doctors d
     JOIN clinics c ON c.id = d.clinic_id
     WHERE d.email = $1`,
    [email.toLowerCase()]
  );

  const row = res.rows[0];
  if (!row || !row.is_active) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const valid = await bcrypt.compare(password, row.password_hash);
  if (!valid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const accessToken = await signAccessToken({
    doctorId: row.id,
    clinicId: row.clinic_id,
    email: row.email,
    role: row.role,
    fullName: row.full_name,
  });
  const refreshToken = await signRefreshToken(row.id);

  await pool.query(
    `INSERT INTO refresh_tokens (doctor_id, token_hash, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
    [row.id, hashToken(refreshToken)]
  );

  await recordAuditLog({
    clinicId: row.clinic_id,
    actorId: row.id,
    actorRole: row.role,
    entityType: 'doctor',
    entityId: row.id,
    action: 'DOCTOR_LOGIN',
  });

  return c.json({ accessToken, refreshToken, doctor: mapDoctorProfile(row) }, 200);
});

const refreshRoute = createRoute({
  method: 'post',
  path: '/refresh',
  tags: ['Auth'],
  summary: 'Rotate refresh token and issue new access token',
  request: {
    body: { content: { 'application/json': { schema: RefreshTokenSchema } } },
  },
  responses: {
    200: { description: 'Refreshed', content: { 'application/json': { schema: AuthTokensResponseSchema } } },
    401: { description: 'Invalid refresh token', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
});

authRoutes.openapi(refreshRoute, async (c) => {
  const { refreshToken } = c.req.valid('json');
  const { doctorId } = await verifyRefreshToken(refreshToken);
  const tokenHash = hashToken(refreshToken);

  const tokenRes = await pool.query<{ id: string }>(
    `SELECT id FROM refresh_tokens
     WHERE doctor_id = $1 AND token_hash = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
    [doctorId, tokenHash]
  );

  if (!tokenRes.rows[0]) {
    throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Refresh token is expired or revoked');
  }

  const row = await fetchDoctorById(doctorId);
  if (!row || !row.is_active) {
    throw new AppError(401, 'ACCOUNT_DISABLED', 'Doctor account is disabled');
  }

  const newAccessToken = await signAccessToken({
    doctorId: row.id,
    clinicId: row.clinic_id,
    email: row.email,
    role: row.role,
    fullName: row.full_name,
  });
  const newRefreshToken = await signRefreshToken(row.id);

  await withTransaction(async (client) => {
    await client.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [tokenRes.rows[0]!.id]);
    await client.query(
      `INSERT INTO refresh_tokens (doctor_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
      [row.id, hashToken(newRefreshToken)]
    );
  });

  return c.json({ accessToken: newAccessToken, refreshToken: newRefreshToken, doctor: mapDoctorProfile(row) }, 200);
});

const meRoute = createRoute({
  method: 'get',
  path: '/me',
  tags: ['Auth'],
  summary: 'Get authenticated doctor & clinic profile',
  security: [{ BearerAuth: [] }],
  middleware: [requireAuth] as const,
  responses: {
    200: { description: 'Profile', content: { 'application/json': { schema: DoctorProfileSchema } } },
  },
});

authRoutes.openapi(meRoute, async (c) => {
  const auth = c.get('auth');
  const row = await fetchDoctorById(auth.doctorId);
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'Doctor profile not found');
  }
  return c.json(mapDoctorProfile(row), 200);
});

const updateMeRoute = createRoute({
  method: 'patch',
  path: '/me',
  tags: ['Auth'],
  summary: 'Update doctor & clinic profile',
  security: [{ BearerAuth: [] }],
  middleware: [requireAuth] as const,
  request: {
    body: { content: { 'application/json': { schema: UpdateProfileSchema } } },
  },
  responses: {
    200: { description: 'Updated profile', content: { 'application/json': { schema: DoctorProfileSchema } } },
  },
});

authRoutes.openapi(updateMeRoute, async (c) => {
  const auth = c.get('auth');
  const body = c.req.valid('json');

  await withTransaction(async (client) => {
    if (body.clinicName !== undefined || body.clinicAddress !== undefined || body.clinicPhone !== undefined) {
      await client.query(
        `UPDATE clinics
         SET name = COALESCE($2, name),
             address = COALESCE($3, address),
             phone = COALESCE($4, phone),
             updated_at = NOW()
         WHERE id = $1`,
        [auth.clinicId, body.clinicName ?? null, body.clinicAddress ?? null, body.clinicPhone ?? null]
      );
    }

    await client.query(
      `UPDATE doctors
       SET full_name = COALESCE($2, full_name),
           specialty = COALESCE($3, specialty),
           qualifications = COALESCE($4, qualifications),
           license_number = COALESCE($5, license_number),
           phone = COALESCE($6, phone),
           signature_text = COALESCE($7, signature_text),
           signature_image_url = CASE WHEN $8::boolean THEN $9 ELSE signature_image_url END,
           updated_at = NOW()
       WHERE id = $1`,
      [
        auth.doctorId,
        body.fullName ?? null,
        body.specialty ?? null,
        body.qualifications ?? null,
        body.licenseNumber ?? null,
        body.phone ?? null,
        body.signatureText ?? null,
        body.signatureImageUrl !== undefined,
        body.signatureImageUrl ?? null,
      ]
    );

    await recordAuditLog(
      {
        clinicId: auth.clinicId,
        actorId: auth.doctorId,
        actorRole: auth.role,
        entityType: 'doctor',
        entityId: auth.doctorId,
        action: 'PROFILE_UPDATED',
      },
      client
    );
  });

  const updated = (await fetchDoctorById(auth.doctorId))!;
  return c.json(mapDoctorProfile(updated), 200);
});

const logoutRoute = createRoute({
  method: 'post',
  path: '/logout',
  tags: ['Auth'],
  summary: 'Revoke refresh token',
  request: {
    body: { content: { 'application/json': { schema: RefreshTokenSchema } } },
  },
  responses: {
    200: { description: 'Logged out', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
  },
});

authRoutes.openapi(logoutRoute, async (c) => {
  const { refreshToken } = c.req.valid('json');
  await pool.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1`, [
    hashToken(refreshToken),
  ]);
  return c.json({ ok: true }, 200);
});
