import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
const appJs = readFileSync(new URL('../frontend/app.js', import.meta.url), 'utf8');

function boot(t, beforeLoad) {
  const dom = new JSDOM(html, { url: 'http://localhost:3200/', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  win.Chart = class { constructor() { this.destroy = () => {}; } };
  win.fetch = async () => { throw new Error('fetch inesperado en pruebas de UI'); };
  if (beforeLoad) beforeLoad(win);
  win.eval(appJs);
  t.after(() => win.close());
  return win;
}

function today(iso) { return new Date().toISOString(); }
function daysAgo(n) { return new Date(Date.now() - n * 864e5).toISOString(); }

const FIXTURE = [
  { event: 'LOGIN_SUCCESS', username: 'admin', ip: '10.0.0.1', detail: 'Inicio de sesión correcto', status: 'OK', log_type: 'success', created_at: today() },
  { event: 'LOGIN_FAILED', username: 'admin', ip: '10.0.0.2', detail: 'Credenciales inválidas', status: 'FAIL', log_type: 'danger', created_at: today() },
  { event: 'LOGIN_BLOCKED', username: 'admin', ip: '10.0.0.3', detail: 'Cuenta bloqueada por 15 minutos', status: 'FAIL', log_type: 'warning', created_at: today() },
  { event: 'LOGOUT', username: 'admin', ip: '10.0.0.1', detail: 'Cierre de sesión', status: 'OK', log_type: 'info', created_at: today() },
  { event: 'PATIENT_ADMIT', username: 'admin', ip: '10.0.0.1', detail: 'Ingreso P-10242', status: 'OK', log_type: 'success', created_at: daysAgo(10) }
];

async function blobText(win, blob) {
  if (typeof blob.text === 'function') return blob.text();
  return await new Promise((resolve, reject) => {
    const fr = new win.FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsText(blob);
  });
}

async function loadWith(win, rows) {
  win.fetch = async (url) => {
    const items = String(url).includes('/audit-logs') ? rows : [];
    return { ok: true, status: 200, json: async () => ({ items }) };
  };
  await win.eval('loadAllData().then(() => renderAuditTable())');
}
function setVal(win, id, value) {
  const el = win.document.getElementById(id);
  el.value = value;
  el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

test('login: labels asociados, autocompletado y alerta accesible', (t) => {
  const win = boot(t);
  const d = win.document;
  assert.ok(d.querySelector('label[for="loginUser"]'));
  assert.ok(d.querySelector('label[for="loginPass"]'));
  assert.equal(d.getElementById('loginUser').getAttribute('autocomplete'), 'username');
  assert.equal(d.getElementById('loginPass').getAttribute('autocomplete'), 'current-password');
  assert.equal(d.getElementById('loginAlert').getAttribute('role'), 'alert');
  assert.equal(d.getElementById('loginAlert').getAttribute('aria-live'), 'polite');
  assert.equal(d.getElementById('togglePass').getAttribute('aria-label'), 'Mostrar contraseña');
  assert.equal(d.getElementById('togglePass').getAttribute('aria-pressed'), 'false');
});

test('login: alternar visibilidad de la contraseña actualiza estado accesible', (t) => {
  const win = boot(t);
  const d = win.document;
  const pass = d.getElementById('loginPass');
  const btn = d.getElementById('togglePass');
  btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(pass.type, 'text');
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.equal(btn.getAttribute('aria-label'), 'Ocultar contraseña');
  assert.equal(d.getElementById('eyeOffIcon').classList.contains('hidden'), false);
  btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(pass.type, 'password');
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
});

test('login: valida usuario vacío sin llamar al API', (t) => {
  const win = boot(t);
  const d = win.document;
  let calls = 0;
  win.fetch = async () => { calls++; return { ok: true, json: async () => ({}) }; };
  d.getElementById('loginForm').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(d.getElementById('loginAlert').textContent.trim(), 'Ingresa tu usuario.');
  assert.equal(d.getElementById('loginUser').getAttribute('aria-invalid'), 'true');
  assert.equal(calls, 0);
});

test('login: valida contraseña vacía', (t) => {
  const win = boot(t);
  const d = win.document;
  d.getElementById('loginUser').value = 'admin';
  d.getElementById('loginForm').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(d.getElementById('loginAlert').textContent.trim(), 'Ingresa tu contraseña.');
  assert.equal(d.getElementById('loginPass').getAttribute('aria-invalid'), 'true');
});

test('auditoría: métricas del día separan fallos y bloqueos', async (t) => {
  const win = boot(t);
  const d = win.document;
  await loadWith(win, FIXTURE);
  assert.equal(d.getElementById('aEvt').textContent, '4');
  assert.equal(d.getElementById('aOk').textContent, '1');
  assert.equal(d.getElementById('aFail').textContent, '1');
  assert.equal(d.getElementById('aBlock').textContent, '1');
  assert.equal(win.eval('humanEvent("LOGIN_BLOCKED")'), 'Cuenta bloqueada');
  assert.equal(win.eval('humanEvent("PATIENT_ADMIT")'), 'Ingreso de paciente');
});

test('auditoría: búsqueda, resultado y rango filtran la tabla', async (t) => {
  const win = boot(t);
  const d = win.document;
  await loadWith(win, FIXTURE);

  setVal(win, 'auditSearch', 'bloqueada');
  assert.equal(d.querySelectorAll('#auditTable tr').length, 1);
  assert.equal(d.getElementById('auditInfo').textContent, '1 evento');

  setVal(win, 'auditSearch', '');
  setVal(win, 'auditResult', 'FAIL');
  assert.equal(d.querySelectorAll('#auditTable tr').length, 2);

  setVal(win, 'auditResult', '');
  setVal(win, 'auditRange', 'today');
  assert.equal(d.querySelectorAll('#auditTable tr').length, 4);

  setVal(win, 'auditRange', 'all');
  setVal(win, 'auditFilter', 'Pacientes');
  assert.equal(d.querySelectorAll('#auditTable tr').length, 1);
});

test('auditoría: botones de limpiar restablecen búsqueda y filtros', async (t) => {
  const win = boot(t);
  const d = win.document;
  await loadWith(win, FIXTURE);

  setVal(win, 'auditSearch', 'bloqueada');
  assert.equal(d.getElementById('auditClear').classList.contains('hidden'), false);
  d.getElementById('auditClear').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(d.getElementById('auditSearch').value, '');
  assert.equal(d.getElementById('auditClear').classList.contains('hidden'), true);
  assert.equal(d.querySelectorAll('#auditTable tr').length, FIXTURE.length);

  setVal(win, 'auditFilter', 'Pacientes');
  assert.equal(d.getElementById('auditClearAll').hidden, false);
  d.getElementById('auditClearAll').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(d.getElementById('auditFilter').value, 'Todos los eventos');
  assert.equal(d.getElementById('auditResult').value, '');
  assert.equal(d.getElementById('auditRange').value, 'all');
  assert.equal(d.querySelectorAll('#auditTable tr').length, FIXTURE.length);
  assert.equal(d.getElementById('auditClearAll').hidden, true);
});

test('auditoría: paginación real de 25 en 25', async (t) => {
  const win = boot(t);
  const d = win.document;
  const rows = Array.from({ length: 30 }, (_, i) => ({
    event: 'LOGIN_SUCCESS', username: `u${i}`, ip: '10.0.0.1', detail: `Evento ${i}`, status: 'OK', log_type: 'success', created_at: today()
  }));
  await loadWith(win, rows);
  assert.equal(d.querySelectorAll('#auditTable tr').length, 25);
  assert.match(d.getElementById('auditPgInfo').textContent, /1-25 de 30 eventos/);
  win.eval('gotoAuditPage(2)');
  assert.equal(d.querySelectorAll('#auditTable tr').length, 5);
  assert.match(d.getElementById('auditPgInfo').textContent, /26-30 de 30 eventos/);
});

test('auditoría: exportar CSV respeta el filtro activo', async (t) => {
  const win = boot(t);
  const d = win.document;
  let blob = null;
  win.URL.createObjectURL = (b) => { blob = b; return 'blob:test'; };
  win.URL.revokeObjectURL = () => {};
  win.HTMLAnchorElement.prototype.click = function () {};
  await loadWith(win, FIXTURE);
  setVal(win, 'auditSearch', 'bloqueada');
  win.eval('exportAudit()');
  assert.ok(blob, 'debe generarse un blob CSV');
  const text = await blobText(win, blob);
  const lines = text.replace(/^\ufeff/, '').trim().split(/\r?\n/);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Categoría/);
  assert.match(lines[1], /Cuenta bloqueada/);
});

function inlineThemeScript() {
  const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  return blocks.find(code => code.includes('medicore_theme'));
}

test('login: alternar tema claro/oscuro y persistirlo', (t) => {
  const win = boot(t);
  const d = win.document;
  const toggle = d.getElementById('loginThemeToggle');
  assert.ok(toggle, 'debe existir el botón de tema en el login');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(d.getElementById('loginSunIcon').classList.contains('hidden'), true);
  assert.equal(d.getElementById('loginMoonIcon').classList.contains('hidden'), false);

  toggle.click();
  assert.equal(d.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(win.localStorage.getItem('medicore_theme'), 'dark');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(toggle.getAttribute('aria-label'), 'Cambiar a tema claro');
  assert.equal(d.getElementById('loginSunIcon').classList.contains('hidden'), false);
  assert.equal(d.getElementById('loginMoonIcon').classList.contains('hidden'), true);

  toggle.click();
  assert.equal(d.documentElement.getAttribute('data-theme'), 'light');
  assert.equal(win.localStorage.getItem('medicore_theme'), 'light');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');

  const themeScript = inlineThemeScript();
  assert.ok(themeScript, 'debe existir el script de tema previo al pintado');
  win.localStorage.setItem('medicore_theme', 'dark');
  d.documentElement.removeAttribute('data-theme');
  win.eval(themeScript);
  assert.equal(d.documentElement.getAttribute('data-theme'), 'dark', 'el script debe restaurar el tema guardado');
  win.localStorage.setItem('medicore_theme', 'light');
  d.documentElement.removeAttribute('data-theme');
  win.eval(themeScript);
  assert.equal(d.documentElement.getAttribute('data-theme'), 'light');
});

test('navegación: aria-current y cajón móvil con overlay y Escape', (t) => {
  const win = boot(t);
  const d = win.document;
  const overview = d.querySelector('.nav-item[data-view="overview"]');
  const patients = d.querySelector('.nav-item[data-view="patients"]');
  assert.equal(overview.getAttribute('aria-current'), 'page');
  assert.equal(overview.tagName, 'BUTTON');
  assert.equal(overview.getAttribute('type'), 'button');

  patients.click();
  assert.equal(patients.getAttribute('aria-current'), 'page');
  assert.equal(overview.hasAttribute('aria-current'), false);
  assert.equal(d.getElementById('view-patients').classList.contains('hidden'), false);
  assert.equal(d.getElementById('view-overview').classList.contains('hidden'), true);

  win.innerWidth = 390;
  const menuBtn = d.getElementById('menuBtn');
  const overlay = d.getElementById('sidebarOverlay');
  menuBtn.click();
  assert.equal(d.getElementById('sidebar').classList.contains('open'), true);
  assert.equal(menuBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(overlay.hidden, false);

  d.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(d.getElementById('sidebar').classList.contains('open'), false);
  assert.equal(menuBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(overlay.hidden, true);
});

async function loadOverview(win, patients) {
  win.fetch = async (url) => {
    const u = String(url);
    const items = u.includes('/patients') ? patients
      : u.includes('/doctors') ? OV_DOCTORS
      : u.includes('/inventory') ? []
      : u.includes('/audit-logs') ? []
      : [];
    return { ok: true, status: 200, json: async () => ({ items }) };
  };
  await win.eval('loadAllData().then(() => { renderKpis(); renderAlerts(); updateOccSummary(); })');
}

const OV_DOCTORS = [{ name: 'Dra. Cardiología' }, { name: 'Dr. Neumo' }, { name: 'Dr. Cirujano' }];

const OV_FIXTURE = [
  { id: 'P-1', name: 'Ana Uno', status: 'Crítico', type: 'Urgencias', docSpec: '—', doc: 'Sin asignar', room: '101', diag: 'Sepsis', added: true },
  { id: 'P-2', name: 'Beto Dos', status: 'Estable', type: 'Internado', docSpec: 'Cardiología', doc: 'Dra. Cardiología', room: '102', diag: 'Arritmia', added: false },
  { id: 'P-3', name: 'Carla Tres', status: 'Estable', type: 'Internado', docSpec: 'Neumología', doc: 'Dr. Neumo', room: '103', diag: 'EPOC', added: false },
  { id: 'P-4', name: 'Dora Cuatro', status: 'Alta médica', type: 'Internado', docSpec: 'Cirugía General', doc: 'Dr. Cirujano', room: 'ALTA', diag: 'Post-op', added: false },
  { id: 'P-5', name: 'Eva Cinco', status: 'Estable', type: 'Observación', docSpec: 'Desconocida', doc: 'Dra. Rara', room: '105', diag: 'En estudio', added: false }
];

test('resumen: KPIs reales, críticos y sin asignar', async (t) => {
  const win = boot(t);
  await loadOverview(win, OV_FIXTURE);
  const d = win.document;
  assert.equal(d.getElementById('kActive').textContent, '4');
  assert.equal(d.getElementById('kCritTotal').textContent, '1');
  assert.equal(d.getElementById('kCritChip').textContent, '1 crítico');
  assert.ok(d.getElementById('kCritChip').classList.contains('chip-danger'));
  assert.ok(d.getElementById('kCritPct').textContent.startsWith('25%'));
  assert.equal(d.getElementById('kUnassigned').textContent, '2');
  assert.equal(d.getElementById('kUnassignedChip').textContent, '2 pendientes');
  assert.ok(d.getElementById('kUnassignedChip').classList.contains('chip-warning'));
  assert.equal(d.getElementById('kDisch').textContent, '1');
  assert.equal(d.getElementById('kInt').textContent, '2');
  assert.equal(d.getElementById('kUrg').textContent, '1');
  assert.equal(d.getElementById('kObs').textContent, '1');
});

test('resumen: especialidad desconocida va a Sin asignar', async (t) => {
  const win = boot(t);
  await loadOverview(win, OV_FIXTURE);
  const summary = win.document.getElementById('occSummary').textContent;
  assert.ok(summary.includes('1 en Sin asignar'), summary);
  assert.ok(summary.includes('1 en Urgencias'), summary);
  assert.ok(summary.includes('1 en Medicina Int.'), summary);
  assert.ok(summary.includes('1 en Cardiología'), summary);
  assert.equal(win.document.getElementById('occEmpty').classList.contains('hidden'), true);
});

test('resumen: estado vacío honesto sin pacientes activos', async (t) => {
  const win = boot(t);
  await loadOverview(win, []);
  const d = win.document;
  assert.equal(d.getElementById('kCritChip').textContent, 'Sin críticos');
  assert.ok(d.getElementById('kCritChip').classList.contains('chip-muted'));
  assert.equal(d.getElementById('kCritPct').textContent, '—');
  assert.equal(d.getElementById('occEmpty').classList.contains('hidden'), false);
  assert.equal(d.getElementById('occupancyChart').classList.contains('hidden'), true);
  assert.ok(d.getElementById('occSummary').textContent.includes('ninguno'));
});

const PT_FIXTURE = [
  { id:'P-1', name:'Ana Uno', ced:'111111', age:40, room:'101', diag:'Sepsis', doc:'Dra. Cardiología', docSpec:'Cardiología', status:'Crítico', type:'Urgencias', admit:'2026-12-01 10:00', ini:'AU', meds:[], symptoms:'Fiebre' },
  { id:'P-2', name:'Beto Dos', ced:'222222', age:50, room:'102', diag:'Arritmia', doc:'Dra. Cardiología', docSpec:'Cardiología', status:'Estable', type:'Internado', admit:'2026-12-03 09:00', ini:'BD', meds:[], symptoms:'' },
  { id:'P-3', name:'Carla Tres', ced:'333333', age:60, room:'103', diag:'EPOC', doc:'Dr. Neumo', docSpec:'Neumología', status:'Estable', type:'Internado', admit:'2026-12-02 12:00', ini:'CT', meds:[], symptoms:'Tos' },
  { id:'P-4', name:'Dora Cuatro', ced:'444444', age:70, room:'ALTA', diag:'Post-op', doc:'Dr. Cirujano', docSpec:'Cirugía General', status:'Alta médica', type:'Internado', admit:'2026-11-20 08:00', ini:'DC', meds:[], symptoms:'' }
];
const PT_DOCTORS=[{name:'Dra. Cardiología'},{name:'Dr. Neumo'},{name:'Dr. Cirujano'}];

async function loadPatients(win, rows) {
  win.fetch = async (url) => {
    const u = String(url);
    const items = u.includes('/patients') ? rows : u.includes('/doctors') ? PT_DOCTORS : [];
    return { ok: true, status: 200, json: async () => ({ items }) };
  };
  await win.eval('loadAllData().then(() => renderPatients())');
}

const ptRows = (win) => [...win.document.querySelectorAll('#patientsTable tbody tr[data-idx]')];

test('pacientes: búsqueda, filtro, contador y limpiar', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  assert.equal(ptRows(win).length, 4, 'sin filtros muestra los 4');
  setVal(win, 'patSearch', 'carla');
  assert.equal(ptRows(win).length, 1);
  assert.match(ptRows(win)[0].textContent, /Carla Tres/);
  assert.match(win.document.getElementById('patCount').textContent, /1 paciente de 4 en total/);
  setVal(win, 'patSearch', '');
  setVal(win, 'filterStatus', 'Crítico');
  assert.equal(ptRows(win).length, 1);
  assert.match(ptRows(win)[0].textContent, /Ana Uno/);
  win.eval('clearPatFilters()');
  assert.equal(ptRows(win).length, 4);
  assert.equal(win.document.getElementById('patSearch').value, '');
});

test('pacientes: orden por nombre e indicador aria-sort', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  assert.match(ptRows(win)[0].textContent, /Beto Dos/, 'por defecto ordena por ingreso desc: 03-12 es Beto');
  win.eval('sortPatients("name")');
  assert.match(ptRows(win)[0].textContent, /Ana Uno/);
  const th = win.document.querySelector('#patientsTable .th-sort[data-sort="name"]').closest('th');
  assert.equal(th.getAttribute('aria-sort'), 'ascending');
  win.eval('sortPatients("name")');
  assert.match(ptRows(win)[0].textContent, /Dora Cuatro/);
  assert.equal(th.getAttribute('aria-sort'), 'descending');
});

test('pacientes: ficha con diagnóstico, tipo, acciones y teclado', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  const row = ptRows(win).find(r => r.textContent.includes('Ana Uno'));
  assert.equal(row.getAttribute('tabindex'), '0');
  assert.equal(row.getAttribute('role'), 'button');
  row.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const modal = win.document.getElementById('patientModal');
  assert.equal(modal.classList.contains('hidden'), false);
  assert.match(win.document.getElementById('mDiag').textContent, /Sepsis/);
  assert.equal(win.document.getElementById('mType').textContent, 'Urgencias');
  assert.equal(win.document.getElementById('mDischarge').disabled, false);
  win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(modal.classList.contains('hidden'), true);
});

test('pacientes: alta médica deshabilita el botón de alta', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  win.eval('openModal(3)');
  assert.equal(win.document.getElementById('mDischarge').disabled, true);
});

test('pacientes: exportar CSV respeta la búsqueda activa', async (t) => {
  const win = boot(t);
  let blob = null;
  win.URL.createObjectURL = (b) => { blob = b; return 'blob:test'; };
  win.URL.revokeObjectURL = () => {};
  win.HTMLAnchorElement.prototype.click = function () {};
  await loadPatients(win, PT_FIXTURE);
  setVal(win, 'patSearch', 'carla');
  win.eval('exportPatients()');
  assert.ok(blob, 'debe generarse un blob CSV');
  const text = await blobText(win, blob);
  const lines = text.replace(/^\ufeff/, '').trim().split(/\r?\n/);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /Carla Tres/);
});

