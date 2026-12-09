const API_BASE = '/api/v1';
const TOKEN_KEY = 'medicore_jwt_token';
const THEME_KEY = 'medicore_theme';
const APP_VERSION = '3.0.0';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const SIN='Sin asignar';
let curP=null, docFrom=null, docLastFocus=null;
let patients=[], doctors=[], pharmacy=[], auditLogs=[];
let currentUser=null, pg=1;
const PG_SIZE=8;

function syncModalLock(){
  const open=[...document.querySelectorAll('.modal-backdrop')].some(m=>!m.classList.contains('hidden'));
  document.body.classList.toggle('modal-open',open);
}
function showModal(modal){
  if(!modal)return;
  modal.classList.remove('hidden');
  syncModalLock();
}
function hideModal(modal){
  if(!modal)return;
  modal.classList.add('hidden');
  syncModalLock();
}
function topModal(){
  const visible=[...document.querySelectorAll('.modal-backdrop')].filter(m=>!m.classList.contains('hidden'));
  return visible[visible.length-1]||null;
}
function modalFocusables(modal){
  if(!modal)return[];
  return [...modal.querySelectorAll('button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
    .filter(el=>!el.closest('.hidden'));
}
document.addEventListener('keydown',e=>{
  if(e.key!=='Tab')return;
  const modal=topModal();if(!modal)return;
  const f=modalFocusables(modal);if(!f.length)return;
  const first=f[0], last=f[f.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  else if(!modal.contains(document.activeElement)){e.preventDefault();first.focus();}
});

function getToken(){return localStorage.getItem(TOKEN_KEY)||'';}
function setToken(t){if(t)localStorage.setItem(TOKEN_KEY,t);else localStorage.removeItem(TOKEN_KEY);}

function initialsOf(name){
  const parts=String(name||'').replace(/^Dra?\.\s*/i,'').trim().split(/\s+/).filter(Boolean);
  return (parts.map(w=>w[0]).join('').slice(0,2)||'AD').toUpperCase();
}
const ADMIN_KEY='medicore_admin_profile';
const AVATAR_TYPES=['image/jpeg','image/png','image/webp'];
const AVATAR_MAX_BYTES=5*1024*1024;
let adminAccountName='Administrador';
let adminProfile=readAdminProfile();
let adminAvatarDraft;
let accountAvatarDraft;
let brandLogoUrl=null;

function readAdminProfile(){
  try{
    const raw=JSON.parse(localStorage.getItem(ADMIN_KEY)||'null');
    if(!raw||typeof raw!=='object')return {name:'',username:''};
    const name=typeof raw.name==='string'?raw.name.trim().slice(0,80):'';
    const username=typeof raw.username==='string'?raw.username:null;
    return {name,username};
  }catch(_){return {name:'',username:null};}
}

function applyBrandLogo(url){
  brandLogoUrl=url||null;
  const src=brandLogoUrl||'/assets/logo-icon.png';
  document.querySelectorAll('[data-brand-logo]').forEach(img=>{img.src=src;});
  const icon=document.querySelector('link[rel="icon"]');
  if(icon)icon.href=src;
  const touch=document.querySelector('link[rel="apple-touch-icon"]');
  if(touch)touch.href=src;
}

async function loadBranding(){
  try{
    const res=await fetch(API_BASE+'/public/branding');
    if(!res.ok)return;
    const data=await res.json();
    applyBrandLogo(data.logoUrl||null);
  }catch(_){}
}
function activeAdminProfile(){
  if(!adminProfile)return {name:'',avatar:null};
  if(adminProfile.username&&currentUser&&adminProfile.username!==currentUser.username)return {name:'',avatar:null};
  return adminProfile;
}
function sidebarIdentityName(){
  const p=activeAdminProfile();
  return p.name||(currentUser&&currentUser.fullName)||adminAccountName;
}
function sidebarIdentityAvatar(){
  const p=activeAdminProfile();
  return p.avatar||(currentUser&&currentUser.avatar)||null;
}
function validateAvatarFile(file){
  if(!file)return 'Selecciona una imagen.';
  if(!AVATAR_TYPES.includes(file.type))return 'Formato no admitido. Usa JPG, PNG o WebP.';
  if(file.size>AVATAR_MAX_BYTES)return 'La imagen pesa más de 5 MB.';
  return null;
}
function paintAvatar(el,avatar,name){
  if(!el)return;
  el.textContent='';
  if(avatar){const img=document.createElement('img');img.src=avatar;img.alt='';el.appendChild(img);}
  else el.textContent=initialsOf(name);
}
function paintSidebarIdentity(){
  $('sidebarName').textContent=sidebarIdentityName();
  paintAvatar($('sidebarAvatar'),sidebarIdentityAvatar(),sidebarIdentityName());
}
function setUser(u){
  currentUser=u||null;
  adminAccountName=(u&&(u.fullName||u.username))||'Administrador';
  const isAdmin=!u||u.role==='ADMIN';
  paintSidebarIdentity();
  $('sidebarRole').textContent=isAdmin?'Administradora':'Usuario';
  const group=$('navAdminGroup');
  if(group)group.classList.toggle('hidden',!isAdmin);
  renderVerifyBanner();
}
function renderVerifyBanner(){
  const b=$('emailVerifyBanner');if(!b)return;
  const show=!!(currentUser&&currentUser.email&&currentUser.emailVerified===false);
  b.classList.toggle('hidden',!show);
}

function csvCell(v){const s=String(v??'');return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
function downloadCsv(name,rows){
  const body=rows.map(r=>r.map(csvCell).join(',')).join('\r\n');
  const blob=new Blob(['\ufeff'+body],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=name;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function stamp(){
  const d=new Date(),p=n=>String(n).padStart(2,'0');
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
function exportPatients(){
  const rows=(typeof filteredPatients==='function')?filteredPatients():patients;
  if(!rows.length){toast('No hay pacientes para exportar con el filtro actual.',true);return;}
  downloadCsv(`pacientes-${stamp()}.csv`,[
    ['ID','Nombre','Cédula','Edad','Habitación','Diagnóstico','Médico','Especialidad','Estado','Tipo','Ingreso'],
    ...rows.map(p=>[p.id,p.name,p.ced,p.age,p.room,p.diag,p.doc,p.docSpec,p.status,p.type,p.admit])
  ]);
  toast(rows.length===patients.length?'Pacientes exportados':`${rows.length} pacientes exportados (filtro aplicado)`);
}
function exportInventory(){
  const rows=invFiltered().map(([m])=>m);
  if(!rows.length){toast('No hay medicamentos para exportar con el filtro actual.',true);return;}
  downloadCsv(`inventario-${stamp()}.csv`,[
    ['Medicamento','Categoría','Stock','Máximo','Nivel %','Estado','Vencimiento'],
    ...rows.map(m=>[m.name,m.cat,m.stock,m.max,Math.round(m.stock/(m.max||1)*100),pharmState(m),m.exp])
  ]);
  toast(rows.length===pharmacy.length?'Inventario exportado':`${rows.length} medicamentos exportados (filtro aplicado)`);
}
function exportAudit(){
  const rows=auditFiltered();
  if(!rows.length){toast('No hay eventos para exportar.',true);return;}
  downloadCsv(`auditoria-${stamp()}.csv`,[
    ['Timestamp','Evento','Categoría','Usuario','IP','Detalle','Estado'],
    ...rows.map(l=>[fmtLog(logT(l)),l.event,humanEvent(l.event),l.username||l.user||'',l.ip||'',l.detail||'',l.status||''])
  ]);
  toast('Auditoría exportada');
}

async function api(path, opts={}){
  const headers={'Content-Type':'application/json',...(opts.headers||{})};
  const tok=getToken();
  if(tok)headers['Authorization']='Bearer '+tok;
  const body=opts.body&&typeof opts.body==='object'?JSON.stringify(opts.body):opts.body;
  const res=await fetch(API_BASE+path,{...opts,body,headers});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){
    if(res.status===401 && path!=='/auth/login'){
      setToken('');
      showLogin('Sesión expirada. Inicia sesión nuevamente.');
    }
    const error=new Error(data.error||`Error HTTP ${res.status}`);
    error.code=data.code;
    error.email=data.email;
    throw error;
  }
  return data;
}

async function apiForm(path, form, method='POST'){
  const headers={};
  const tok=getToken();
  if(tok)headers['Authorization']='Bearer '+tok;
  const res=await fetch(API_BASE+path,{method,headers,body:form});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){
    if(res.status===401){
      setToken('');
      showLogin('Sesión expirada. Inicia sesión nuevamente.');
    }
    const error=new Error(data.error||`Error HTTP ${res.status}`);
    error.code=data.code;
    error.email=data.email;
    throw error;
  }
  return data;
}

function dataUrlToBlob(dataUrl){
  const match=/^data:([^;]+);base64,(.*)$/.exec(String(dataUrl||''));
  if(!match)return null;
  const binary=atob(match[2]);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return new Blob([bytes],{type:match[1]});
}

async function apiBlob(path){
  const headers={};
  const tok=getToken();
  if(tok)headers['Authorization']='Bearer '+tok;
  const res=await fetch(API_BASE+path,{headers});
  if(!res.ok){
    const data=await res.json().catch(()=>({}));
    if(res.status===401){
      setToken('');
      showLogin('Sesión expirada. Inicia sesión nuevamente.');
    }
    throw new Error(data.error||`Error HTTP ${res.status}`);
  }
  const disposition=res.headers.get('content-disposition')||'';
  const match=/filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposition);
  const filename=match?decodeURIComponent(match[1].replace(/"/g,'')):'documento.pdf';
  return {blob:await res.blob(),filename};
}

async function emailInvoice(id, btn){
  if(btn)btn.disabled=true;
  try{
    const res=await api(`/finance/invoices/${id}/email`,{method:'POST'});
    toast(res.to?`Factura enviada a ${res.to}`:'Factura enviada por correo');
  }catch(err){
    toast(err.message||'No se pudo enviar la factura por correo.',true);
  }finally{
    if(btn)btn.disabled=false;
  }
}

async function downloadInvoicePdf(id, btn){
  if(btn)btn.disabled=true;
  try{
    const {blob,filename}=await apiBlob(`/finance/invoices/${id}/pdf`);
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=filename;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast('PDF de la factura descargado');
  }catch(err){
    toast(err.message||'No se pudo generar el PDF.',true);
  }finally{
    if(btn)btn.disabled=false;
  }
}

function noDoc(p){return p.status!=='Alta médica'&&(!p.doc||p.doc===SIN||!doctors.some(d=>d.name===p.doc))}
function prevDoc(p){return p.doc&&p.doc!==SIN?p.doc:(p.prevDoc||'')}
function docCell(p){
  if(noDoc(p)){const pd=prevDoc(p);return `<span class="chip chip-warning"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>Sin asignación</span>${pd?`<div class="soft text-xs mt-1">Último médico: ${esc(pd)}</div>`:''}`}
  return `<div class="text-sm">${esc(p.doc)}</div><div class="soft text-xs">${esc(p.docSpec)}</div>`;
}

const loginForm=$('loginForm'),loginUser=$('loginUser'),loginPass=$('loginPass'),loginAlert=$('loginAlert');
const alertIcon={
  error:'<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/></svg>',
  warn:'<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  info:'<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>'
};
function showAlert(type,msg){
  loginAlert.innerHTML=`<div class="alert-box alert-${type} shake">${alertIcon[type]||''}<div class="flex-1"></div></div>`;
  loginAlert.querySelector('.flex-1').textContent=msg;
}
const clearAlert=()=>{loginAlert.innerHTML=''};

function setLoginLoading(loading){
  $('loginBtn').disabled=loading;
  $('loginBtn').setAttribute('aria-busy',loading?'true':'false');
  $('loginBtnText').textContent=loading?'Verificando...':'Acceder al sistema';
  $('loginSpinner').classList.toggle('hidden',!loading);
  $('loginScreen').classList.toggle('submitting',loading);
}

function updateCaps(e){
  const on=!!(e.getModifierState&&e.getModifierState('CapsLock'));
  $('capsHint').classList.toggle('hidden',!on);
}
loginPass.addEventListener('keydown',updateCaps);
loginPass.addEventListener('keyup',updateCaps);
loginPass.addEventListener('blur',()=>$('capsHint').classList.add('hidden'));

loginForm.addEventListener('submit',async e=>{
  e.preventDefault(); clearAlert();
  const username=loginUser.value.trim(), password=loginPass.value;
  loginUser.setAttribute('aria-invalid','false');
  loginPass.setAttribute('aria-invalid','false');
  if(!username){
    loginUser.setAttribute('aria-invalid','true');
    showAlert('error','Ingresa tu usuario.');loginUser.focus();return;
  }
  if(!password){
    loginPass.setAttribute('aria-invalid','true');
    showAlert('error','Ingresa tu contraseña.');loginPass.focus();return;
  }
  setLoginLoading(true);
  try{
    const res=await api('/auth/login',{
      method:'POST',
      body:JSON.stringify({username,password})
    });
    setToken(res.token);
    setUser(res.user);
    await loadAllData();
    showDashboard();
  }catch(err){
    const raw=err.message||'';
    const msg=/failed to fetch|networkerror|load failed/i.test(raw)
      ?'No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.'
      :(raw||'Usuario o contraseña incorrectos.');
    if(err.code==='EMAIL_NOT_VERIFIED'){
      showAlert('warn',msg);
      const resend=document.createElement('button');
      resend.type='button';
      resend.className='btn btn-sm mt-2';
      resend.textContent='Reenviar verificación';
      resend.addEventListener('click',()=>resendVerificationEmail(err.email,resend));
      loginAlert.querySelector('.flex-1').appendChild(resend);
      loginPass.value='';
      loginPass.focus();
      return;
    }
    showAlert('error',msg);
    loginPass.setAttribute('aria-invalid','true');
    loginPass.value='';
    loginPass.focus();
  }finally{
    setLoginLoading(false);
  }
});

$('togglePass').addEventListener('click',()=>{
  const show=loginPass.type==='password';
  loginPass.type=show?'text':'password';
  $('togglePass').setAttribute('aria-pressed',show?'true':'false');
  $('togglePass').setAttribute('aria-label',show?'Ocultar contraseña':'Mostrar contraseña');
  $('eyeIcon').classList.toggle('hidden',show);
  $('eyeOffIcon').classList.toggle('hidden',!show);
  loginPass.focus();
});

async function resendVerificationEmail(email,btn){
  if(!email){showAlert('warn','No tenemos un correo para reenviar la verificación.');return;}
  if(btn)btn.disabled=true;
  try{
    await api('/auth/verify-email/resend',{method:'POST',body:{email}});
    showAlert('info','Si el correo está pendiente, enviamos un nuevo enlace de verificación.');
  }catch(err){
    showAlert('error',err.message||'No se pudo reenviar la verificación.');
  }finally{
    if(btn)btn.disabled=false;
  }
}

let recoveryMode='forgot',recoveryToken='',recoveryLastFocus=null;
function renderRecovery(){
  const title=recoveryMode==='reset'?'Nueva contraseña':'Recuperar contraseña';
  const intro=recoveryMode==='reset'
    ?'Define una contraseña nueva de entre 12 y 72 caracteres.'
    :'Escribe el correo de tu cuenta y te enviaremos un enlace para restablecer la contraseña.';
  const req='<span class="mgr-req" aria-hidden="true">*</span>';
  const fields=recoveryMode==='reset'
    ?`<div class="mgr-field"><label for="recoveryPass">Nueva contraseña ${req}</label><input id="recoveryPass" type="password" minlength="12" maxlength="72" autocomplete="new-password" required aria-required="true" class="w-full" /><p class="mgr-hint">Entre 12 y 72 caracteres.</p></div>
       <div class="mgr-field"><label for="recoveryPass2">Confirmar contraseña ${req}</label><input id="recoveryPass2" type="password" minlength="12" maxlength="72" autocomplete="new-password" required aria-required="true" class="w-full" /></div>`
    :`<div class="mgr-field span2"><label for="recoveryEmail">Correo electrónico ${req}</label><input id="recoveryEmail" type="email" maxlength="160" autocomplete="email" required aria-required="true" class="w-full" placeholder="tu-correo@hospital.com" /></div>`;
  $('recoveryBox').innerHTML=`
    <div class="mgr-head">
      <div class="mgr-head__id">
        <div class="mgr-ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div>
        <div><h2 id="recoveryTitle" class="mgr-head__t">${title}</h2><div class="mgr-head__s">${intro}</div></div>
      </div>
      <button type="button" class="btn icon-btn" aria-label="Cerrar" onclick="closeRecovery()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
    </div>
    <form id="recoveryForm" class="mgr-form" novalidate>
      <div id="recoveryErr" class="mgr-sum" role="alert" aria-live="polite" hidden></div>
      <div class="mgr-body"><div class="mgr-grid">${fields}</div></div>
      <div class="mgr-actions">
        <button type="button" class="btn" onclick="closeRecovery()">Cancelar</button>
        <button type="submit" class="btn btn-primary">${recoveryMode==='reset'?'Actualizar contraseña':'Enviar enlace'}</button>
      </div>
    </form>`;
  $('recoveryForm').addEventListener('submit',submitRecovery);
  const first=$('recoveryBox').querySelector('input');
  if(first)first.focus();
}
function openRecovery(mode='forgot',token=''){
  recoveryMode=mode==='reset'?'reset':'forgot';
  recoveryToken=token||'';
  recoveryLastFocus=document.activeElement;
  renderRecovery();
  showModal($('recoveryModal'));
}
function closeRecovery(){
  hideModal($('recoveryModal'));
  const restore=recoveryLastFocus;recoveryLastFocus=null;
  if(restore&&typeof restore.focus==='function'&&document.contains(restore))restore.focus();
}
function recoverySuccess(message){
  $('recoveryBox').innerHTML=`
    <div class="mgr-head">
      <div class="mgr-head__id">
        <div class="mgr-ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>
        <div><h2 id="recoveryTitle" class="mgr-head__t">Listo</h2><div class="mgr-head__s">Operación completada</div></div>
      </div>
      <button type="button" class="btn icon-btn" aria-label="Cerrar" onclick="closeRecovery()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
    </div>
    <div class="mgr-body"><p class="text-sm leading-relaxed">${message}</p></div>
    <div class="mgr-actions"><button type="button" class="btn btn-primary" onclick="closeRecovery()">Cerrar</button></div>`;
}
async function submitRecovery(e){
  e.preventDefault();
  const err=$('recoveryErr'),btn=e.target.querySelector('button[type="submit"]');
  if(err){err.hidden=true;err.textContent='';}
  if(btn)btn.disabled=true;
  try{
    if(recoveryMode==='reset'){
      const pass=$('recoveryPass').value,pass2=$('recoveryPass2').value;
      if(pass.length<12||pass.length>72)throw new Error('La contraseña debe tener entre 12 y 72 caracteres.');
      if(pass!==pass2)throw new Error('Las contraseñas no coinciden.');
      await api('/auth/password/reset',{method:'POST',body:{token:recoveryToken,password:pass}});
      recoverySuccess('Contraseña actualizada. Ya puedes iniciar sesión.');
    }else{
      const email=String($('recoveryEmail').value||'').trim().toLowerCase();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Ingresa un correo electrónico válido.');
      await api('/auth/password/forgot',{method:'POST',body:{email}});
      recoverySuccess('Si el correo está registrado, enviamos un enlace para restablecer la contraseña.');
    }
  }catch(caught){
    if(err){err.hidden=false;err.textContent=caught.message||'No se pudo completar la solicitud.';}
  }finally{
    if(btn)btn.disabled=false;
  }
}
$('forgotLink').addEventListener('click',()=>openRecovery('forgot'));
$('recoveryModal').addEventListener('click',e=>{if(e.target.id==='recoveryModal')closeRecovery();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('recoveryModal').classList.contains('hidden'))closeRecovery();});

async function handleRecoveryParams(){
  const params=new URLSearchParams(location.search);
  if(params.has('verify')){
    const token=params.get('verify');
    try{
      await api('/auth/verify-email',{method:'POST',body:{token}});
      if(getToken())toast('Correo verificado');
      else{showLogin();showAlert('info','Correo verificado. Ya puedes iniciar sesión.');}
    }catch(err){
      if(getToken())toast(err.message||'No se pudo verificar el correo.',true);
      else{showLogin();showAlert('error',err.message||'No se pudo verificar el correo.');}
    }
    history.replaceState({},'',location.pathname);
    return;
  }
  if(params.has('reset')){
    openRecovery('reset',params.get('reset'));
    history.replaceState({},'',location.pathname);
  }
}

const loginYearEl=$('loginYear');
if(loginYearEl)loginYearEl.textContent=new Date().getFullYear();
const appVerEl=$('appVersion');
if(appVerEl)appVerEl.textContent='v'+APP_VERSION;

function showDashboard(){
  $('loginScreen').classList.add('hidden');
  $('dashboardApp').classList.remove('hidden');
  renderAllCharts();
  renderAll();
  renderFinance();
  renderAdminPanel();
  markUpdated(true);
}

function showLogin(msg){
  $('dashboardApp').classList.add('hidden');
  $('loginScreen').classList.remove('hidden');
  $('loginScreen').classList.remove('submitting');
  loginUser.value=''; loginPass.value=''; clearAlert();
  loginUser.setAttribute('aria-invalid','false');
  loginPass.setAttribute('aria-invalid','false');
  $('capsHint').classList.add('hidden');
  loginUser.focus();
  if(msg)showAlert('warn',msg);
}

$('logoutBtn').addEventListener('click',async()=>{
  try{await api('/auth/logout',{method:'POST'});}catch(_){}
  setToken('');
  showLogin();
});

function currentTheme(){return document.documentElement.getAttribute('data-theme')==='dark'?'dark':'light';}
function syncThemeUI(theme){
  const dark=theme==='dark';
  const label=dark?'Cambiar a tema claro':'Cambiar a tema oscuro';
  ['themeBtn','loginThemeToggle'].forEach(id=>{
    const el=$(id);
    if(!el)return;
    el.setAttribute('aria-label',label);
    el.setAttribute('aria-pressed',dark?'true':'false');
    el.setAttribute('title',label);
  });
  const sun=$('loginSunIcon'),moon=$('loginMoonIcon');
  if(sun)sun.classList.toggle('hidden',!dark);
  if(moon)moon.classList.toggle('hidden',dark);
}
function applyTheme(next){
  const theme=next==='dark'?'dark':'light';
  document.documentElement.setAttribute('data-theme',theme);
  try{localStorage.setItem(THEME_KEY,theme);}catch(_){}
  syncThemeUI(theme);
  syncAdminTheme();
  const dash=$('dashboardApp');
  if(dash&&!dash.classList.contains('hidden'))renderAllCharts();
}
$('themeBtn').addEventListener('click',()=>applyTheme(currentTheme()==='dark'?'light':'dark'));
$('loginThemeToggle').addEventListener('click',()=>applyTheme(currentTheme()==='dark'?'light':'dark'));
syncThemeUI(currentTheme());

function setNavOpen(open){
  const sb=$('sidebar'), ov=$('sidebarOverlay'), btn=$('menuBtn');
  if(!sb)return;
  const mobile=window.innerWidth<900;
  sb.classList.toggle('open',open);
  document.body.classList.toggle('nav-open',open&&mobile);
  if(ov){
    if(open){ov.hidden=false;requestAnimationFrame(()=>ov.classList.add('show'));}
    else{ov.classList.remove('show');ov.hidden=true;}
  }
  if(btn)btn.setAttribute('aria-expanded',open?'true':'false');
  if(open){const first=sb.querySelector('.nav-item');if(first)first.focus();}
  else if(mobile&&sb.contains(document.activeElement)&&btn)btn.focus();
}
function selectView(el){
  if((el.dataset.view==='admin'||el.dataset.view==='users')&&currentUser&&currentUser.role!=='ADMIN')return;
  document.querySelectorAll('.nav-item').forEach(n=>{
    n.classList.remove('active');
    n.removeAttribute('aria-current');
  });
  el.classList.add('active');
  el.setAttribute('aria-current','page');
  document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden'));
  const view=document.getElementById('view-'+el.dataset.view);
  view.classList.remove('hidden');
  view.classList.remove('fade-in');void view.offsetWidth;view.classList.add('fade-in');
  if(el.dataset.view==='finance'){renderAllCharts();renderFinance();}
  if(el.dataset.view==='admin')renderAdminPanel();
  if(el.dataset.view==='users')renderUsersPage();
  if(window.innerWidth<900)setNavOpen(false);
}

document.querySelectorAll('.nav-item[data-view]').forEach(el=>{
  el.addEventListener('click',()=>selectView(el));
});
$('menuBtn').addEventListener('click',()=>{
  setNavOpen(!$('sidebar').classList.contains('open'));
});
$('sidebarOverlay').addEventListener('click',()=>setNavOpen(false));
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&window.innerWidth<900&&$('sidebar').classList.contains('open'))setNavOpen(false);
});
window.addEventListener('resize',()=>{
  if(window.innerWidth>=900&&$('sidebar').classList.contains('open'))setNavOpen(false);
});

async function loadAllData(){
  const [pRes,dRes,iRes,aRes]=await Promise.all([
    api('/patients'),
    api('/doctors'),
    api('/inventory'),
    api('/audit-logs')
  ]);
  patients=pRes.items||[];
  doctors=dRes.items||[];
  pharmacy=iRes.items||[];
  auditLogs=aRes.items||[];
}

function pharmState(m){
  const [y,mo]=String(m.exp||'2027-01').split('-').map(Number);
  if(new Date(y,mo,0,23,59,59)<new Date()) return 'Caducado';
  const pct=m.stock/(m.max||1)*100;
  return pct<10?'Crítico':pct<35?'Bajo':'OK';
}
function fmtExp(exp){
  const [y,mo]=String(exp||'').split('-').map(Number);
  if(!y||!mo)return '—';
  return new Date(y,mo-1,1).toLocaleDateString('es',{month:'short',year:'numeric'}).replace('.','');
}
function expNote(m){
  const [y,mo]=String(m.exp||'').split('-').map(Number);
  if(!y||!mo)return '';
  const now=new Date(), months=(now.getFullYear()-y)*12+(now.getMonth()-(mo-1));
  if(months>0)return months===1?'venció hace 1 mes':`venció hace ${months} meses`;
  if(months===0)return 'vence este mes';
  return months===-1?'vence en 1 mes':`vence en ${-months} meses`;
}

function statusChip(s){
  if(s==='Crítico')return '<span class="chip chip-danger">Crítico</span>';
  if(s==='Estable')return '<span class="chip chip-success">Estable</span>';
  if(s==='Alta médica')return '<span class="chip chip-info">Alta médica</span>';
  return '<span class="chip chip-muted">'+esc(s||'—')+'</span>';
}

const STATUS_RANK={'Crítico':0,'Estable':1,'Alta médica':2};
let pgSort={key:'admit',dir:'desc'};

function pgMatch(p){
  const q=($('patSearch')?.value||'').trim().toLowerCase();
  if(q){
    const hay=[p.name,p.ced,p.id,p.room,p.doc,p.docSpec,p.diag].join(' ').toLowerCase();
    if(!hay.includes(q))return false;
  }
  const f=$('filterStatus').value;
  if(f)return f==='Sin asignación'?noDoc(p):p.status===f;
  return true;
}
function filteredPatients(){
  const list=patients.filter(pgMatch);
  const k=pgSort.key, dir=pgSort.dir==='asc'?1:-1;
  return list.sort((a,b)=>{
    if(k==='status')return ((STATUS_RANK[a.status]??3)-(STATUS_RANK[b.status]??3))*dir;
    if(k==='admit')return ((Date.parse(a.admit)||0)-(Date.parse(b.admit)||0))*dir;
    return String(a[k]||'').localeCompare(String(b[k]||''),'es',{numeric:true})*dir;
  });
}
function sortPatients(key){
  if(pgSort.key===key)pgSort.dir=pgSort.dir==='asc'?'desc':'asc';
  else pgSort={key,dir:key==='admit'?'desc':'asc'};
  pg=1;renderPatients();
}
function syncSortHeaders(){
  document.querySelectorAll('#patientsTable th[aria-sort]').forEach(th=>{th.setAttribute('aria-sort','none')});
  const b=document.querySelector(`#patientsTable .th-sort[data-sort="${pgSort.key}"]`);
  if(b){const th=b.closest('th');if(th){th.setAttribute('aria-sort',pgSort.dir==='asc'?'ascending':'descending');b.setAttribute('aria-sort',th.getAttribute('aria-sort'))}}
}
function syncPatFilters(){
  const q=$('patSearch')?.value||'', st=$('filterStatus')?.value||'';
  const c=$('patClear'); if(c)c.classList.toggle('hidden',!q);
  const all=$('patClearAll'); if(all)all.hidden=!(q||st);
}
function clearPatFilters(){
  $('patSearch').value='';$('filterStatus').value='';pg=1;syncPatFilters();renderPatients();
}
function renderPatients(){
  const tb=document.querySelector('#patientsTable tbody');
  const list=filteredPatients();
  const pages=Math.max(1,Math.ceil(list.length/PG_SIZE));
  if(pg>pages)pg=pages;if(pg<1)pg=1;
  const start=(pg-1)*PG_SIZE, page=list.slice(start,start+PG_SIZE);
  tb.innerHTML=page.map(p=>{
    const idx=patients.indexOf(p);
    return `
    <tr tabindex="0" role="button" data-idx="${idx}" aria-label="Abrir ficha de ${esc(p.name)}" onclick='openModal(${idx})'>
      <td><div class="flex items-center gap-3">${patientAvatar(p,'text-xs')}<div><div class="font-semibold">${esc(p.name)}</div><div class="soft text-xs">${esc(p.id)}${p.ced?' · C.I. '+esc(p.ced):''}</div></div></div></td>
      <td>${p.age} años</td>
      <td><b>${esc(p.room)}</b></td>
      <td class="soft"><div class="diag-cell" title="${esc(p.diag)}">${esc(p.diag)}</div></td>
      <td>${docCell(p)}</td>
      <td>${statusChip(p.status)}</td>
      <td class="soft text-xs">${esc(p.admit)}</td>
      <td><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="soft" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></td>
    </tr>`}).join('')||`<tr><td colspan="8" class="soft text-center">${patients.length?'No hay pacientes que coincidan con la búsqueda o el filtro.':'Aún no hay pacientes registrados. Usa + Registrar Paciente.'}</td></tr>`;
  const filtered=list.length!==patients.length;
  const cnt=$('patCount');
  if(cnt)cnt.textContent=`${list.length} ${list.length===1?'paciente':'pacientes'}${filtered?` de ${patients.length} en total`:''}`;
  syncSortHeaders();
  renderPg(list.length,start,page.length,pages);
}
function pagerButtons(page,pages,fn){
  if(pages<=1)return '';
  const btn=(n,label,active,disabled)=>`<button class="btn !px-3 !py-1.5" ${active?'aria-current="page" style="background:var(--primary);color:#fff;border-color:var(--primary)"':''} ${disabled?'disabled':''} onclick="${fn}(${n})">${label}</button>`;
  let h=btn(page-1,'‹',false,page===1);
  for(let i=1;i<=pages;i++){
    if(pages>7&&i!==1&&i!==pages&&Math.abs(i-page)>2){if(i===2||i===pages-1)h+='<span class="soft px-1">…</span>';continue;}
    h+=btn(i,i,i===page,false);
  }
  return h+btn(page+1,'›',false,page===pages);
}
function renderPg(total,start,shown,pages){
  $('pgInfo').innerHTML=total?`Mostrando <b>${start+1}-${start+shown}</b> de <b>${total}</b> pacientes`:'No hay pacientes para mostrar';
  $('pgBtns').innerHTML=pagerButtons(pg,pages,'gotoPage');
}
function gotoPage(n){pg=n;renderPatients();}
document.getElementById('filterStatus').addEventListener('change',()=>{pg=1;syncPatFilters();renderPatients();});
document.getElementById('patSearch').addEventListener('input',()=>{pg=1;syncPatFilters();renderPatients();});
document.getElementById('patClear')?.addEventListener('click',()=>{$('patSearch').value='';pg=1;syncPatFilters();renderPatients();$('patSearch').focus();});
document.querySelector('#patientsTable tbody').addEventListener('keydown',e=>{
  if(e.key!=='Enter'&&e.key!==' ')return;
  const tr=e.target.closest('tr[data-idx]');if(!tr)return;
  e.preventDefault();openModal(Number(tr.dataset.idx));
});

let mLastFocus=null;
function openModal(i){
  const p=patients[i];
  if(!p)return;
  mLastFocus=document.activeElement;
  const av=document.getElementById('mAvatar');
  av.className='avatar '+(p.grad||'grad-blue');
  av.innerHTML=p.photo?`<img src="${esc(p.photo)}" alt="" />`:esc(p.ini);
  document.getElementById('mName').textContent=p.name;
  document.getElementById('mSub').textContent=`${p.id}${p.ced?' · C.I. '+p.ced:''} · ${p.age} años · Hab. ${p.room}`;
  document.getElementById('mDiag').textContent=p.diag||'Sin diagnóstico registrado';
  document.getElementById('mSymptoms').textContent=p.symptoms||'Sin síntomas registrados';
  document.getElementById('mType').textContent=p.type||'—';
  document.getElementById('mStatus').innerHTML=statusChip(p.status);
  const dis=document.getElementById('mDischarge');
  if(dis){dis.disabled=p.status==='Alta médica';dis.title=dis.disabled?'El paciente ya tiene alta médica':''}
  const nd=noDoc(p), pd=prevDoc(p);
  document.getElementById('mDocName').textContent=nd?'Sin asignación':p.doc;
  document.getElementById('mDocSpec').textContent=nd?(pd?'Último médico: '+pd:'Sin médico a cargo'):p.docSpec;
  const docAvatarEl=document.getElementById('mDocAvatar');
  const docObj=nd?null:doctors.find(x=>x.name===p.doc);
  docAvatarEl.className='avatar '+(nd?'grad-amber':(docObj?.grad||'grad-violet'));
  docAvatarEl.textContent='';
  if(docObj?.photo){const img=document.createElement('img');img.src=docObj.photo;img.alt='';docAvatarEl.appendChild(img);}
  else docAvatarEl.textContent=nd?'?':p.doc.replace(/^Dra?\.\s*/,'').trim().split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase();
  curP=i;
  const di=doctors.findIndex(x=>x.name===p.doc), lk=document.getElementById('mDocLink');
  lk.style.display=(nd||di>=0)?'':'none';
  lk.textContent=nd?'Asignar médico →':'Ver perfil →';
  document.getElementById('mMeds').innerHTML=(p.meds&&p.meds.length?p.meds:[{n:'Sin tratamiento registrado',d:'',f:'—'}]).map(m=>`
    <div class="flex items-center gap-3 p-2 rounded-lg panel">
      <div class="w-8 h-8 rounded-lg grad-blue flex items-center justify-center text-white text-xs">Rx</div>
      <div class="flex-1"><div class="text-sm font-semibold">${esc(m.n)}</div><div class="soft text-xs">${esc(m.d)}</div></div>
      <span class="chip chip-muted">${esc(m.f)}</span>
    </div>`).join('');
  const modal=document.getElementById('patientModal');
  showModal(modal);
  const closeBtn=modal.querySelector('[aria-label="Cerrar ficha"]');
  if(closeBtn)closeBtn.focus();
}
function closeModal(){
  hideModal(document.getElementById('patientModal'));
  if(mLastFocus&&typeof mLastFocus.focus==='function')mLastFocus.focus();
  mLastFocus=null;
}
function mEditPatient(){const i=curP;closeModal();openMgr('patient');mgrEdit(i)}
async function mDischargePatient(){
  const p=patients[curP];if(!p)return;
  if(!confirm(`¿Registrar alta médica para ${p.name}?`))return;
  try{
    await api(`/patients/${encodeURIComponent(p.id)}`,{method:'PATCH',body:JSON.stringify({status:'Alta médica'})});
    closeModal();await syncAndRender();toast('Alta médica registrada');
  }catch(err){toast(err.message,true);}
}
async function mDeletePatient(){
  const p=patients[curP];if(!p)return;
  if(!confirm(`¿Eliminar a ${p.name}? Esta acción no se puede deshacer.`))return;
  try{
    await api(`/patients/${encodeURIComponent(p.id)}`,{method:'DELETE'});
    closeModal();await syncAndRender();toast('Paciente eliminado');
  }catch(err){toast(err.message,true);}
}
document.getElementById('patientModal').addEventListener('click',e=>{if(e.target.id==='patientModal')closeModal()});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  const m=document.getElementById('patientModal');
  if(m&&!m.classList.contains('hidden')){e.preventDefault();closeModal()}
});

