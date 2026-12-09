import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.resolve(__dirname, '../../frontend/assets/logo-icon.png');

const C = {
  navy: '#0f172a',
  text: '#0f172a',
  soft: '#64748b',
  border: '#e5e9f2',
  surface: '#f8fafc',
  primary: '#2563eb',
  primarySoft: '#dbeafe',
  success: '#10b981',
  warning: '#f59e0b',
  danger: '#ef4444'
};

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const UNITS = ['CERO', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ',
  'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE',
  'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS',
  'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const TENS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const HUNDREDS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS',
  'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

const money = (n) => '$ ' + (Number(n) || 0).toLocaleString('es-CO', {
  maximumFractionDigits: 0
});

function underThousand(n) {
  if (n === 0) return 'CERO';
  if (n === 100) return 'CIEN';
  if (n < 30) return UNITS[n];
  if (n < 100) {
    const rest = n % 10;
    return TENS[Math.floor(n / 10)] + (rest ? ' Y ' + UNITS[rest] : '');
  }
  const rest = n % 100;
  return HUNDREDS[Math.floor(n / 100)] + (rest ? ' ' + underThousand(rest) : '');
}

function amountInWords(value) {
  const cents = Math.round((Number(value) || 0) * 100);
  let n = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, '0');

  if (n === 0) return `CERO PESOS CON ${fraction}/100`;
  if (n === 1000000000) return `MIL MILLONES PESOS CON ${fraction}/100`;

  let words = '';
  const millions = Math.floor(n / 1000000);
  n %= 1000000;
  const thousands = Math.floor(n / 1000);
  const units = n % 1000;

  if (millions) {
    const prefix = millions === 1 ? 'UN' : underThousand(millions).replace(/UNO$/, 'UN').replace(/VEINTIUNO$/, 'VEINTIÚN');
    words += `${prefix} MILLÓN${millions === 1 ? '' : 'ES'}`;
  }
  if (thousands) {
    const prefix = thousands === 1 ? 'MIL' : `${underThousand(thousands).replace(/UNO$/, 'UN').replace(/VEINTIUNO$/, 'VEINTIÚN')} MIL`;
    words += `${words ? ' ' : ''}${prefix}`;
  }
  if (units) words += `${words ? ' ' : ''}${underThousand(units)}`;

  return `${words} PESOS CON ${fraction}/100`;
}

function dateLabel(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!m) return '—';
  return `${m[3]} ${MONTHS[Number(m[2]) - 1] || m[2]} ${m[1]}`;
}

function invoiceState(inv) {
  if (inv.status === 'Pagada') return { label: 'Pagada', color: C.success, bg: '#ecfdf5' };
  if (inv.overdue) return { label: 'Vencida', color: C.danger, bg: '#fef2f2' };
  return { label: 'Pendiente', color: C.warning, bg: '#fffbeb' };
}

function label(doc, text, x, y, width) {
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.soft)
    .text(text.toUpperCase(), x, y, { width, characterSpacing: 0.6, lineBreak: false });
}

function value(doc, text, x, y, width, color = C.text) {
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(color)
    .text(text, x, y, { width, lineBreak: false, ellipsis: true });
}

function panel(doc, x, y, width, height, fill = C.surface) {
  doc.save();
  doc.roundedRect(x, y, width, height, 8).fillAndStroke(fill, C.border);
  doc.restore();
}

function drawHeader(doc, inv, margin, contentWidth, logoBuffer) {
  let drawn = false;
  if (logoBuffer) {
    try {
      doc.image(logoBuffer, margin, margin, { fit: [46, 46] });
      drawn = true;
    } catch {
      drawn = false;
    }
  }
  if (!drawn && fs.existsSync(LOGO_PATH)) doc.image(LOGO_PATH, margin, margin, { fit: [46, 46] });

  doc.font('Helvetica-Bold').fontSize(18).fillColor(C.navy)
    .text('MediCore HIS', margin + 58, margin + 1, { lineBreak: false });
  doc.font('Helvetica').fontSize(9.5).fillColor(C.soft)
    .text('Hospital San Rafael · Sistema de información hospitalaria', margin + 58, margin + 25, {
      width: contentWidth - 200,
      lineBreak: false,
      ellipsis: true
    });

  doc.font('Helvetica-Bold').fontSize(22).fillColor(C.navy)
    .text('FACTURA', doc.page.width - margin - 190, margin, { width: 190, align: 'right', lineBreak: false });
  doc.font('Helvetica').fontSize(10).fillColor(C.soft)
    .text(inv.number, doc.page.width - margin - 190, margin + 29, { width: 190, align: 'right', lineBreak: false });

  doc.save();
  doc.moveTo(margin, margin + 70).lineTo(doc.page.width - margin, margin + 70)
    .lineWidth(1).strokeColor(C.border).stroke();
  doc.restore();
}

