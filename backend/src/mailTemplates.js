const BRAND = 'Hospital San Rafael · MediCore HIS';

const MONTHS_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];

const BADGE_TONES = {
  danger: { bg: '#fee2e2', fg: '#b91c1c' },
  warning: { bg: '#fef3c7', fg: '#92400e' },
  success: { bg: '#dcfce7', fg: '#166534' },
  info: { bg: '#dbeafe', fg: '#1e40af' }
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

export function safeImageUrl(value) {
  const url = String(value ?? '').trim();
  return /^https:\/\//i.test(url) ? url : '';
}

export function formatDateEs(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  if (!match) return '';
  const day = Number(match[3]);
  const month = MONTHS_ES[Number(match[2]) - 1];
  if (!month || day < 1 || day > 31) return '';
  return `${day} de ${month} de ${match[1]}`;
}

function logoHtml(logo) {
  if (!logo) return '';
  const src = logo.cid ? `cid:${logo.cid}` : safeImageUrl(logo.url);
  if (!src) return '';
  const alt = escapeHtml(logo.alt || BRAND);
  return `<img src="${escapeHtml(src)}" alt="${alt}" height="40" style="display:block;height:40px;width:auto;max-height:40px;border:0;outline:none;text-decoration:none" />`;
}

function badgeHtml(badge) {
  if (!badge || !badge.label) return '';
  const tone = BADGE_TONES[badge.tone] || BADGE_TONES.info;
  return `<span style="display:inline-block;margin-left:8px;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:.02em;vertical-align:middle;background:${tone.bg};color:${tone.fg}">${escapeHtml(badge.label)}</span>`;
}

function detailsHtml(details) {
  if (!Array.isArray(details) || !details.length) return '';
  const rows = details.map((row) => {
    const valueStyle = row.strong
      ? 'font-size:16px;font-weight:700;color:#0f172a'
      : 'font-size:14px;color:#0f172a';
    return `<tr>
      <td class="mail-detail-label" style="padding:8px 0;font-size:13px;color:#64748b;vertical-align:top">${escapeHtml(row.label)}</td>
      <td class="mail-detail-value" style="padding:8px 0;text-align:right;${valueStyle};vertical-align:top">${escapeHtml(row.value)}</td>
    </tr>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 0;border-top:1px solid #e5e9f2">${rows}</table>`;
}

export function mailLayout({ title, intro, preheader, logo, badge, details, actionLabel, actionUrl, note, footerNote }) {
  const safeUrl = /^https?:\/\//i.test(String(actionUrl ?? '')) ? String(actionUrl) : '';
  const preheaderText = escapeHtml(preheader || intro || title);
  const filler = '&nbsp;&zwnj;'.repeat(40);
  const logoMarkup = logoHtml(logo);
  const button = safeUrl && actionLabel
    ? `<table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>
        <td align="center" bgcolor="#2563eb" style="border-radius:10px">
          <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener" style="display:inline-block;padding:13px 22px;font-family:Arial,sans-serif;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px">${escapeHtml(actionLabel)}</a>
        </td>
      </tr></table>`
    : '';
  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(title)}</title>
<style>
  @media (prefers-color-scheme: dark) {
    .mail-bg{background:#0b1220 !important}
    .mail-card{background:#111a2c !important;border-color:#1f2b41 !important}
    .mail-title{color:#e9eefb !important}
    .mail-text{color:#a8b5cc !important}
    .mail-hint{color:#7c8aa5 !important}
    .mail-foot{color:#64748b !important}
    .mail-detail-label{color:#8b98b0 !important}
    .mail-detail-value{color:#e9eefb !important}
  }
</style>
</head>
<body style="margin:0;background:#f5f7fb;font-family:Arial,sans-serif;color:#0f172a">
  <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${preheaderText}${filler}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="mail-bg" style="background:#f5f7fb;padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="mail-card" style="max-width:560px;background:#ffffff;border:1px solid #e5e9f2;border-radius:16px;overflow:hidden">
        <tr><td style="padding:28px 32px 8px">
          ${logoMarkup ? `<div style="margin:0 0 14px">${logoMarkup}</div>` : '<div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:#2563eb;text-transform:uppercase;margin:0 0 14px">Hospital San Rafael · MediCore HIS</div>'}
          <h1 class="mail-title" style="margin:0 0 8px;font-size:22px;line-height:1.25">${escapeHtml(title)}${badgeHtml(badge)}</h1>
          <p class="mail-text" style="margin:0;color:#64748b;font-size:15px;line-height:1.6">${escapeHtml(intro)}</p>
          ${detailsHtml(details)}
        </td></tr>
        ${button ? `<tr><td style="padding:20px 32px 8px">${button}</td></tr>` : ''}
        <tr><td style="padding:8px 32px 8px">
          <p class="mail-text" style="margin:0;color:#64748b;font-size:12px;line-height:1.6">${escapeHtml(note)}</p>
          ${safeUrl ? `<p class="mail-hint" style="margin:12px 0 0;color:#94a3b8;font-size:11px;line-height:1.6;word-break:break-all">${escapeHtml(safeUrl)}</p>` : ''}
        </td></tr>
        <tr><td style="padding:16px 32px 24px;border-top:1px solid #e5e9f2">
          <p class="mail-foot" style="margin:0;color:#94a3b8;font-size:11px;line-height:1.6">${escapeHtml(footerNote || `${BRAND}. Correo automático, no responder.`)}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

export function verificationEmail({ name, url, logo }) {
  const title = 'Verifica tu correo';
  const intro = `Hola ${name}. Confirma que este correo pertenece a tu cuenta para activar el acceso a MediCore HIS.`;
  return {
    subject: 'Verifica tu correo · MediCore HIS',
    text: [
      `Hola ${name}.`,
      '',
      'Confirma que este correo pertenece a tu cuenta para activar el acceso a MediCore HIS:',
      url,
      '',
      'El enlace vence en 24 horas y solo puede usarse una vez.',
      'Si no creaste esta cuenta, ignora este correo y no compartas el enlace.',
      '',
      `${BRAND}. Correo automático, no responder.`
    ].join('\n'),
    html: mailLayout({
      title,
      intro,
      preheader: 'Confirma tu correo para activar tu cuenta. El enlace vence en 24 horas.',
      logo,
      details: [
        { label: 'Qué debes hacer', value: 'Pulsa el botón e inicia sesión.' },
        { label: 'Vigencia del enlace', value: '24 horas' },
        { label: 'Uso', value: 'Un solo uso' }
      ],
      actionLabel: 'Verificar correo',
      actionUrl: url,
      note: 'El enlace vence en 24 horas y solo puede usarse una vez. Si no creaste esta cuenta, ignora el mensaje y no compartas el enlace con nadie.'
    })
  };
}

export function passwordResetEmail({ name, url, logo }) {
  const title = 'Restablece tu contraseña';
  const intro = `Hola ${name}. Recibimos una solicitud para restablecer la contraseña de tu cuenta de MediCore HIS.`;
  return {
    subject: 'Restablece tu contraseña · MediCore HIS',
    text: [
      `Hola ${name}.`,
      '',
      'Recibimos una solicitud para restablecer la contraseña de tu cuenta de MediCore HIS.',
      url,
      '',
      'El enlace vence en 1 hora y solo puede usarse una vez.',
      'Tu contraseña actual sigue activa hasta que completes el cambio.',
      'Si no solicitaste este cambio, ignora este correo.',
      '',
      `${BRAND}. Correo automático, no responder.`
    ].join('\n'),
    html: mailLayout({
      title,
      intro,
      preheader: 'Restablece tu contraseña. El enlace vence en 1 hora.',
      logo,
      details: [
        { label: 'Vigencia del enlace', value: '1 hora' },
        { label: 'Uso', value: 'Un solo uso' },
        { label: 'Contraseña actual', value: 'Sigue activa hasta el cambio' }
      ],
      actionLabel: 'Crear nueva contraseña',
      actionUrl: url,
      note: 'Si no solicitaste este cambio, ignora este correo: tu contraseña no cambiará hasta que uses el enlace.'
    })
  };
}

export function testEmail({ to, from, host, port, when, logo, appUrl }) {
  const title = 'Correo de prueba';
  const intro = 'La configuración SMTP de MediCore HIS funciona correctamente.';
  const sentAt = when || new Date().toISOString().slice(0, 10);
  return {
    subject: 'Correo de prueba · MediCore HIS',
    text: [
      'La configuración SMTP de MediCore HIS funciona correctamente.',
      '',
      `Servidor: ${host}:${port}`,
      `Remitente: ${from}`,
      `Destinatario: ${to}`,
      `Enviado: ${sentAt}`,
      '',
      'No se requiere ninguna acción. Si no esperabas este correo, ignóralo.',
      '',
      `${BRAND}. Correo automático, no responder.`
    ].join('\n'),
    html: mailLayout({
      title,
      intro,
      preheader: `Prueba de envío a ${to}.`,
      logo,
      details: [
        { label: 'Servidor SMTP', value: `${host}:${port}` },
        { label: 'Remitente', value: from },
        { label: 'Destinatario', value: to },
        { label: 'Enviado', value: sentAt }
      ],
      actionLabel: 'Abrir MediCore HIS',
      actionUrl: appUrl || '',
      note: 'No se requiere ninguna acción. Si no esperabas este correo, ignóralo.'
    })
  };
}

export function invoiceEmail({ invoice, appUrl, cop, logo }) {
  const due = formatDateEs(invoice.dueOn);
  const badge = invoice.status === 'Pagada'
    ? { label: 'Pagada', tone: 'success' }
    : invoice.overdue
      ? { label: 'Vencida', tone: 'danger' }
      : { label: 'Pendiente', tone: 'warning' };
  const amount = cop(invoice.amount);
  return {
    subject: `Factura ${invoice.number} · Hospital San Rafael`,
    text: [
      `Adjuntamos la factura ${invoice.number} de ${invoice.patient}.`,
      '',
      `Concepto: ${invoice.concept || '—'}`,
      `Vencimiento: ${due || invoice.dueOn || '—'}`,
      `Estado: ${badge.label}`,
      `Total: ${amount}`,
      '',
      'El comprobante va adjunto en formato PDF.',
      '',
      `${BRAND}. Correo automático, no responder.`
    ].join('\n'),
    html: mailLayout({
      title: `Factura ${invoice.number}`,
      intro: `Adjuntamos la factura de ${invoice.patient}.`,
      preheader: `Factura ${invoice.number} de ${invoice.patient} por ${amount}.`,
      logo,
      badge,
      details: [
        { label: 'N.º de factura', value: invoice.number },
        { label: 'Paciente', value: invoice.patient },
        { label: 'Concepto', value: invoice.concept || '—' },
        { label: 'Vencimiento', value: due || invoice.dueOn || '—' },
        { label: 'Estado', value: badge.label },
        { label: 'Total', value: amount, strong: true }
      ],
      actionLabel: 'Abrir MediCore HIS',
      actionUrl: appUrl,
      note: 'El comprobante va adjunto en formato PDF.'
    })
  };
}
