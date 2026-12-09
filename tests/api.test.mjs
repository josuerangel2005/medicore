import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3200';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'TestAdmin-9f3c2b7a1d';

let token = '';

async function req(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, contentType: res.headers.get('content-type') || '' };
}

test('health responde ok y base de datos conectada', async () => {
  const { status, data } = await req('/api/v1/health', { auth: false });
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.db, 'connected');
});

test('ruta /api desconocida responde 404 JSON, no HTML', async () => {
  const { status, data, contentType } = await req('/api/v1/ruta-inexistente', { auth: false });
  assert.equal(status, 404);
  assert.match(contentType, /application\/json/);
  assert.equal(data.error, 'Ruta no encontrada.');
});

test('login con contraseña incorrecta responde 401 genérico', async () => {
  const { status, data } = await req('/api/v1/auth/login', {
    method: 'POST', auth: false, body: { username: ADMIN_USER, password: 'clave-incorrecta-xyz' }
  });
  assert.equal(status, 401);
  assert.ok(data.error);
});

test('login correcto entrega JWT con issuer, audience y token_version', async () => {
  const { status, data } = await req('/api/v1/auth/login', {
    method: 'POST', auth: false, body: { username: ADMIN_USER, password: ADMIN_PASS }
  });
  assert.equal(status, 200);
  assert.equal(typeof data.token, 'string');
  assert.equal(data.user.username, ADMIN_USER);
  assert.equal(data.user.role, 'ADMIN');
  const payload = JSON.parse(Buffer.from(data.token.split('.')[1], 'base64url').toString());
  assert.equal(payload.iss, 'medicore-his');
  assert.equal(payload.aud, 'medicore-his-web');
  assert.equal(typeof payload.tv, 'number');
  assert.ok(payload.jti);
  token = data.token;
});

test('/auth/me devuelve el usuario autenticado', async () => {
  const { status, data } = await req('/api/v1/auth/me');
  assert.equal(status, 200);
  assert.equal(data.user.username, ADMIN_USER);
  assert.equal(data.user.role, 'ADMIN');
  assert.equal(typeof data.user.fullName, 'string');
});

test('cuentas: lista requiere sesión y no expone hashes', async () => {
  const unauth = await req('/api/v1/users', { auth: false });
  assert.equal(unauth.status, 401);

  const { status, data } = await req('/api/v1/users');
  assert.equal(status, 200);
  assert.ok(Array.isArray(data.items));
  assert.ok(data.items.some((u) => u.username === ADMIN_USER));
  for (const user of data.items) {
    assert.ok(!('password_hash' in user));
    assert.ok(!('passwordHash' in user));
  }
});

test('cuentas: rechaza usuario inválido y contraseña corta antes de crear', async () => {
  const badUser = await req('/api/v1/users', {
    method: 'POST',
    body: { fullName: 'Dra. Prueba', username: 'A B', password: 'clave-segura-123' }
  });
  assert.equal(badUser.status, 400);
  assert.match(badUser.data.error, /usuario/i);

  const badPass = await req('/api/v1/users', {
    method: 'POST',
    body: { fullName: 'Dra. Prueba', username: 'prueba.cuenta', password: 'corta' }
  });
  assert.equal(badPass.status, 400);
  assert.match(badPass.data.error, /contraseña/i);
});

test('cuentas: rechaza un avatar cuyo contenido no coincide con el formato', async () => {
  const { status, data } = await req('/api/v1/users', {
    method: 'POST',
    body: {
      fullName: 'Dra. Prueba',
      username: 'prueba.avatar',
      password: 'clave-segura-123',
      avatar: 'data:image/png;base64,AAAA'
    }
  });
  assert.equal(status, 400);
  assert.match(data.error, /formato|foto/i);
});

test('audit-logs incluye inicios y fallos de sesión', async () => {
  const { status, data } = await req('/api/v1/audit-logs');
  assert.equal(status, 200);
  assert.ok(Array.isArray(data.items));
  assert.ok(data.items.length > 0);
  const events = new Set(data.items.map(i => i.event));
  assert.ok(events.has('LOGIN_SUCCESS'));
  assert.ok(events.has('LOGIN_FAILED'));
  const item = data.items[0];
  for (const field of ['event', 'username', 'ip', 'detail', 'status', 'log_type', 'created_at']) {
    assert.ok(field in item, `la fila de auditoría debe incluir ${field}`);
  }
});