function drawMetadata(doc, inv, state, margin, contentWidth, y) {
  panel(doc, margin, y, contentWidth, 58);
  const cell = (contentWidth - 32) / 4;
  const rows = [
    ['Emisión', dateLabel(inv.issuedOn)],
    ['Vencimiento', dateLabel(inv.dueOn)],
    ['Estado', state.label],
    ['Pago', inv.paidOn ? dateLabel(inv.paidOn) : 'Pendiente']
  ];

  rows.forEach(([title, content], i) => {
    const x = margin + 16 + i * cell;
    label(doc, title, x, y + 12, cell - 8);
    value(doc, content, x, y + 28, cell - 8, i === 2 ? state.color : C.text);
  });
}

function drawParties(doc, inv, state, margin, contentWidth, y) {
  const gap = 12;
  const leftWidth = Math.round((contentWidth - gap) * 0.62);
  const rightWidth = contentWidth - gap - leftWidth;

  panel(doc, margin, y, leftWidth, 64);
  label(doc, 'Paciente', margin + 16, y + 12, leftWidth - 32);
  doc.font('Helvetica-Bold').fontSize(13).fillColor(C.text)
    .text(inv.patient, margin + 16, y + 27, { width: leftWidth - 32, height: 20, ellipsis: true, lineBreak: false });
  if (inv.patientId) {
    doc.font('Helvetica').fontSize(8.5).fillColor(C.soft)
      .text(`ID ${inv.patientId}`, margin + 16, y + 46, { width: leftWidth - 32, lineBreak: false });
  }

  panel(doc, margin + leftWidth + gap, y, rightWidth, 64);
  label(doc, 'Emitido por', margin + leftWidth + gap + 16, y + 12, rightWidth - 32);
  doc.font('Helvetica-Bold').fontSize(11.5).fillColor(C.text)
    .text('Hospital San Rafael', margin + leftWidth + gap + 16, y + 27, {
      width: rightWidth - 32,
      lineBreak: false,
      ellipsis: true
    });
  doc.font('Helvetica').fontSize(9).fillColor(C.soft)
    .text('Comprobante de factura', margin + leftWidth + gap + 16, y + 45, {
      width: rightWidth - 32,
      lineBreak: false
    });
}

function drawItems(doc, inv, margin, contentWidth, y) {
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(C.navy)
    .text('Detalle de la factura', margin, y, { lineBreak: false });

  const tableY = y + 18;
  const headerHeight = 28;
  const rowHeight = 46;

  doc.save();
  doc.roundedRect(margin, tableY, contentWidth, headerHeight, 6).fill(C.navy);
  doc.restore();

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#ffffff')
    .text('CONCEPTO', margin + 16, tableY + 10, { width: contentWidth - 190, lineBreak: false });
  doc.text('MONTO', doc.page.width - margin - 130, tableY + 10, { width: 114, align: 'right', lineBreak: false });

  const rowY = tableY + headerHeight;
  doc.save();
  doc.rect(margin, rowY, contentWidth, rowHeight).fillAndStroke('#ffffff', C.border);
  doc.restore();

  doc.font('Helvetica-Bold').fontSize(10).fillColor(C.text)
    .text(inv.concept, margin + 16, rowY + 13, {
      width: contentWidth - 190,
      height: 28,
      ellipsis: true
    });
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(C.text)
    .text(money(inv.amount), doc.page.width - margin - 130, rowY + 16, {
      width: 114,
      align: 'right',
      lineBreak: false
    });

  return rowY + rowHeight;
}