const AUDIT_PAGE_SIZE=25;
let auditPage=1, auditLoading=false;
const AUDIT_EVENTS={
  LOGIN_SUCCESS:'Inicio de sesión', LOGIN_FAILED:'Intento fallido', LOGIN_BLOCKED:'Cuenta bloqueada',
  LOGOUT:'Cierre de sesión', DATA_RESET:'Reinicio de datos',
  PATIENT_ADMIT:'Ingreso de paciente', PATIENT_UPDATE:'Actualización de paciente',
  PATIENT_STATUS:'Cambio de estado', PATIENT_TYPE:'Cambio de tipo', PATIENT_DELETE:'Eliminación de paciente',
  PATIENT_UNASSIGNED:'Paciente sin asignación',
  DOCTOR_ADD:'Alta de médico', DOCTOR_UPDATE:'Actualización de médico',
  DOCTOR_STATUS:'Cambio de estado de médico', DOCTOR_DELETE:'Baja de médico',
  INVENTORY_ADD:'Alta de inventario', INVENTORY_UPDATE:'Actualización de inventario',
  INVENTORY_STOCK:'Ajuste de stock', INVENTORY_RESTOCK:'Reposición de stock', INVENTORY_DELETE:'Baja de inventario'
};
function humanEvent(e){return AUDIT_EVENTS[e]||e||'—'}
function logT(l){return Date.parse(l.created_at||l.ts)}
function fmtLog(t){if(!t||isNaN(t))return '—';const d=new Date(t),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`}
function isToday(t){return new Date(t).toDateString()===new Date().toDateString()}
function auditCat(e){return /^(LOGIN|LOGOUT)/.test(e)?'Accesos':/^PATIENT/.test(e)?'Pacientes':/^DOCTOR/.test(e)?'Médicos':/^INVENTORY/.test(e)?'Inventario':'Sistema'}

function auditFiltered(){
  const q=($('auditSearch').value||'').trim().toLowerCase();
  const cat=$('auditFilter').value;
  const res=$('auditResult').value;
  const range=$('auditRange').value;
  const now=Date.now();
  return auditLogs.filter(l=>{
    if(cat&&cat!=='Todos los eventos'&&auditCat(l.event)!==cat)return false;
    if(res&&((res==='OK')!==(l.status==='OK')))return false;
    if(range!=='all'){
      const t=logT(l);
      if(!t||isNaN(t))return false;
      if(range==='today'){if(!isToday(t))return false}
      else if(now-t>Number(range)*864e5)return false;
    }
    if(q){
      const hay=[l.event,humanEvent(l.event),l.username||l.user,l.ip,l.detail,l.status].join(' ').toLowerCase();
      if(!hay.includes(q))return false;
    }
    return true;
  });
}

function renderAuditPg(total,start,shown,pages){
  const info=$('auditPgInfo');
  info.innerHTML=total?`Mostrando <b>${start+1}-${start+shown}</b> de <b>${total}</b> eventos`:'Sin eventos para este filtro';
  $('auditPgBtns').innerHTML=pagerButtons(auditPage,pages,'gotoAuditPage');
}
function gotoAuditPage(n){auditPage=n;renderAuditTable();}

function auditFiltersActive(){
  const cat=$('auditFilter').value;
  return !!($('auditSearch').value||'') || (cat&&cat!=='Todos los eventos') || !!$('auditResult').value || $('auditRange').value!=='all';
}
function syncAuditFilterUI(){
  const s=$('auditSearch'), clear=$('auditClear'), all=$('auditClearAll');
  if(clear)clear.classList.toggle('hidden', !(s&&s.value));
  if(all)all.hidden=!auditFiltersActive();
}
function clearAuditFilters(){
  $('auditSearch').value='';
  $('auditFilter').value='Todos los eventos';
  $('auditResult').value='';
  $('auditRange').value='all';
  auditPage=1;renderAuditTable();
}

function renderAuditTable(){
  const tb=document.getElementById('auditTable');
  if(!tb)return;
  const today=auditLogs.filter(l=>isToday(logT(l)));
  $('aEvt').textContent=today.length;
  $('aOk').textContent=today.filter(l=>l.event==='LOGIN_SUCCESS').length;
  $('aFail').textContent=today.filter(l=>l.event==='LOGIN_FAILED').length;
  $('aBlock').textContent=today.filter(l=>l.event==='LOGIN_BLOCKED').length;

  const rows=auditFiltered();
  const pages=Math.max(1,Math.ceil(rows.length/AUDIT_PAGE_SIZE));
  if(auditPage>pages)auditPage=pages;if(auditPage<1)auditPage=1;
  const start=(auditPage-1)*AUDIT_PAGE_SIZE, page=rows.slice(start,start+AUDIT_PAGE_SIZE);
  $('auditInfo').textContent=rows.length+' '+(rows.length===1?'evento':'eventos');
  syncAuditFilterUI();

  tb.innerHTML=page.map(l=>{
    const lt=l.log_type||l.type||'info';
    const tc={'success':'chip-success','danger':'chip-danger','warning':'chip-warning'}[lt]||'chip-info';
    const sc=l.status==='OK'?'chip-success':'chip-danger';
    const detail=l.detail||'—';
    return `<tr>
      <td class="soft text-xs font-mono">${esc(fmtLog(logT(l)))}</td>
      <td><span class="chip ${tc}" title="${esc(l.event)}">${esc(humanEvent(l.event))}</span></td>
      <td class="font-semibold">${esc(l.username||l.user||'—')}</td>
      <td class="soft text-xs font-mono">${esc(l.ip||'—')}</td>
      <td class="soft text-xs"><div class="audit-detail" title="${esc(detail)}">${esc(detail)}</div></td>
      <td><span class="chip ${sc}">${esc(l.status||'—')}</span></td>
    </tr>`;
  }).join('')||'<tr><td colspan="6" class="soft text-center">No hay eventos que coincidan con el filtro.</td></tr>';
  renderAuditPg(rows.length,start,page.length,pages);
}

async function refreshAudit(){
  if(auditLoading||!getToken())return;
  auditLoading=true;
  $('auditRefresh').disabled=true;
  $('auditSpinner').classList.remove('hidden');
  try{
    const res=await api('/audit-logs');
    auditLogs=res.items||[];
    renderAuditTable();
    const d=new Date(),p=n=>String(n).padStart(2,'0');
    $('auditUpdated').textContent=`Actualizado ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }catch(err){
    toast(err.message||'No se pudo actualizar la auditoría.',true);
  }finally{
    auditLoading=false;
    $('auditRefresh').disabled=false;
    $('auditSpinner').classList.add('hidden');
  }
}
setInterval(()=>{
  if(document.hidden||!getToken())return;
  const v=document.getElementById('view-audit');
  if(v&&!v.classList.contains('hidden'))refreshAudit();
},30000);
setInterval(()=>{
  const v=$('view-overview');
  if(v&&!v.classList.contains('hidden'))refreshOverview();
},60000);

