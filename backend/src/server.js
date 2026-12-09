import 'dotenv/config';
import { randomUUID, randomBytes, createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import { pool, query } from './db.js';
import { buildInvoicePdf } from './invoicePdf.js';
import {
  isCloudinaryConfigured,
  mediaFolder,
  uploadImage,
  validateImageBytes,
  uploadInvoicePdf,
  downloadPrivatePdf
} from './cloudinary.js';
import { isMailConfigured, sendMail, verifyMail, mailFromAddress } from './mailer.js';
import { planReassignment, OFF_DUTY } from './assign.js';
import { verificationEmail, passwordResetEmail, testEmail, invoiceEmail } from './mailTemplates.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || (IS_PROD ? '' : 'dev_only_change_this_jwt_secret');
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'MediCore2026';
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const APP_PUBLIC_URL = String(process.env.APP_PUBLIC_URL || 'http://localhost:3000').replace(/\/+$/, '');
const JWT_ISSUER = 'medicore-his';
const JWT_AUDIENCE = 'medicore-his-web';
const cop = (n) => '$ ' + (Number(n) || 0).toLocaleString('es-CO', { maximumFractionDigits: 0 });
const KNOWN_DEFAULT_SECRETS = new Set([
  'cambia_este_secreto_jwt_en_produccion_2026',
  'change_this_jwt_secret_in_production',
  'dev_only_change_this_jwt_secret'
]);
const KNOWN_DEFAULT_PASSWORDS = new Set(['MediCore2026']);
const CORS_ORIGIN = String(process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (!JWT_SECRET) {
  console.error('Fatal: define JWT_SECRET cuando NODE_ENV=production.');
  process.exit(1);
}
if (IS_PROD && (KNOWN_DEFAULT_SECRETS.has(JWT_SECRET) || JWT_SECRET.length < 32)) {
  console.error('Fatal: define un JWT_SECRET seguro (mínimo 32 caracteres y distinto del de ejemplo).');
  process.exit(1);
}
if (IS_PROD && (KNOWN_DEFAULT_PASSWORDS.has(ADMIN_PASS) || ADMIN_PASS.length < 12)) {
  console.error('Fatal: define un ADMIN_PASS seguro (mínimo 12 caracteres y distinto del de ejemplo).');
  process.exit(1);
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const wrap = (fn) => (req, res, next) => {
  try {
    return Promise.resolve(fn(req, res, next)).catch(next);
  } catch (err) {
    return next(err);
  }
};
for (const method of HTTP_METHODS) {
  const original = app[method].bind(app);
  app[method] = (routePath, ...handlers) => {
    if (!handlers.length) return original(routePath);
    return original(routePath, ...handlers.map((h) => (typeof h === 'function' && h.length < 4 ? wrap(h) : h)));
  };
}

app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors(CORS_ORIGIN.length ? { origin: CORS_ORIGIN } : { origin: false }));
app.use(express.json({ limit: '2mb' }));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de inicio de sesión. Intenta más tarde.' }
});
const recoveryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas solicitudes. Intenta de nuevo más tarde.' }
});
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCK_MINUTES = 15;
const DUMMY_HASH = bcrypt.hashSync('medicore-dummy-password', 10);

const SIN = 'Sin asignar';
const CED_MIN = 6;
const CED_MAX = 12;
const NAME_RE = /^\p{L}+(?: \p{L}+)*$/u;
const DNAME_RE = /^(?:Dra?\. )?\p{L}+(?: \p{L}+)*$/iu;
const SC = {
  'En cirugía': 'danger',
  'En quirófano': 'warning',
  'En consulta': 'success',
  'Fuera de turno': 'muted'
};
const GR = ['grad-blue', 'grad-green', 'grad-violet', 'grad-teal', 'grad-amber', 'grad-rose'];

const cleanName = (x) => String(x || '').normalize('NFC').trim().replace(/\s+/g, ' ');
const initials = (n) => n.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '--';

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '—';
}

async function addLog(event, detail, type = 'info', { username = 'admin', ip = '—', status = 'OK' } = {}) {
  await query(
    `INSERT INTO audit_logs (event, username, ip, detail, status, log_type)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [event, username, ip, detail, status, type]
  );
}

async function doctorAvailabilityError(docName) {
  if (!docName || docName === SIN) return null;
  const { rows } = await query('SELECT status FROM doctors WHERE name = $1', [docName]);
  if (rows.length && rows[0].status === OFF_DUTY) {
    return 'El médico está fuera de turno y no puede recibir pacientes.';
  }
  return null;
}

async function redistributeDoctorPatients(doctorName, { username = 'system', ip = '—' } = {}) {
  const docsRes = await query('SELECT id, name, spec, status FROM doctors WHERE name <> $1', [doctorName]);
  const patsRes = await query(`SELECT id, name, status, doc_name FROM patients WHERE status <> 'Alta médica'`);
  const doctorsList = docsRes.rows.map((d) => ({ id: d.id, name: d.name, status: d.status }));
  const specByName = new Map(docsRes.rows.map((d) => [d.name, d.spec]));
  const patientsList = patsRes.rows.map((p) => ({ id: p.id, name: p.name, status: p.status, doc: p.doc_name }));
  const plan = planReassignment(patientsList, doctorsList, doctorName);
  const affected = patientsList.filter((p) => p.doc === doctorName);

  for (const item of plan) {
    const patient = affected.find((p) => p.id === item.id);
    const patientName = patient ? patient.name : item.id;
    if (item.to) {
      await query(
        `UPDATE patients SET doc_name = $1, doc_spec = $2, prev_doc = NULL WHERE id = $3`,
        [item.to, specByName.get(item.to) || '—', item.id]
      );
    } else {
      await query(
        `UPDATE patients SET doc_name = $1, doc_spec = '—', prev_doc = $2 WHERE id = $3`,
        [SIN, doctorName, item.id]
      );
    }
    await addLog(
      'PATIENT_REASSIGNED',
      `${item.id} · ${patientName} · ${doctorName} → ${item.to || SIN}`,
      item.to ? 'info' : 'warning',
      { username, ip }
    );
  }
  return plan.length;
}

function fmtAdmitNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function mapPatient(r) {
  return {
    id: r.id,
    ced: r.ced,
    name: r.name,
    email: r.email || null,
    age: r.age,
    room: r.room,
    prevRoom: r.prev_room,
    diag: r.diag,
    doc: r.doc_name,
    prevDoc: r.prev_doc,
    docSpec: r.doc_spec,
    status: r.status,
    type: r.admission_type,
    added: r.added_today,
    admit: r.admit_label,
    grad: r.grad,
    ini: r.ini,
    photo: r.photo_url || null,
    symptoms: r.symptoms,
    meds: Array.isArray(r.meds) ? r.meds : []
  };
}

function mapDoctor(r) {
  return {
    id: r.id,
    ced: r.ced,
    name: r.name,
    spec: r.spec,
    status: r.status,
    statusColor: r.status_color,
    grad: r.grad,
    ini: r.ini,
    photo: r.photo_url || null,
    base: r.base_patients,
    surgeries: r.surgeries,
    shifts: r.shifts,
    extra: r.extra_hours
  };
}

function mapInventory(r) {
  return {
    id: r.id,
    name: r.name,
    cat: r.category,
    stock: r.stock,
    max: r.max_stock,
    exp: r.exp_ym
  };
}

function dateStr(d) {
  if (d == null) return null;
  if (typeof d === 'string') return d.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayStr() {
  return dateStr(new Date());
}

function isDateStr(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !Number.isNaN(new Date(`${s}T00:00:00`).getTime());
}

function mapInvoice(r) {
  const status = r.status;
  const dueOn = dateStr(r.due_on);
  return {
    id: r.id,
    number: r.number,
    patientId: r.patient_id || null,
    patient: r.patient,
    concept: r.concept,
    amount: Number(r.amount),
    status,
    issuedOn: dateStr(r.issued_on),
    dueOn,
    paidOn: dateStr(r.paid_on),
    overdue: status === 'Pendiente' && dueOn != null && dueOn < todayStr()
  };
}

function mapExpense(r) {
  return {
    id: r.id,
    category: r.category,
    concept: r.concept,
    amount: Number(r.amount),
    incurredOn: dateStr(r.incurred_on)
  };
}

const FIN_CATS = ['Nómina', 'Suministros', 'Mantenimiento', 'Servicios', 'Otros'];

async function ensureHardeningSchema() {
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_data TEXT');
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT');
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_public_id TEXT');
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(160)');
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ');
  await query('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users (LOWER(email)) WHERE email IS NOT NULL');
  await query('ALTER TABLE patients ADD COLUMN IF NOT EXISTS email VARCHAR(160)');
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0');
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0');
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ');
  await query('ALTER TABLE doctors ADD COLUMN IF NOT EXISTS photo_url TEXT');
  await query('ALTER TABLE doctors ADD COLUMN IF NOT EXISTS photo_public_id TEXT');
  await query('ALTER TABLE patients ADD COLUMN IF NOT EXISTS photo_url TEXT');
  await query('ALTER TABLE patients ADD COLUMN IF NOT EXISTS photo_public_id TEXT');
  await query(`CREATE TABLE IF NOT EXISTS hospital_settings (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    logo_url TEXT,
    logo_public_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await query('INSERT INTO hospital_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
  await query(`CREATE TABLE IF NOT EXISTS email_verification_tokens (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash CHAR(64) UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await query('CREATE INDEX IF NOT EXISTS idx_email_verification_user ON email_verification_tokens (user_id)');
  await query(`CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash CHAR(64) UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await query('CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens (user_id)');
}

async function ensureFinanceSchema() {
  await query('CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START 1000');
  await query(`CREATE TABLE IF NOT EXISTS invoices (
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
  )`);
  await query('ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cloudinary_public_id VARCHAR(255)');
  await query('ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pdf_uploaded_at TIMESTAMPTZ');
  const hasPatientId = await query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'patient_id'`
  );
  if (!hasPatientId.rows.length) {
    await query('ALTER TABLE invoices ADD COLUMN patient_id VARCHAR(20) REFERENCES patients(id) ON DELETE SET NULL');
    await query(`UPDATE invoices i SET patient_id = p.id
      FROM patients p
      WHERE i.patient_id IS NULL AND p.name = i.patient
        AND (SELECT count(*) FROM patients p2 WHERE p2.name = i.patient) = 1`);
  }
  await query('CREATE INDEX IF NOT EXISTS idx_invoices_due_on ON invoices (due_on)');
  await query('CREATE INDEX IF NOT EXISTS idx_invoices_paid_on ON invoices (paid_on)');
  await query('CREATE INDEX IF NOT EXISTS idx_invoices_patient_id ON invoices (patient_id)');
  await query(`CREATE TABLE IF NOT EXISTS expenses (
    id SERIAL PRIMARY KEY,
    category VARCHAR(60) NOT NULL,
    concept VARCHAR(160) NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    incurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await query('CREATE INDEX IF NOT EXISTS idx_expenses_incurred_on ON expenses (incurred_on)');
}

async function ensureAdminUser() {
  const cur = await query('SELECT id, password_hash, email FROM users WHERE username = $1', [ADMIN_USER]);
  if (!cur.rows.length) {
    const hash = await bcrypt.hash(ADMIN_PASS, 10);
    await query(
      `INSERT INTO users (username, password_hash, full_name, role, email, email_verified_at)
       VALUES ($1, $2, $3, 'ADMIN', $4, CASE WHEN $4::varchar IS NULL THEN NULL ELSE NOW() END)`,
      [ADMIN_USER, hash, 'Dra. Ramírez', ADMIN_EMAIL || null]
    );
    return;
  }
  if (ADMIN_EMAIL && !cur.rows[0].email) {
    await query('UPDATE users SET email = $2, email_verified_at = NOW() WHERE id = $1', [cur.rows[0].id, ADMIN_EMAIL]);
  }
  const samePassword = await bcrypt.compare(ADMIN_PASS, cur.rows[0].password_hash);
  if (samePassword) return;
  const hash = await bcrypt.hash(ADMIN_PASS, 10);
  await query(
    `UPDATE users
     SET password_hash = $2, token_version = token_version + 1, failed_attempts = 0, locked_until = NULL
     WHERE id = $1`,
    [cur.rows[0].id, hash]
  );
}

async function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'No autenticado' });
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE
    });
  } catch {
    return res.status(401).json({ error: 'Token inválido o expirado' });
  }
  try {
    const { rows } = await query('SELECT username, full_name, email, email_verified_at, role, avatar_data, avatar_url, token_version FROM users WHERE id = $1', [payload.sub]);
    if (!rows.length || Number(rows[0].token_version) !== Number(payload.tv)) {
      return res.status(401).json({ error: 'Sesión cerrada. Inicia sesión de nuevo.' });
    }
    req.user = {
      ...payload,
      id: payload.sub,
      username: rows[0].username,
      fullName: rows[0].full_name,
      email: rows[0].email || null,
      emailVerified: Boolean(rows[0].email_verified_at),
      role: rows[0].role,
      avatar: rows[0].avatar_url || rows[0].avatar_data || null
    };
    next();
  } catch (err) {
    next(err);
  }
}

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'ADMIN') return res.status(403).json({ error: 'No autorizado.' });
  return next();
};