test('pacientes: la ✕ del buscador limpia y "Limpiar" solo aparece con filtro activo', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  const doc = win.document;
  const patClear = doc.getElementById('patClear');
  const patClearAll = doc.getElementById('patClearAll');
  assert.equal(patClear.classList.contains('hidden'), true);
  assert.equal(patClearAll.hidden, true);

  setVal(win, 'patSearch', 'carla');
  assert.equal(patClear.classList.contains('hidden'), false);
  assert.equal(patClearAll.hidden, false);
  assert.equal(doc.querySelectorAll('#patientsTable tbody tr[data-idx]').length, 1);

  patClear.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(doc.getElementById('patSearch').value, '');
  assert.equal(patClear.classList.contains('hidden'), true);
  assert.equal(patClearAll.hidden, true);
  assert.equal(doc.querySelectorAll('#patientsTable tbody tr[data-idx]').length, 4);

  const sel = doc.getElementById('filterStatus');
  sel.value = 'Crítico';
  sel.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.equal(patClearAll.hidden, false);
  win.eval('clearPatFilters()');
  assert.equal(sel.value, '');
  assert.equal(patClearAll.hidden, true);
});

test('búsqueda global: campo visible en el header, resultados y Escape', async (t) => {
  const win = await boot(t);
  const doc = win.document;
  assert.equal(doc.querySelectorAll('header input#gSearch').length, 1, 'el buscador global está visible en el header');
  assert.equal(doc.getElementById('searchPalette'), null);
  const res = doc.getElementById('gResults');
  assert.equal(res.classList.contains('hidden'), true);

  doc.getElementById('gSearch').value = 'Ca';
  doc.getElementById('gSearch').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(res.textContent.includes('Sin resultados para'), true);

  doc.getElementById('gSearch').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(res.classList.contains('hidden'), true);
});

