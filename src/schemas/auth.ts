import { z } from '@hono/zod-openapi';

export const DoctorProfileSchema = z
  .object({
    id: z.string().uuid(),
    clinicId: z.string().uuid(),
    email: z.string().email(),
    fullName: z.string(),
    role: z.enum(['doctor', 'assistant', 'admin']),
    specialty: z.string(),
    qualifications: z.string(),
    licenseNumber: z.string(),
    phone: z.string(),
    signatureText: z.string(),
    signatureImageUrl: z.string().nullable(),
    clinic: z.object({
      id: z.string().uuid(),
      name: z.string(),
      address: z.string(),
      phone: z.string(),
      email: z.string().nullable(),
    }),
  })
  .openapi('DoctorProfile');

export const RegisterSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(8).max(128),
    fullName: z.string().min(2).max(160),
    specialty: z.string().min(2).max(160).default('General Medicine'),
    qualifications: z.string().max(240).default(''),
    licenseNumber: z.string().min(2).max(80),
    phone: z.string().max(40).default(''),
    signatureText: z.string().max(200).default(''),
    clinicName: z.string().min(2).max(200),
    clinicAddress: z.string().max(500).default(''),
    clinicPhone: z.string().max(40).default(''),
  })
  .openapi('RegisterRequest');

export const LoginSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(1),
  })
  .openapi('LoginRequest');

export const RefreshTokenSchema = z
  .object({
    refreshToken: z.string().min(10),
  })
  .openapi('RefreshTokenRequest');

export const AuthTokensResponseSchema = z
  .object({
    accessToken: z.string(),
    refreshToken: z.string(),
    doctor: DoctorProfileSchema,
  })
  .openapi('AuthTokensResponse');

export const UpdateProfileSchema = z
  .object({
    fullName: z.string().min(2).max(160).optional(),
    specialty: z.string().min(2).max(160).optional(),
    qualifications: z.string().max(240).optional(),
    licenseNumber: z.string().min(2).max(80).optional(),
    phone: z.string().max(40).optional(),
    signatureText: z.string().max(200).optional(),
    signatureImageUrl: z.string().max(500000).nullable().optional(),
    clinicName: z.string().min(2).max(200).optional(),
    clinicAddress: z.string().max(500).optional(),
    clinicPhone: z.string().max(40).optional(),
  })
  .openapi('UpdateProfileRequest');