const AVATAR_MAX_BYTES = 1536 * 1024;
const AVATAR_DATA_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function parseAvatarData(raw) {
  const value = String(raw || '').trim();
  if (!value) return { avatar: null };
  if (value.length > 2100000) return { error: 'La foto es demasiado grande.' };
  const match = AVATAR_DATA_RE.exec(value);
  if (!match) return { error: 'La foto debe ser JPG, PNG o WebP.' };
  const buf = Buffer.from(match[2], 'base64');
  if (!buf.length || buf.length > AVATAR_MAX_BYTES) {
    return { error: 'La foto supera el tamaño permitido (1.5 MB).' };
  }
  const mime = match[1];
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const webp = buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if ((mime === 'jpeg' && !jpeg) || (mime === 'png' && !png) || (mime === 'webp' && !webp)) {
    return { error: 'El contenido de la foto no coincide con su formato.' };
  }
  return { avatar: value };
}

function mapUser(r) {
  return {
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    email: r.email || null,
    emailVerified: Boolean(r.email_verified_at),
    role: r.role,
    avatar: r.avatar_url || r.avatar_data || null,
    createdAt: r.created_at
  };
}

async function checkIdentity({ name, ced, isDoctor = false, selfPatientId = null, selfDoctorId = null }) {
  const core = isDoctor ? name.replace(/^Dra?\. /i, '') : name;
  if (!(isDoctor ? DNAME_RE : NAME_RE).test(name) || core.replace(/[^\p{L}]/gu, '').length < 2 || /^dra?$/i.test(core)) {
    return isDoctor
      ? 'El nombre solo puede contener letras y espacios (opcionalmente “Dr.” o “Dra.” al inicio).'
      : 'El nombre solo puede contener letras y espacios: sin números ni símbolos.';
  }
  if (!ced) return 'La cédula es obligatoria.';
  if (!/^\d+$/.test(ced) || ced.length < CED_MIN || ced.length > CED_MAX) {
    return `La cédula debe contener solo números (${CED_MIN} a ${CED_MAX} dígitos).`;
  }
  const pRes = await query('SELECT id, name FROM patients WHERE ced = $1', [ced]);
  if (pRes.rows.length && pRes.rows[0].id !== selfPatientId) {
    return `Esa cédula ya está registrada (paciente: ${pRes.rows[0].name}).`;
  }
  const dRes = await query('SELECT id, name FROM doctors WHERE ced = $1', [ced]);
  if (dRes.rows.length && dRes.rows[0].id !== selfDoctorId) {
    return `Esa cédula ya está registrada (médico: ${dRes.rows[0].name}).`;
  }
  return null;
}

function validEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160 ? email : null;
}

function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

function newToken() {
  return randomBytes(32).toString('base64url');
}

let brandLogoCache = { url: null, value: null, at: 0 };

async function getBrandLogo() {
  let logoUrl = null;
  try {
    const { rows } = await query('SELECT logo_url FROM hospital_settings WHERE id = 1');
    logoUrl = rows.length ? rows[0].logo_url : null;
  } catch {
    return null;
  }
  if (!logoUrl) return null;
  const now = Date.now();
  if (brandLogoCache.url === logoUrl && now - brandLogoCache.at < 5 * 60 * 1000) {
    return brandLogoCache.value;
  }
  let value = { url: logoUrl, buffer: null, contentType: null, cid: null, alt: 'Hospital San Rafael' };
  try {
    const res = await fetch(logoUrl, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error('No se pudo descargar el logo.');
    const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^image\//i.test(contentType)) throw new Error('El logo no es una imagen.');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) throw new Error('Logo fuera de rango.');
    value = { url: logoUrl, buffer, contentType, cid: 'brand-logo', alt: 'Hospital San Rafael' };
  } catch {
    value = { url: logoUrl, buffer: null, contentType: null, cid: null, alt: 'Hospital San Rafael' };
  }
  brandLogoCache = { url: logoUrl, value, at: now };
  return value;
}

function logoAttachments(logo) {
  if (!logo?.buffer || !logo?.cid) return [];
  const ext = /jpeg|jpg/i.test(logo.contentType || '') ? 'jpg' : /png/i.test(logo.contentType || '') ? 'png' : 'img';
  return [{ filename: `logo.${ext}`, content: logo.buffer, contentType: logo.contentType, cid: logo.cid }];
}

async function sendVerificationEmail(user) {
  if (!user?.email || !isMailConfigured()) return false;
  const token = newToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await query('DELETE FROM email_verification_tokens WHERE user_id = $1 AND used_at IS NULL', [user.id]);
  const ins = await query(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3) RETURNING id`,
    [user.id, tokenHash, expiresAt]
  );
  const url = `${APP_PUBLIC_URL}/?verify=${encodeURIComponent(token)}`;
  try {
    const logo = await getBrandLogo();
    await sendMail({
      to: user.email,
      ...verificationEmail({ name: user.full_name || user.username, url, logo }),
      attachments: logoAttachments(logo)
    });
    return true;
  } catch (err) {
    await query('DELETE FROM email_verification_tokens WHERE id = $1', [ins.rows[0].id]);
    throw err;
  }
}

async function sendPasswordResetEmail(user) {
  if (!user?.email || !isMailConfigured()) return false;
  const token = newToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await query('DELETE FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL', [user.id]);
  const ins = await query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3) RETURNING id`,
    [user.id, tokenHash, expiresAt]
  );
  const url = `${APP_PUBLIC_URL}/?reset=${encodeURIComponent(token)}`;
  try {
    const logo = await getBrandLogo();
    await sendMail({
      to: user.email,
      ...passwordResetEmail({ name: user.full_name || user.username, url, logo }),
      attachments: logoAttachments(logo)
    });
    return true;
  } catch (err) {
    await query('DELETE FROM password_reset_tokens WHERE id = $1', [ins.rows[0].id]);
    throw err;
  }
}