test('búsqueda global: coincidencia parcial por texto y mensaje sin resultados', async (t) => {
  const win = await boot(t);
  await loadPatients(win, PT_FIXTURE);
  const gs = win.document.getElementById('gSearch');
  const res = win.document.getElementById('gResults');

  gs.value = 'arl';
  win.eval('gSearch()');
  assert.match(res.textContent, /Carla Tres/, 'una coincidencia parcial debe encontrar a Carla Tres');

  gs.value = 'zzz';
  win.eval('gSearch()');
  assert.match(res.textContent, /Sin resultados para/);

  gs.value = '333';
  win.eval('gSearch()');
  assert.match(res.textContent, /Carla Tres/, 'la cédula parcial también debe coincidir');
});

test('modal paciente: formulario sin lista interna, diálogo accesible y foco inicial', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  win.eval("openMgr('patient')");
  const d = win.document;
  const modal = d.getElementById('mgrModal');
  assert.equal(modal.classList.contains('hidden'), false);
  assert.equal(modal.getAttribute('role'), 'dialog');
  assert.equal(modal.getAttribute('aria-modal'), 'true');
  assert.equal(modal.getAttribute('aria-labelledby'), 'mgrTitle');
  assert.ok(d.getElementById('mgrTitle'), 'la modal tiene título asociado');
  assert.equal(d.getElementById('mgrList'), null, 'sin lista interna de pacientes');
  assert.equal(modal.textContent.includes('Restablecer datos de ejemplo'), false, 'sin acción destructiva');
  assert.ok(modal.textContent.includes('Datos clínicos del ingreso'));
  assert.ok(d.querySelector('label[for="f_name"]'), 'label asociada al nombre');
  assert.ok(d.querySelector('label[for="f_ced"]'), 'label asociada a la cédula');
  assert.equal(d.activeElement && d.activeElement.name, 'name', 'el foco inicia en el primer campo');
  assert.equal(d.body.classList.contains('modal-open'), true, 'el fondo queda bloqueado');
  win.eval('closeMgr()');
  assert.equal(modal.classList.contains('hidden'), true);
  assert.equal(d.body.classList.contains('modal-open'), false);
});