function drawTotals(doc, inv, state, margin, contentWidth, y) {
  const width = 250;
  const x = doc.page.width - margin - width;
  const height = 92;

  panel(doc, x, y, width, height, '#ffffff');
  doc.font('Helvetica').fontSize(9).fillColor(C.soft)
    .text('Total facturado', x + 18, y + 16, { width: width - 36, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(22).fillColor(C.navy)
    .text(money(inv.amount), x + 18, y + 31, { width: width - 36, align: 'right', lineBreak: false });

  doc.save();
  doc.moveTo(x + 18, y + 64).lineTo(x + width - 18, y + 64)
    .lineWidth(1).strokeColor(C.border).stroke();
  doc.restore();

  doc.font('Helvetica').fontSize(8.5).fillColor(C.soft)
    .text(inv.status === 'Pagada' ? 'Factura pagada' : 'Saldo sujeto a confirmación', x + 18, y + 73, {
      width: width - 36,
      lineBreak: false
    });
  doc.font('Helvetica-Bold').fontSize(9).fillColor(state.color)
    .text(state.label.toUpperCase(), x + 18, y + 73, {
      width: width - 36,
      align: 'right',
      characterSpacing: 0.5,
      lineBreak: false
    });

  return y + height;
}

function drawWords(doc, inv, margin, contentWidth, y) {
  panel(doc, margin, y, contentWidth, 64);
  label(doc, 'Importe en letras', margin + 16, y + 12, contentWidth - 32);
  doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text)
    .text(`SON: ${amountInWords(inv.amount)}`, margin + 16, y + 28, {
      width: contentWidth - 32,
      height: 26,
      ellipsis: true
    });
  return y + 64;
}

function drawNotes(doc, margin, contentWidth, y) {
  panel(doc, margin, y, contentWidth, 62);
  label(doc, 'Notas', margin + 16, y + 12, contentWidth - 32);
  doc.font('Helvetica').fontSize(8.5).fillColor(C.soft)
    .text('Este comprobante refleja los datos registrados en MediCore HIS al momento de su generación.', margin + 16, y + 27, {
      width: contentWidth - 32,
      lineBreak: false
    })
    .text('Para consultas sobre esta factura, contacte a la administración del Hospital San Rafael.', margin + 16, y + 41, {
      width: contentWidth - 32,
      lineBreak: false
    });
  return y + 62;
}

function drawFooter(doc, margin, contentWidth) {
  const y = doc.page.height - 92;
  doc.save();
  doc.moveTo(margin, y).lineTo(doc.page.width - margin, y)
    .lineWidth(1).strokeColor(C.border).stroke();
  doc.restore();

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.navy)
    .text('Hospital San Rafael · MediCore HIS', margin, y + 14, { lineBreak: false });
  doc.font('Helvetica').fontSize(8.5).fillColor(C.soft)
    .text('Documento generado electrónicamente. Válido sin firma autógrafa.', margin, y + 27, { lineBreak: false });
  doc.font('Helvetica').fontSize(8).fillColor(C.soft)
    .text(`Generado el ${dateLabel(new Date().toISOString().slice(0, 10))}`, doc.page.width - margin - 200, y + 27, {
      width: 200,
      align: 'right',
      lineBreak: false
    });
}

function drawInvoice(doc, inv, logoBuffer) {
  const margin = 48;
  const contentWidth = doc.page.width - margin * 2;
  const state = invoiceState(inv);

  doc.info.Title = `Factura ${inv.number}`;
  doc.info.Author = 'MediCore HIS';
  doc.info.Subject = 'Comprobante de factura';
  doc.info.Creator = 'MediCore HIS';

  drawHeader(doc, inv, margin, contentWidth, logoBuffer);
  drawMetadata(doc, inv, state, margin, contentWidth, 132);
  drawParties(doc, inv, state, margin, contentWidth, 204);
  const tableEnd = drawItems(doc, inv, margin, contentWidth, 288);
  const totalsEnd = drawTotals(doc, inv, state, margin, contentWidth, tableEnd + 18);
  const wordsEnd = drawWords(doc, inv, margin, contentWidth, totalsEnd + 18);
  drawNotes(doc, margin, contentWidth, wordsEnd + 12);
  drawFooter(doc, margin, contentWidth);
}

export function buildInvoicePdf(inv, options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, compress: true });
    const chunks = [];

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      drawInvoice(doc, inv, options.logoBuffer || null);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