/* ==================== RUTAS DE SALUD Y AUTH ==================== */
app.get('/api/v1/health', async (_req, res) => {
  try {
    await query('SELECT 1');
    res.json({ ok: true, db: 'connected' });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(500).json({ ok: false, error: 'Base de datos no disponible.' });
  }
});

app.post('/api/v1/auth/login', loginLimiter, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const ip = clientIp(req);

  const uRes = await query(
    `SELECT id, username, password_hash, full_name, email, email_verified_at, role, avatar_data, avatar_url, token_version, failed_attempts, locked_until
     FROM users WHERE username = $1`,
    [username]
  );
  const user = uRes.rows[0];

  if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    await addLog('LOGIN_BLOCKED', `Cuenta bloqueada por ${LOGIN_LOCK_MINUTES} minutos`, 'warning', {
      username,
      ip,
      status: 'FAIL'
    });
    return res.status(429).json({ error: `Demasiados intentos fallidos. Intenta de nuevo en ${LOGIN_LOCK_MINUTES} minutos.` });
  }

  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

  if (!ok) {
    if (user) {
      const attempts = Number(user.failed_attempts) + 1;
      if (attempts >= MAX_LOGIN_ATTEMPTS) {
        await query(
          `UPDATE users SET failed_attempts = 0, locked_until = NOW() + ($2 || ' minutes')::interval WHERE id = $1`,
          [user.id, String(LOGIN_LOCK_MINUTES)]
        );
      } else {
        await query('UPDATE users SET failed_attempts = $2 WHERE id = $1', [user.id, attempts]);
      }
    }
    await addLog('LOGIN_FAILED', 'Credenciales inválidas', 'danger', {
      username: username.slice(0, 40) || '(vacío)',
      ip,
      status: 'FAIL'
    });
    return res.status(401).json({ error: 'Credenciales inválidas.' });
  }

  if (user.email && isMailConfigured() && !user.email_verified_at) {
    return res.status(403).json({
      error: 'Debes verificar tu correo antes de ingresar.',
      code: 'EMAIL_NOT_VERIFIED',
      email: user.email
    });
  }

  await query('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1', [user.id]);
  const token = jwt.sign(
    { sub: user.id, username: user.username, role: user.role, tv: Number(user.token_version) },
    JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: '8h',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      jwtid: randomUUID()
    }
  );
  await addLog('LOGIN_SUCCESS', 'Inicio de sesión correcto', 'success', {
    username: user.username,
    ip,
    status: 'OK'
  });
  res.json({ token, user: { id: user.id, username: user.username, fullName: user.full_name, email: user.email || null, emailVerified: Boolean(user.email_verified_at), role: user.role, avatar: user.avatar_url || user.avatar_data || null } });
});

app.get('/api/v1/auth/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

app.post('/api/v1/auth/logout', authMiddleware, async (req, res) => {
  await query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.user.sub]);
  await addLog('LOGOUT', 'Cierre de sesión manual', 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

app.post('/api/v1/auth/verify-email', async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!token) return res.status(400).json({ error: 'El enlace de verificación es obligatorio.' });
  const { rows } = await query(
    `SELECT id, user_id FROM email_verification_tokens
     WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()`,
    [hashToken(token)]
  );
  if (!rows.length) {
    return res.status(400).json({ error: 'El enlace de verificación venció o ya se usó.' });
  }
  const consumed = await query(
    'UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1 AND used_at IS NULL RETURNING user_id',
    [rows[0].id]
  );
  if (!consumed.rows.length) {
    return res.status(400).json({ error: 'El enlace de verificación venció o ya se usó.' });
  }
  const user = await query(
    'UPDATE users SET email_verified_at = NOW() WHERE id = $1 RETURNING email',
    [consumed.rows[0].user_id]
  );
  res.json({ email: user.rows[0]?.email || null, verified: true });
});

app.post('/api/v1/auth/verify-email/resend', recoveryLimiter, async (req, res) => {
  const email = validEmail(req.body?.email);
  if (email) {
    const { rows } = await query(
      'SELECT id, username, full_name, email FROM users WHERE LOWER(email) = $1 AND email_verified_at IS NULL',
      [email]
    );
    if (rows.length) {
      await sendVerificationEmail(rows[0]).catch((err) => {
        console.warn('No se pudo reenviar la verificación:', err.message);
      });
    }
  }
  res.status(202).json({ message: 'Si el correo está pendiente, enviamos un nuevo enlace de verificación.' });
});

app.post('/api/v1/auth/password/forgot', recoveryLimiter, async (req, res) => {
  const email = validEmail(req.body?.email);
  if (email) {
    const { rows } = await query(
      'SELECT id, username, full_name, email FROM users WHERE LOWER(email) = $1',
      [email]
    );
    if (rows.length) {
      await sendPasswordResetEmail(rows[0]).catch((err) => {
        console.warn('No se pudo enviar el enlace de recuperación:', err.message);
      });
    }
  }
  res.status(202).json({ message: 'Si el correo está registrado, enviamos un enlace para restablecer la contraseña.' });
});

app.post('/api/v1/auth/password/reset', async (req, res) => {
  const token = String(req.body?.token || '').trim();
  const password = String(req.body?.password || '');
  if (!token) return res.status(400).json({ error: 'El enlace de recuperación es obligatorio.' });
  if (password.length < 12 || password.length > 72) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 12 y 72 caracteres.' });
  }
  const { rows } = await query(
    `SELECT id, user_id FROM password_reset_tokens
     WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()`,
    [hashToken(token)]
  );
  if (!rows.length) {
    return res.status(400).json({ error: 'El enlace de restablecimiento venció o ya se usó.' });
  }
  const consumed = await query(
    'UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1 AND used_at IS NULL RETURNING user_id',
    [rows[0].id]
  );
  if (!consumed.rows.length) {
    return res.status(400).json({ error: 'El enlace de restablecimiento venció o ya se usó.' });
  }
  const hash = await bcrypt.hash(password, 10);
  await query(
    `UPDATE users SET password_hash = $1, token_version = token_version + 1,
       failed_attempts = 0, locked_until = NULL,
       email_verified_at = COALESCE(email_verified_at, NOW())
     WHERE id = $2`,
    [hash, consumed.rows[0].user_id]
  );
  await query('UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [consumed.rows[0].user_id]);
  res.json({ ok: true });
});

app.get('/api/v1/system/mail', authMiddleware, requireAdmin, (_req, res) => {
  res.json({ configured: isMailConfigured() });
});

app.post('/api/v1/system/test-email', authMiddleware, requireAdmin, async (req, res) => {
  const to = validEmail(req.body?.to) || req.user.email;
  if (!to) return res.status(400).json({ error: 'Indica un correo de destino.' });
  if (!isMailConfigured()) return res.status(503).json({ error: 'SMTP no está configurado.' });
  try {
    const logo = await getBrandLogo();
    await sendMail({
      to,
      ...testEmail({
        to,
        from: mailFromAddress() || process.env.SMTP_USER || '',
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port: process.env.SMTP_PORT || '587',
        when: new Date().toLocaleString('es-CO', { dateStyle: 'long', timeStyle: 'short' }),
        logo,
        appUrl: APP_PUBLIC_URL
      }),
      attachments: logoAttachments(logo)
    });
    res.json({ ok: true, to });
  } catch {
    res.status(502).json({ error: 'No se pudo enviar el correo de prueba.' });
  }
});

app.get('/api/v1/public/branding', async (_req, res) => {
  const { rows } = await query('SELECT logo_url FROM hospital_settings WHERE id = 1');
  res.json({ logoUrl: rows.length ? rows[0].logo_url : null });
});

app.put('/api/v1/settings/logo', authMiddleware, requireAdmin, upload.single('logo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Selecciona una imagen.' });
  const image = validateImageBytes(req.file.buffer);
  if (image.error) return res.status(400).json({ error: image.error });
  if (!isCloudinaryConfigured()) return res.status(503).json({ error: 'Cloudinary no está configurado.' });

  try {
    const stored = await uploadImage(image.buffer, image.contentType, mediaFolder('hospital/logo'), 'logo');
    if (!stored.secureUrl) return res.status(502).json({ error: 'Cloudinary no devolvió la URL del logo.' });
    await query(
      `INSERT INTO hospital_settings (id, logo_url, logo_public_id, updated_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET logo_url = EXCLUDED.logo_url,
         logo_public_id = EXCLUDED.logo_public_id, updated_at = NOW()`,
      [stored.secureUrl, stored.publicId]
    );
    await addLog('HOSPITAL_LOGO', 'Logo del hospital actualizado', 'info', {
      username: req.user.username,
      ip: clientIp(req)
    });
    res.json({ logoUrl: stored.secureUrl });
  } catch {
    return res.status(502).json({ error: 'No se pudo subir el logo a Cloudinary.' });
  }
});

