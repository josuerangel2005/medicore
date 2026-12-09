import test from 'node:test';
import assert from 'node:assert/strict';

test('mailer: compone el mensaje SMTP con remitente, HTML y adjunto', async (t) => {
  process.env.SMTP_TEST_TRANSPORT = 'json';
  process.env.SMTP_USER = 'hospital@example.com';
  process.env.SMTP_APP_PASSWORD = 'app-password';
  process.env.SMTP_FROM = 'hospital@example.com';
  process.env.SMTP_FROM_NAME = 'MediCore HIS';
  t.after(() => {
    delete process.env.SMTP_TEST_TRANSPORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_APP_PASSWORD;
    delete process.env.SMTP_FROM;
    delete process.env.SMTP_FROM_NAME;
  });

  const mailer = await import('../backend/src/mailer.js');
  assert.equal(mailer.isMailConfigured(), true);
  assert.equal(await mailer.verifyMail(), true);

  const info = await mailer.sendMail({
    to: 'paciente@example.com',
    subject: 'Factura de prueba',
    text: 'Adjuntamos su factura.',
    html: '<p>Adjuntamos su factura.</p>',
    attachments: [{ filename: 'factura.pdf', content: Buffer.from('%PDF-1.7'), contentType: 'application/pdf' }]
  });
  assert.equal(typeof info.message, 'string');
  const message = JSON.parse(info.message);
  assert.match(message.from.address, /hospital@example\.com/);
  assert.equal(message.to[0].address, 'paciente@example.com');
  assert.equal(message.subject, 'Factura de prueba');
  assert.ok(message.html);
  assert.ok(message.attachments.length >= 1);
});
