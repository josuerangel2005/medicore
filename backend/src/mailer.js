import nodemailer from 'nodemailer';

const DEFAULT_HOST = 'smtp.gmail.com';
const DEFAULT_PORT = 587;
const CONNECTION_TIMEOUT_MS = 5000;
const GREETING_TIMEOUT_MS = 5000;
const SOCKET_TIMEOUT_MS = 10000;

function config() {
  return {
    host: String(process.env.SMTP_HOST || DEFAULT_HOST).trim(),
    port: Number(process.env.SMTP_PORT || DEFAULT_PORT),
    secure: String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
    requireTLS: String(process.env.SMTP_REQUIRE_TLS || 'true').toLowerCase() !== 'false',
    user: String(process.env.SMTP_USER || '').trim(),
    pass: String(process.env.SMTP_APP_PASSWORD || ''),
    from: String(process.env.SMTP_FROM || process.env.SMTP_USER || '').trim(),
    fromName: String(process.env.SMTP_FROM_NAME || 'Hospital San Rafael · MediCore HIS').trim(),
    testTransport: String(process.env.SMTP_TEST_TRANSPORT || '').toLowerCase() === 'json'
  };
}

let transporter = null;
let transporterKey = '';

export function isMailConfigured() {
  const cfg = config();
  return cfg.testTransport || Boolean(cfg.user && cfg.pass);
}

export function mailFromAddress() {
  const cfg = config();
  return cfg.from || cfg.user;
}

function getTransporter() {
  const cfg = config();
  if (cfg.testTransport) return nodemailer.createTransport({ jsonTransport: true });

  const key = [cfg.host, cfg.port, cfg.secure, cfg.requireTLS, cfg.user, cfg.pass].join('|');
  if (transporter && transporterKey === key) return transporter;

  transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: cfg.requireTLS,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: GREETING_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS
  });
  transporterKey = key;
  return transporter;
}

export async function sendMail({ to, subject, text, html, attachments = [] }) {
  if (!isMailConfigured()) throw new Error('SMTP no está configurado.');
  const cfg = config();
  const from = cfg.from || cfg.user;
  if (!from) throw new Error('SMTP no tiene remitente configurado.');
  const fromHeader = cfg.fromName ? `"${cfg.fromName.replace(/"/g, '')}" <${from}>` : from;
  return getTransporter().sendMail({ from: fromHeader, to, subject, text, html, attachments });
}

export async function verifyMail() {
  if (!isMailConfigured()) return false;
  if (config().testTransport) return true;
  await getTransporter().verify();
  return true;
}