app.delete('/api/v1/settings/logo', authMiddleware, requireAdmin, async (req, res) => {
  await query('UPDATE hospital_settings SET logo_url = NULL, logo_public_id = NULL, updated_at = NOW() WHERE id = 1');
  await addLog('HOSPITAL_LOGO', 'Logo del hospital restablecido', 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

/* ==================== CUENTAS ==================== */
app.get('/api/v1/users', authMiddleware, requireAdmin, async (_req, res) => {
  const { rows } = await query(
    'SELECT id, username, full_name, email, email_verified_at, role, avatar_data, avatar_url, created_at FROM users ORDER BY id ASC'
  );
  res.json({ items: rows.map(mapUser) });
});

app.post('/api/v1/users', authMiddleware, requireAdmin, upload.single('avatar'), async (req, res) => {
  const b = req.body || {};
  const fullName = cleanName(b.fullName);
  const username = String(b.username || '').trim().toLowerCase();
  const password = String(b.password || '');
  const ip = clientIp(req);

  const core = fullName.replace(/^Dra?\. /i, '');
  if (!DNAME_RE.test(fullName) || core.replace(/[^\p{L}]/gu, '').length < 2 || fullName.length > 120) {
    return res.status(400).json({ error: 'El nombre completo solo puede contener letras y espacios (2–120 caracteres).' });
  }
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    return res.status(400).json({ error: 'El usuario debe tener 3–32 caracteres: minúsculas, números, punto, guion o guion bajo.' });
  }
  if (password.length < 12 || password.length > 72) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 12 y 72 caracteres.' });
  }
  const email = validEmail(b.email);
  if (String(b.email || '').trim() && !email) {
    return res.status(400).json({ error: 'Indica un correo válido.' });
  }

  let avatarUrl = null;
  let avatarPublicId = null;
  let avatarData = null;
  if (req.file) {
    const image = validateImageBytes(req.file.buffer);
    if (image.error) return res.status(400).json({ error: image.error });
    if (!isCloudinaryConfigured()) return res.status(503).json({ error: 'Cloudinary no está configurado.' });
    try {
      const stored = await uploadImage(image.buffer, image.contentType, mediaFolder('users/avatars'), 'avatar');
      avatarUrl = stored.secureUrl;
      avatarPublicId = stored.publicId;
      if (!avatarUrl) return res.status(502).json({ error: 'Cloudinary no devolvió la URL de la foto.' });
    } catch {
      return res.status(502).json({ error: 'No se pudo subir la foto a Cloudinary.' });
    }
  } else {
    const parsedAvatar = parseAvatarData(b.avatar);
    if (parsedAvatar.error) return res.status(400).json({ error: parsedAvatar.error });
    avatarData = parsedAvatar.avatar;
  }

  const exists = await query('SELECT id FROM users WHERE username = $1', [username]);
  if (exists.rows.length) return res.status(409).json({ error: 'Ese usuario ya existe.' });
  if (email) {
    const emailExists = await query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (emailExists.rows.length) return res.status(409).json({ error: 'Ese correo ya está registrado.' });
  }

  const hash = await bcrypt.hash(password, 10);
  const emailNeedsVerification = Boolean(email && isMailConfigured());
  let inserted;
  try {
    inserted = await query(
      `INSERT INTO users (username, password_hash, full_name, role, email, email_verified_at, avatar_data, avatar_url, avatar_public_id)
       VALUES ($1, $2, $3, 'ADMIN', $4, CASE WHEN $4::varchar IS NULL OR $7::boolean THEN NULL ELSE NOW() END, $5, $6, $8)
       RETURNING id`,
      [username, hash, fullName, email || null, avatarData, avatarUrl, emailNeedsVerification, avatarPublicId]
    );
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ese usuario ya existe.' });
    throw err;
  }

  let verificationSent = false;
  if (emailNeedsVerification) {
    try {
      verificationSent = await sendVerificationEmail({
        id: inserted.rows[0].id,
        username,
        full_name: fullName,
        email
      });
    } catch (err) {
      console.warn('No se pudo enviar la verificación:', err.message);
    }
  }

  await addLog('USER_CREATED', `Cuenta administrativa creada para ${username}`, 'success', {
    username: req.user.username,
    ip
  });
  res.status(201).json({ id: inserted.rows[0].id, avatar: avatarUrl || avatarData, verificationSent });
});

app.put('/api/v1/users/:id', authMiddleware, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Usuario inválido.' });
  const { rows } = await query('SELECT id, username, full_name, email, email_verified_at FROM users WHERE id = $1', [id]);
  if (!rows.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
  const cur = rows[0];

  const b = req.body || {};
  const fullName = b.fullName !== undefined ? cleanName(b.fullName) : (cur.full_name || '');
  const core = fullName.replace(/^Dra?\. /i, '');
  if (!DNAME_RE.test(fullName) || core.replace(/[^\p{L}]/gu, '').length < 2 || fullName.length > 120) {
    return res.status(400).json({ error: 'El nombre completo solo puede contener letras y espacios (2–120 caracteres).' });
  }

  const rawEmail = b.email !== undefined ? String(b.email || '').trim().toLowerCase() : (cur.email || '');
  const email = validEmail(rawEmail);
  if (rawEmail && !email) return res.status(400).json({ error: 'Indica un correo válido.' });

  const emailChanged = (cur.email || '') !== (email || '');
  if (emailChanged && email) {
    const dup = await query('SELECT id FROM users WHERE LOWER(email) = $1 AND id <> $2', [email, id]);
    if (dup.rows.length) return res.status(409).json({ error: 'Ese correo ya está registrado.' });
  }

  const needsVerification = Boolean(emailChanged && email && isMailConfigured());
  const verifiedAt = emailChanged ? (needsVerification ? null : new Date()) : cur.email_verified_at;

  await query(
    'UPDATE users SET full_name = $1, email = $2, email_verified_at = $3 WHERE id = $4',
    [fullName, email || null, verifiedAt, id]
  );

  let verificationSent = false;
  if (needsVerification) {
    try {
      verificationSent = await sendVerificationEmail({
        id: cur.id,
        username: cur.username,
        full_name: fullName,
        email
      });
    } catch (err) {
      console.warn('No se pudo enviar la verificación:', err.message);
    }
  }

  await addLog('USER_UPDATED', `${cur.username}${emailChanged ? ' · correo actualizado' : ''}`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true, id, verificationSent, emailVerified: Boolean(verifiedAt) });
});