test('modales: trampa de foco, scroll y Escape no filtrándose', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  const d = win.document;
  win.eval("openMgr('patient')");
  const modal = d.getElementById('mgrModal');
  const focusables = [...modal.querySelectorAll('button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
    .filter(el => !el.closest('.hidden'));
  const first = focusables[0], last = focusables[focusables.length - 1];
  last.focus();
  d.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  assert.equal(d.activeElement, first, 'Tab en el último control vuelve al primero');
  first.focus();
  d.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
  assert.equal(d.activeElement, last, 'Shift+Tab en el primero va al último');
  assert.equal(d.body.classList.contains('modal-open'), true);

  win.eval('closeMgr()');
  d.body.classList.add('modal-open');
  d.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(d.body.classList.contains('modal-open'), true, 'Escape con el perfil cerrado no libera el scroll de otra modal');
});

test('modales: cabecera, obligatorios y copy sin detalles técnicos', async (t) => {
  const win = boot(t);
  const d = win.document;
  const technical = /Cloudinary|PostgreSQL/i;

  win.eval("openMgr('admit')");
  const mgr = d.getElementById('mgrModal');
  assert.ok(mgr.querySelector('.mgr-head .mgr-ico'), 'cabecera común en gestión');
  assert.ok(mgr.querySelectorAll('.mgr-req').length >= 3, 'los campos obligatorios se marcan');
  assert.doesNotMatch(mgr.textContent, technical);
  win.eval('closeMgr()');

  win.eval("openFinModal('invoice')");
  const fin = d.getElementById('finModal');
  assert.ok(fin.querySelector('.mgr-head'), 'la factura usa la cabecera común');
  assert.ok(fin.querySelector('#finErr[role="alert"]'), 'tiene resumen de errores accesible');
  assert.doesNotMatch(fin.textContent, technical);
  win.eval('closeFinModal()');

  win.eval('openUserModal()');
  const user = d.getElementById('userModal');
  assert.ok(user.querySelector('.mgr-head'), 'la cuenta usa la cabecera común');
  assert.ok(user.querySelectorAll('.mgr-req').length >= 3, 'los campos obligatorios se marcan');
  assert.doesNotMatch(user.textContent, technical);
});

test('modales: recuperación y ficha comparten la carcasa visual', async (t) => {
  const win = boot(t);
  const d = win.document;

  win.eval("openRecovery('forgot')");
  const rec = d.getElementById('recoveryModal');
  assert.ok(rec.querySelector('.mgr-head .mgr-ico'), 'recuperación usa la cabecera común');
  assert.ok(rec.querySelector('.mgr-head__t#recoveryTitle'), 'el título usa la escala común');
  assert.ok(rec.querySelector('.mgr-actions'), 'las acciones van en el pie común');
  win.eval('closeRecovery()');

  await loadPatients(win, PT_FIXTURE);
  win.eval('openModal(0)');
  const pat = d.getElementById('patientModal');
  assert.ok(pat.querySelector('.mgr-head .mgr-head__t#mName'), 'la ficha usa la cabecera común');
  assert.ok(pat.querySelector('.mgr-actions #mDischarge'), 'las acciones de la ficha van al pie');
  assert.equal(pat.querySelector('.p-5.border-b'), null, 'sin cabecera antigua');
  win.eval('closeModal()');
});

test('modal paciente: permite elegir foto al crear también en médicos e ingresos', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  const d = win.document;

  win.eval("openMgr('patient')");
  assert.ok(d.getElementById('mgrPhotoInput'), 'el paciente tiene selector de foto');
  assert.equal(d.getElementById('mgrPhotoInput').getAttribute('accept'), 'image/jpeg,image/png,image/webp');
  assert.ok(d.querySelector('#mgrForm button[onclick*="mgrPhotoInput"]'), 'tiene botón para subir la foto');

  win.eval('closeMgr()');
  win.eval("openMgr('doctor')");
  assert.ok(d.getElementById('mgrPhotoInput'), 'el médico tiene selector de foto');

  win.eval('closeMgr()');
  win.eval("openMgr('admit')");
  assert.ok(d.getElementById('mgrPhotoInput'), 'el nuevo ingreso tiene selector de foto');
});

test('modal paciente: la foto se muestra y quitarla envía DELETE', async (t) => {
  const photo = 'https://res.cloudinary.com/demo/image/upload/paciente.jpg';
  const rows = PT_FIXTURE.map(p => p.id === 'P-1' ? { ...p, photo } : p);
  const win = boot(t);
  await loadPatients(win, rows);
  const d = win.document;

  assert.equal(d.querySelector('#patientsTable tbody tr[data-idx] img').getAttribute('src'), photo, 'la tabla muestra la foto');

  win.eval("openMgr('patient'); mgrEdit(0)");
  assert.ok(d.querySelector('#mgrPhotoPrev img'), 'el formulario precarga la foto');
  assert.equal(d.getElementById('mgrPhotoClear').hidden, false);

  const calls = [];
  win.fetch = async (url, opts = {}) => {
    calls.push([opts.method || 'GET', String(url)]);
    return { ok: true, status: 200, json: async () => ({ ok: true, items: [] }) };
  };
  await win.eval('mgrClearPhoto(); mgrSavePhoto("patient","P-1",mgrCurrentRecord())');
  assert.equal(d.querySelector('#mgrPhotoPrev img'), null, 'la vista previa vuelve a las iniciales');
  assert.ok(calls.some(([m, u]) => m === 'DELETE' && u.includes('/patients/P-1/photo')), 'quitar la foto llama al endpoint DELETE');
});