let occChart,trendChart,pieChart;
function getColors(){
  const s=getComputedStyle(document.documentElement);
  const v=n=>s.getPropertyValue(n).trim();
  return {text:v('--text-soft'),grid:'rgba(148,163,184,.15)',primary:v('--primary')||'#2563eb',success:v('--success')||'#10b981',warning:v('--warning')||'#f59e0b',danger:v('--danger')||'#ef4444',accent:v('--accent')||'#0ea5e9'};
}
function renderAllCharts(){
  [occChart,trendChart,pieChart].forEach(c=>c&&c.destroy());
  const c=getColors();
  const occEl=document.getElementById('occupancyChart');
  if(occEl){
    occChart=new Chart(occEl,{type:'bar',
      data:{labels:SVCS,
        datasets:[{label:'Pacientes activos',data:occData().occ,backgroundColor:c.primary,borderRadius:5,barThickness:14}]},
      options:{responsive:true,maintainAspectRatio:false,indexAxis:'y',
        plugins:{legend:{display:false},tooltip:{callbacks:{label:ctx=>ctx.parsed.x+' activos'}}},
        scales:{x:{beginAtZero:true,grid:{color:c.grid},ticks:{color:c.text,precision:0}},y:{grid:{display:false},ticks:{color:c.text}}}}});
  }
  updateOccSummary();
  renderFinanceCharts(c);
}

/* Finanzas */
const FIN_CATS=['Nómina','Suministros','Mantenimiento','Servicios','Otros'];
const FIN_COLORS={'Nómina':'primary','Suministros':'success','Mantenimiento':'warning','Servicios':'accent','Otros':'danger'};
let finSummary=null,finTrend=[],finBreakdown=[],finInvoices=[],finExpenses=[];
let finMode='invoice',finLastFocus=null;
const FIN_PAGE_SIZE=8;
let finTab='invoices',finInvPage=1,finExpPage=1;

const fmtMoney=n=>'$ '+(Number(n)||0).toLocaleString('es-CO',{maximumFractionDigits:0});
const fmtDate=s=>{if(!s)return '—';const d=new Date(s+'T00:00:00');return isNaN(d)?s:d.toLocaleDateString('es',{day:'2-digit',month:'short',year:'numeric'})};
const monthLabel=s=>{const [y,m]=String(s).split('-').map(Number);if(!y||!m)return s;return new Date(y,m-1,1).toLocaleDateString('es',{month:'short'}).replace('.','')+' '+String(y).slice(2)};
function setChip(id,text,cls){const el=$(id);if(!el)return;el.textContent=text;el.className='chip '+cls}
function delta(cur,prev){if(!(prev>0))return {text:'Sin base',up:false};const p=Math.round((cur-prev)/prev*1000)/10;return {text:(p>=0?'▲ ':'▼ ')+Math.abs(p).toLocaleString('en-US',{maximumFractionDigits:1})+'%',up:p>=0}}

async function renderFinance(){
  try{
    const [s,tr,br,inv,exp]=await Promise.all([
      api('/finance/summary'),
      api('/finance/trend?months=12'),
      api('/finance/breakdown'),
      api('/finance/invoices?limit=500'),
      api('/finance/expenses?limit=500')
    ]);
    finSummary=s;finTrend=tr.items||[];finBreakdown=br.items||[];
    finInvoices=inv.items||[];finExpenses=exp.items||[];
    paintFinance();
    renderFinanceCharts();
    renderBell();
  }catch(err){
    console.warn('No se pudieron cargar las finanzas:',err.message);
  }
}

function paintFinance(){
  const s=finSummary;if(!s)return;
  $('finIncome').textContent=fmtMoney(s.income);
  const di=delta(s.income,s.previous?.income||0);
  setChip('finIncomeChip',di.text,di.up?'chip-success':'chip-warning');
  $('finIncomeFoot').textContent='Cobrado en '+monthLabel(s.month);
  $('finIncomeTag').textContent=di.up?'Al alza':'A la baja';
  $('finIncomeTag').className='text-['+(di.up?'var(--success)':'var(--warning)')+']';

  $('finExpenses').textContent=fmtMoney(s.expenses);
  setChip('finExpenseChip',s.income>0?Math.round(s.expenses/s.income*100)+'% de ingresos':'—','chip-warning');
  $('finExpenseTag').textContent=s.expenses>s.income?'Supera ingresos':'Bajo control';
  $('finExpenseTag').className='text-['+(s.expenses>s.income?'var(--danger)':'var(--warning)')+']';

  $('finPending').textContent=fmtMoney(s.pending.amount);
  setChip('finPendingChip',s.pending.count===1?'1 factura':s.pending.count+' facturas',s.pending.overdue?'chip-danger':'chip-muted');
  $('finPendingFoot').textContent=s.pending.overdue+(s.pending.overdue===1?' vencida':' vencidas');
  $('finPendingTag').textContent=s.pending.overdue?'Revisar':'Al día';
  $('finPendingTag').className='text-['+(s.pending.overdue?'var(--danger)':'var(--success)')+']';

  const m=s.margin;
  $('finMargin').innerHTML=m==null?'—':m.toFixed(1)+'<span class="text-lg soft">%</span>';
  setChip('finMarginChip',m==null?'Sin ingresos':m>=15?'Saludable':m>=0?'Ajustado':'Negativo',m==null?'chip-muted':m>=15?'chip-success':m>=0?'chip-warning':'chip-danger');
  $('finMarginTag').textContent=m==null?'—':m>=0?'Positivo':'Déficit';
  $('finMarginTag').className='text-['+(m>=0?'var(--success)':'var(--danger)')+']';

  $('finInvCount').textContent=finInvoices.length?(finInvoices.filter(i=>i.status==='Pendiente').length+' pendientes'):'Sin facturas';
  $('finExpenseCount').textContent=finExpenses.length?(finExpenses.length+' registros'):'Sin gastos';
  renderFinInvoices();
  renderFinExpenses();
}

function renderFinInvoices(){
  const wrap=$('finInvoiceRows');if(!wrap)return;
  const pages=Math.max(1,Math.ceil(finInvoices.length/FIN_PAGE_SIZE));
  if(finInvPage>pages)finInvPage=pages;if(finInvPage<1)finInvPage=1;
  const start=(finInvPage-1)*FIN_PAGE_SIZE, page=finInvoices.slice(start,start+FIN_PAGE_SIZE);
  const trash='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';
  const pdf='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';
  const mail='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';
  wrap.innerHTML=page.map(inv=>{
    const label=inv.status==='Pagada'?'Pagada':inv.overdue?'Vencida':'Pendiente';
    const chip=inv.status==='Pagada'?'chip-success':inv.overdue?'chip-danger':'chip-warning';
    return `<tr>
      <td class="font-semibold">${esc(inv.number)}<div class="soft text-xs truncate max-w-[16rem]">${esc(inv.patient)}${inv.patientId?` · ${esc(inv.patientId)}`:''}</div></td>
      <td class="soft">${esc(inv.concept)}</td>
      <td class="tabular-nums font-semibold whitespace-nowrap">${fmtMoney(inv.amount)}</td>
      <td class="soft text-xs whitespace-nowrap">${fmtDate(inv.dueOn)}</td>
      <td><span class="chip ${chip}">${label}</span></td>
      <td class="text-right whitespace-nowrap">
        <button class="icon-btn" aria-label="Descargar PDF de factura ${esc(inv.number)}" title="Descargar PDF" onclick="downloadInvoicePdf(${inv.id}, this)">${pdf}</button>
        <button class="icon-btn" aria-label="Enviar factura ${esc(inv.number)} por correo" title="Enviar por correo" onclick="emailInvoice(${inv.id}, this)">${mail}</button>
        ${inv.status==='Pendiente'?`<button class="btn btn-sm" onclick="finPayInvoice(${inv.id})">Marcar pagada</button>`:''}
        <button class="icon-btn" aria-label="Eliminar factura ${esc(inv.number)}" title="Eliminar" onclick="finDeleteInvoice(${inv.id})">${trash}</button>
      </td></tr>`;
  }).join('')||'<tr><td colspan="6" class="soft text-center">No hay facturas registradas.</td></tr>';
  const info=$('finInvPgInfo');
  if(info)info.innerHTML=finInvoices.length?`Mostrando <b>${start+1}-${start+page.length}</b> de <b>${finInvoices.length}</b> facturas`:'No hay facturas registradas';
  const btns=$('finInvPgBtns');
  if(btns)btns.innerHTML=pagerButtons(finInvPage,pages,'gotoFinInvPage');
}
function gotoFinInvPage(n){finInvPage=n;renderFinInvoices();}

function renderFinExpenses(){
  const wrap=$('finExpenseRows');if(!wrap)return;
  const pages=Math.max(1,Math.ceil(finExpenses.length/FIN_PAGE_SIZE));
  if(finExpPage>pages)finExpPage=pages;if(finExpPage<1)finExpPage=1;
  const start=(finExpPage-1)*FIN_PAGE_SIZE, page=finExpenses.slice(start,start+FIN_PAGE_SIZE);
  const trash='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';
  wrap.innerHTML=page.map(e=>`<tr>
    <td class="font-semibold">${esc(e.category)}<div class="soft text-xs truncate max-w-[20rem]">${esc(e.concept)}</div></td>
    <td class="tabular-nums font-semibold whitespace-nowrap">${fmtMoney(e.amount)}</td>
    <td class="soft text-xs whitespace-nowrap">${fmtDate(e.incurredOn)}</td>
    <td class="text-right"><button class="icon-btn" aria-label="Eliminar gasto de ${esc(e.category)}" title="Eliminar" onclick="finDeleteExpense(${e.id})">${trash}</button></td>
  </tr>`).join('')||'<tr><td colspan="4" class="soft text-center">No hay gastos registrados.</td></tr>';
  const info=$('finExpPgInfo');
  if(info)info.innerHTML=finExpenses.length?`Mostrando <b>${start+1}-${start+page.length}</b> de <b>${finExpenses.length}</b> gastos`:'No hay gastos registrados';
  const btns=$('finExpPgBtns');
  if(btns)btns.innerHTML=pagerButtons(finExpPage,pages,'gotoFinExpPage');
}
function gotoFinExpPage(n){finExpPage=n;renderFinExpenses();}

function setFinTab(tab,focus=false){
  finTab=tab==='expenses'?'expenses':'invoices';
  const inv=finTab==='invoices';
  const ti=$('finTabInvoices'),te=$('finTabExpenses');
  if(ti&&te){
    ti.setAttribute('aria-selected',inv?'true':'false');
    te.setAttribute('aria-selected',inv?'false':'true');
    ti.tabIndex=inv?0:-1;
    te.tabIndex=inv?-1:0;
  }
  const pi=$('finPanelInvoices'),pe=$('finPanelExpenses');
  if(pi)pi.hidden=!inv;
  if(pe)pe.hidden=inv;
  if(focus&&inv&&ti)ti.focus();
  if(focus&&!inv&&te)te.focus();
}