async function replaceUserAvatar(req, res, userId) {
  if (!req.file) return res.status(400).json({ error: 'Selecciona una imagen.' });
  const image = validateImageBytes(req.file.buffer);
  if (image.error) return res.status(400).json({ error: image.error });
  if (!isCloudinaryConfigured()) return res.status(503).json({ error: 'Cloudinary no está configurado.' });

  try {
    const stored = await uploadImage(image.buffer, image.contentType, mediaFolder('users/avatars'), 'avatar');
    if (!stored.secureUrl) return res.status(502).json({ error: 'Cloudinary no devolvió la URL de la foto.' });
    const { rows } = await query(
      'UPDATE users SET avatar_url = $1, avatar_public_id = $2, avatar_data = NULL WHERE id = $3 RETURNING id',
      [stored.secureUrl, stored.publicId, userId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
    res.json({ avatar: stored.secureUrl });
  } catch {
    return res.status(502).json({ error: 'No se pudo subir la foto a Cloudinary.' });
  }
}

async function clearUserAvatar(req, res, userId) {
  const { rows } = await query(
    'UPDATE users SET avatar_url = NULL, avatar_public_id = NULL, avatar_data = NULL WHERE id = $1 RETURNING id',
    [userId]
  );
  if (!rows.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
  res.json({ ok: true });
}

app.put('/api/v1/users/me/avatar', authMiddleware, upload.single('avatar'), async (req, res) => {
  await replaceUserAvatar(req, res, req.user.sub);
});

app.delete('/api/v1/users/me/avatar', authMiddleware, async (req, res) => {
  await clearUserAvatar(req, res, req.user.sub);
});

app.put('/api/v1/users/:id/avatar', authMiddleware, requireAdmin, upload.single('avatar'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Usuario inválido.' });
  await replaceUserAvatar(req, res, id);
});

app.delete('/api/v1/users/:id/avatar', authMiddleware, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Usuario inválido.' });
  await clearUserAvatar(req, res, id);
});

app.post('/api/v1/users/:id/verify-email/resend', authMiddleware, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Usuario inválido.' });
  const { rows } = await query('SELECT id, username, full_name, email, email_verified_at FROM users WHERE id = $1', [id]);
  if (!rows.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
  const user = rows[0];
  if (!user.email) return res.status(400).json({ error: 'La cuenta no tiene correo configurado.' });
  if (user.email_verified_at) return res.status(409).json({ error: 'El correo ya está verificado.' });
  if (!isMailConfigured()) return res.status(503).json({ error: 'SMTP no está configurado.' });
  try {
    await sendVerificationEmail(user);
    res.json({ ok: true });
  } catch {
    res.status(502).json({ error: 'No se pudo enviar la verificación.' });
  }
});

/* ==================== PACIENTES ==================== */
app.get('/api/v1/patients', authMiddleware, async (_req, res) => {
  const { rows } = await query('SELECT * FROM patients ORDER BY id ASC');
  res.json({ items: rows.map(mapPatient) });
});

app.post('/api/v1/patients', authMiddleware, async (req, res) => {
  const b = req.body || {};
  const name = cleanName(b.name);
  const ced = String(b.ced || '').trim();
  if (!name) return res.status(400).json({ error: 'El nombre es obligatorio.' });
  const idErr = await checkIdentity({ name, ced, isDoctor: false });
  if (idErr) return res.status(400).json({ error: idErr });

  const age = Number(b.age);
  if (!(age >= 0 && age <= 120)) return res.status(400).json({ error: 'La edad debe estar entre 0 y 120.' });
  const email = validEmail(b.email);
  if (String(b.email || '').trim() && !email) return res.status(400).json({ error: 'Indica un correo válido.' });
  const roomInput = String(b.room || '').trim();
  const diag = String(b.diag || '').trim();
  if (!roomInput || !diag) return res.status(400).json({ error: 'Habitación y diagnóstico son obligatorios.' });

  const status = ['Estable', 'Crítico', 'Alta médica'].includes(b.status) ? b.status : 'Estable';
  const type = ['Internado', 'Urgencias', 'Observación'].includes(b.type) ? b.type : 'Internado';
  const docName = String(b.doc || SIN).trim() || SIN;
  const availErr = await doctorAvailabilityError(docName);
  if (availErr) return res.status(400).json({ error: availErr });
  let docSpec = '—';
  if (docName !== SIN) {
    const dRes = await query('SELECT spec FROM doctors WHERE name = $1', [docName]);
    if (dRes.rows.length) docSpec = dRes.rows[0].spec;
  }

  const room = status === 'Alta médica' ? 'ALTA' : roomInput;
  const prevRoom = status === 'Alta médica' ? roomInput : null;
  const grad = status === 'Crítico' ? 'grad-rose' : status === 'Alta médica' ? 'grad-green' : 'grad-blue';
  const meds = b.med && String(b.med).trim()
    ? [{ n: String(b.med).trim(), d: 'Según indicación médica', f: '—' }]
    : [];
  const symptoms = String(b.symptoms || '').trim() || 'Sin síntomas registrados.';
  const admitLabel = fmtAdmitNow();
  const ini = initials(name);

  const client = await pool.connect();
  let nextId;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(481516234)');
    const maxRes = await client.query(`SELECT COALESCE(MAX(CAST(SUBSTRING(id FROM 3) AS INT)), 10233) AS max_num FROM patients WHERE id ~ '^P-[0-9]+$'`);
    nextId = 'P-' + (Number(maxRes.rows[0].max_num) + 1);
    await client.query(
      `INSERT INTO patients (id, ced, name, email, age, room, prev_room, diag, doc_name, doc_spec, status, admission_type, added_today, admit_label, grad, ini, symptoms, meds)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)`,
      [nextId, ced, name, email || null, age, room, prevRoom, diag, docName, docSpec, status, type, Boolean(b.added ?? true), admitLabel, grad, ini, symptoms, JSON.stringify(meds)]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await addLog('PATIENT_ADMIT', `${nextId} · ${name} · ${type}`, 'success', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.status(201).json({ id: nextId });
});

app.put('/api/v1/patients/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const curRes = await query('SELECT * FROM patients WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Paciente no encontrado.' });
  const cur = curRes.rows[0];

  const b = req.body || {};
  const name = cleanName(b.name ?? cur.name);
  const ced = String(b.ced ?? cur.ced).trim();
  const idErr = await checkIdentity({ name, ced, isDoctor: false, selfPatientId: id });
  if (idErr) return res.status(400).json({ error: idErr });

  const age = Number(b.age ?? cur.age);
  if (!(age >= 0 && age <= 120)) return res.status(400).json({ error: 'La edad debe estar entre 0 y 120.' });
  const email = validEmail(b.email ?? cur.email);
  if (String(b.email ?? cur.email ?? '').trim() && !email) return res.status(400).json({ error: 'Indica un correo válido.' });
  const diag = String(b.diag ?? cur.diag).trim();
  let room = String(b.room ?? cur.room).trim();
  if (!room || !diag) return res.status(400).json({ error: 'Habitación y diagnóstico son obligatorios.' });

  const status = ['Estable', 'Crítico', 'Alta médica'].includes(b.status) ? b.status : cur.status;
  const type = ['Internado', 'Urgencias', 'Observación'].includes(b.type) ? b.type : cur.admission_type;
  const docName = b.doc !== undefined ? (String(b.doc).trim() || SIN) : cur.doc_name;
  if (b.doc !== undefined) {
    const availErr = await doctorAvailabilityError(docName);
    if (availErr) return res.status(400).json({ error: availErr });
  }

  let prevDoc = cur.prev_doc;
  let docSpec = cur.doc_spec;
  if (docName === SIN) {
    if (cur.doc_name && cur.doc_name !== SIN && !prevDoc) prevDoc = cur.doc_name;
    docSpec = '—';
  } else {
    prevDoc = null;
    const dRes = await query('SELECT spec FROM doctors WHERE name = $1', [docName]);
    if (dRes.rows.length) docSpec = dRes.rows[0].spec;
  }

  let prevRoom = cur.prev_room;
  if (status === 'Alta médica') {
    if (cur.status !== 'Alta médica') prevRoom = room;
    room = 'ALTA';
  } else if (cur.status === 'Alta médica' && room === 'ALTA') {
    room = prevRoom || '—';
  }

  const grad = status === 'Crítico' ? 'grad-rose' : status === 'Alta médica' ? 'grad-green' : 'grad-blue';
  const meds = Array.isArray(cur.meds) ? [...cur.meds] : [];
  if (b.med && String(b.med).trim()) {
    meds.push({ n: String(b.med).trim(), d: 'Según indicación médica', f: '—' });
  }
  const symptoms = b.symptoms !== undefined ? (String(b.symptoms).trim() || 'Sin síntomas registrados.') : cur.symptoms;

  await query(
    `UPDATE patients
     SET ced=$1, name=$2, email=$3, age=$4, room=$5, prev_room=$6, diag=$7, doc_name=$8, prev_doc=$9, doc_spec=$10,
         status=$11, admission_type=$12, grad=$13, ini=$14, symptoms=$15, meds=$16::jsonb
     WHERE id=$17`,
    [ced, name, email || null, age, room, prevRoom, diag, docName, prevDoc, docSpec, status, type, grad, initials(name), symptoms, JSON.stringify(meds), id]
  );

  await addLog('PATIENT_UPDATE', `${id} · ${name} · ${type}`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

app.patch('/api/v1/patients/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const curRes = await query('SELECT * FROM patients WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Paciente no encontrado.' });
  const cur = curRes.rows[0];
  const b = req.body || {};

  if (b.status && ['Estable', 'Crítico', 'Alta médica'].includes(b.status)) {
    let room = cur.room;
    let prevRoom = cur.prev_room;
    if (b.status === 'Alta médica') {
      if (cur.status !== 'Alta médica') prevRoom = cur.room;
      room = 'ALTA';
    } else if (cur.status === 'Alta médica' && cur.room === 'ALTA') {
      room = cur.prev_room || '—';
    }
    const grad = b.status === 'Crítico' ? 'grad-rose' : b.status === 'Alta médica' ? 'grad-green' : 'grad-blue';
    await query('UPDATE patients SET status=$1, room=$2, prev_room=$3, grad=$4 WHERE id=$5', [b.status, room, prevRoom, grad, id]);
    await addLog('PATIENT_STATUS', `${id} · ${cur.status} → ${b.status}`, b.status === 'Crítico' ? 'danger' : 'info', {
      username: req.user.username,
      ip: clientIp(req)
    });
  }

  if (b.type && ['Internado', 'Urgencias', 'Observación'].includes(b.type)) {
    await query('UPDATE patients SET admission_type=$1 WHERE id=$2', [b.type, id]);
    await addLog('PATIENT_TYPE', `${id} → ${b.type}`, 'info', {
      username: req.user.username,
      ip: clientIp(req)
    });
  }

  res.json({ ok: true });
});

app.delete('/api/v1/patients/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const curRes = await query('SELECT name FROM patients WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Paciente no encontrado.' });
  await query('DELETE FROM patients WHERE id = $1', [id]);
  await addLog('PATIENT_DELETE', curRes.rows[0].name, 'danger', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

/* ==================== MÉDICOS ==================== */
app.get('/api/v1/doctors', authMiddleware, async (_req, res) => {
  const { rows } = await query('SELECT * FROM doctors ORDER BY id ASC');
  res.json({ items: rows.map(mapDoctor) });
});

app.post('/api/v1/doctors', authMiddleware, async (req, res) => {
  const b = req.body || {};
  const name = cleanName(b.name);
  const spec = String(b.spec || '').trim();
  const ced = String(b.ced || '').trim();
  if (!name || !spec) return res.status(400).json({ error: 'Nombre y especialidad son obligatorios.' });
  const idErr = await checkIdentity({ name, ced, isDoctor: true });
  if (idErr) return res.status(400).json({ error: idErr });

  const dup = await query('SELECT id FROM doctors WHERE LOWER(name) = LOWER($1)', [name]);
  if (dup.rows.length) return res.status(400).json({ error: 'Ya existe un médico con ese nombre.' });

  const cntRes = await query('SELECT COUNT(*)::int AS c FROM doctors');
  const grad = GR[cntRes.rows[0].c % GR.length];
  const status = Object.keys(SC).includes(b.status) ? b.status : 'En consulta';
  const statusColor = SC[status];
  const ini = initials(name.replace(/^dra?\.?\s*/i, ''));

  const ins = await query(
    `INSERT INTO doctors (ced, name, spec, status, status_color, grad, ini, base_patients, surgeries, shifts, extra_hours)
     VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10) RETURNING id`,
    [ced, name, spec, status, statusColor, grad, ini, Number(b.surgeries) || 0, Number(b.shifts) || 0, Number(b.extra) || 0]
  );

  await addLog('DOCTOR_ADD', `${name} · ${spec}`, 'success', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.status(201).json({ id: ins.rows[0].id });
});

app.put('/api/v1/doctors/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const curRes = await query('SELECT * FROM doctors WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Médico no encontrado.' });
  const cur = curRes.rows[0];

  const b = req.body || {};
  const name = cleanName(b.name ?? cur.name);
  const spec = String(b.spec ?? cur.spec).trim();
  const ced = String(b.ced ?? cur.ced).trim();
  if (!name || !spec) return res.status(400).json({ error: 'Nombre y especialidad son obligatorios.' });
  const idErr = await checkIdentity({ name, ced, isDoctor: true, selfDoctorId: id });
  if (idErr) return res.status(400).json({ error: idErr });

  const dup = await query('SELECT id FROM doctors WHERE LOWER(name) = LOWER($1) AND id <> $2', [name, id]);
  if (dup.rows.length) return res.status(400).json({ error: 'Ya existe un médico con ese nombre.' });

  const status = Object.keys(SC).includes(b.status) ? b.status : cur.status;
  const statusColor = SC[status];
  const ini = initials(name.replace(/^dra?\.?\s*/i, ''));

  await query(
    `UPDATE doctors SET ced=$1, name=$2, spec=$3, status=$4, status_color=$5, ini=$6, surgeries=$7, shifts=$8, extra_hours=$9 WHERE id=$10`,
    [ced, name, spec, status, statusColor, ini, Number(b.surgeries) || 0, Number(b.shifts) || 0, Number(b.extra) || 0, id]
  );
  await query('UPDATE patients SET doc_name=$1, doc_spec=$2 WHERE doc_name=$3', [name, spec, cur.name]);

  await addLog('DOCTOR_UPDATE', `${name} · ${spec}`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  let reassigned = 0;
  if (status === OFF_DUTY && cur.status !== OFF_DUTY) {
    reassigned = await redistributeDoctorPatients(name, { username: req.user.username, ip: clientIp(req) });
  }
  res.json({ ok: true, reassigned });
});

app.patch('/api/v1/doctors/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const curRes = await query('SELECT * FROM doctors WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Médico no encontrado.' });
  const status = req.body?.status;
  if (!Object.keys(SC).includes(status)) return res.status(400).json({ error: 'Estado inválido.' });

  await query('UPDATE doctors SET status=$1, status_color=$2 WHERE id=$3', [status, SC[status], id]);
  await addLog('DOCTOR_STATUS', `${curRes.rows[0].name} → ${status}`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  let reassigned = 0;
  if (status === OFF_DUTY && curRes.rows[0].status !== OFF_DUTY) {
    reassigned = await redistributeDoctorPatients(curRes.rows[0].name, { username: req.user.username, ip: clientIp(req) });
  }
  res.json({ ok: true, reassigned });
});

app.delete('/api/v1/doctors/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const curRes = await query('SELECT * FROM doctors WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Médico no encontrado.' });
  const doc = curRes.rows[0];

  const reassignedCount = await redistributeDoctorPatients(doc.name, { username: req.user.username, ip: clientIp(req) });
  await query('DELETE FROM doctors WHERE id = $1', [id]);

  await addLog('DOCTOR_DELETE', doc.name, 'danger', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true, reassignedCount });
});

app.put('/api/v1/doctors/:id/photo', authMiddleware, upload.single('photo'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Médico inválido.' });
  if (!req.file) return res.status(400).json({ error: 'Selecciona una imagen.' });
  const image = validateImageBytes(req.file.buffer);
  if (image.error) return res.status(400).json({ error: image.error });
  if (!isCloudinaryConfigured()) return res.status(503).json({ error: 'Cloudinary no está configurado.' });

  try {
    const stored = await uploadImage(image.buffer, image.contentType, mediaFolder('doctors/photos'), 'doctor');
    if (!stored.secureUrl) return res.status(502).json({ error: 'Cloudinary no devolvió la URL de la foto.' });
    const { rows } = await query(
      'UPDATE doctors SET photo_url = $1, photo_public_id = $2 WHERE id = $3 RETURNING id, name',
      [stored.secureUrl, stored.publicId, id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Médico no encontrado.' });
    await addLog('DOCTOR_PHOTO', `${rows[0].name} · foto actualizada`, 'info', {
      username: req.user.username,
      ip: clientIp(req)
    });
    res.json({ photo: stored.secureUrl });
  } catch {
    return res.status(502).json({ error: 'No se pudo subir la foto a Cloudinary.' });
  }
});

app.delete('/api/v1/doctors/:id/photo', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Médico inválido.' });
  const { rows } = await query(
    'UPDATE doctors SET photo_url = NULL, photo_public_id = NULL WHERE id = $1 RETURNING id, name',
    [id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Médico no encontrado.' });
  await addLog('DOCTOR_PHOTO', `${rows[0].name} · foto eliminada`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

app.put('/api/v1/patients/:id/photo', authMiddleware, upload.single('photo'), async (req, res) => {
  const { id } = req.params;
  if (!req.file) return res.status(400).json({ error: 'Selecciona una imagen.' });
  const image = validateImageBytes(req.file.buffer);
  if (image.error) return res.status(400).json({ error: image.error });
  if (!isCloudinaryConfigured()) return res.status(503).json({ error: 'Cloudinary no está configurado.' });

  try {
    const stored = await uploadImage(image.buffer, image.contentType, mediaFolder('patients/photos'), 'patient');
    if (!stored.secureUrl) return res.status(502).json({ error: 'Cloudinary no devolvió la URL de la foto.' });
    const { rows } = await query(
      'UPDATE patients SET photo_url = $1, photo_public_id = $2 WHERE id = $3 RETURNING id, name',
      [stored.secureUrl, stored.publicId, id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Paciente no encontrado.' });
    await addLog('PATIENT_PHOTO', `${rows[0].id} · ${rows[0].name} · foto actualizada`, 'info', {
      username: req.user.username,
      ip: clientIp(req)
    });
    res.json({ photo: stored.secureUrl });
  } catch {
    return res.status(502).json({ error: 'No se pudo subir la foto a Cloudinary.' });
  }
});

app.delete('/api/v1/patients/:id/photo', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { rows } = await query(
    'UPDATE patients SET photo_url = NULL, photo_public_id = NULL WHERE id = $1 RETURNING id, name',
    [id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Paciente no encontrado.' });
  await addLog('PATIENT_PHOTO', `${rows[0].id} · ${rows[0].name} · foto eliminada`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

/* ==================== INVENTARIO Y FARMACIA ==================== */
app.get('/api/v1/inventory', authMiddleware, async (_req, res) => {
  const { rows } = await query('SELECT * FROM pharmacy_items ORDER BY id ASC');
  res.json({ items: rows.map(mapInventory) });
});

app.post('/api/v1/inventory', authMiddleware, async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const cat = String(b.cat || '').trim();
  const stock = Number(b.stock);
  const max = Number(b.max);
  const exp = String(b.exp || '').trim();

  if (!name || !cat) return res.status(400).json({ error: 'Nombre y categoría son obligatorios.' });
  if (!(stock >= 0)) return res.status(400).json({ error: 'El stock no puede ser negativo.' });
  if (!(max >= 1)) return res.status(400).json({ error: 'El stock máximo debe ser al menos 1.' });
  if (!/^\d{4}-\d{2}$/.test(exp)) return res.status(400).json({ error: 'Indica el mes de vencimiento.' });

  const dup = await query('SELECT id FROM pharmacy_items WHERE LOWER(name) = LOWER($1)', [name]);
  if (dup.rows.length) return res.status(400).json({ error: 'Ese medicamento ya existe; edita su stock.' });

  const ins = await query(
    `INSERT INTO pharmacy_items (name, category, stock, max_stock, exp_ym) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [name, cat, Math.round(stock), Math.round(max), exp]
  );
  await addLog('INVENTORY_ADD', `${name} · ${Math.round(stock)} uds`, 'success', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.status(201).json({ id: ins.rows[0].id });
});

app.put('/api/v1/inventory/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const curRes = await query('SELECT * FROM pharmacy_items WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Medicamento no encontrado.' });

  const b = req.body || {};
  const name = String(b.name || '').trim();
  const cat = String(b.cat || '').trim();
  const stock = Number(b.stock);
  const max = Number(b.max);
  const exp = String(b.exp || '').trim();

  if (!name || !cat) return res.status(400).json({ error: 'Nombre y categoría son obligatorios.' });
  if (!(stock >= 0)) return res.status(400).json({ error: 'El stock no puede ser negativo.' });
  if (!(max >= 1)) return res.status(400).json({ error: 'El stock máximo debe ser al menos 1.' });
  if (!/^\d{4}-\d{2}$/.test(exp)) return res.status(400).json({ error: 'Indica el mes de vencimiento.' });

  const dup = await query('SELECT id FROM pharmacy_items WHERE LOWER(name) = LOWER($1) AND id <> $2', [name, id]);
  if (dup.rows.length) return res.status(400).json({ error: 'Ese medicamento ya existe; edita su stock.' });

  await query(
    `UPDATE pharmacy_items SET name=$1, category=$2, stock=$3, max_stock=$4, exp_ym=$5 WHERE id=$6`,
    [name, cat, Math.round(stock), Math.round(max), exp, id]
  );
  await addLog('INVENTORY_UPDATE', `${name} · ${Math.round(stock)} uds`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

app.patch('/api/v1/inventory/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const curRes = await query('SELECT * FROM pharmacy_items WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Medicamento no encontrado.' });
  const stock = Math.max(0, Math.round(Number(req.body?.stock) || 0));

  await query('UPDATE pharmacy_items SET stock=$1 WHERE id=$2', [stock, id]);
  await addLog('INVENTORY_STOCK', `${curRes.rows[0].name} → ${stock} uds`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

app.post('/api/v1/inventory/:id/restock', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const curRes = await query('SELECT * FROM pharmacy_items WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Medicamento no encontrado.' });
  const item = curRes.rows[0];

  await query('UPDATE pharmacy_items SET stock = max_stock WHERE id=$1', [id]);
  await addLog('INVENTORY_RESTOCK', `${item.name} repuesto a ${item.max_stock} uds`, 'success', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

app.delete('/api/v1/inventory/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const curRes = await query('SELECT name FROM pharmacy_items WHERE id = $1', [id]);
  if (!curRes.rows.length) return res.status(404).json({ error: 'Medicamento no encontrado.' });

  await query('DELETE FROM pharmacy_items WHERE id = $1', [id]);
  await addLog('INVENTORY_DELETE', curRes.rows[0].name, 'danger', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

/* ==================== FINANZAS ==================== */
app.get('/api/v1/finance/summary', authMiddleware, async (_req, res) => {
  const [monthRes, incomeRes, expRes, pendingRes, prevRes] = await Promise.all([
    query(`SELECT to_char(CURRENT_DATE, 'YYYY-MM') AS m`),
    query(`SELECT COALESCE(SUM(amount), 0)::float8 AS total FROM invoices
           WHERE status = 'Pagada'
             AND paid_on >= date_trunc('month', CURRENT_DATE)
             AND paid_on < date_trunc('month', CURRENT_DATE) + interval '1 month'`),
    query(`SELECT COALESCE(SUM(amount), 0)::float8 AS total FROM expenses
           WHERE incurred_on >= date_trunc('month', CURRENT_DATE)
             AND incurred_on < date_trunc('month', CURRENT_DATE) + interval '1 month'`),
    query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::float8 AS amount,
                  COUNT(*) FILTER (WHERE due_on < CURRENT_DATE)::int AS overdue
           FROM invoices WHERE status = 'Pendiente'`),
    query(`SELECT COALESCE(SUM(amount), 0)::float8 AS total FROM invoices
           WHERE status = 'Pagada'
             AND paid_on >= date_trunc('month', CURRENT_DATE) - interval '1 month'
             AND paid_on < date_trunc('month', CURRENT_DATE)`)
  ]);
  const income = Number(incomeRes.rows[0].total);
  const expenses = Number(expRes.rows[0].total);
  const pending = pendingRes.rows[0];
  res.json({
    month: monthRes.rows[0].m,
    income,
    expenses,
    margin: income > 0 ? Math.round(((income - expenses) / income) * 1000) / 10 : null,
    pending: { amount: Number(pending.amount), count: Number(pending.count), overdue: Number(pending.overdue) },
    previous: { income: Number(prevRes.rows[0].total) }
  });
});

app.get('/api/v1/finance/trend', authMiddleware, async (req, res) => {
  const months = Math.min(24, Math.max(3, Number(req.query.months) || 12));
  const { rows } = await query(
    `WITH m AS (
       SELECT generate_series(
         date_trunc('month', CURRENT_DATE) - make_interval(months => $1::int - 1),
         date_trunc('month', CURRENT_DATE),
         interval '1 month'
       ) AS m0
     )
     SELECT to_char(m.m0, 'YYYY-MM') AS month,
       COALESCE((SELECT SUM(amount) FROM invoices
                 WHERE status = 'Pagada' AND paid_on >= m.m0 AND paid_on < m.m0 + interval '1 month'), 0)::float8 AS income,
       COALESCE((SELECT SUM(amount) FROM expenses
                 WHERE incurred_on >= m.m0 AND incurred_on < m.m0 + interval '1 month'), 0)::float8 AS expenses
     FROM m ORDER BY m.m0`,
    [months]
  );
  res.json({ items: rows.map((r) => ({ month: r.month, income: Number(r.income), expenses: Number(r.expenses) })) });
});

app.get('/api/v1/finance/breakdown', authMiddleware, async (_req, res) => {
  const { rows } = await query(
    `SELECT category, COALESCE(SUM(amount), 0)::float8 AS total FROM expenses
     WHERE incurred_on >= date_trunc('month', CURRENT_DATE)
       AND incurred_on < date_trunc('month', CURRENT_DATE) + interval '1 month'
     GROUP BY category ORDER BY total DESC`
  );
  res.json({ items: rows.map((r) => ({ category: r.category, total: Number(r.total) })) });
});

app.get('/api/v1/finance/invoices', authMiddleware, async (req, res) => {
  const params = [];
  const where = [];
  const status = String(req.query.status || '').trim();
  if (status) {
    if (!['Pendiente', 'Pagada'].includes(status)) return res.status(400).json({ error: 'Estado de factura inválido.' });
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  const q = String(req.query.q || '').trim();
  if (q) {
    params.push(`%${q}%`);
    const n = params.length;
    where.push(`(number ILIKE $${n} OR patient ILIKE $${n} OR concept ILIKE $${n})`);
  }
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  params.push(limit);
  const { rows } = await query(
    `SELECT * FROM invoices ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY CASE WHEN status = 'Pendiente' THEN 0 ELSE 1 END, due_on ASC, id DESC
     LIMIT $${params.length}`,
    params
  );
  res.json({ items: rows.map(mapInvoice) });
});

async function invoicePdfBuffer(invoice) {
  let logoBuffer = null;
  const logoRes = await query('SELECT logo_url FROM hospital_settings WHERE id = 1');
  const logoUrl = logoRes.rows.length ? logoRes.rows[0].logo_url : null;
  if (logoUrl) {
    try {
      const logoResponse = await fetch(logoUrl);
      if (logoResponse.ok && /^image\//.test(logoResponse.headers.get('content-type') || '')) {
        logoBuffer = Buffer.from(await logoResponse.arrayBuffer());
      }
    } catch {
      logoBuffer = null;
    }
  }
  return buildInvoicePdf(invoice, { logoBuffer });
}

app.get('/api/v1/finance/invoices/:id/pdf', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Factura inválida.' });

  const { rows } = await query('SELECT * FROM invoices WHERE id = $1', [id]);
  if (!rows.length) return res.status(404).json({ error: 'Factura no encontrada.' });

  const invoice = mapInvoice(rows[0]);
  const filename = `Factura-${String(invoice.number).replace(/[^A-Za-z0-9._-]/g, '-')}.pdf`;
  const send = (pdf) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  };

  if (rows[0].cloudinary_public_id && isCloudinaryConfigured()) {
    try {
      return send(await downloadPrivatePdf(rows[0].cloudinary_public_id));
    } catch (err) {
      console.warn('No se pudo descargar el PDF desde Cloudinary:', err.message);
    }
  }

  const pdf = await invoicePdfBuffer(invoice);

  if (isCloudinaryConfigured()) {
    const publicId = `${mediaFolder('invoices')}/${invoice.number}.pdf`;
    try {
      const stored = await uploadInvoicePdf(pdf, publicId, filename);
      await query(
        'UPDATE invoices SET cloudinary_public_id = $1, pdf_uploaded_at = NOW() WHERE id = $2',
        [stored.publicId, id]
      );
    } catch (err) {
      console.warn('No se pudo subir el PDF a Cloudinary:', err.message);
    }
  }

  send(pdf);
});

app.post('/api/v1/finance/invoices/:id/email', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Factura inválida.' });
  if (!isMailConfigured()) return res.status(503).json({ error: 'SMTP no está configurado.' });

  const { rows } = await query(
    'SELECT i.*, p.email AS patient_email FROM invoices i LEFT JOIN patients p ON p.id = i.patient_id WHERE i.id = $1',
    [id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Factura no encontrada.' });
  const to = validEmail(rows[0].patient_email);
  if (!to) return res.status(400).json({ error: 'El paciente no tiene un correo configurado.' });

  const invoice = mapInvoice(rows[0]);
  const pdf = await invoicePdfBuffer(invoice);
  const filename = `Factura-${String(invoice.number).replace(/[^A-Za-z0-9._-]/g, '-')}.pdf`;
  try {
    const logo = await getBrandLogo();
    await sendMail({
      to,
      ...invoiceEmail({ invoice, appUrl: APP_PUBLIC_URL, cop, logo }),
      attachments: [...logoAttachments(logo), { filename, content: pdf, contentType: 'application/pdf' }]
    });
    await addLog('INVOICE_EMAIL', `${invoice.number} · ${to}`, 'info', {
      username: req.user.username,
      ip: clientIp(req)
    });
    res.json({ ok: true, to });
  } catch {
    res.status(502).json({ error: 'No se pudo enviar la factura por correo.' });
  }
});

app.post('/api/v1/finance/invoices', authMiddleware, async (req, res) => {
  const b = req.body || {};
  const patientId = b.patientId == null ? '' : String(b.patientId).trim();
  const patientName = cleanName(b.patient);
  const concept = String(b.concept || '').trim();
  const amount = Number(b.amount);
  const dueOn = String(b.dueOn || '').trim();
  const status = b.status === 'Pagada' ? 'Pagada' : 'Pendiente';

  if (!patientId && !patientName) return res.status(400).json({ error: 'Selecciona un paciente registrado.' });
  if (!concept || concept.length > 160) return res.status(400).json({ error: 'Indica el concepto (máximo 160 caracteres).' });
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) return res.status(400).json({ error: 'El monto debe ser mayor que cero.' });
  if (!isDateStr(dueOn)) return res.status(400).json({ error: 'Indica una fecha de vencimiento válida.' });

  let patient;
  if (patientId) {
    const pRes = await query('SELECT id, name FROM patients WHERE id = $1', [patientId]);
    if (!pRes.rows.length) return res.status(400).json({ error: 'El paciente seleccionado no existe.' });
    patient = pRes.rows[0];
  } else {
    const pRes = await query('SELECT id, name FROM patients WHERE name = $1 ORDER BY id', [patientName]);
    if (!pRes.rows.length) return res.status(400).json({ error: 'El paciente no está registrado. Selecciona un paciente existente.' });
    if (pRes.rows.length > 1) return res.status(400).json({ error: 'Hay varios pacientes con ese nombre. Selecciona por ID.' });
    patient = pRes.rows[0];
  }

  const ins = await query(
    `INSERT INTO invoices (patient_id, patient, concept, amount, status, due_on, paid_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, number`,
    [patient.id, patient.name, concept, amount, status, dueOn, status === 'Pagada' ? todayStr() : null]
  );
  await addLog('INVOICE_ADD', `${ins.rows[0].number} · ${patient.name} · ${cop(amount)}`, 'success', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.status(201).json({ id: ins.rows[0].id, number: ins.rows[0].number, patientId: patient.id });
});

app.patch('/api/v1/finance/invoices/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status || '').trim();
  if (!['Pendiente', 'Pagada'].includes(status)) return res.status(400).json({ error: 'Estado de factura inválido.' });

  const cur = await query('SELECT id, number, patient FROM invoices WHERE id = $1', [id]);
  if (!cur.rows.length) return res.status(404).json({ error: 'Factura no encontrada.' });

  await query(
    `UPDATE invoices SET status = $1,
       paid_on = CASE WHEN $1::varchar = 'Pagada' THEN COALESCE(paid_on, CURRENT_DATE) ELSE NULL END,
       cloudinary_public_id = NULL, pdf_uploaded_at = NULL
     WHERE id = $2`,
    [status, id]
  );
  await addLog(status === 'Pagada' ? 'INVOICE_PAID' : 'INVOICE_REOPEN',
    `${cur.rows[0].number} · ${cur.rows[0].patient}`, status === 'Pagada' ? 'success' : 'warning', {
      username: req.user.username,
      ip: clientIp(req)
    });
  res.json({ ok: true });
});

app.delete('/api/v1/finance/invoices/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const cur = await query('SELECT number, patient FROM invoices WHERE id = $1', [id]);
  if (!cur.rows.length) return res.status(404).json({ error: 'Factura no encontrada.' });

  await query('DELETE FROM invoices WHERE id = $1', [id]);
  await addLog('INVOICE_DELETE', `${cur.rows[0].number} · ${cur.rows[0].patient}`, 'danger', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

app.get('/api/v1/finance/expenses', authMiddleware, async (req, res) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
  const { rows } = await query(
    'SELECT * FROM expenses ORDER BY incurred_on DESC, id DESC LIMIT $1',
    [limit]
  );
  res.json({ items: rows.map(mapExpense) });
});

app.post('/api/v1/finance/expenses', authMiddleware, async (req, res) => {
  const b = req.body || {};
  const category = String(b.category || '').trim();
  const concept = String(b.concept || '').trim();
  const amount = Number(b.amount);
  const incurredOn = String(b.incurredOn || '').trim();

  if (!FIN_CATS.includes(category)) return res.status(400).json({ error: `Categoría inválida. Usa: ${FIN_CATS.join(', ')}.` });
  if (!concept || concept.length > 160) return res.status(400).json({ error: 'Indica el concepto (máximo 160 caracteres).' });
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) return res.status(400).json({ error: 'El monto debe ser mayor que cero.' });
  if (incurredOn && !isDateStr(incurredOn)) return res.status(400).json({ error: 'Indica una fecha válida.' });

  const ins = await query(
    `INSERT INTO expenses (category, concept, amount, incurred_on)
     VALUES ($1, $2, $3, COALESCE($4::date, CURRENT_DATE)) RETURNING id`,
    [category, concept, amount, incurredOn || null]
  );
  await addLog('EXPENSE_ADD', `${category} · ${concept} · ${cop(amount)}`, 'info', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.status(201).json({ id: ins.rows[0].id });
});

app.delete('/api/v1/finance/expenses/:id', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const cur = await query('SELECT category, concept FROM expenses WHERE id = $1', [id]);
  if (!cur.rows.length) return res.status(404).json({ error: 'Gasto no encontrado.' });

  await query('DELETE FROM expenses WHERE id = $1', [id]);
  await addLog('EXPENSE_DELETE', `${cur.rows[0].category} · ${cur.rows[0].concept}`, 'danger', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

/* ==================== AUDITORÍA Y RESET ==================== */
app.get('/api/v1/audit-logs', authMiddleware, async (_req, res) => {
  const { rows } = await query('SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT 250');
  res.json({ items: rows });
});

app.post('/api/v1/system/reset-demo', authMiddleware, async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'No autorizado.' });
  if (String(process.env.ALLOW_RESET_DEMO || '').toLowerCase() === 'false') {
    return res.status(403).json({ error: 'El restablecimiento está deshabilitado.' });
  }

  const seedPath = path.resolve(__dirname, '../../database/02_seed.sql');
  const seedSql = fs.readFileSync(seedPath, 'utf8');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE TABLE patients, doctors, pharmacy_items, invoices, expenses RESTART IDENTITY');
    await client.query(seedSql);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await ensureAdminUser();
  await addLog('DATA_RESET', 'Datos restablecidos a los de ejemplo', 'danger', {
    username: req.user.username,
    ip: clientIp(req)
  });
  res.json({ ok: true });
});

/* ==================== FRONTEND ESTÁTICO ==================== */
const frontendDir = path.resolve(__dirname, '../../frontend');
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada.' });
});
app.use(express.static(frontendDir));
app.get('*', (_req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'La imagen no puede superar 5 MB.' : 'No se pudo procesar el archivo.'
    });
  }
  const status = Number(err.status) || 500;
  if (status >= 500) console.error('Unhandled error:', err);
  res.status(status).json({
    error: status >= 500 ? 'Error interno del servidor.' : (err.message || 'Solicitud inválida.')
  });
});

async function start() {
  for (let i = 1; i <= 15; i++) {
    try {
      await query('SELECT 1');
      await ensureHardeningSchema();
      await ensureFinanceSchema();
      await ensureAdminUser();
      break;
    } catch (err) {
      if (i === 15) throw err;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  const server = app.listen(PORT, () => {
    console.log(`MediCore HIS running on http://localhost:${PORT}`);
  });

  const shutdown = (signal) => {
    console.log(`Recibido ${signal}, cerrando servidor...`);
    server.close(async () => {
      try {
        await pool.end();
      } catch (err) {
        console.error('Error cerrando el pool:', err);
      }
      process.exit(0);
    });
    setTimeout(() => {
      console.error('Cierre forzado por timeout.');
      process.exit(1);
    }, 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
