import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('cloudinary: firma y sube imágenes, PDFs privados y los descarga', async (t) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1');
      requests.push({ method: req.method, url: req.url, body });
      if (req.url === '/v1_1/test-cloud/image/upload') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ public_id: 'medicore/users/avatars/u1', secure_url: 'https://res.cloudinary.com/test/image/upload/u1.jpg' }));
        return;
      }
      if (req.url === '/v1_1/test-cloud/raw/upload') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ public_id: 'medicore/invoices/F-1.pdf', secure_url: 'https://res.cloudinary.com/test/raw/upload/F-1.pdf' }));
        return;
      }
      if (req.url.startsWith('/v1_1/test-cloud/raw/download')) {
        res.setHeader('Content-Type', 'application/pdf');
        res.end('%PDF-1.7');
        return;
      }
      res.statusCode = 404;
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  process.env.CLOUDINARY_API_BASE = `http://127.0.0.1:${server.address().port}`;
  process.env.CLOUDINARY_URL = 'cloudinary://test-key:test-secret@test-cloud';
  const cloudinary = await import('../backend/src/cloudinary.js');

  assert.equal(cloudinary.isCloudinaryConfigured(), true);
  const image = await cloudinary.uploadImage(Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg', 'medicore/users/avatars', 'avatar.jpg');
  assert.equal(image.publicId, 'medicore/users/avatars/u1');
  assert.match(image.secureUrl, /res\.cloudinary\.com/);

  const pdf = await cloudinary.uploadInvoicePdf(Buffer.from('%PDF-1.7'), 'medicore/invoices/F-1.pdf');
  assert.equal(pdf.publicId, 'medicore/invoices/F-1.pdf');

  const downloaded = await cloudinary.downloadPrivatePdf('medicore/invoices/F-1.pdf');
  assert.equal(downloaded.toString(), '%PDF-1.7');

  const imageRequest = requests.find((r) => r.url === '/v1_1/test-cloud/image/upload');
  assert.match(imageRequest.body, /name="file"; filename="avatar.jpg"/);
  assert.match(imageRequest.body, /name="folder"\r\n\r\nmedicore\/users\/avatars/);
  assert.match(imageRequest.body, /name="api_key"\r\n\r\ntest-key/);
  assert.match(imageRequest.body, /name="signature"\r\n\r\n[0-9a-f]{40}/);

  const rawRequest = requests.find((r) => r.url === '/v1_1/test-cloud/raw/upload');
  assert.match(rawRequest.body, /name="type"\r\n\r\nauthenticated/);
  assert.match(rawRequest.body, /name="public_id"\r\n\r\nmedicore\/invoices\/F-1\.pdf/);

  const downloadRequest = requests.find((r) => r.url.startsWith('/v1_1/test-cloud/raw/download'));
  assert.match(downloadRequest.url, /public_id=medicore%2Finvoices%2FF-1\.pdf/);
  assert.match(downloadRequest.url, /type=authenticated/);
  assert.match(downloadRequest.url, /signature=[0-9a-f]{40}/);
});
