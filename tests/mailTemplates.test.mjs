import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mailLayout, verificationEmail, passwordResetEmail, testEmail, invoiceEmail,
  safeImageUrl, formatDateEs
} from '../backend/src/mailTemplates.js';

test('plantillas: layout con charset, viewport, preheader y modo oscuro', () => {
  const html = mailLayout({
    title: 'Título de prueba',
    intro: 'Texto introductorio',
    preheader: 'Resumen visible en la bandeja',
    note: 'Nota final',
    actionLabel: 'Abrir MediCore',
    actionUrl: 'https://example.com/app',
    footerNote: 'Pie personalizado'
  });
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /name="viewport"/);
  assert.match(html, /color-scheme/);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /mso-hide:all/);
  assert.match(html, /Resumen visible en la bandeja/);
  assert.match(html, /Pie personalizado/);
  assert.match(html, /bgcolor="#2563eb"/);
});

test('plantillas: logo por CID, URL https y descarte de esquemas inseguros', () => {
  const cid = mailLayout({ title: 't', intro: 'i', preheader: 'p', note: 'n', logo: { cid: 'brand-logo', alt: 'Logo' } });
  assert.match(cid, /src="cid:brand-logo"/);

  const remote = mailLayout({ title: 't', intro: 'i', preheader: 'p', note: 'n', logo: { url: 'https://res.cloudinary.com/demo/logo.png' } });
  assert.match(remote, /src="https:\/\/res\.cloudinary\.com\/demo\/logo\.png"/);

  const script = mailLayout({ title: 't', intro: 'i', preheader: 'p', note: 'n', logo: { url: 'javascript:alert(1)' } });
  assert.doesNotMatch(script, /javascript:alert/);

  const plain = mailLayout({ title: 't', intro: 'i', preheader: 'p', note: 'n', logo: { url: 'http://insecure.example.com/logo.png' } });
  assert.doesNotMatch(plain, /insecure\.example\.com/);

  assert.equal(safeImageUrl('https://ok.example.com/a.png'), 'https://ok.example.com/a.png');
  assert.equal(safeImageUrl('http://no.example.com/a.png'), '');
  assert.equal(safeImageUrl('javascript:alert(1)'), '');
});

test('plantillas: escapa HTML dinámico', () => {
  const html = mailLayout({
    title: '<script>alert(1)</script>',
    intro: 'Paciente & <b>crítico</b>',
    preheader: 'x',
    note: 'n',
    actionLabel: 'Abrir',
    actionUrl: 'https://example.com'
  });
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Paciente &amp; &lt;b&gt;crítico&lt;\/b&gt;/);
});

test('plantillas: fechas en español', () => {
  assert.equal(formatDateEs('2026-01-15'), '15 de enero de 2026');
  assert.equal(formatDateEs('2026-12-01'), '1 de diciembre de 2026');
  assert.equal(formatDateEs(''), '');
  assert.equal(formatDateEs('no-es-fecha'), '');
});

test('plantillas: verificación incluye vigencia, uso único y enlace', () => {
  const mail = verificationEmail({ name: 'Ana', url: 'https://app.example.com/?verify=abc', logo: null });
  assert.equal(mail.subject, 'Verifica tu correo · MediCore HIS');
  assert.match(mail.html, /Hola Ana/);
  assert.match(mail.html, /24 horas/);
  assert.match(mail.html, /Un solo uso/);
  assert.match(mail.html, /no compartas el enlace/);
  assert.match(mail.text, /https:\/\/app\.example\.com\/\?verify=abc/);
});

test('plantillas: restablecimiento indica 1 hora y contraseña vigente', () => {
  const mail = passwordResetEmail({ name: 'Luis', url: 'https://app.example.com/?reset=xyz', logo: null });
  assert.equal(mail.subject, 'Restablece tu contraseña · MediCore HIS');
  assert.match(mail.html, /1 hora/);
  assert.match(mail.html, /Sigue activa hasta el cambio/);
  assert.match(mail.html, /ignora este correo/);
  assert.match(mail.text, /https:\/\/app\.example\.com\/\?reset=xyz/);
});

test('plantillas: correo de prueba muestra el contexto SMTP', () => {
  const mail = testEmail({
    to: 'admin@example.com',
    from: 'hospital@example.com',
    host: 'smtp.gmail.com',
    port: '587',
    when: '8 de diciembre de 2026, 10:30',
    appUrl: 'https://app.example.com',
    logo: null
  });
  assert.equal(mail.subject, 'Correo de prueba · MediCore HIS');
  assert.match(mail.html, /smtp\.gmail\.com:587/);
  assert.match(mail.html, /hospital@example\.com/);
  assert.match(mail.html, /admin@example\.com/);
  assert.match(mail.html, /8 de diciembre de 2026, 10:30/);
  assert.match(mail.text, /No se requiere ninguna acción/);
});

test('plantillas: factura incluye detalle, estado y total en pesos', () => {
  const invoice = {
    number: 'F-2026-001',
    patient: 'Ana Pérez',
    concept: 'Consulta de urgencias',
    amount: 120000,
    dueOn: '2026-01-15',
    status: 'Pendiente',
    overdue: true
  };
  const mail = invoiceEmail({ invoice, appUrl: 'https://app.example.com', cop: () => '$ 120.000', logo: null });
  assert.equal(mail.subject, 'Factura F-2026-001 · Hospital San Rafael');
  assert.match(mail.html, /F-2026-001/);
  assert.match(mail.html, /Ana Pérez/);
  assert.match(mail.html, /Consulta de urgencias/);
  assert.match(mail.html, /15 de enero de 2026/);
  assert.match(mail.html, /Vencida/);
  assert.match(mail.html, /\$ 120\.000/);
  assert.match(mail.text, /Total: \$ 120\.000/);
  assert.match(mail.text, /comprobante va adjunto en formato PDF/);

  const paid = invoiceEmail({
    invoice: { ...invoice, status: 'Pagada', overdue: false },
    appUrl: 'https://app.example.com',
    cop: () => '$ 120.000',
    logo: null
  });
  assert.match(paid.html, /Pagada/);
  assert.doesNotMatch(paid.html, /Vencida/);
});