function renderFinanceCharts(c=getColors()){
  const view=document.getElementById('view-finance');
  if(!view||view.classList.contains('hidden'))return;
  if(trendChart){trendChart.destroy();trendChart=null;}
  if(pieChart){pieChart.destroy();pieChart=null;}
  const trendEl=document.getElementById('trendChart');
  if(trendEl){
    trendChart=new Chart(trendEl,{type:'line',
      data:{labels:finTrend.map(t=>monthLabel(t.month)),
        datasets:[
          {label:'Ingresos',data:finTrend.map(t=>t.income),borderColor:c.primary,backgroundColor:'rgba(37,99,235,.1)',tension:.4,fill:true},
          {label:'Gastos',data:finTrend.map(t=>t.expenses),borderColor:c.warning,tension:.4}
        ]},
      options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'bottom',labels:{color:c.text}},tooltip:{callbacks:{label:ctx=>`${ctx.dataset.label}: ${fmtMoney(ctx.parsed.y)}`}}},scales:{x:{grid:{display:false},ticks:{color:c.text}},y:{grid:{color:c.grid},ticks:{color:c.text,callback:v=>fmtMoney(v)}}}}});
  }
  const pieEl=document.getElementById('expensePie');
  if(pieEl){
    const labels=finBreakdown.map(b=>b.category), data=finBreakdown.map(b=>b.total);
    const total=data.reduce((a,b)=>a+b,0);
    const colors=labels.map(l=>c[FIN_COLORS[l]]||c.primary);
    pieChart=new Chart(pieEl,{type:'doughnut',
      data:{labels,datasets:[{data,backgroundColor:colors,borderWidth:0}]},
      options:{responsive:true,maintainAspectRatio:false,cutout:'65%',plugins:{legend:{display:false},tooltip:{callbacks:{label:ctx=>`${ctx.label}: ${fmtMoney(ctx.parsed)}${total?' ('+Math.round(ctx.parsed/total*100)+'%)':''}`}}}}});
    const legend=document.getElementById('expenseLegend');
    if(legend){
      legend.innerHTML=labels.length?labels.map((l,i)=>`<div class="flex items-center justify-between gap-2 text-xs"><span class="flex min-w-0 items-center gap-2"><span style="width:8px;height:8px;border-radius:9999px;background:${colors[i]};flex:none"></span><span class="truncate">${esc(l)}</span></span><span class="soft tabular-nums">${fmtMoney(data[i])} · ${Math.round(data[i]/(total||1)*100)}%</span></div>`).join(''):'<div class="soft text-xs text-center py-1">Sin gastos registrados este mes.</div>';
    }
  }
}

function openFinModal(mode){
  finMode=mode==='expense'?'expense':'invoice';
  finLastFocus=document.activeElement;
  renderFinModal();
  showModal($('finModal'));
  const first=$('finBox').querySelector('input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled])')||$('finBox').querySelector('button');
  if(first&&typeof first.focus==='function')first.focus();
}
function closeFinModal(){
  if($('finModal').classList.contains('hidden'))return;
  hideModal($('finModal'));
  const restore=finLastFocus;finLastFocus=null;
  if(restore&&typeof restore.focus==='function'&&document.contains(restore))restore.focus();
}
function renderFinModal(){
  const isInv=finMode==='invoice';
  const now=new Date(), iso=isoDate(now), due=isoDate(new Date(now.getTime()+15*86400000));
  const field=(id,label,inner,span)=>`<div class="mgr-field${span?' span2':''}"><label for="${id}">${label}</label>${inner}</div>`;
  const req='required aria-required="true"';
  const pats=[...patients].sort((a,b)=>String(a.name).localeCompare(String(b.name),'es'));
  const noPatients=!pats.length;
  const patientField=field('finPatientId','Paciente<span class="mgr-req" aria-hidden="true">*</span>',
    `<div class="fin-combobox"><input id="finPatientSearch" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="finPatientList" autocomplete="off" class="w-full" ${noPatients?'disabled':''} placeholder="${noPatients?'No hay pacientes registrados':'Escribe nombre, cédula o ID…'}"><input id="finPatientId" type="hidden"><div id="finPatientList" class="fin-combo-list hidden" role="listbox" aria-label="Pacientes"></div></div>${noPatients?'<p class="mgr-hint text-xs">Registra un paciente antes de facturar.</p>':''}`,true);
  const body=isInv
    ? patientField
      + field('finConcept','Concepto<span class="mgr-req" aria-hidden="true">*</span>',`<input id="finConcept" type="text" maxlength="160" ${req} placeholder="Ej. Consulta de especialidad">`,true)
      + field('finAmount','Monto (COP)<span class="mgr-req" aria-hidden="true">*</span>',`<input id="finAmount" type="number" min="1" step="1" ${req} placeholder="0">`)
      + field('finDueOn','Vence<span class="mgr-req" aria-hidden="true">*</span>',`<input id="finDueOn" type="date" value="${due}" ${req}>`)
      + field('finStatus','Estado',`<select id="finStatus"><option value="Pendiente">Pendiente</option><option value="Pagada">Pagada</option></select>`,true)
    : field('finCategory','Categoría<span class="mgr-req" aria-hidden="true">*</span>',`<select id="finCategory">${FIN_CATS.map(c=>`<option>${esc(c)}</option>`).join('')}</select>`,true)
      + field('finConcept','Concepto<span class="mgr-req" aria-hidden="true">*</span>',`<input id="finConcept" type="text" maxlength="160" ${req} placeholder="Ej. Insumos de farmacia">`,true)
      + field('finAmount','Monto (COP)<span class="mgr-req" aria-hidden="true">*</span>',`<input id="finAmount" type="number" min="1" step="1" ${req} placeholder="0">`)
      + field('finDate','Fecha',`<input id="finDate" type="date" value="${iso}">`);
  $('finBox').innerHTML=`
  <div class="mgr-head">
    <div class="mgr-head__id">
      <div class="mgr-ico" aria-hidden="true">${isInv?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2h12a1 1 0 0 1 1 1v18l-3-2-3 2-3-2-3 2V3a1 1 0 0 1 1-1z"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="9" y1="12" x2="15" y2="12"/></svg>':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>'}</div>
      <div><div id="finTitle" class="mgr-head__t">${isInv?'Nueva factura':'Registrar gasto'}</div><div class="mgr-head__s">${isInv?'Facturación a nombre del paciente':'Gasto operativo del mes'}</div></div>
    </div>
    <button type="button" class="btn icon-btn" onclick="closeFinModal()" aria-label="Cerrar" title="Cerrar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
  </div>
  <form id="finForm" class="mgr-form" onsubmit="finSubmit(event)">
    <div id="finErr" class="mgr-sum" role="alert" aria-live="polite"></div>
    <div class="mgr-body"><div class="mgr-grid">${body}</div></div>
    <div class="mgr-actions">
      <button type="button" class="btn" onclick="closeFinModal()">Cancelar</button>
      <button type="submit" class="btn btn-primary" ${isInv&&noPatients?'disabled':''}>${isInv?'Guardar factura':'Guardar gasto'}</button>
    </div>
  </form>`;
  if(isInv&&!noPatients)initFinPatientCombo();
  $('finBox').querySelectorAll('input,select').forEach(el=>el.addEventListener('input',()=>{
    el.removeAttribute('aria-invalid');
    const box=$('finErr');if(box)box.textContent='';
  }));
}
function initFinPatientCombo(){
  const inp=$('finPatientSearch'), list=$('finPatientList'), hidden=$('finPatientId');
  if(!inp||!list||!hidden)return;
  const pats=[...patients].sort((a,b)=>String(a.name).localeCompare(String(b.name),'es'));
  const norm=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  let active=-1;
  const close=()=>{list.classList.add('hidden');inp.setAttribute('aria-expanded','false');};
  const draw=(q)=>{
    const nq=norm(q).trim();
    const shown=nq?pats.filter(p=>norm(p.name).includes(nq)||norm(p.ced).includes(nq)||norm(p.id).includes(nq)):pats;
    active=-1;
    list.innerHTML=shown.length?shown.slice(0,8).map((p,i)=>`<div role="option" data-id="${esc(p.id)}" data-name="${esc(p.name)}" class="fin-combo-item"><div class="font-semibold text-sm">${esc(p.name)}</div><div class="soft text-xs">${esc(p.id)} · ${esc(p.status)}${p.ced?' · C.I. '+esc(p.ced):''}</div></div>`).join(''):'<div class="fin-combo-empty">Sin coincidencias.</div>';
    list.classList.remove('hidden');
    inp.setAttribute('aria-expanded','true');
  };
  const paint=()=>list.querySelectorAll('.fin-combo-item').forEach((el,i)=>el.classList.toggle('is-active',i===active));
  const pick=(el)=>{
    if(!el)return;
    hidden.value=el.dataset.id;
    inp.value=`${el.dataset.name} · ${el.dataset.id}`;
    close();
  };
  inp.addEventListener('input',()=>{
    hidden.value='';
    if(inp.value.trim())draw(inp.value);else close();
  });
  inp.addEventListener('focus',()=>draw(inp.value));
  inp.addEventListener('blur',()=>setTimeout(close,120));
  inp.addEventListener('keydown',e=>{
    if(e.key==='Escape'){close();return}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      if(list.classList.contains('hidden')){draw(inp.value);return}
      const items=list.querySelectorAll('.fin-combo-item');if(!items.length)return;
      e.preventDefault();
      active=e.key==='ArrowDown'?(active+1)%items.length:(active<=0?items.length-1:active-1);
      paint();
    }else if(e.key==='Enter'){
      const items=list.querySelectorAll('.fin-combo-item');
      if(!list.classList.contains('hidden')&&items.length){e.preventDefault();pick(items[active>=0?active:0]);}
    }
  });
  list.addEventListener('mousedown',e=>e.preventDefault());
  list.addEventListener('click',e=>{const el=e.target.closest('.fin-combo-item');if(el)pick(el)});
}
function isoDate(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}

async function finSubmit(e){
  e.preventDefault();
  const isInv=finMode==='invoice';
  const btn=e.target.querySelector('button[type="submit"]');
  if(btn)btn.disabled=true;
  try{
    const fail=(msg,id)=>{const box=$('finErr');if(box)box.textContent=msg;const f=id?$(id):null;if(f){f.setAttribute('aria-invalid','true');f.focus();}toast(msg,true);if(btn)btn.disabled=false;};
    if(isInv){
      const patientId=$('finPatientId')?$('finPatientId').value:'';
      if(!patientId){fail('Selecciona un paciente registrado.','finPatientSearch');return;}
      if(!$('finConcept').value.trim()){fail('Escribe el concepto de la factura.','finConcept');return;}
      if(!(Number($('finAmount').value)>0)){fail('Indica un monto mayor que cero.','finAmount');return;}
      if(!$('finDueOn').value){fail('Indica la fecha de vencimiento.','finDueOn');return;}
      await api('/finance/invoices',{method:'POST',body:{
        patientId,
        concept:$('finConcept').value.trim(),
        amount:Number($('finAmount').value),
        dueOn:$('finDueOn').value,
        status:$('finStatus').value
      }});
    }else{
      if(!$('finConcept').value.trim()){fail('Escribe el concepto del gasto.','finConcept');return;}
      if(!(Number($('finAmount').value)>0)){fail('Indica un monto mayor que cero.','finAmount');return;}
      await api('/finance/expenses',{method:'POST',body:{
        category:$('finCategory').value,
        concept:$('finConcept').value.trim(),
        amount:Number($('finAmount').value),
        incurredOn:$('finDate').value
      }});
    }
    closeFinModal();
    toast(isInv?'Factura registrada':'Gasto registrado');
    renderFinance();
  }catch(err){
    closeFinModal();
    toast(err.message||'No se pudo guardar el registro.',true);
  }
}

async function finPayInvoice(id){
  try{await api('/finance/invoices/'+id,{method:'PATCH',body:{status:'Pagada'}});toast('Factura marcada como pagada');renderFinance();}
  catch(err){toast(err.message,true);}
}
async function finDeleteInvoice(id){
  if(!confirm('¿Eliminar esta factura?'))return;
  try{await api('/finance/invoices/'+id,{method:'DELETE'});toast('Factura eliminada');renderFinance();}
  catch(err){toast(err.message,true);}
}
async function finDeleteExpense(id){
  if(!confirm('¿Eliminar este gasto?'))return;
  try{await api('/finance/expenses/'+id,{method:'DELETE'});toast('Gasto eliminado');renderFinance();}
  catch(err){toast(err.message,true);}
}
const finTablist=document.querySelector('.fin-tabs');
if(finTablist)finTablist.addEventListener('keydown',e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  setFinTab(e.key==='ArrowRight'||e.key==='End'?'expenses':'invoices',true);
});
$('finModal').addEventListener('click',e=>{if(e.target.id==='finModal')closeFinModal()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('finModal').classList.contains('hidden'))closeFinModal()});

const occupies=p=>p.status!=='Alta médica';
const STAT=['Estable','Crítico','Alta médica'], TYPES=['Internado','Urgencias','Observación'];
const DSTAT=['En consulta','En cirugía','En quirófano','Fuera de turno'];
const SPECS=['Traumatología','Neumología','Cirugía General','Cardiología','Ginecología','Endocrinología','Pediatría','Neurología','Medicina Interna','Oncología','Dermatología'];
const CATS=['Analgésico','Antibiótico','Antidiabético','Gastroprotector','Opioide','Antiinflamatorio','Antihipertensivo','Anticoagulante','Antihistamínico','Material de curación'];
const SVCS=['Urgencias','Cirugía','Pediatría','Maternidad','Medicina Int.','Cardiología','Traumatología','Sin asignar'];
const SVCMAP={'Traumatología':'Traumatología','Neumología':'Medicina Int.','Medicina Interna':'Medicina Int.','Cirugía General':'Cirugía','Cardiología':'Cardiología','Ginecología':'Maternidad','Endocrinología':'Medicina Int.','Pediatría':'Pediatría'};
const svcOf=p=>p.type==='Urgencias'?'Urgencias':(SVCMAP[p.docSpec]||'Sin asignar');
const docPat=d=>Math.max(0,(d.base||0)+patients.filter(p=>occupies(p)&&p.doc===d.name).length);
const docNames=cur=>{
  const names=doctors.filter(d=>d.status!=='Fuera de turno').map(d=>d.name);
  if(cur&&!names.includes(cur))names.push(cur);
  return [...names,SIN];
};

function toast(m,isErr=false){
  const text=String(m??'');
  if(window.Toastify){
    Toastify({
      text,
      duration:isErr?4200:3200,
      close:true,
      gravity:'bottom',
      position:'right',
      stopOnFocus:true,
      escapeMarkup:true,
      ariaLive:'polite',
      style:{
        background:isErr?'var(--danger)':'var(--success)',
        color:'#fff',
        fontWeight:'600',
        fontSize:'14px',
        borderRadius:'12px',
        boxShadow:'0 10px 30px rgba(0,0,0,.25)',
        padding:'12px 18px'
      }
    }).showToast();
    return;
  }
  const t=document.createElement('div');t.textContent=text;
  t.style.cssText=`position:fixed;bottom:24px;right:24px;z-index:80;padding:12px 18px;border-radius:12px;background:${isErr?'var(--danger)':'var(--success)'};color:#fff;font-weight:600;font-size:14px;box-shadow:0 10px 30px rgba(0,0,0,.25)`;
  document.body.appendChild(t);setTimeout(()=>t.remove(),2500);
}

function doctorAvatar(d, cls=''){
  return `<div class="avatar ${d.grad} ${cls}">${d.photo?`<img src="${esc(d.photo)}" alt="" />`:esc(d.ini)}</div>`;
}

function patientAvatar(p, cls=''){
  return `<div class="avatar ${p.grad||'grad-blue'} ${cls}">${p.photo?`<img src="${esc(p.photo)}" alt="" />`:esc(p.ini)}</div>`;
}

function renderDoctors(){
  $('doctorCards').innerHTML=doctors.length?doctors.map((d,i)=>`
  <div class="panel rounded-2xl p-5 doc-card" role="button" tabindex="0" aria-label="Ver perfil de ${esc(d.name)}" onclick="openDocProfile(${i})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openDocProfile(${i})}">
    <div class="flex items-start gap-3">
      ${doctorAvatar(d)}
      <div class="flex-1 min-w-0">
        <div class="font-bold truncate">${esc(d.name)}</div>
        <div class="soft text-xs">${esc(d.spec)}${d.ced?' · C.I. '+esc(d.ced):''}</div>
        <div class="mt-2">${d.statusColor==='danger'?'<span class="chip chip-danger"><span class="pulse-dot"></span>En cirugía</span>':d.statusColor==='warning'?'<span class="chip chip-warning">En quirófano</span>':d.statusColor==='success'?'<span class="chip chip-success">En consulta</span>':'<span class="chip chip-muted">Fuera de turno</span>'}</div>
      </div>
      <svg class="doc-card__go" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>
    </div>
    <div class="grid grid-cols-4 gap-2 mt-4 text-center">
      <div class="panel-2 rounded-lg p-2"><div class="font-bold">${docPat(d)}</div><div class="soft text-[10px]">Pacientes</div></div>
      <div class="panel-2 rounded-lg p-2"><div class="font-bold">${d.surgeries}</div><div class="soft text-[10px]">Cirugías</div></div>
      <div class="panel-2 rounded-lg p-2"><div class="font-bold">${d.shifts}</div><div class="soft text-[10px]">Turnos</div></div>
      <div class="panel-2 rounded-lg p-2"><div class="font-bold">${d.extra}h</div><div class="soft text-[10px]">H. extra</div></div>
    </div>
  </div>`).join(''):'<div class="soft text-sm panel rounded-2xl p-6 md:col-span-2 xl:col-span-3 text-center">No hay médicos registrados. Usa “+ Añadir médico”.</div>';
}