test('modal paciente: validación en español, aria-invalid y sin petición inválida', async (t) => {
  const win = boot(t);
  await loadPatients(win, PT_FIXTURE);
  let calls = 0;
  win.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => ({ items: [] }) }; };
  win.eval("openMgr('patient')");
  const d = win.document;
  const form = d.getElementById('mgrForm');
  const submit = () => form.dispatchEvent(new win.Event('submit', { cancelable: true, bubbles: true }));

  submit();
  assert.match(d.getElementById('mgrErr').textContent, /Ingresa el nombre del paciente/);
  assert.equal(d.getElementById('mgrErr').getAttribute('role'), 'alert');
  assert.equal(d.querySelector('[name="name"]').getAttribute('aria-invalid'), 'true');
  assert.equal(d.activeElement.name, 'name', 'enfoca el campo con error');
  assert.equal(calls, 0, 'no se envía nada con el formulario inválido');

  setVal(win, 'f_name', 'Ana Nueva');
  setVal(win, 'f_ced', '12ab');
  submit();
  assert.match(d.getElementById('mgrErr').textContent, /cédula debe tener entre 6 y 12 dígitos/);
  assert.equal(d.querySelector('[name="ced"]').getAttribute('aria-invalid'), 'true');

  setVal(win, 'f_ced', '555666');
  setVal(win, 'f_age', '130');
  submit();
  assert.match(d.getElementById('mgrErr').textContent, /edad debe estar entre 0 y 120/);
  assert.equal(calls, 0);
});

test('modal paciente: edición conserva y permite cambiar el tipo de ingreso', async (t) => {
  const win = boot(t);
  const rows = PT_FIXTURE.map(p => p.id === 'P-4' ? { ...p, prevRoom: '412-B' } : p);
  await loadPatients(win, rows);
  const d = win.document;

  win.eval("openMgr('patient'); mgrEdit(0)");
  const type = d.getElementById('f_type');
  assert.ok(type, 'existe el select de tipo de ingreso');
  assert.equal(type.tagName, 'SELECT');
  assert.equal(type.value, 'Urgencias');
  assert.deepEqual([...type.options].map(o => o.value), ['Internado', 'Urgencias', 'Observación']);
  assert.equal(d.getElementById('f_diag').value, 'Sepsis', 'el diagnóstico se precarga');

  win.eval('mgrEdit(3)');
  assert.equal(d.getElementById('f_room').value, '412-B', 'muestra la habitación previa al alta');
  assert.ok(d.getElementById('mgrBox').textContent.includes('Habitación previa al alta'));
});

test('panel admin: perfil inválido cae a iniciales sin romper la app', (t) => {
  const win = boot(t, w => w.localStorage.setItem('medicore_admin_profile', '{json roto'));
  win.eval("setUser({fullName:'Administrador',username:'admin',role:'ADMIN'})");
  const d = win.document;
  const parsed = win.eval('readAdminProfile()');
  assert.equal(parsed.name, '');
  assert.equal(parsed.avatar, undefined);
  assert.equal(d.getElementById('sidebarName').textContent, 'Administrador');
  assert.equal(d.getElementById('sidebarAvatar').textContent, 'A');
  assert.equal(d.querySelector('#sidebarAvatar img'), null);
});

test('panel admin: la foto del servidor reemplaza a la foto local antigua', (t) => {
  const local = 'data:image/png;base64,iVBORw0KGgo=';
  const server = 'https://res.cloudinary.com/demo/image/upload/avatar.jpg';
  const stored = JSON.stringify({ name: 'Dra. Admin', avatar: local });
  const win = boot(t, w => w.localStorage.setItem('medicore_admin_profile', stored));
  win.eval(`setUser({fullName:'Administrador',username:'admin',role:'ADMIN',avatar:'${server}'})`);
  const d = win.document;
  assert.equal(d.getElementById('sidebarName').textContent, 'Dra. Admin');
  const img = d.querySelector('#sidebarAvatar img');
  assert.ok(img, 'la foto del servidor reemplaza a las iniciales');
  assert.equal(img.getAttribute('src'), server);
  assert.equal(img.getAttribute('alt'), '');
});

test('panel admin: valida tipo y tamaño de la imagen antes de procesarla', (t) => {
  const win = boot(t);
  assert.match(win.eval("validateAvatarFile(new File(['x'],'a.gif',{type:'image/gif'}))"), /Formato no admitido/);
  assert.match(win.eval("validateAvatarFile(new File([new Uint8Array(5*1024*1024+1)],'a.png',{type:'image/png'}))"), /5 MB/);
  assert.equal(win.eval("validateAvatarFile(new File(['x'],'a.png',{type:'image/png'}))"), null);
});

test('panel admin: guardar nombre visible lo persiste y actualiza la barra lateral', (t) => {
  const win = boot(t);
  win.eval("setUser({fullName:'Administrador',username:'admin',role:'ADMIN'}); selectView(document.getElementById('navAdmin'))");
  const d = win.document;
  assert.equal(d.getElementById('adminUsername').textContent, 'admin');
  assert.equal(d.getElementById('adminRole').textContent, 'Administradora');
  d.getElementById('adminName').value = 'Dra. Prueba';
  win.eval('saveAdminProfile()');
  const saved = JSON.parse(win.localStorage.getItem('medicore_admin_profile'));
  assert.equal(saved.name, 'Dra. Prueba');
  assert.equal(saved.avatar, undefined);
  assert.equal(saved.username, 'admin');
  assert.equal(d.getElementById('sidebarName').textContent, 'Dra. Prueba');
  assert.match(d.getElementById('adminSaveNote').textContent, /guardados/i);
});

