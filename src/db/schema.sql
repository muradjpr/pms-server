CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Clinics (supports solo doctor today and multi-staff clinic tomorrow)
CREATE TABLE IF NOT EXISTS clinics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone VARCHAR(40) NOT NULL DEFAULT '',
  email VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Doctors & clinic staff
CREATE TABLE IF NOT EXISTS doctors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'doctor' CHECK (role IN ('doctor', 'assistant', 'admin')),
  specialty VARCHAR(160) NOT NULL DEFAULT 'General Medicine',
  qualifications VARCHAR(240) NOT NULL DEFAULT '',
  license_number VARCHAR(80) NOT NULL,
  phone VARCHAR(40) NOT NULL DEFAULT '',
  signature_text VARCHAR(200) NOT NULL DEFAULT '',
  signature_image_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_doctors_clinic_id ON doctors(clinic_id);

-- Refresh tokens (hashed at rest)
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_doctor_id ON refresh_tokens(doctor_id);

-- Patients
CREATE TABLE IF NOT EXISTS patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  created_by_doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
  full_name VARCHAR(160) NOT NULL,
  date_of_birth DATE,
  age_years INTEGER CHECK (age_years IS NULL OR (age_years >= 0 AND age_years <= 150)),
  gender VARCHAR(16) NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  phone VARCHAR(40) NOT NULL DEFAULT '',
  blood_group VARCHAR(10),
  allergies JSONB NOT NULL DEFAULT '[]'::jsonb,
  chronic_conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patients_clinic_name ON patients(clinic_id, LOWER(full_name));
CREATE INDEX IF NOT EXISTS idx_patients_clinic_phone ON patients(clinic_id, phone);

-- Seeded & clinic-custom medicine catalog
CREATE TABLE IF NOT EXISTS medicines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID REFERENCES clinics(id) ON DELETE CASCADE,
  brand_name VARCHAR(180) NOT NULL,
  generic_name VARCHAR(180) NOT NULL,
  drug_class VARCHAR(140) NOT NULL DEFAULT '',
  strength VARCHAR(80) NOT NULL DEFAULT '',
  dosage_form VARCHAR(40) NOT NULL CHECK (
    dosage_form IN ('tablet', 'capsule', 'syrup', 'injection', 'drops', 'inhaler', 'ointment', 'suspension', 'other')
  ),
  manufacturer VARCHAR(160) NOT NULL DEFAULT '',
  default_dosage VARCHAR(80) NOT NULL DEFAULT '1+0+1',
  default_duration VARCHAR(60) NOT NULL DEFAULT '5 days',
  default_meal_timing VARCHAR(40) NOT NULL DEFAULT 'After meal',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_medicines_brand_lower ON medicines(LOWER(brand_name));
CREATE INDEX IF NOT EXISTS idx_medicines_generic_lower ON medicines(LOWER(generic_name));
CREATE INDEX IF NOT EXISTS idx_medicines_clinic_id ON medicines(clinic_id);

-- Reusable prescription templates / favorite regimens
CREATE TABLE IF NOT EXISTS prescription_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(100) NOT NULL DEFAULT 'General',
  chief_complaints TEXT NOT NULL DEFAULT '',
  provisional_diagnosis TEXT NOT NULL DEFAULT '',
  clinical_notes TEXT NOT NULL DEFAULT '',
  advice TEXT NOT NULL DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_shared_with_clinic BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_templates_doctor_id ON prescription_templates(doctor_id);
CREATE INDEX IF NOT EXISTS idx_templates_clinic_id ON prescription_templates(clinic_id);

-- Prescriptions (with immutable snapshots on issue + idempotent offline sync key)
CREATE TABLE IF NOT EXISTS prescriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code VARCHAR(32) NOT NULL UNIQUE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  cloned_from_id UUID REFERENCES prescriptions(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'issued' CHECK (status IN ('draft', 'issued', 'cancelled')),
  client_offline_id VARCHAR(80),
  chief_complaints TEXT NOT NULL DEFAULT '',
  vitals JSONB NOT NULL DEFAULT '{}'::jsonb,
  provisional_diagnosis TEXT NOT NULL DEFAULT '',
  clinical_notes TEXT NOT NULL DEFAULT '',
  advice TEXT NOT NULL DEFAULT '',
  follow_up_date DATE,
  follow_up_notes TEXT NOT NULL DEFAULT '',
  safety_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  safety_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  safety_acknowledged_at TIMESTAMPTZ,
  doctor_snapshot JSONB,
  patient_snapshot JSONB,
  issued_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_prescriptions_offline_id
  ON prescriptions(doctor_id, client_offline_id)
  WHERE client_offline_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prescriptions_clinic_created ON prescriptions(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prescriptions_patient_created ON prescriptions(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prescriptions_follow_up ON prescriptions(clinic_id, follow_up_date)
  WHERE follow_up_date IS NOT NULL AND status = 'issued';

-- Prescription medicine line items (denormalized snapshot fields so catalog edits never alter historical Rx)
CREATE TABLE IF NOT EXISTS prescription_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medicine_id UUID REFERENCES medicines(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  brand_name VARCHAR(180) NOT NULL,
  generic_name VARCHAR(180) NOT NULL,
  drug_class VARCHAR(140) NOT NULL DEFAULT '',
  strength VARCHAR(80) NOT NULL DEFAULT '',
  dosage_form VARCHAR(40) NOT NULL DEFAULT 'tablet',
  dosage_frequency VARCHAR(80) NOT NULL,
  duration VARCHAR(60) NOT NULL,
  meal_timing VARCHAR(40) NOT NULL DEFAULT 'After meal',
  instructions TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prescription_items_rx_id ON prescription_items(prescription_id, sort_order);

-- Immutable audit trail (stores non-PHI operational metadata)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  actor_id UUID REFERENCES doctors(id) ON DELETE SET NULL,
  actor_role VARCHAR(32) NOT NULL DEFAULT 'doctor',
  entity_type VARCHAR(60) NOT NULL,
  entity_id UUID,
  action VARCHAR(60) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_clinic_created ON audit_logs(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