test('logout revoca el token (token_version) y el token viejo deja de servir', async () => {
  const old = token;
  const logout = await req('/api/v1/auth/logout', { method: 'POST' });
  assert.equal(logout.status, 200);

  token = old;
  const me = await req('/api/v1/auth/me');
  assert.equal(me.status, 401);
  assert.match(me.data.error, /Sesión|sesión/);

  const relogin = await req('/api/v1/auth/login', {
    method: 'POST', auth: false, body: { username: ADMIN_USER, password: ADMIN_PASS }
  });
  assert.equal(relogin.status, 200);
  token = relogin.data.token;
  const me2 = await req('/api/v1/auth/me');
  assert.equal(me2.status, 200);
});

test('finanzas: el PDF de factura exige sesión, responde 404 y genera un PDF válido', async () => {
  const unauth = await req('/api/v1/finance/invoices/1/pdf', { auth: false });
  assert.equal(unauth.status, 401);

  const missing = await req('/api/v1/finance/invoices/99999999/pdf');
  assert.equal(missing.status, 404);

  const dueOn = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const badPatient = await req('/api/v1/finance/invoices', {
    method: 'POST',
    body: { patientId: 'P-999999', concept: 'Consulta inválida', amount: 10, dueOn }
  });
  assert.equal(badPatient.status, 400);
  assert.match(badPatient.data.error, /paciente/i);

  const created = await req('/api/v1/finance/invoices', {
    method: 'POST',
    body: { patientId: 'P-10234', concept: 'Consulta de prueba PDF', amount: 125.5, dueOn }
  });
  assert.equal(created.status, 201);
  assert.ok(created.data.id);
  assert.equal(created.data.patientId, 'P-10234');

  const list = await req('/api/v1/finance/invoices?q=' + encodeURIComponent(created.data.number));
  const row = list.data.items.find((i) => i.id === created.data.id);
  assert.equal(row.patientId, 'P-10234');
  assert.equal(row.patient, 'Carlos Ruiz');

  const res = await fetch(`${BASE}/api/v1/finance/invoices/${created.data.id}/pdf`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /application\/pdf/);
  assert.match(res.headers.get('content-disposition') || '', /^attachment; filename="Factura-/);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.ok(bytes.length > 1000);
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');

  await req(`/api/v1/finance/invoices/${created.data.id}`, { method: 'DELETE' });
});

test('branding público responde el logo configurado o null', async () => {
  const { status, data } = await req('/api/v1/public/branding', { auth: false });
  assert.equal(status, 200);
  assert.ok('logoUrl' in data);
});

test('cloudinary: sin credenciales, la subida de avatar responde 503', async (t) => {
  const form = new FormData();
  form.append('avatar', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0x00])], { type: 'image/jpeg' }), 'avatar.jpg');
  const res = await fetch(`${BASE}/api/v1/users/me/avatar`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
  const data = await res.json();
  if (res.status !== 503) {
    assert.ok([400, 502].includes(res.status), `estado inesperado ${res.status}`);
    t.skip('Cloudinary está configurado en este entorno; la subida real no aplica a esta prueba.');
    return;
  }
  assert.match(data.error, /Cloudinary/);
});

test('correo: recuperación responde genérico y rechaza tokens inválidos', async () => {
  const forgot = await req('/api/v1/auth/password/forgot', {
    method: 'POST', auth: false, body: { email: 'nadie@example.com' }
  });
  assert.equal(forgot.status, 202);
  assert.match(forgot.data.message, /Si el correo está registrado/);

  const invalidReset = await req('/api/v1/auth/password/reset', {
    method: 'POST', auth: false, body: { token: 'token-invalido', password: 'clave-segura-123' }
  });
  assert.equal(invalidReset.status, 400);
  assert.match(invalidReset.data.error, /venció|usó/);

  const invalidVerify = await req('/api/v1/auth/verify-email', {
    method: 'POST', auth: false, body: { token: 'token-invalido' }
  });
  assert.equal(invalidVerify.status, 400);
  assert.match(invalidVerify.data.error, /venció|usó/);

  const resend = await req('/api/v1/auth/verify-email/resend', {
    method: 'POST', auth: false, body: { email: 'nadie@example.com' }
  });
  assert.equal(resend.status, 202);

  const status = await req('/api/v1/system/mail');
  assert.equal(status.status, 200);
  assert.equal(typeof status.data.configured, 'boolean');
});