test('panel admin: permite editar y guardar el correo de la cuenta', async (t) => {
  const win = boot(t);
  const calls = [];
  win.fetch = async (url, opts) => {
    const path = String(url);
    calls.push({ path, method: (opts && opts.method) || 'GET', body: opts && opts.body });
    if (path.includes('/auth/me')) {
      return { ok: true, status: 200, json: async () => ({ user: { id: 7, username: 'admin', fullName: 'Administrador', email: 'nuevo@hospital.com', emailVerified: false, role: 'ADMIN' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, id: 7, verificationSent: true, emailVerified: false }) };
  };
  win.eval("setUser({id:7,fullName:'Administrador',username:'admin',role:'ADMIN',email:'viejo@hospital.com',emailVerified:true}); selectView(document.getElementById('navAdmin'))");
  const d = win.document;
  const email = d.getElementById('adminEmail');
  assert.equal(email.value, 'viejo@hospital.com');
  assert.equal(d.getElementById('adminEmailState').textContent, 'Verificado');
  email.value = 'nuevo@hospital.com';
  await win.eval('saveAdminProfile()');
  const put = calls.find((c) => /\/users\/7$/.test(c.path) && c.method === 'PUT');
  assert.ok(put, 'envía el cambio de correo al servidor');
  assert.match(String(put.body), /"email":"nuevo@hospital.com"/);
  assert.match(d.getElementById('adminSaveNote').textContent, /verificarlo|actualizado/i);
});

test('panel admin: valida el formato del correo antes de guardar', (t) => {
  const win = boot(t);
  let calls = 0;
  win.fetch = async () => { calls++; throw new Error('fetch inesperado'); };
  win.eval("setUser({id:7,fullName:'Administrador',username:'admin',role:'ADMIN',email:'viejo@hospital.com',emailVerified:true}); selectView(document.getElementById('navAdmin'))");
  const d = win.document;
  d.getElementById('adminEmail').value = 'no-es-correo';
  win.eval('saveAdminProfile()');
  assert.equal(calls, 0);
  assert.equal(d.getElementById('adminEmail').getAttribute('aria-invalid'), 'true');
  assert.match(d.getElementById('adminSaveNote').textContent, /correo válido/i);
});

test('panel admin: sin acciones de prueba ni reinicio de datos', (t) => {
  const win = boot(t);
  win.eval("setUser({fullName:'Administrador',username:'admin',role:'ADMIN'}); selectView(document.getElementById('navAdmin'))");
  const view = win.document.getElementById('view-admin');
  assert.ok(win.document.getElementById('adminEmail'), 'expone el campo de correo');
  assert.equal(view.textContent.includes('Probar correo'), false);
  assert.equal(view.textContent.includes('Restablecer datos de ejemplo'), false);
  assert.equal(view.textContent.includes('Exportar pacientes'), true);
});

test('panel admin: formulario de cuenta valida sin llamar al API', (t) => {
  const win = boot(t);
  let calls = 0;
  win.fetch = async () => { calls++; throw new Error('fetch inesperado'); };
  const d = win.document;
  setVal(win, 'accountFullName', 'Dra. Prueba');
  setVal(win, 'accountEmail', 'prueba@example.com');
  setVal(win, 'accountUsername', 'prueba.cuenta');
  setVal(win, 'accountPassword', 'corta');
  setVal(win, 'accountPassword2', 'corta');
  d.getElementById('accountForm').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  assert.match(d.getElementById('accountErr').textContent, /12 y 72/);
  assert.equal(d.getElementById('accountPassword').getAttribute('aria-invalid'), 'true');
  assert.equal(calls, 0);

  setVal(win, 'accountPassword', 'clave-segura-123');
  setVal(win, 'accountPassword2', 'otra-clave-123');
  d.getElementById('accountForm').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  assert.match(d.getElementById('accountErr').textContent, /no coinciden/);
  assert.equal(d.getElementById('accountPassword2').getAttribute('aria-invalid'), 'true');
  assert.equal(calls, 0);
});

test('panel admin: lista de cuentas pinta avatar, nombre, usuario y rol', (t) => {
  const win = boot(t);
  const d = win.document;
  win.eval("renderAccountList([{id:1,username:'admin',fullName:'Dra. Admin',role:'ADMIN',avatar:null,createdAt:'2026-01-02T10:00:00.000Z'},{id:2,username:'nueva',fullName:'Nueva Cuenta',role:'ADMIN',avatar:'data:image/png;base64,iVBORw0KGgo=',createdAt:'2026-02-03T10:00:00.000Z'}])");
  assert.equal(d.getElementById('accountCount').textContent, '2 cuentas');
  assert.match(d.getElementById('accountList').textContent, /@admin/);
  assert.match(d.getElementById('accountList').textContent, /@nueva/);
  const img = d.querySelector('#accountList img');
  assert.ok(img, 'la cuenta con foto pinta una imagen');
  assert.equal(img.getAttribute('alt'), '');
});

test('panel admin: avatar y nombre del servidor se usan si no hay perfil local', (t) => {
  const win = boot(t);
  const avatar = 'data:image/png;base64,iVBORw0KGgo=';
  win.eval(`setUser({fullName:'Nueva Cuenta',username:'nueva',role:'ADMIN',avatar:'${avatar}'})`);
  const d = win.document;
  assert.equal(d.getElementById('sidebarName').textContent, 'Nueva Cuenta');
  const img = d.querySelector('#sidebarAvatar img');
  assert.ok(img);
  assert.equal(img.getAttribute('src'), avatar);
});

test('usuarios: la sección queda restringida a administradores', (t) => {
  const win = boot(t);
  win.eval("setUser({fullName:'Usuario',username:'user',role:'USER'}); selectView(document.getElementById('navUsers'))");
  const d = win.document;
  assert.ok(d.getElementById('view-users').classList.contains('hidden'));
  assert.ok(d.getElementById('navAdminGroup').classList.contains('hidden'));
});

test('finanzas: cada factura ofrece descarga de PDF accesible', async (t) => {
  const win = boot(t);
  const invoice = { id: 7, number: 'F-202601-0007', patient: 'Ana Pérez', concept: 'Consulta', amount: 120, dueOn: '2026-01-20', status: 'Pendiente', overdue: false };
  win.fetch = async (url) => {
    const path = String(url);
    const items = path.includes('/finance/invoices') ? [invoice] : [];
    const data = path.includes('/finance/summary')
      ? { month: '2026-01', income: 1000, expenses: 700, margin: 30, pending: { amount: 120, count: 1, overdue: 0 }, previous: { income: 900 } }
      : { items };
    return { ok: true, status: 200, json: async () => data };
  };
  await win.eval('renderFinance()');
  const btn = win.document.querySelector('#finInvoiceRows button[aria-label="Descargar PDF de factura F-202601-0007"]');
  assert.ok(btn, 'la fila de factura debe ofrecer descarga PDF');
  assert.equal(btn.getAttribute('title'), 'Descargar PDF');
  const mail = win.document.querySelector('#finInvoiceRows button[aria-label="Enviar factura F-202601-0007 por correo"]');
  assert.ok(mail, 'la fila de factura debe ofrecer envío por correo');
});

test('finanzas: montos y etiquetas usan pesos colombianos (COP)', async (t) => {
  const win = boot(t);
  win.fetch = async (url) => {
    const path = String(url);
    if (path.includes('/patients')) {
      return { ok: true, status: 200, json: async () => ({ items: [{ id: 'P-1', name: 'Ana Torres', status: 'Estable' }] }) };
    }
    if (path.includes('/finance/summary')) {
      return { ok: true, status: 200, json: async () => ({ month: '2026-12', income: 120000, expenses: 0, margin: 0, pending: { amount: 0, count: 0, overdue: 0 }, previous: { income: 0 } }) };
    }
    return { ok: true, status: 200, json: async () => ({ items: [] }) };
  };
  await win.eval('loadAllData()');
  await win.eval('renderFinance()');
  assert.equal(win.document.getElementById('finIncome').textContent, '$ 120.000');
  win.eval("openFinModal('invoice')");
  const text = win.document.body.textContent;
  assert.match(text, /Monto \(COP\)/);
  assert.doesNotMatch(text, /Monto \(USD\)/);
});

const BELL_PHARMACY = [
  { id: 1, name: 'Vencido X', cat: 'Analgésico', stock: 5, max: 10, exp: '2020-01' },
  { id: 2, name: 'Crítico Y', cat: 'Antibiótico', stock: 1, max: 100, exp: '2029-01' },
  { id: 3, name: 'Ok Z', cat: 'Otro', stock: 90, max: 100, exp: '2029-01' }
];
const BELL_INVOICES = [
  { id: 1, number: 'F-1', patient: 'Beto Dos', patientId: 'P-2', concept: 'Consulta', amount: 50000, dueOn: '2020-01-01', status: 'Pendiente', overdue: true },
  { id: 2, number: 'F-2', patient: 'Beto Dos', patientId: 'P-2', concept: 'Laboratorio', amount: 80000, dueOn: '2099-01-01', status: 'Pendiente', overdue: false }
];
const BELL_PATIENTS = [
  { id: 'P-1', name: 'Ana Crítica', status: 'Crítico', doc: 'Dra. Uno', room: '101', diag: 'Sepsis' },
  { id: 'P-2', name: 'Beto Sin Médico', status: 'Estable', doc: '', room: '102', diag: 'En estudio' },
  { id: 'P-3', name: 'Carla Alta', status: 'Alta médica', doc: '', room: 'ALTA', diag: 'Post-op' }
];
const BELL_DOCTORS = [{ name: 'Dra. Uno' }];

async function loadBell(win, { patients = [], doctors = [], pharmacy = [], invoices = [], summary = null } = {}) {
  win.fetch = async (url) => {
    const u = String(url);
    let data = { items: [] };
    if (u.includes('/patients')) data = { items: patients };
    else if (u.includes('/doctors')) data = { items: doctors };
    else if (u.includes('/inventory')) data = { items: pharmacy };
    else if (u.includes('/finance/invoices')) data = { items: invoices };
    else if (u.includes('/finance/summary')) data = summary || { month: '2026-12', income: 0, expenses: 0, margin: 0, pending: { amount: 0, count: 0, overdue: 0 }, previous: { income: 0 } };
    return { ok: true, status: 200, json: async () => data };
  };
  await win.eval('loadAllData()');
  await win.eval('renderFinance()');
}

test('campanita: agrega notificaciones de pacientes, stock y facturas', async (t) => {
  const win = boot(t);
  await loadBell(win, { patients: BELL_PATIENTS, doctors: BELL_DOCTORS, pharmacy: BELL_PHARMACY, invoices: BELL_INVOICES });
  const d = win.document;
  assert.equal(d.getElementById('bellBadge').textContent, '6');
  assert.notEqual(d.getElementById('bellBadge').style.display, 'none');
  const text = d.getElementById('bellPanel').textContent;
  assert.match(text, /Ana Crítica · paciente crítico/);
  assert.match(text, /Beto Sin Médico · sin médico/);
  assert.match(text, /Vencido X · vencido/);
  assert.match(text, /Crítico Y · stock crítico/);
  assert.match(text, /Factura F-1 · vencida/);
  assert.match(text, /Factura F-2 · pendiente/);
  assert.doesNotMatch(text, /Carla Alta/, 'los pacientes de alta no generan notificación');
});

test('campanita: al abrir una notificación de paciente abre el modal de gestión', async (t) => {
  const win = boot(t);
  await loadBell(win, { patients: BELL_PATIENTS, doctors: BELL_DOCTORS, pharmacy: BELL_PHARMACY, invoices: BELL_INVOICES });
  const d = win.document;
  const rows = [...d.querySelectorAll('#bellPanel div[onclick^="bellAct("]')];
  const row = rows.find(r => r.textContent.includes('Beto Sin Médico'));
  assert.ok(row, 'debe existir la notificación del paciente sin médico');
  const idx = Number(row.getAttribute('onclick').match(/\((\d+)\)/)[1]);
  assert.ok(d.getElementById('mgrModal').classList.contains('hidden'));
  win.eval(`bellAct(${idx})`);
  assert.equal(d.getElementById('mgrModal').classList.contains('hidden'), false);
  assert.ok(d.getElementById('bellPanel').classList.contains('hidden'));
});

test('campanita: estado vacío sin notificaciones', async (t) => {
  const win = boot(t);
  await loadBell(win, {});
  const d = win.document;
  assert.equal(d.getElementById('bellBadge').style.display, 'none');
  assert.match(d.getElementById('bellPanel').textContent, /Sin notificaciones\./);
});

test('api: serializa bodies objeto a JSON', async (t) => {
  const win = boot(t);
  let sent = null;
  win.fetch = async (_url, opts) => {
    sent = opts.body;
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  await win.eval("api('/prueba',{method:'POST',body:{a:1}})");
  assert.equal(sent, '{"a":1}');
});

test('finanzas: guardar factura envía JSON con patientId', async (t) => {
  const win = boot(t);
  let sent = null;
  win.fetch = async (url, opts = {}) => {
    const path = String(url);
    if (path.includes('/patients')) {
      return { ok: true, status: 200, json: async () => ({ items: [{ id: 'P-1', name: 'Ana Torres', status: 'Estable' }] }) };
    }
    if (path.includes('/finance/invoices') && opts.method === 'POST') {
      sent = JSON.parse(opts.body);
      return { ok: true, status: 201, json: async () => ({ id: 1, number: 'F-1', patientId: 'P-1' }) };
    }
    if (path.includes('/finance/summary')) {
      return { ok: true, status: 200, json: async () => ({ month: '2026-12', income: 0, expenses: 0, margin: null, pending: { amount: 0, count: 0, overdue: 0 }, previous: { income: 0 } }) };
    }
    return { ok: true, status: 200, json: async () => ({ items: [] }) };
  };
  await win.eval('loadAllData()');
  win.eval("openFinModal('invoice')");
  const d = win.document;
  d.getElementById('finPatientId').value = 'P-1';
  d.getElementById('finConcept').value = 'Consulta';
  d.getElementById('finAmount').value = '100';
  d.getElementById('finDueOn').value = '2026-12-20';
  await win.eval("finSubmit({preventDefault(){},target:document.getElementById('finForm')})");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(sent, {
    patientId: 'P-1',
    concept: 'Consulta',
    amount: 100,
    dueOn: '2026-12-20',
    status: 'Pendiente'
  });
});

test('finanzas: el modal de factura autocompleta el paciente registrado', async (t) => {
  const win = boot(t);
  win.fetch = async (url) => {
    const patients = String(url).includes('/patients')
      ? [{ id: 'P-1', name: 'Ana Torres', status: 'Estable', ced: '1700000103' }]
      : [];
    return { ok: true, status: 200, json: async () => ({ items: patients }) };
  };
  await win.eval('loadAllData()');
  win.eval("openFinModal('invoice')");
  const d = win.document;
  assert.equal(d.getElementById('finPatient'), null);
  const search = d.getElementById('finPatientSearch');
  const hidden = d.getElementById('finPatientId');
  assert.ok(search, 'el paciente se busca con un campo de texto');
  assert.equal(search.tagName, 'INPUT');
  assert.ok(hidden, 'el id del paciente se guarda en un campo oculto');
  assert.equal(hidden.type, 'hidden');
  search.value = 'ana';
  search.dispatchEvent(new win.Event('input', { bubbles: true }));
  const item = d.querySelector('#finPatientList .fin-combo-item');
  assert.ok(item, 'la lista muestra coincidencias');
  assert.match(item.textContent, /Ana Torres/);
  assert.match(item.textContent, /Estable/);
  assert.match(item.textContent, /P-1/);
  item.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(hidden.value, 'P-1');
});

test('usuarios: administrador abre la sección y el modal de nueva cuenta', (t) => {
  const win = boot(t);
  win.eval("setUser({fullName:'Administrador',username:'admin',role:'ADMIN'}); selectView(document.getElementById('navUsers'))");
  const d = win.document;
  assert.equal(d.getElementById('view-users').classList.contains('hidden'), false);
  assert.equal(d.getElementById('navAdminGroup').classList.contains('hidden'), false);
  win.eval('openUserModal()');
  assert.equal(d.getElementById('userModal').classList.contains('hidden'), false);
  assert.ok(d.body.classList.contains('modal-open'));
  assert.equal(d.getElementById('userTitle').textContent, 'Nueva cuenta');
  win.eval('closeUserModal()');
  assert.ok(d.getElementById('userModal').classList.contains('hidden'));
  assert.equal(d.body.classList.contains('modal-open'), false);
});

test('apiForm: envía FormData sin Content-Type manual', async (t) => {
  const win = boot(t);
  let captured = null;
  win.fetch = async (_url, opts) => {
    captured = opts;
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  await win.eval("apiForm('/prueba', new FormData(), 'PUT')");
  assert.ok(captured.body instanceof win.FormData);
  assert.equal(captured.headers['Content-Type'], undefined);
});

test('branding: aplica el logo del servidor a las marcas de la interfaz', async (t) => {
  const win = boot(t);
  const logo = 'https://res.cloudinary.com/demo/image/upload/hospital.png';
  win.fetch = async (url) => {
    if (String(url).includes('/public/branding')) {
      return { ok: true, status: 200, json: async () => ({ logoUrl: logo }) };
    }
    return { ok: true, status: 200, json: async () => ({ items: [] }) };
  };
  await win.eval('loadBranding()');
  const images = [...win.document.querySelectorAll('[data-brand-logo]')];
  assert.ok(images.length > 0);
  assert.ok(images.every((img) => img.getAttribute('src') === logo));
});

test('médicos: el perfil muestra la foto y la acción para cambiarla', async (t) => {
  const win = boot(t);
  const photo = 'https://res.cloudinary.com/demo/image/upload/doctor.jpg';
  win.fetch = async (url) => {
    const path = String(url);
    const items = path.includes('/doctors')
      ? [{ id: 1, ced: '1800000201', name: 'Dra. Elena Sánchez', spec: 'Traumatología', status: 'En consulta', statusColor: 'success', grad: 'grad-blue', ini: 'ES', photo, base: 5, surgeries: 2, shifts: 18, extra: 12 }]
      : [];
    return { ok: true, status: 200, json: async () => ({ items }) };
  };
  await win.eval('loadAllData()');
  win.eval('openDocProfile(0)');
  const d = win.document;
  const img = d.querySelector('#docBox .avatar img');
  assert.ok(img, 'el perfil usa la foto del médico');
  assert.equal(img.getAttribute('src'), photo);
  assert.match(d.getElementById('docBox').textContent, /Cambiar foto/);
  const statusSelect = d.querySelector('#docBox .select select#docStatusSel');
  assert.ok(statusSelect, 'el estado del médico usa el selector estilizado');
  assert.match(d.getElementById('docBox').textContent, /Fuera de turno/);
});

test('médicos: el perfil permite editar y eliminar sin la lista del gestor', async (t) => {
  const win = boot(t);
  const doctor = { id: 1, ced: '1800000201', name: 'Dra. Elena Sánchez', spec: 'Traumatología', status: 'En consulta', statusColor: 'success', grad: 'grad-blue', ini: 'ES', base: 5, surgeries: 2, shifts: 18, extra: 12 };
  win.fetch = async (url, opts = {}) => {
    const path = String(url);
    const items = path.includes('/doctors') && opts.method !== 'DELETE' ? [doctor] : [];
    return { ok: true, status: 200, json: async () => ({ items }) };
  };
  await win.eval('loadAllData()');
  win.eval('openDocProfile(0)');
  const d = win.document;
  const profile = d.getElementById('docBox');
  const edit = [...profile.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Editar');
  const del = [...profile.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Eliminar');
  assert.ok(edit, 'el perfil expone Editar');
  assert.ok(del, 'el perfil expone Eliminar');

  win.eval('docEditDoctor(0)');
  assert.ok(!d.getElementById('mgrModal').classList.contains('hidden'), 'Editar abre el gestor de médicos');
  assert.equal(d.getElementById('mgrSubmitBtn').textContent.trim(), 'Guardar cambios', 'Editar precarga el registro');
  win.eval('closeMgr()');

  win.eval('openDocProfile(0)');
  let deleteUrl = null;
  win.confirm = () => true;
  win.fetch = async (url, opts = {}) => {
    if (opts.method === 'DELETE') deleteUrl = String(url);
    return { ok: true, status: 200, json: async () => ({ items: [] }) };
  };
  await win.eval('docDeleteDoctor(0)');
  assert.match(deleteUrl || '', /\/doctors\/1/, 'Eliminar reutiliza el flujo DELETE existente');
  assert.ok(d.getElementById('docModal').classList.contains('hidden'), 'el perfil se cierra al eliminar');
});

test('correo: el modal de recuperación solicita un enlace', async (t) => {
  const win = boot(t);
  let captured = null;
  win.fetch = async (url, opts) => {
    captured = { url: String(url), body: opts.body, headers: opts.headers };
    return { ok: true, status: 202, json: async () => ({ message: 'Si el correo está registrado, enviamos un enlace.' }) };
  };
  win.eval("openRecovery('forgot')");
  const d = win.document;
  assert.equal(d.getElementById('recoveryModal').classList.contains('hidden'), false);
  d.getElementById('recoveryEmail').value = 'admin@example.com';
  d.getElementById('recoveryForm').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.match(captured.url, /\/auth\/password\/forgot$/);
  assert.deepEqual(JSON.parse(captured.body), { email: 'admin@example.com' });
  assert.match(d.getElementById('recoveryBox').textContent, /Si el correo está registrado/);
});

test('correo: el modal de restablecimiento envía token y contraseña', async (t) => {
  const win = boot(t);
  let captured = null;
  win.fetch = async (url, opts) => {
    captured = { url: String(url), body: opts.body };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  win.eval("openRecovery('reset','token-de-prueba')");
  const d = win.document;
  d.getElementById('recoveryPass').value = 'clave-segura-123';
  d.getElementById('recoveryPass2').value = 'clave-segura-123';
  d.getElementById('recoveryForm').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.match(captured.url, /\/auth\/password\/reset$/);
  assert.deepEqual(JSON.parse(captured.body), { token: 'token-de-prueba', password: 'clave-segura-123' });
  assert.match(d.getElementById('recoveryBox').textContent, /Contraseña actualizada/);
});

test('pacientes: valida el correo electrónico cuando se escribe', (t) => {
  const win = boot(t);
  const bad = win.eval("validatePatient({name:'Ana Torres',ced:'1700000103',age:'32',room:'1',diag:'x',email:'no-es-correo'})");
  assert.equal(bad.field, 'email');
  const ok = win.eval("validatePatient({name:'Ana Torres',ced:'1700000103',age:'32',room:'1',diag:'x',email:'ana@example.com'})");
  assert.equal(ok, undefined);
});
