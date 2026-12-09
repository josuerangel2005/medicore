import { createHash } from 'crypto';

const API_BASE = String(process.env.CLOUDINARY_API_BASE || 'https://api.cloudinary.com').replace(/\/+$/, '');
const FOLDER_ROOT = String(process.env.CLOUDINARY_FOLDER || 'medicore').replace(/^\/+|\/+$/g, '');
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function credentials() {
  const url = String(process.env.CLOUDINARY_URL || '').trim();
  if (url) {
    try {
      const parsed = new URL(url);
      return {
        cloudName: parsed.hostname,
        apiKey: decodeURIComponent(parsed.username),
        apiSecret: decodeURIComponent(parsed.password)
      };
    } catch {
      return null;
    }
  }
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

export function isCloudinaryConfigured() {
  return credentials() !== null;
}

export function mediaFolder(name) {
  return `${FOLDER_ROOT}/${String(name).replace(/^\/+|\/+$/g, '')}`;
}

export function imageContentType(bytes) {
  const b = Buffer.from(bytes || []);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

export function validateImageBytes(bytes) {
  const buffer = Buffer.from(bytes || []);
  if (!buffer.length) return { error: 'Selecciona una imagen.' };
  if (buffer.length > MAX_IMAGE_BYTES) return { error: 'La imagen no puede superar 5 MB.' };
  const contentType = imageContentType(buffer);
  if (!contentType) return { error: 'La imagen debe ser JPG, PNG o WebP.' };
  return { buffer, contentType };
}

function signature(params, secret) {
  const payload = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha1').update(payload + secret).digest('hex');
}

async function request(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function upload({ resourceType, deliveryType, folder, publicId, fileName, contentType, bytes }) {
  const cfg = credentials();
  if (!cfg) throw new Error('Cloudinary no está configurado.');

  const params = { timestamp: String(Math.floor(Date.now() / 1000)) };
  if (folder) params.folder = folder;
  if (publicId) params.public_id = publicId;
  if (deliveryType) params.type = deliveryType;
  if (publicId) {
    params.overwrite = 'true';
    params.invalidate = 'true';
  }

  const form = new FormData();
  form.append('file', new Blob([bytes], { type: contentType }), fileName);
  for (const [key, value] of Object.entries(params)) form.append(key, value);
  form.append('api_key', cfg.apiKey);
  form.append('signature', signature(params, cfg.apiSecret));

  const response = await request(`${API_BASE}/v1_1/${cfg.cloudName}/${resourceType}/upload`, {
    method: 'POST',
    body: form
  });
  if (!response.ok) throw new Error('Cloudinary rechazó la subida.');
  const data = await response.json();
  if (!data || typeof data.public_id !== 'string' || !data.public_id) {
    throw new Error('Cloudinary no devolvió el identificador del archivo.');
  }
  return {
    publicId: data.public_id,
    secureUrl: typeof data.secure_url === 'string' ? data.secure_url : null
  };
}

export async function uploadImage(bytes, contentType, folder, fileName) {
  return upload({
    resourceType: 'image',
    folder,
    fileName,
    contentType,
    bytes
  });
}

export async function uploadInvoicePdf(bytes, publicId, fileName = 'factura.pdf') {
  return upload({
    resourceType: 'raw',
    deliveryType: 'authenticated',
    publicId,
    fileName,
    contentType: 'application/pdf',
    bytes
  });
}

export async function downloadPrivatePdf(publicId) {
  const cfg = credentials();
  if (!cfg) throw new Error('Cloudinary no está configurado.');
  const params = {
    public_id: publicId,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: 'authenticated'
  };
  const url = new URL(`${API_BASE}/v1_1/${cfg.cloudName}/raw/download`);
  url.searchParams.set('public_id', params.public_id);
  url.searchParams.set('timestamp', params.timestamp);
  url.searchParams.set('type', params.type);
  url.searchParams.set('api_key', cfg.apiKey);
  url.searchParams.set('signature', signature(params, cfg.apiSecret));

  const response = await request(url, { method: 'GET' });
  if (!response.ok) throw new Error('Cloudinary no pudo entregar el PDF.');
  return Buffer.from(await response.arrayBuffer());
}