const INV_PAGE_SIZE=8;
let invPage=1;
function syncInvCats(){
  const sel=$('invCat');if(!sel)return;
  const cur=sel.value;
  const cats=[...new Set(pharmacy.map(m=>m.cat).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  sel.innerHTML='<option value="">Todas las categorías</option>'+cats.map(c=>`<option>${esc(c)}</option>`).join('');
  sel.value=cats.includes(cur)?cur:'';
}
function invFiltered(){
  const q=String($('invSearch')?.value||'').trim().toLowerCase();
  const st=$('invFilter')?.value||'';
  const cat=$('invCat')?.value||'';
  return pharmacy.map((m,i)=>[m,i]).filter(([m])=>{
    if(q&&!String(m.name).toLowerCase().includes(q)&&!String(m.cat).toLowerCase().includes(q))return false;
    if(st&&pharmState(m)!==st)return false;
    if(cat&&m.cat!==cat)return false;
    return true;
  });
}
function renderPharmacy(){
  syncInvCats();
  const rows=invFiltered();
  const pages=Math.max(1,Math.ceil(rows.length/INV_PAGE_SIZE));
  if(invPage>pages)invPage=pages;if(invPage<1)invPage=1;
  const start=(invPage-1)*INV_PAGE_SIZE, page=rows.slice(start,start+INV_PAGE_SIZE);
  const iconEdit='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  const iconTrash='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';
  $('pharmacyTable').innerHTML=page.map(([m,i])=>{
    const st=pharmState(m), pct=Math.min(100,Math.round(m.stock/(m.max||1)*100));
    const color={Caducado:'var(--danger)',Crítico:'var(--danger)',Bajo:'var(--warning)',OK:'var(--success)'}[st];
    const chip={Caducado:'chip-danger',Crítico:'chip-danger',Bajo:'chip-warning',OK:'chip-success'}[st];
    const canRestock=st!=='Caducado';
    return `<tr>
    <td class="font-semibold">${esc(m.name)}</td>
    <td class="soft">${esc(m.cat)}</td>
    <td class="whitespace-nowrap">${Number(m.stock).toLocaleString('en-US')} uds</td>
    <td><div class="flex items-center gap-2"><div class="vital-line flex-1"><span style="width:${pct}%;background:${color}"></span></div><span class="soft text-xs">${pct}%</span></div></td>
    <td><span class="chip ${chip}">${st}</span></td>
    <td class="soft text-xs whitespace-nowrap">${fmtExp(m.exp)}<div class="text-[11px]">${esc(expNote(m))}</div></td>
    <td class="text-right whitespace-nowrap">
      <button type="button" class="btn btn-sm" ${canRestock?`onclick="invRestock(${i})"`:'disabled title="Retira primero el medicamento caducado"'} aria-label="Reponer ${esc(m.name)}">Reponer</button>
      <button type="button" class="icon-btn" aria-label="Editar ${esc(m.name)}" title="Editar" onclick="invEdit(${i})">${iconEdit}</button>
      <button type="button" class="icon-btn" aria-label="Eliminar ${esc(m.name)}" title="Eliminar" onclick="invDeleteRow(${i})">${iconTrash}</button>
    </td></tr>`;
  }).join('')||`<tr><td colspan="7" class="soft text-center">${pharmacy.length?'No hay medicamentos que coincidan con el filtro.':'Aún no hay medicamentos registrados. Usa “+ Añadir al inventario”.'}</td></tr>`;
  const q=!!String($('invSearch')?.value||'').trim(), stf=!!($('invFilter')?.value||''), cat=!!($('invCat')?.value||'');
  const clear=$('invClear');if(clear)clear.style.display=(q||stf||cat)?'':'none';
  const cnt=$('invCount');
  if(cnt)cnt.textContent=rows.length===pharmacy.length?`${pharmacy.length} medicamentos`:`${rows.length} de ${pharmacy.length}`;
  const info=$('invPgInfo');
  if(info)info.innerHTML=rows.length?`Mostrando <b>${start+1}-${start+page.length}</b> de <b>${rows.length}</b> medicamentos${rows.length!==pharmacy.length?` · filtrado de ${pharmacy.length}`:''}`:(pharmacy.length?'Sin resultados con este filtro':'Inventario vacío');
  const btns=$('invPgBtns');
  if(btns)btns.innerHTML=pagerButtons(invPage,pages,'gotoInvPage');
}
function gotoInvPage(n){invPage=n;renderPharmacy();}
function clearInvFilters(){
  const s=$('invSearch');if(s)s.value='';
  const f=$('invFilter');if(f)f.value='';
  const c=$('invCat');if(c)c.value='';
  invPage=1;renderPharmacy();
}
function openInventory(status,searchEnc=''){
  invPage=1;
  const f=$('invFilter');if(f)f.value=['Crítico','Bajo','Caducado','OK'].includes(status)?status:'';
  const s=$('invSearch');if(s)s.value=searchEnc?decodeURIComponent(searchEnc):'';
  const c=$('invCat');if(c)c.value='';
  goView('inventory');
  renderPharmacy();
}
async function invRestock(i){
  const m=pharmacy[i];if(!m)return;
  try{await api(`/inventory/${encodeURIComponent(m.id)}/restock`,{method:'POST'});await syncAndRender();toast('Stock repuesto');}
  catch(err){toast(err.message,true);}
}
function invEdit(i){openMgr('inv');mgrEdit(i);}
async function invDeleteRow(i){
  const m=pharmacy[i];if(!m)return;
  if(!confirm(`¿Eliminar "${m.name}"? Esta acción no se puede deshacer.`))return;
  try{await api(`/inventory/${encodeURIComponent(m.id)}`,{method:'DELETE'});await syncAndRender();toast('Medicamento eliminado');}
  catch(err){toast(err.message,true);}
}
['invSearch','invFilter','invCat'].forEach(id=>{
  const el=document.getElementById(id);
  if(el)el.addEventListener(id==='invSearch'?'input':'change',()=>{invPage=1;renderPharmacy();});
});

function renderKpis(){
  const active=patients.filter(occupies);
  const byType=t=>active.filter(p=>p.type===t).length;
  $('kActive').textContent=active.length;
  $('kInt').textContent=byType('Internado');
  $('kUrg').textContent=byType('Urgencias');
  $('kObs').textContent=byType('Observación');
  $('kDisch').textContent=patients.filter(p=>p.status==='Alta médica').length;

  const crit=active.filter(p=>p.status==='Crítico').length;
  $('kCritTotal').textContent=crit;
  const cc=$('kCritChip');
  cc.textContent=crit?(crit===1?'1 crítico':crit+' críticos'):'Sin críticos';
  cc.className='chip '+(crit?'chip-danger':'chip-muted');
  $('kCritPct').textContent=active.length?Math.round(crit/active.length*100)+'% de los activos':'—';

  const un=active.filter(noDoc).length;
  $('kUnassigned').textContent=un;
  const uc=$('kUnassignedChip');
  uc.textContent=un?(un===1?'1 pendiente':un+' pendientes'):'Al día';
  uc.className='chip '+(un?'chip-warning':'chip-muted');

  const exp=pharmacy.filter(m=>pharmState(m)==='Caducado').length;
  const medCrit=pharmacy.filter(m=>pharmState(m)==='Crítico').length;
  $('kMedCrit').textContent=medCrit;
  $('kMedExp').textContent=exp;
  const total=crit+exp+medCrit;
  $('kAlertTotal').textContent=total;
  const card=$('kpiAlertCard');if(card)card.classList.toggle('is-active',total>0);

  const activeMeds=pharmacy.filter(m=>pharmState(m)!=='Caducado');
  const lowMeds=pharmacy.filter(m=>{const st=pharmState(m);return st==='Crítico'||st==='Bajo';});
  const lowCount=pharmacy.filter(m=>pharmState(m)==='Bajo').length;
  const unitsExp=pharmacy.filter(m=>pharmState(m)==='Caducado').reduce((sum,m)=>sum+(Number(m.stock)||0),0);
  const unitsAvail=activeMeds.reduce((sum,m)=>sum+(Number(m.stock)||0),0);
  const cats=new Set(pharmacy.map(m=>m.cat).filter(Boolean)).size;
  const totalUnits=unitsAvail+unitsExp;
  $('invKpiMeds').textContent=pharmacy.length;
  $('invKpiMedsChip').textContent=cats+(cats===1?' categoría':' categorías');
  $('invKpiMedsFoot').textContent=activeMeds.length+' vigentes';
  $('invKpiLow').textContent=lowMeds.length;
  $('invKpiLowChip').textContent=medCrit+(medCrit===1?' crítico':' críticos');
  $('invKpiLowChip').className='chip '+(medCrit?'chip-danger':'chip-muted');
  $('invKpiLowFoot').textContent=lowCount+(lowCount===1?' bajo':' bajos');
  $('invKpiExp').textContent=exp;
  $('invKpiExpChip').textContent=exp?'Retirar':'Ninguno';
  $('invKpiExpChip').className='chip '+(exp?'chip-danger':'chip-muted');
  $('invKpiExpFoot').textContent=unitsExp.toLocaleString('en-US')+' uds';
  $('invKpiUnits').textContent=unitsAvail.toLocaleString('en-US');
  $('invKpiUnitsChip').className='chip '+(totalUnits?'chip-success':'chip-muted');
  $('invKpiUnitsFoot').textContent=totalUnits?Math.round(unitsAvail/totalUnits*100)+'%':'—';
}

const ICON_ALERT='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>';
const ICON_EXP='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5"/><path d="M12 17h.01"/></svg>';
const ICON_PILL='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="8" rx="4"/><path d="M12 8v8"/></svg>';

function renderAlerts(){
  const row=(tone,icon,title,sub,view,onclick)=>`<button type="button" class="alert-row ${tone}" onclick="${onclick||`goView('${view}')`}"><span class="alert-ico ${tone}" aria-hidden="true">${icon}</span><span class="min-w-0 flex-1 text-left"><span class="block text-sm font-semibold truncate">${title}</span><span class="block soft text-xs truncate">${sub}</span></span></button>`;
  const A=[];
  patients.filter(p=>p.status==='Crítico').forEach(p=>A.push(row('danger',ICON_ALERT,'Paciente crítico · '+esc(p.name),`Habitación ${esc(p.room)} · ${esc(p.diag)}`,'patients')));
  pharmacy.forEach(m=>{const st=pharmState(m);
    if(st==='Caducado')A.push(row('danger',ICON_EXP,'Caducado: '+esc(m.name),'Retirar del inventario · '+m.stock+' uds','inventory',`openInventory('Caducado','${encodeURIComponent(m.name).replace(/'/g,'%27')}')`));
    else if(st==='Crítico')A.push(row('warning',ICON_PILL,'Stock crítico: '+esc(m.name),'Farmacia central · '+m.stock+' uds restantes','inventory',`openInventory('Crítico','${encodeURIComponent(m.name).replace(/'/g,'%27')}')`));});
  const cnt=$('alertCount');
  cnt.textContent=A.length;
  cnt.className='chip '+(A.length?'chip-danger':'chip-muted');
  const more=A.length>7?`<button type="button" class="kpi-link w-full justify-center" onclick="goView('inventory')">+${A.length-7} alertas más · ver inventario</button>`:'';
  $('alertList').innerHTML=A.length?(A.slice(0,7).join('')+more):'<div class="soft text-sm text-center p-4">Sin alertas activas.</div>';
}

function occData(){
  return {occ:SVCS.map(s=>patients.filter(p=>occupies(p)&&svcOf(p)===s).length)};
}

function updateOccSummary(){
  const occ=occData().occ, total=occ.reduce((a,b)=>a+b,0);
  const parts=SVCS.map((s,i)=>[s,occ[i]]).filter(([,n])=>n>0).map(([s,n])=>n+' en '+s);
  const sum=$('occSummary');if(sum)sum.textContent='Pacientes activos por servicio: '+(parts.length?parts.join(', '):'ninguno')+'.';
  const empty=$('occEmpty'), cv=$('occupancyChart');
  if(empty)empty.classList.toggle('hidden',total>0);
  if(cv)cv.classList.toggle('hidden',total===0);
}

function goView(name){
  const b=document.querySelector('.nav-item[data-view="'+name+'"]');
  if(b)b.click();
}

let ovBusy=false;
function markUpdated(ok){
  const el=$('ovUpdated');
  if(el)el.textContent=ok===false?'· no se pudo actualizar':'· actualizado '+new Date().toLocaleTimeString('es',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
}
async function refreshOverview(){
  if(ovBusy||!getToken())return;
  ovBusy=true;
  try{await loadAllData();if(currentUser&&currentUser.role==='ADMIN'){try{await loadAccounts();}catch(_){}}await renderFinance();renderAll();markUpdated(true);}
  catch(_){markUpdated(false);toast('No se pudo actualizar el resumen.',true);}
  finally{ovBusy=false;}
}

function renderAll(){
  renderPatients();renderDoctors();renderPharmacy();renderKpis();renderAlerts();renderBell();renderAuditTable();
  renderVerifyBanner();
  updateOccSummary();
  if(occChart){occChart.data.datasets[0].data=occData().occ;occChart.update()}
}

async function syncAndRender(){
  await loadAllData();
  if(currentUser&&currentUser.role==='ADMIN'){try{await loadAccounts();}catch(_){}}
  renderAll();
  renderFinance();
  markUpdated(true);
}

const CED_MIN=6, CED_MAX=12;
const F=(k,l,t,req,x,span,dl)=>({k,l,t,req,ph:typeof x==='string'?x:'',opts:Array.isArray(x)?x:null,span,dl});
const CFG={
  admit:{icon:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 21h18M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/><path d="M12 8v4M10 10h4"/></svg>',grad:'grad-green',title:'Nuevo ingreso',sub:'Admisión de pacientes del día',add:'Datos del ingreso',btn:'Registrar ingreso',ok:'Ingreso registrado',list:'Ingresos de hoy',
    src:()=>patients,filter:p=>p.added,
    fields:()=>[F('name','Nombre completo (solo letras)','text',1,'Ej. Juan Pérez'),F('ced','Cédula (solo números)','text',1,'Ej. 1712345678'),F('email','Correo electrónico','email',0,'paciente@ejemplo.com'),F('age','Edad','number',1),F('type','Tipo de ingreso','select',0,TYPES),F('room','Habitación / cama','text',1,'Ej. 210-A'),F('doc','Médico asignado','select',0,docNames()),F('status','Estado clínico','select',0,STAT),F('diag','Motivo de ingreso / diagnóstico','text',1,'',1)]},
  patient:{icon:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a8 8 0 0 1 16 0v1"/></svg>',grad:'grad-blue',title:'Registrar paciente',sub:'Datos clínicos del ingreso',add:'Datos del paciente',btn:'Registrar paciente',ok:'Paciente registrado',list:'Todos los pacientes',
    src:()=>patients,
    groups:[{t:'Identificación',k:['name','ced','email','age']},{t:'Ingreso',k:['type','room','status','doc','diag']},{t:'Tratamiento',k:['med','symptoms']}],
    fields:()=>[F('name','Nombre completo','text',1,'Ej. Juan Pérez'),F('ced','Cédula','text',1,'Ej. 1712345678'),F('email','Correo electrónico','email',0,'paciente@ejemplo.com'),F('age','Edad','number',1),F('type','Tipo de ingreso','select',0,TYPES),F('room','Habitación','text',1,'210-A'),F('doc','Médico asignado','select',0,docNames()),F('diag','Diagnóstico','text',1,'',1),F('status','Estado','select',0,STAT),F('med','Medicamento','text',0,'Ej. Paracetamol 500 mg'),F('symptoms','Síntomas / observaciones','textarea',0,'',1)]},
  doctor:{icon:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 3v6a6 6 0 0 0 12 0V3"/><path d="M12 15v2a4 4 0 0 0 4 4h1"/><circle cx="19" cy="19" r="2"/></svg>',grad:'grad-violet',title:'Personal médico',sub:'Alta, edición, estado y baja de médicos',add:'Datos del médico',btn:'Añadir médico',ok:'Médico añadido',list:'Médicos registrados',
    src:()=>doctors,
    fields:()=>[F('name','Nombre (con título, solo letras)','text',1,'Ej. Dra. Ana Pérez'),F('ced','Cédula (solo números)','text',1,'Ej. 1712345678'),F('spec','Especialidad','text',1,'Ej. Neurología',0,SPECS),F('status','Estado actual','select',0,DSTAT),F('shifts','Turnos al mes','number',0),F('surgeries','Cirugías','number',0),F('extra','Horas extra','number',0)]},
  inv:{icon:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><line x1="9" y1="15" x2="15" y2="9"/></svg>',grad:'grad-teal',title:'Inventario de farmacia',sub:'Añade medicamentos, ajusta stock y elimina existencias',add:'Datos del medicamento',btn:'Añadir al inventario',ok:'Medicamento añadido',list:'Medicamentos en inventario',
    src:()=>pharmacy,
    fields:()=>[F('name','Medicamento','text',1,'Ej. Metformina 850mg'),F('cat','Categoría','text',1,'Ej. Antidiabético',0,CATS),F('stock','Stock actual (uds)','number',1),F('max','Stock máximo (uds)','number',1),F('exp','Vencimiento','month',1)]}
};

let M=null, mgrLastFocus=null, mgrBusy=false, mgrPhotoDraft;
function openMgr(kind){
  mgrLastFocus=document.activeElement;
  M={kind,edit:-1};
  mgrPhotoDraft=undefined;
  renderMgr();
  showModal($('mgrModal'));
  const first=$('mgrBox').querySelector('input:not([type="hidden"]):not([type="file"]),select,textarea');
  if(first)first.focus();
}
function closeMgr(){
  if($('mgrModal').classList.contains('hidden'))return;
  hideModal($('mgrModal'));
  M=null;
  if(mgrLastFocus&&document.contains(mgrLastFocus))mgrLastFocus.focus();
  mgrLastFocus=null;
}
function fieldHtml(f,it){
  let v=it?it[f.k]:'';if(v==null)v='';
  const isAlta=!!(it&&it.status==='Alta médica');
  const opts=f.k==='doc'?docNames(v):f.opts;
  if(f.k==='room'&&isAlta)v=it.prevRoom||'';
  const id=`f_${f.k}`, nm=`id="${id}" name="${f.k}"`;
  const ex=f.k==='ced'?`inputmode="numeric" maxlength="${CED_MAX}"`:(f.k==='name'&&M.kind!=='inv'?'maxlength="60"':'');
  const req=f.req?'required aria-required="true"':'';
  let i;
  if(f.t==='select')i=`<select ${nm} class="w-full">${opts.map(o=>`<option ${o===v?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
  else if(f.t==='textarea')i=`<textarea ${nm} rows="2" class="w-full" placeholder="${esc(f.ph)}">${esc(v)}</textarea>`;
  else i=`<input ${nm} type="${f.t}" value="${esc(v)}" class="w-full" ${ex} ${req} ${f.t==='number'?(f.k==='age'?'min="0" max="120"':'min="0"'):''} placeholder="${esc(f.ph)}" ${f.dl?`list="dl_${f.k}"`:''}>${f.dl?`<datalist id="dl_${f.k}">${f.dl.map(o=>`<option value="${esc(o)}">`).join('')}</datalist>`:''}`;
  if(f.k==='age')i=`<div class="mgr-wrap">${i}<span class="mgr-wrap__u" aria-hidden="true">años</span></div>`;
  const hint=f.k==='ced'?'6–12 dígitos, única entre pacientes y médicos.':(f.k==='room'&&isAlta?'Habitación previa al alta; se usará si el paciente vuelve a estar activo.':'');
  return `<div class="mgr-field${f.span?' span2':''}">
    <label for="${id}">${f.l}${f.req?'<span class="mgr-req" aria-hidden="true">*</span>':'<span class="mgr-opt">Opcional</span>'}</label>
    ${i}${hint?`<p class="mgr-hint">${hint}</p>`:''}
    <p class="mgr-err" id="err_${f.k}" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg><span></span></p>
  </div>`;
}
function sectionHtml(title,fs,it){
  return `<div class="mgr-sec"><h3 class="mgr-sec__t">${title}</h3><div class="mgr-grid">${fs.map(f=>fieldHtml(f,it)).join('')}</div></div>`;
}
function mgrSyncIco(){
  const ico=$('mgrIco');if(!ico||!M)return;
  const el=$('f_name'), val=el?String(el.value||'').trim():'';
  if((M.kind==='patient'||M.kind==='admit')&&val){
    const ini=val.split(/\s+/).map(w=>[...w][0]||'').join('').slice(0,2).toUpperCase();
    ico.innerHTML=`<span class="mgr-ico__ini">${esc(ini)}</span>`;
  }else ico.innerHTML=CFG[M.kind].icon;
}
function mgrFocusFirst(){const box=$('mgrBox');const el=box&&box.querySelector('#mgrForm input:not([type="hidden"]):not([type="file"]),#mgrForm select,#mgrForm textarea');if(el&&typeof el.focus==='function')el.focus();}
function mgrPhotoValue(it){return mgrPhotoDraft===undefined?(it&&it.photo?it.photo:null):mgrPhotoDraft;}
function mgrPaintPhoto(it){
  const el=$('mgrPhotoPrev');if(!el)return;
  const photo=mgrPhotoValue(it);
  el.className='avatar '+(it?(it.grad||'grad-blue'):'grad-blue');
  el.innerHTML=photo?`<img src="${esc(photo)}" alt="" />`:esc(it?it.ini:'?');
  const clear=$('mgrPhotoClear');if(clear)clear.hidden=!photo;
  const btn=$('mgrPhotoBtn');if(btn)btn.textContent=photo?'Cambiar foto':'Subir foto';
}
function mgrPhotoBlock(it){
  return `<div class="mgr-field span2">
    <label>Foto<span class="mgr-opt">Opcional</span></label>
    <div class="flex items-center gap-3">
      <div id="mgrPhotoPrev" class="avatar"></div>
      <div class="flex flex-col items-start gap-1">
        <input id="mgrPhotoInput" type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" onchange="mgrPickPhoto(this)">
        <button type="button" id="mgrPhotoBtn" class="btn btn-sm" onclick="document.getElementById('mgrPhotoInput').click()">Subir foto</button>
        <button type="button" id="mgrPhotoClear" class="btn btn-sm" onclick="mgrClearPhoto()" hidden>Quitar foto</button>
        <p class="mgr-hint">JPG, PNG o WebP · máximo 5 MB. Se recorta al centro.</p>
      </div>
    </div>
  </div>`;
}
function mgrCurrentRecord(){return M&&M.edit>=0?CFG[M.kind].src()[M.edit]:null;}
function mgrPickPhoto(input){
  const file=input.files&&input.files[0];if(!file)return;
  const bad=validateAvatarFile(file);
  if(bad){toast(bad,true);input.value='';return;}
  cropAvatar(file).then(data=>{
    mgrPhotoDraft=data;
    mgrPaintPhoto(mgrCurrentRecord());
    toast('Foto lista para guardar');
  }).catch(()=>toast('No se pudo procesar la imagen. Prueba con otro archivo.',true))
    .finally(()=>{input.value='';});
}
function mgrClearPhoto(){
  mgrPhotoDraft=null;
  mgrPaintPhoto(mgrCurrentRecord());
}
async function mgrSavePhoto(kind,id,it){
  if(mgrPhotoDraft===undefined)return;
  const base=kind==='doctor'?'doctors':'patients';
  try{
    if(mgrPhotoDraft===null){
      if(it&&it.photo)await api(`/${base}/${encodeURIComponent(id)}/photo`,{method:'DELETE'});
    }else{
      const blob=dataUrlToBlob(mgrPhotoDraft);
      if(!blob)throw new Error('No se pudo preparar la foto.');
      const fd=new FormData();fd.append('photo',blob,'photo.jpg');
      await apiForm(`/${base}/${encodeURIComponent(id)}/photo`,fd,'PUT');
    }
  }catch(err){
    toast('El registro se guardó, pero la foto falló: '+(err.message||'error desconocido'),true);
  }
}
function renderMgr(){
  const c=CFG[M.kind], it=M.edit>=0?c.src()[M.edit]:null;
  const fs=c.fields();
  const photoBlock=(M.kind==='doctor'||M.kind==='patient'||M.kind==='admit')?mgrPhotoBlock(it):'';
  const body=Array.isArray(c.groups)
    ? c.groups.map(g=>sectionHtml(g.t,g.k.map(k=>fs.find(x=>x.k===k)).filter(Boolean),it)).join('')
    : `<div class="mgr-grid">${fs.map(f=>fieldHtml(f,it)).join('')}</div>`;
  $('mgrBox').innerHTML=`
  <div class="mgr-head">
    <div class="mgr-head__id">
      <div class="mgr-ico" id="mgrIco">${c.icon}</div>
      <div class="min-w-0"><div class="mgr-head__t" id="mgrTitle">${c.title}</div><div class="mgr-head__s">${c.sub}</div></div>
    </div>
    <button type="button" onclick="closeMgr()" class="btn icon-btn" aria-label="Cerrar" title="Cerrar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
  </div>
  <form id="mgrForm" class="mgr-form" autocomplete="off" novalidate>
    <div class="mgr-body">
      <div class="font-semibold text-sm mb-4">${it?'Editando registro':c.add}</div>
      ${photoBlock}
      ${body}
    </div>
    <div id="mgrErr" class="mgr-sum" role="alert" aria-live="polite"></div>
    <div class="mgr-actions">${it?'<button type="button" class="btn" onclick="mgrCancel()">Cancelar</button>':''}<button type="submit" id="mgrSubmitBtn" class="btn btn-primary">${it?'Guardar cambios':c.btn}</button></div>
  </form>`;
  $('mgrForm').addEventListener('submit',mgrSubmit);
  if(photoBlock)mgrPaintPhoto(it);
  mgrSyncIco();
  if(!$('mgrModal').classList.contains('hidden'))mgrFocusFirst();
}
function clearFieldErrors(form){
  form.querySelectorAll('[aria-invalid="true"]').forEach(el=>el.removeAttribute('aria-invalid'));
  form.querySelectorAll('.mgr-err').forEach(el=>{el.hidden=true;const s=el.querySelector('span');if(s)s.textContent='';});
}
function markFieldError(form,field,msg){
  const el=form.querySelector(`[name="${field}"]`);
  const err=$('mgrErr');if(err)err.textContent=msg;
  const fe=$('err_'+field);
  if(fe){const s=fe.querySelector('span');if(s)s.textContent=msg;fe.hidden=false;}
  if(el){el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',fe?('err_'+field):'mgrErr');el.focus();}
}
function validatePatient(d,it){
  const name=String(d.name||'').trim(), ced=String(d.ced||'').trim(), age=String(d.age??'').trim();
  if(!name)return{field:'name',msg:'Ingresa el nombre del paciente.'};
  if(!/^\p{L}+(?: \p{L}+)*$/u.test(name))return{field:'name',msg:'El nombre solo puede contener letras y espacios.'};
  if(!/^\d{6,12}$/.test(ced))return{field:'ced',msg:'La cédula debe tener entre 6 y 12 dígitos.'};
  const email=String(d.email||'').trim();
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return{field:'email',msg:'Ingresa un correo electrónico válido.'};
  if(age===''||Number(age)<0||Number(age)>120)return{field:'age',msg:'La edad debe estar entre 0 y 120 años.'};
  const alta=(d.status||(it?it.status:''))==='Alta médica';
  if(!alta&&!String(d.room||'').trim())return{field:'room',msg:'Ingresa la habitación o cama.'};
  if(!String(d.diag||'').trim())return{field:'diag',msg:'Ingresa el motivo de ingreso o diagnóstico.'};
}
async function mgrSubmit(e){
  e.preventDefault();
  if(mgrBusy)return;
  const form=e.target;
  const err=$('mgrErr');if(err)err.textContent='';
  clearFieldErrors(form);
  const d=Object.fromEntries(new FormData(form));
  const k=M.kind, was=M.edit>=0, it=was?CFG[k].src()[M.edit]:null;
  if(k==='patient'||k==='admit'){
    const v=validatePatient(d,it);
    if(v){markFieldError(form,v.field,v.msg);return}
    if(k==='admit')d.added=true;
  }
  const btn=$('mgrSubmitBtn');
  mgrBusy=true;
  if(btn){btn.disabled=true;btn.classList.add('is-loading');btn.setAttribute('aria-busy','true')}
  try{
    if(k==='admit'||k==='patient'){
      if(was){
        const id=patients[M.edit].id;
        await api(`/patients/${encodeURIComponent(id)}`,{method:'PUT',body:JSON.stringify(d)});
        await mgrSavePhoto('patient',id,patients[M.edit]);
      }else{
        const created=await api('/patients',{method:'POST',body:JSON.stringify(d)});
        await mgrSavePhoto('patient',created.id,null);
      }
    }else if(k==='doctor'){
      if(was){
        const id=doctors[M.edit].id;
        await api(`/doctors/${encodeURIComponent(id)}`,{method:'PUT',body:JSON.stringify(d)});
        await mgrSavePhoto('doctor',id,doctors[M.edit]);
      }else{
        const created=await api('/doctors',{method:'POST',body:JSON.stringify(d)});
        await mgrSavePhoto('doctor',created.id,null);
      }
    }else if(k==='inv'){
      if(was){
        const id=pharmacy[M.edit].id;
        await api(`/inventory/${encodeURIComponent(id)}`,{method:'PUT',body:JSON.stringify(d)});
      }else{
        await api('/inventory',{method:'POST',body:JSON.stringify(d)});
      }
    }
    await syncAndRender();
    closeMgr();
    toast(was?'Cambios guardados':CFG[k].ok);
  }catch(exc){
    closeMgr();
    toast(exc.message||'No se pudo guardar el registro.',true);
  }finally{
    mgrBusy=false;
    if(btn&&document.contains(btn)){btn.disabled=false;btn.classList.remove('is-loading');btn.removeAttribute('aria-busy')}
  }
}

function mgrEdit(i){M.edit=i;mgrPhotoDraft=undefined;renderMgr();const box=$('mgrBox');if(box&&typeof box.scrollTo==='function')box.scrollTo({top:0,behavior:'smooth'})}
function mgrCancel(){closeMgr()}

async function mgrDel(i,kindArg){
  const kind=kindArg||(M&&M.kind);
  if(!kind)return false;
  const x=CFG[kind].src()[i], isD=kind==='doctor';
  const aff=isD?patients.filter(p=>p.doc===x.name&&occupies(p)):[];
  if(!confirm(`¿Eliminar "${x.name}"? `+(aff.length?`${aff.length} paciente(s) a su cargo quedarán sin asignación. `:'')+'Esta acción no se puede deshacer.'))return false;
  try{
    if(kind==='doctor')await api(`/doctors/${encodeURIComponent(x.id)}`,{method:'DELETE'});
    else if(kind==='inv')await api(`/inventory/${encodeURIComponent(x.id)}`,{method:'DELETE'});
    else await api(`/patients/${encodeURIComponent(x.id)}`,{method:'DELETE'});
    const wasEditing=!!(M&&M.kind===kind&&M.edit>=0);
    if(M&&M.kind===kind)M.edit=-1;
    await syncAndRender();
    if(wasEditing&&$('mgrModal')&&!$('mgrModal').classList.contains('hidden'))renderMgr();
    toast(aff.length?`Médico eliminado · ${aff.length} paciente(s) sin asignación`:'Registro eliminado');
    return true;
  }catch(err){toast(err.message,true);return false;}
}

function syncAdminTheme(){
  document.querySelectorAll('input[name="adminTheme"]').forEach(r=>{r.checked=r.value===currentTheme();});
}
function renderAdminPanel(){
  if(!$('adminForm'))return;
  adminAvatarDraft=undefined;
  const profile=activeAdminProfile();
  $('adminName').value=profile.name||sidebarIdentityName();
  $('adminName').removeAttribute('aria-invalid');
  $('adminEmail').value=(currentUser&&currentUser.email)||'';
  $('adminEmail').removeAttribute('aria-invalid');
  const emailState=$('adminEmailState');
  if(emailState){
    const hasEmail=Boolean(currentUser&&currentUser.email);
    emailState.classList.toggle('hidden',!hasEmail);
    if(hasEmail){
      const verified=currentUser.emailVerified!==false;
      emailState.className='chip '+(verified?'chip-success':'chip-warning');
      emailState.textContent=verified?'Verificado':'Pendiente';
    }
  }
  $('adminUsername').textContent=(currentUser&&currentUser.username)||'—';
  $('adminRole').textContent=currentUser?(currentUser.role==='ADMIN'?'Administradora':'Usuario'):'—';
  $('adminSaveNote').textContent='';
  $('adminAvatarMsg').hidden=true;
  paintAvatar($('adminAvatar'),sidebarIdentityAvatar(),sidebarIdentityName());
  syncAdminTheme();
}
async function saveAdminProfile(){
  const input=$('adminName'),note=$('adminSaveNote');
  const value=String(input.value||'').trim();
  if(!value||value.length>80){
    input.setAttribute('aria-invalid','true');
    note.textContent='Escribe un nombre visible de hasta 80 caracteres.';
    input.focus();
    return;
  }
  const emailInput=$('adminEmail');
  const emailValue=String(emailInput.value||'').trim();
  if(emailValue&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)||emailValue.length>160)){
    emailInput.setAttribute('aria-invalid','true');
    note.textContent='Indica un correo válido de hasta 160 caracteres.';
    emailInput.focus();
    return;
  }
  emailInput.removeAttribute('aria-invalid');
  try{
    if(typeof adminAvatarDraft==='string'){
      const blob=dataUrlToBlob(adminAvatarDraft);
      if(!blob)throw new Error('No se pudo preparar la foto.');
      const fd=new FormData();
      fd.append('avatar',blob,'avatar.jpg');
      const res=await apiForm('/users/me/avatar',fd,'PUT');
      currentUser={...(currentUser||{}),avatar:res.avatar};
    }else if(adminAvatarDraft===null){
      await api('/users/me/avatar',{method:'DELETE'});
      currentUser={...(currentUser||{}),avatar:null};
    }
    let verificationSent=false;
    const prevEmail=((currentUser&&currentUser.email)||'').toLowerCase();
    if(currentUser&&currentUser.id&&prevEmail!==emailValue.toLowerCase()){
      const upd=await api(`/users/${currentUser.id}`,{method:'PUT',body:{fullName:value,email:emailValue}});
      verificationSent=Boolean(upd&&upd.verificationSent);
      const me=await api('/auth/me');
      if(me&&me.user)setUser(me.user);
    }
    const payload={name:value,username:currentUser?currentUser.username:null};
    localStorage.setItem(ADMIN_KEY,JSON.stringify(payload));
    adminProfile=payload;
    adminAvatarDraft=undefined;
    paintSidebarIdentity();
    renderAdminPanel();
    paintAvatar($('adminAvatar'),sidebarIdentityAvatar(),sidebarIdentityName());
    input.removeAttribute('aria-invalid');
    note.textContent=verificationSent?'Correo actualizado. Revisa tu bandeja para verificarlo.':'Cambios guardados.';
    if(typeof renderVerifyBanner==='function')renderVerifyBanner();
    toast(verificationSent?'Correo actualizado. Verificación enviada.':'Perfil actualizado');
  }catch(err){
    note.textContent=err.message||'No se pudo guardar el perfil.';
    toast(note.textContent,true);
  }
}
function loadImageFile(file){
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file);
    const img=new Image();
    img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};
    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('image'));};
    img.src=url;
  });
}
async function cropAvatar(file){
  const src=typeof createImageBitmap==='function'
    ? await createImageBitmap(file,{imageOrientation:'from-image'})
    : await loadImageFile(file);
  const w=src.width||src.naturalWidth,h=src.height||src.naturalHeight;
  if(!w||!h)throw new Error('image');
  const s=Math.min(w,h),sx=Math.round((w-s)/2),sy=Math.round((h-s)/2);
  const canvas=document.createElement('canvas');
  canvas.width=512;canvas.height=512;
  const ctx=canvas.getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(src,sx,sy,s,s,0,0,512,512);
  if(src.close)src.close();
  return canvas.toDataURL('image/jpeg',.85);
}
async function handleAvatarFile(file){
  const msg=$('adminAvatarMsg');
  const err=validateAvatarFile(file);
  if(err){msg.hidden=false;msg.textContent=err;return;}
  msg.hidden=true;
  try{
    const avatar=await cropAvatar(file);
    adminAvatarDraft=avatar;
    paintAvatar($('adminAvatar'),avatar,sidebarIdentityName());
    $('adminSaveNote').textContent='Guarda los cambios para aplicar la nueva foto.';
  }catch(_){
    msg.hidden=false;
    msg.textContent='No se pudo procesar la imagen. Prueba con otro archivo.';
  }
}
$('adminForm').addEventListener('submit',e=>{e.preventDefault();saveAdminProfile();});
$('adminDiscard').addEventListener('click',()=>{
  renderAdminPanel();
  $('adminSaveNote').textContent='Cambios descartados.';
});
$('adminAvatarClear').addEventListener('click',()=>{
  adminAvatarDraft=null;
  paintAvatar($('adminAvatar'),null,sidebarIdentityName());
  $('adminAvatarMsg').hidden=true;
  $('adminSaveNote').textContent='La foto se quitará al guardar los cambios.';
});
$('adminAvatarInput').addEventListener('change',e=>{
  const file=e.target.files&&e.target.files[0];
  if(file)handleAvatarFile(file);
  e.target.value='';
});
const adminDrop=$('adminDrop');
['dragenter','dragover'].forEach(ev=>adminDrop.addEventListener(ev,e=>{e.preventDefault();adminDrop.classList.add('is-drag');}));
['dragleave','dragend'].forEach(ev=>adminDrop.addEventListener(ev,()=>adminDrop.classList.remove('is-drag')));
adminDrop.addEventListener('drop',e=>{
  e.preventDefault();
  adminDrop.classList.remove('is-drag');
  const file=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];
  if(file)handleAvatarFile(file);
});
async function uploadHospitalLogo(file){
  const msg=$('adminLogoMsg');
  const bad=validateAvatarFile(file);
  if(bad){if(msg){msg.hidden=false;msg.textContent=bad;}return;}
  if(msg){msg.hidden=true;msg.textContent='';}
  const fd=new FormData();
  fd.append('logo',file,file.name||'logo');
  try{
    const res=await apiForm('/settings/logo',fd,'PUT');
    applyBrandLogo(res.logoUrl);
    toast('Logo del hospital actualizado');
  }catch(err){
    if(msg){msg.hidden=false;msg.textContent=err.message||'No se pudo subir el logo.';}
    toast(err.message||'No se pudo subir el logo.',true);
  }
}
$('adminLogoInput').addEventListener('change',e=>{
  const file=e.target.files&&e.target.files[0];
  if(file)uploadHospitalLogo(file);
  e.target.value='';
});
$('adminLogoClear').addEventListener('click',async()=>{
  if(!confirm('¿Restablecer el logo del hospital al logo por defecto?'))return;
  const msg=$('adminLogoMsg');
  try{
    await api('/settings/logo',{method:'DELETE'});
    applyBrandLogo(null);
    if(msg){msg.hidden=true;msg.textContent='';}
    toast('Logo restablecido');
  }catch(err){
    if(msg){msg.hidden=false;msg.textContent=err.message||'No se pudo restablecer el logo.';}
    toast(err.message||'No se pudo restablecer el logo.',true);
  }
});
const adminLogoDrop=$('adminLogoDrop');
['dragenter','dragover'].forEach(ev=>adminLogoDrop.addEventListener(ev,e=>{e.preventDefault();adminLogoDrop.classList.add('is-drag');}));
['dragleave','dragend'].forEach(ev=>adminLogoDrop.addEventListener(ev,()=>adminLogoDrop.classList.remove('is-drag')));
adminLogoDrop.addEventListener('drop',e=>{
  e.preventDefault();adminLogoDrop.classList.remove('is-drag');
  const file=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];
  if(file)uploadHospitalLogo(file);
});
document.querySelectorAll('input[name="adminTheme"]').forEach(r=>r.addEventListener('change',()=>{if(r.checked)applyTheme(r.value);}));

