CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) UNIQUE,
  email_verified_at TIMESTAMPTZ,
  role VARCHAR(30) NOT NULL DEFAULT 'ADMIN',
  avatar_data TEXT,
  avatar_url TEXT,
  avatar_public_id TEXT,
  token_version INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hospital_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  logo_url TEXT,
  logo_public_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS doctors (
  id SERIAL PRIMARY KEY,
  ced VARCHAR(12) UNIQUE NOT NULL,
  name VARCHAR(120) UNIQUE NOT NULL,
  spec VARCHAR(80) NOT NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'En consulta',
  status_color VARCHAR(20) NOT NULL DEFAULT 'success',
  grad VARCHAR(30) NOT NULL DEFAULT 'grad-blue',
  ini VARCHAR(5) NOT NULL,
  photo_url TEXT,
  photo_public_id TEXT,
  base_patients INT NOT NULL DEFAULT 0,
  surgeries INT NOT NULL DEFAULT 0,
  shifts INT NOT NULL DEFAULT 0,
  extra_hours INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patients (
  id VARCHAR(20) PRIMARY KEY,
  ced VARCHAR(12) UNIQUE NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160),
  age INT NOT NULL CHECK (age >= 0 AND age <= 120),
  room VARCHAR(30) NOT NULL,
  prev_room VARCHAR(30),
  diag TEXT NOT NULL,
  doc_name VARCHAR(120) NOT NULL DEFAULT 'Sin asignar',
  prev_doc VARCHAR(120),
  doc_spec VARCHAR(80) NOT NULL DEFAULT '—',
  status VARCHAR(30) NOT NULL DEFAULT 'Estable',
  admission_type VARCHAR(30) NOT NULL DEFAULT 'Internado',
  added_today BOOLEAN NOT NULL DEFAULT FALSE,
  admit_label VARCHAR(40) NOT NULL,
  grad VARCHAR(30) NOT NULL DEFAULT 'grad-blue',
  ini VARCHAR(5) NOT NULL,
  symptoms TEXT NOT NULL DEFAULT 'Sin síntomas registrados.',
  meds JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pharmacy_items (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) UNIQUE NOT NULL,
  category VARCHAR(80) NOT NULL,
  stock INT NOT NULL CHECK (stock >= 0),
  max_stock INT NOT NULL CHECK (max_stock >= 1),
  exp_ym VARCHAR(7) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  event VARCHAR(60) NOT NULL,
  username VARCHAR(60) NOT NULL,
  ip VARCHAR(64) NOT NULL DEFAULT '—',
  detail TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'OK',
  log_type VARCHAR(20) NOT NULL DEFAULT 'info',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs (created_at DESC);

CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START 1000;

CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY,
  number VARCHAR(24) UNIQUE NOT NULL DEFAULT ('F-' || to_char(CURRENT_DATE, 'YYYYMM') || '-' || lpad(nextval('invoice_number_seq')::text, 4, '0')),
  patient_id VARCHAR(20) REFERENCES patients(id) ON DELETE SET NULL,
  patient VARCHAR(120) NOT NULL,
  concept VARCHAR(160) NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'Pendiente' CHECK (status IN ('Pendiente', 'Pagada')),
  issued_on DATE NOT NULL DEFAULT CURRENT_DATE,
  due_on DATE NOT NULL,
  paid_on DATE,
  cloudinary_public_id VARCHAR(255),
  pdf_uploaded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_due_on ON invoices (due_on);
CREATE INDEX IF NOT EXISTS idx_invoices_paid_on ON invoices (paid_on);
CREATE INDEX IF NOT EXISTS idx_invoices_patient_id ON invoices (patient_id);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  category VARCHAR(60) NOT NULL,
  concept VARCHAR(160) NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  incurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_incurred_on ON expenses (incurred_on);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_verification_user ON email_verification_tokens (user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens (user_id);