let userLastFocus=null, accountsCache=[], editingUserId=null;
function renderUsersPage(){
  loadAccounts();
}
function openUserModal(id){
  const modal=$('userModal');if(!modal)return;
  userLastFocus=document.activeElement;
  resetAccountForm();
  if(id!=null){
    const u=accountsCache.find(x=>String(x.id)===String(id));
    if(u){
      editingUserId=u.id;
      const title=$('userTitle');if(title)title.textContent='Editar cuenta';
      const sub=$('userSubtitle');if(sub)sub.textContent='Actualiza el nombre o el correo de la cuenta';
      $('accountFullName').value=u.fullName||u.username||'';
      $('accountEmail').value=u.email||'';
      $('accountUsername').value=u.username||'';
      $('accountUsername').disabled=true;
      const pw=$('accountPasswordField'),pw2=$('accountPassword2Field');
      if(pw)pw.classList.add('hidden');if(pw2)pw2.classList.add('hidden');
      const note=$('accountNote');
      if(note)note.textContent='Si cambias el correo, la cuenta deberá verificarse nuevamente.';
      const btn=$('accountSubmit');if(btn)btn.textContent='Guardar cambios';
      accountAvatarDraft=u.avatar||undefined;
      paintAccountPreview();
    }
  }
  showModal(modal);
  const first=$('accountFullName');
  if(first&&typeof first.focus==='function')first.focus();
}
function closeUserModal(){
  const modal=$('userModal');if(!modal||modal.classList.contains('hidden'))return;
  hideModal(modal);
  const restore=userLastFocus;userLastFocus=null;
  if(restore&&typeof restore.focus==='function'&&document.contains(restore))restore.focus();
}

function accountDate(s){
  if(!s)return '—';
  const d=new Date(s);
  return isNaN(d)?'—':d.toLocaleDateString('es',{day:'2-digit',month:'short',year:'numeric'});
}
function paintAccountPreview(){
  const el=$('accountAvatar');if(!el)return;
  const name=$('accountFullName')?$('accountFullName').value:'';
  paintAvatar(el,typeof accountAvatarDraft==='string'?accountAvatarDraft:null,name||'?');
}
function renderAccountList(items){
  const box=$('accountList'),count=$('accountCount');
  if(!box)return;
  const list=Array.isArray(items)?items:[];
  if(count)count.textContent=list.length===1?'1 cuenta':`${list.length} cuentas`;
  if(!list.length){box.innerHTML='<div class="soft text-sm text-center p-6">Todavía no hay cuentas registradas.</div>';return;}
  box.innerHTML=list.map(u=>{
    const avatar=u.avatar
      ?`<img src="${esc(u.avatar)}" alt="" />`
      :esc(initialsOf(u.fullName||u.username));
    const verify=u.email
      ? `<span class="chip ${u.emailVerified?'chip-success':'chip-warning'}">${u.emailVerified?'Verificado':'Pendiente'}</span>`
      : '';
    const resend=u.email&&!u.emailVerified
      ? `<button type="button" class="icon-btn" aria-label="Reenviar verificación a ${esc(u.email)}" title="Reenviar verificación" onclick="resendVerification(${u.id}, this)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4h16v16H4z"/><path d="m4 6 8 6 8-6"/></svg></button>`
      : '';
    return `<div class="flex items-center gap-3 rounded-xl panel-2 p-2.5" role="listitem">
      <div class="avatar grad-blue text-xs">${avatar}</div>
      <div class="flex-1 min-w-0">
        <div class="font-semibold text-sm truncate">${esc(u.fullName||u.username)}</div>
        <div class="soft text-xs truncate">@${esc(u.username)}${u.email?' · '+esc(u.email):''} · ${esc(accountDate(u.createdAt))}</div>
      </div>
      ${verify}
      ${resend}
      <button type="button" class="btn btn-sm btn-ghost" onclick="openUserModal(${u.id})">Editar</button>
      <span class="chip chip-muted">Administrador</span>
    </div>`;
  }).join('');
}
async function resendVerification(id, btn){
  if(btn)btn.disabled=true;
  try{
    await api('/users/'+encodeURIComponent(id)+'/verify-email/resend',{method:'POST'});
    toast('Verificación reenviada');
  }catch(err){
    toast(err.message||'No se pudo reenviar la verificación.',true);
  }finally{
    if(btn)btn.disabled=false;
  }
}
async function loadAccounts(){
  if(!$('accountList'))return;
  try{
    const res=await api('/users');
    const items=res.items||[];
    accountsCache=items;
    renderAccountList(items);
    updateUsersVerifyBanner(items);
  }catch(_){
    $('accountList').innerHTML='<div class="soft text-sm">No se pudieron cargar las cuentas.</div>';
    if($('accountCount'))$('accountCount').textContent='';
    updateUsersVerifyBanner([]);
  }
}
function updateUsersVerifyBanner(items){
  const banner=$('usersVerifyBanner'),text=$('usersVerifyBannerText');
  if(!banner)return;
  const pending=(Array.isArray(items)?items:[]).filter(u=>u.email&&!u.emailVerified).length;
  if(text)text.textContent=pending===1?'1 cuenta tiene el correo sin verificar.':`${pending} cuentas tienen el correo sin verificar.`;
  banner.classList.toggle('hidden',pending===0);
}
function accountFieldError(input,msg){
  input.setAttribute('aria-invalid','true');
  const err=$('accountErr');
  if(err){err.hidden=false;err.textContent=msg;}
  input.focus();
}
function resetAccountForm(){
  ['accountFullName','accountEmail','accountUsername','accountPassword','accountPassword2'].forEach(id=>{
    const el=$(id);if(!el)return;el.value='';el.removeAttribute('aria-invalid');
  });
  accountAvatarDraft=undefined;
  editingUserId=null;
  const title=$('userTitle');if(title)title.textContent='Nueva cuenta';
  const sub=$('userSubtitle');if(sub)sub.textContent='Acceso administrativo completo';
  const un=$('accountUsername');if(un)un.disabled=false;
  const pw=$('accountPasswordField'),pw2=$('accountPassword2Field');
  if(pw)pw.classList.remove('hidden');if(pw2)pw2.classList.remove('hidden');
  const submit=$('accountSubmit');if(submit)submit.textContent='Crear cuenta';
  const err=$('accountErr'),note=$('accountNote'),msg=$('accountAvatarMsg');
  if(err){err.hidden=true;err.textContent='';}
  if(note)note.textContent='';
  if(msg){msg.hidden=true;msg.textContent='';}
  paintAccountPreview();
}
async function createAccount(e){
  e.preventDefault();
  const err=$('accountErr'),note=$('accountNote'),btn=$('accountSubmit');
  if(err){err.hidden=true;err.textContent='';}
  if(note)note.textContent='';
  const nameInput=$('accountFullName'),emailInput=$('accountEmail'),userInput=$('accountUsername');
  const passInput=$('accountPassword'),pass2Input=$('accountPassword2');
  const fullName=String(nameInput.value||'').normalize('NFC').trim().replace(/\s+/g,' ');
  const email=String(emailInput.value||'').trim().toLowerCase();
  const username=String(userInput.value||'').trim().toLowerCase();
  const password=String(passInput.value||''),password2=String(pass2Input.value||'');
  const nameCore=fullName.replace(/^Dra?\. /i,'');
  if(!/^(?:Dra?\. )?\p{L}+(?: \p{L}+)*$/iu.test(fullName)||nameCore.replace(/[^\p{L}]/gu,'').length<2||fullName.length>120){
    return accountFieldError(nameInput,'El nombre completo solo puede contener letras y espacios (2–120 caracteres).');
  }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>160){
    return accountFieldError(emailInput,'Ingresa un correo electrónico válido.');
  }
  const editing=editingUserId!=null;
  if(!editing){
    if(!/^[a-z0-9._-]{3,32}$/.test(username)){
      return accountFieldError(userInput,'El usuario debe tener 3–32 caracteres: minúsculas, números, punto, guion o guion bajo.');
    }
    if(password.length<12||password.length>72){
      return accountFieldError(passInput,'La contraseña debe tener entre 12 y 72 caracteres.');
    }
    if(password!==password2){
      return accountFieldError(pass2Input,'Las contraseñas no coinciden.');
    }
  }
  btn.disabled=true;btn.textContent=editing?'Guardando…':'Creando…';
  try{
    if(editing){
      await api('/users/'+encodeURIComponent(editingUserId),{method:'PUT',body:{fullName,email}});
      resetAccountForm();
      closeUserModal();
      await loadAccounts();
      toast('Cuenta actualizada');
      return;
    }
    const fd=new FormData();
    fd.append('fullName',fullName);
    fd.append('email',email);
    fd.append('username',username);
    fd.append('password',password);
    if(typeof accountAvatarDraft==='string'){
      const blob=dataUrlToBlob(accountAvatarDraft);
      if(blob)fd.append('avatar',blob,'avatar.jpg');
    }
    const created=await apiForm('/users',fd,'POST');
    resetAccountForm();
    closeUserModal();
    await loadAccounts();
    toast(created&&created.verificationSent?`Cuenta creada. Verificación enviada a ${email}`:`Cuenta creada: @${username}`);
    const newBtn=$('newUserBtn');
    if(newBtn&&typeof newBtn.focus==='function')newBtn.focus();
  }catch(fail){
    const message=fail.message||(editing?'No se pudo actualizar la cuenta.':'No se pudo crear la cuenta.');
    closeUserModal();
    toast(message,true);
  }finally{
    btn.disabled=false;btn.textContent=editingUserId!=null?'Guardar cambios':'Crear cuenta';
  }
}
async function handleAccountAvatarFile(file){
  const msg=$('accountAvatarMsg');
  const bad=validateAvatarFile(file);
  if(bad){msg.hidden=false;msg.textContent=bad;return;}
  msg.hidden=true;
  try{
    accountAvatarDraft=await cropAvatar(file);
    paintAccountPreview();
  }catch(_){
    msg.hidden=false;msg.textContent='No se pudo procesar la imagen. Prueba con otro archivo.';
  }
}
if($('accountForm')){
  $('accountForm').addEventListener('submit',createAccount);
  $('accountFullName').addEventListener('input',paintAccountPreview);
  $('accountAvatarClear').addEventListener('click',()=>{
    accountAvatarDraft=null;
    paintAccountPreview();
    const msg=$('accountAvatarMsg');if(msg){msg.hidden=true;msg.textContent='';}
  });
  $('accountAvatarInput').addEventListener('change',e=>{
    const file=e.target.files&&e.target.files[0];
    if(file)handleAccountAvatarFile(file);
    e.target.value='';
  });
  const accountDrop=$('accountDrop');
  ['dragenter','dragover'].forEach(ev=>accountDrop.addEventListener(ev,e=>{e.preventDefault();accountDrop.classList.add('is-drag');}));
  ['dragleave','dragend'].forEach(ev=>accountDrop.addEventListener(ev,()=>accountDrop.classList.remove('is-drag')));
  accountDrop.addEventListener('drop',e=>{
    e.preventDefault();accountDrop.classList.remove('is-drag');
    const file=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];
    if(file)handleAccountAvatarFile(file);
  });
}
if($('userModal')){
  $('userModal').addEventListener('click',e=>{if(e.target.id==='userModal')closeUserModal();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('userModal').classList.contains('hidden'))closeUserModal();});
}

$('mgrBox').addEventListener('input',e=>{
  const t=e.target;if(!t||!t.name||!M)return;
  if(t.getAttribute('aria-invalid')==='true'){t.removeAttribute('aria-invalid');const err=$('mgrErr');if(err)err.textContent='';const fe=$('err_'+t.name);if(fe){const s=fe.querySelector('span');if(s)s.textContent='';fe.hidden=true;}}
  const v=t.value.normalize('NFC');let n;
  if(t.name==='ced')n=v.replace(/\D/g,'').slice(0,CED_MAX);
  else if(t.name==='name'&&M.kind==='doctor')n=v.replace(/[^\p{L} .]/gu,'');
  else if(t.name==='name'&&M.kind!=='inv')n=v.replace(/[^\p{L} ]/gu,'');
  if(n!==undefined&&n!==t.value)t.value=n;
  if(t.name==='name')mgrSyncIco();
});
$('mgrModal').addEventListener('click',e=>{if(e.target.id==='mgrModal')closeMgr()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&M)closeMgr()});

/* Búsqueda */
const nz=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
const noTitle=s=>nz(s).replace(/^dra?\.?\s+/,'');
function gClose(){const r=$('gResults');if(r){r.innerHTML='';r.classList.add('hidden')}}
function gOpen(i){gClose();openModal(i)}
function gSearch(){
  const raw=$('gSearch').value, q=nz(raw), qd=noTitle(raw);
  if(!q){gClose();return}
  const qc=/^[\d.\-\s]+$/.test(raw.trim())?raw.replace(/\D/g,''):'';
  const needles=qc&&qc!==q?[q,qc]:[q];
  const rank=(hay,needle)=>{
    const h=nz(hay);if(!h||!needle)return 0;
    if(h===needle)return 3;
    if(h.startsWith(needle))return 2;
    if(h.includes(needle))return 1;
    return 0;
  };
  const best=(values)=>{
    let s=0;
    needles.forEach(n=>values.forEach(v=>{const r=rank(v,n);if(r>s)s=r}));
    return s;
  };
  const PAT_MAX=8, DOC_MAX=4;
  const psAll=patients.map((p,i)=>[p,i, best([p.name,p.id,p.room==='ALTA'?'':p.room,p.ced,p.doc,p.docSpec,p.diag])])
    .filter(([, ,s])=>s>0)
    .sort((a,b)=>b[2]-a[2]||String(a[0].name).localeCompare(String(b[0].name),'es'));
  const ps=psAll.slice(0,PAT_MAX).map(([p,i])=>[p,i]);
  const dsAll=doctors.map(d=>[d, best([d.name, noTitle(d.name), d.ced, d.spec])])
    .filter(([,s])=>s>0)
    .sort((a,b)=>b[1]-a[1]||String(a[0].name).localeCompare(String(b[0].name),'es'));
  const ds=dsAll.slice(0,DOC_MAX).map(([d])=>d);
  const patOverflow=Math.max(0, psAll.length-PAT_MAX);
  const docOverflow=Math.max(0, dsAll.length-DOC_MAX);
  const prow=([p,i])=>`<div onclick="gOpen(${i})" class="flex items-center gap-3 p-2 rounded-lg cursor-pointer panel-2 mb-1"><div class="avatar ${p.grad||'grad-blue'} text-xs">${esc(p.ini)}</div><div class="flex-1 min-w-0"><div class="font-semibold text-sm">${esc(p.name)}</div><div class="soft text-xs">${p.id}${p.ced?' · C.I. '+esc(p.ced):''} · Hab. ${esc(p.room)} · ${esc(p.diag)}</div></div>${statusChip(p.status)}</div>`;
  const lbl=t=>`<div class="soft text-[11px] font-semibold uppercase tracking-wider mb-1 mt-1">${t}</div>`;
  let h='';
  if(ps.length)h+=lbl('Pacientes / habitación')+ps.map(prow).join('');
  ds.forEach(d=>{
    const mine=patients.map((p,i)=>[p,i]).filter(([p])=>p.doc===d.name&&occupies(p)).slice(0,3);
    h+=lbl('Médico')+`<div class="panel-2 rounded-lg p-3 mb-1"><div class="flex items-center gap-3"><div class="avatar ${d.grad} text-xs">${esc(d.ini)}</div><div class="flex-1"><div class="font-semibold text-sm">${esc(d.name)}</div><div class="soft text-xs">${esc(d.spec)}${d.ced?' · C.I. '+esc(d.ced):''} · ${d.status} · ${docPat(d)} pacientes</div></div></div>${mine.length?'<div class="mt-2">'+lbl('Pacientes a su cargo')+mine.map(prow).join('')+'</div>':''}</div>`;
  });
  if(patOverflow||docOverflow)h+=`<div class="soft text-xs text-center py-2">${patOverflow+docOverflow} resultado(s) más. Afina la búsqueda.</div>`;
  if(!h)h=`<div class="soft text-sm py-3 text-center">Sin resultados para “${esc(raw.trim())}”. Busca por nombre, ID, cédula o habitación.</div>`;
  const r=$('gResults');r.innerHTML=h;r.classList.remove('hidden');
}
$('gSearch').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();gSearch()}else if(e.key==='Escape'){e.preventDefault();gClose();$('gSearch').blur()}});
let gTimer=null;
$('gSearch').addEventListener('input',()=>{
  $('gClear').classList.toggle('hidden',!$('gSearch').value);
  clearTimeout(gTimer);
  if(!$('gSearch').value){gClose();return}
  gTimer=setTimeout(()=>{if($('gSearch').value.trim().length>=2)gSearch()},200);
});
$('gClear').addEventListener('click',()=>{$('gSearch').value='';$('gClear').classList.add('hidden');gClose();$('gSearch').focus()});
document.addEventListener('click',e=>{
  if(e.target.closest('#gResults,#gSearch,#gClear'))return;
  gClose();
});

/* Campanita */
const BELL_ICON={
  patient:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a8 8 0 0 1 16 0v1"/></svg>',
  alert:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  invoice:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>',
  pill:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><line x1="9" y1="15" x2="15" y2="9"/></svg>',
  clock:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
};
const BELL_TONE={
  danger:{bg:'rgba(239,68,68,.08)',bd:'rgba(239,68,68,.25)',fg:'var(--danger)'},
  warning:{bg:'rgba(245,158,11,.08)',bd:'rgba(245,158,11,.2)',fg:'var(--warning)'},
  info:{bg:'rgba(59,130,246,.08)',bd:'rgba(59,130,246,.22)',fg:'var(--primary)'}
};
let bellItems=[];
function bellAct(i){const it=bellItems[i];if(!it)return;bellClose();it.act()}
function bellOpen(i){bellClose();openMgr('patient');mgrEdit(i)}
function renderBell(){
  const items=[],sum=[];
  const crit=[],un=[];
  patients.forEach((p,i)=>{
    if(!occupies(p))return;
    if(p.status==='Crítico')crit.push([p,i]);
    else if(noDoc(p))un.push([p,i]);
  });
  const exp=[],low=[];
  pharmacy.forEach(m=>{
    const st=pharmState(m);
    if(st==='Caducado')exp.push(m);
    else if(st==='Crítico')low.push(m);
  });
  const pend=(finInvoices||[]).filter(x=>x.status==='Pendiente');
  const over=pend.filter(x=>x.overdue),soon=pend.filter(x=>!x.overdue);

  const openFinance=()=>{bellClose();goView('finance');setFinTab('invoices')};
  const openInv=(state,name)=>()=>{bellClose();openInventory(state,encodeURIComponent(name))};
  const more=(n,label,act)=>({tone:'info',icon:BELL_ICON.alert,title:`+${n} ${label}`,sub:'Ver el listado completo',act});

  crit.slice(0,5).forEach(([p,i])=>items.push({tone:'danger',icon:BELL_ICON.alert,title:`${esc(p.name)} · paciente crítico`,sub:`${esc(p.id)} · Hab. ${esc(p.room)}${p.diag?' · '+esc(p.diag):''}`,hint:'Clic para revisar el ingreso',act:()=>bellOpen(i)}));
  if(crit.length>5)items.push(more(crit.length-5,'pacientes críticos',()=>{bellClose();goView('patients')}));
  exp.slice(0,5).forEach(m=>items.push({tone:'danger',icon:BELL_ICON.clock,title:`${esc(m.name)} · vencido`,sub:`${esc(expNote(m)||'Caducado')}${m.exp?' · '+esc(fmtExp(m.exp)):''}`,hint:'Clic para ver en inventario',act:openInv('Caducado',m.name)}));
  if(exp.length>5)items.push(more(exp.length-5,'medicamentos vencidos',openInv('Caducado','')));
  over.slice(0,5).forEach(inv=>items.push({tone:'danger',icon:BELL_ICON.invoice,title:`Factura ${esc(inv.number)} · vencida`,sub:`${esc(inv.patient)}${inv.patientId?' · '+esc(inv.patientId):''} · ${fmtMoney(inv.amount)} · venció ${fmtDate(inv.dueOn)}`,hint:'Clic para ir a finanzas',act:openFinance}));
  if(over.length>5)items.push(more(over.length-5,'facturas vencidas',openFinance));
  low.slice(0,5).forEach(m=>items.push({tone:'warning',icon:BELL_ICON.pill,title:`${esc(m.name)} · stock crítico`,sub:`${Number(m.stock)||0}/${Number(m.max)||1} uds · vence ${esc(fmtExp(m.exp))}`,hint:'Clic para ver en inventario',act:openInv('Crítico',m.name)}));
  if(low.length>5)items.push(more(low.length-5,'con stock crítico',openInv('Crítico','')));
  soon.slice(0,3).forEach(inv=>items.push({tone:'warning',icon:BELL_ICON.invoice,title:`Factura ${esc(inv.number)} · pendiente`,sub:`${esc(inv.patient)}${inv.patientId?' · '+esc(inv.patientId):''} · ${fmtMoney(inv.amount)} · vence ${fmtDate(inv.dueOn)}`,hint:'Clic para ir a finanzas',act:openFinance}));
  if(soon.length>3)items.push(more(soon.length-3,'facturas pendientes',openFinance));
  un.forEach(([p,i])=>items.push({tone:'warning',icon:BELL_ICON.patient,title:`${esc(p.name)} · sin médico`,sub:`${esc(p.id)} · Hab. ${esc(p.room)}${prevDoc(p)?' · último médico: '+esc(prevDoc(p)):''}`,hint:'Clic para asignar un médico',act:()=>bellOpen(i)}));

  let total=crit.length+un.length+exp.length+low.length+pend.length;
  const pendingVerify=(currentUser&&currentUser.role==='ADMIN')?(accountsCache||[]).filter(u=>u.email&&!u.emailVerified):[];
  if(pendingVerify.length){
    const openUsers=()=>{bellClose();goView('users')};
    items.push({tone:'info',icon:BELL_ICON.invoice,title:`${pendingVerify.length} correo${pendingVerify.length===1?'':'s'} sin verificar`,sub:'Cuentas administrativas pendientes de verificación',hint:'Clic para administrar cuentas',act:openUsers});
    sum.push(`${pendingVerify.length} sin verificar`);
    total+=pendingVerify.length;
  }
  if(crit.length)sum.push(`${crit.length} crítico${crit.length===1?'':'s'}`);
  if(exp.length)sum.push(`${exp.length} vencido${exp.length===1?'':'s'}`);
  if(over.length)sum.push(`${over.length} factura${over.length===1?'':'s'} vencida${over.length===1?'':'s'}`);
  if(low.length)sum.push(`${low.length} stock crítico`);
  if(soon.length)sum.push(`${soon.length} factura${soon.length===1?'':'s'} pendiente${soon.length===1?'':'s'}`);
  if(un.length)sum.push(`${un.length} sin médico`);

  bellItems=items;
  const b=$('bellBadge');b.textContent=total>99?'99+':total;b.style.display=total?'flex':'none';
  $('bellPanel').innerHTML=`<div class="flex items-center justify-between mb-1"><div class="font-bold text-sm">Notificaciones</div><span class="chip ${total?'chip-danger':'chip-muted'}">${total}</span></div>`+
    (sum.length?`<div class="soft text-[11px] mb-2">${sum.join(' · ')}</div>`:'')+
    (items.length?items.map((it,idx)=>{const t=BELL_TONE[it.tone]||BELL_TONE.warning;
      return `<div onclick="bellAct(${idx})" class="flex gap-3 p-3 rounded-xl cursor-pointer mb-2" style="background:${t.bg};border:1px solid ${t.bd}"><div class="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style="background:${t.fg};color:#fff">${it.icon}</div><div class="flex-1 min-w-0"><div class="text-sm font-semibold">${it.title}</div><div class="soft text-xs">${it.sub}</div>${it.hint?`<div class="text-[11px] mt-1" style="color:${t.fg}">${it.hint}</div>`:''}</div></div>`}).join(''):'<div class="soft text-sm text-center p-4">Sin notificaciones.</div>');
}
function bellClose(){$('bellPanel').classList.add('hidden')}
$('bellBtn').addEventListener('click',e=>{e.stopPropagation();$('bellPanel').classList.toggle('hidden')});
document.addEventListener('click',e=>{if(!e.target.closest||!e.target.closest('#bellPanel,#bellBtn'))bellClose()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')bellClose()});
const verifyResendBtn=$('verifyBannerResend');
if(verifyResendBtn)verifyResendBtn.addEventListener('click',async()=>{
  verifyResendBtn.disabled=true;
  try{
    await api('/auth/verify-email/resend',{method:'POST'});
    toast('Verificación reenviada');
  }catch(err){
    toast(err.message||'No se pudo reenviar la verificación.',true);
  }finally{
    verifyResendBtn.disabled=false;
  }
});

/* Perfil médico */
function docLink(e){
  e.preventDefault();const p=patients[curP];if(!p)return;
  if(noDoc(p)){closeModal();openMgr('patient');mgrEdit(curP);return}
  const di=doctors.findIndex(x=>x.name===p.doc);
  if(di>=0)openDocProfile(di,curP);
}
function openDocProfile(di,from){
  const d=doctors[di];if(!d)return;
  docLastFocus=document.activeElement;
  closeModal();docFrom=from==null?null:from;
  const mine=patients.map((p,i)=>[p,i]).filter(([p])=>p.doc===d.name&&occupies(p));
  const st=(n,l)=>`<div class="panel-2 rounded-lg p-3"><div class="font-bold text-lg">${n}</div><div class="soft text-xs">${l}</div></div>`;
  $('docBox').innerHTML=`
  <div class="mgr-head">
    <div class="mgr-head__id">${doctorAvatar(d)}<div><div id="docTitle" class="mgr-head__t">${esc(d.name)}</div><div class="mgr-head__s">${esc(d.spec)}${d.ced?' · C.I. '+esc(d.ced):''}</div></div></div>
    <div class="flex flex-wrap items-center justify-end gap-2">
      <input id="docPhotoInput" type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" onchange="uploadDoctorPhoto(${di}, this)" />
      <button type="button" class="btn btn-sm" onclick="document.getElementById('docPhotoInput').click()">Cambiar foto</button>
      ${d.photo?`<button type="button" class="btn btn-sm" onclick="removeDoctorPhoto(${di})">Quitar foto</button>`:''}
      <button type="button" onclick="closeDocProfile(false)" class="btn icon-btn" title="Cerrar" aria-label="Cerrar perfil"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
    </div>
  </div>
  <div class="mgr-body space-y-5">
      <div class="mgr-field">
        <label for="docStatusSel">Estado del médico</label>
        <div class="select w-full">
          <select id="docStatusSel" aria-label="Estado del médico" onchange="docStatus(${di},this.value)">${DSTAT.map(s=>`<option value="${esc(s)}" ${s===d.status?'selected':''}>${esc(s)}</option>`).join('')}</select>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </div>
        <p class="mgr-hint text-xs">Si lo cambias a «Fuera de turno», sus pacientes se reasignan automáticamente.</p>
      </div>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-2 text-center">${st(docPat(d),'Pacientes')}${st(d.surgeries,'Cirugías')}${st(d.shifts,'Turnos al mes')}${st(d.extra+'h','Horas extra')}</div>
    <div class="panel-2 rounded-xl p-4">
      <div class="text-sm font-semibold mb-3">Pacientes con ficha a su cargo (${mine.length})</div>
      ${mine.length?mine.map(([p,i])=>`<div onclick="docOpenPatient(${i})" class="flex items-center gap-3 p-2 rounded-lg cursor-pointer panel mb-1"><div class="avatar ${p.grad||'grad-blue'} text-xs">${esc(p.ini)}</div><div class="flex-1 min-w-0"><div class="font-semibold text-sm">${esc(p.name)}</div><div class="soft text-xs">${p.id} · Hab. ${esc(p.room)} · ${esc(p.diag)}</div></div>${statusChip(p.status)}</div>`).join(''):'<div class="soft text-sm">Sin pacientes con ficha asignados.</div>'}
    </div>
    <div class="mgr-actions doc-actions">
      <div class="doc-actions__group">${docFrom!=null?'<button type="button" class="btn" onclick="closeDocProfile(true)">← Volver al paciente</button>':''}<button type="button" class="btn btn-danger" onclick="docDeleteDoctor(${di})">Eliminar</button></div>
      <div class="doc-actions__group"><button type="button" class="btn" onclick="closeDocProfile(false)">Cerrar</button><button type="button" class="btn btn-primary" onclick="docEditDoctor(${di})">Editar</button></div>
    </div>
  </div>`;
  $('docModal').classList.remove('hidden');
  syncModalLock();
  const cb=$('docModal').querySelector('[aria-label="Cerrar perfil"]');
  if(cb)cb.focus();
}
function closeDocProfile(back){
  const modal=$('docModal');if(!modal||modal.classList.contains('hidden'))return;
  hideModal(modal);
  const f=docFrom;docFrom=null;
  if(back&&f!=null&&patients[f]){openModal(f);return}
  const restore=docLastFocus;docLastFocus=null;
  if(restore&&typeof restore.focus==='function'&&document.contains(restore))restore.focus();
}
function docEditDoctor(di){
  if(!doctors[di])return;
  openMgr('doctor');
  mgrEdit(di);
  hideModal($('docModal'));
  docFrom=null;
}
async function docDeleteDoctor(di){
  if(!doctors[di])return;
  const ok=await mgrDel(di,'doctor');
  if(ok){hideModal($('docModal'));docFrom=null;docLastFocus=null;}
}
async function docStatus(di,status){
  const d=doctors[di];if(!d)return;
  try{
    const res=await api('/doctors/'+encodeURIComponent(d.id),{method:'PATCH',body:{status}});
    if(res&&res.reassigned>0)toast(`${res.reassigned} paciente(s) reasignado(s).`);
    else toast('Estado actualizado.');
    await loadAllData();renderAll();
    openDocProfile(di);
  }catch(err){toast(err.message||'No se pudo actualizar el estado.',true);}
}
async function uploadDoctorPhoto(di, input){
  const d=doctors[di];if(!d)return;
  const file=input.files&&input.files[0];if(!file)return;
  const bad=validateAvatarFile(file);
  if(bad){toast(bad,true);input.value='';return;}
  try{
    const dataUrl=await cropAvatar(file);
    const blob=dataUrlToBlob(dataUrl);
    if(!blob)throw new Error('No se pudo preparar la foto.');
    const fd=new FormData();
    fd.append('photo',blob,'doctor.jpg');
    const res=await apiForm('/doctors/'+encodeURIComponent(d.id)+'/photo',fd,'PUT');
    d.photo=res.photo;
    renderDoctors();
    openDocProfile(di,docFrom);
    toast('Foto del médico actualizada');
  }catch(err){
    toast(err.message||'No se pudo subir la foto.',true);
  }finally{
    input.value='';
  }
}
async function removeDoctorPhoto(di){
  const d=doctors[di];if(!d)return;
  if(!confirm(`¿Quitar la foto de ${d.name}?`))return;
  try{
    await api('/doctors/'+encodeURIComponent(d.id)+'/photo',{method:'DELETE'});
    d.photo=null;
    renderDoctors();
    openDocProfile(di,docFrom);
    toast('Foto del médico eliminada');
  }catch(err){
    toast(err.message||'No se pudo quitar la foto.',true);
  }
}
function docOpenPatient(i){hideModal($('docModal'));docFrom=null;docLastFocus=null;openModal(i)}
$('docModal').addEventListener('click',e=>{if(e.target.id==='docModal')closeDocProfile(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('docModal').classList.contains('hidden'))closeDocProfile(false)});
['auditFilter','auditResult','auditRange'].forEach(id=>document.getElementById(id).addEventListener('change',()=>{auditPage=1;renderAuditTable();}));
document.getElementById('auditSearch').addEventListener('input',()=>{auditPage=1;renderAuditTable();});
document.getElementById('auditClear').addEventListener('click',()=>{const s=document.getElementById('auditSearch');s.value='';auditPage=1;renderAuditTable();s.focus();});
document.getElementById('auditClearAll').addEventListener('click',clearAuditFilters);
document.getElementById('auditRefresh').addEventListener('click',refreshAudit);

// Restaurar sesión si existe un JWT válido
(async function init(){
  loadBranding();
  await handleRecoveryParams();
  if(!getToken())return;
  try{
    const me=await api('/auth/me');
    setUser(me.user);
    await loadAllData();
    showDashboard();
  }catch(_){
    markUpdated(false);
    setToken('');
  }
})();
