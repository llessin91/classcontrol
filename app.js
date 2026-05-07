/* ===================================================================
   CLASSCONTROL — App
   Persistência: localStorage. Pronto para virar API depois.
   =================================================================== */

/* ============= 1. STORAGE / DB ============= */
const DB_KEY = 'classcontrol_db_v1';
const SESSION_KEY = 'classcontrol_session';

const defaultDB = {
  users: [],
  turmas: [],
  alunos: [],
  registros: [],
  ocorrencias: [],
  relatorios: [],
  materias: [],
  notas: [],
  escolas: [],   // {id, userId, nome, cidade, uf, endereco, diretor, telefone}
  eventos: [],   // {id, userId, turmaId|null, tipo, data, titulo, descricao, materiaId|null, avisarDiasAntes, ts}
  config: {
    bimestres: 4,
    bimestreAtual: 1,
    avaliacoesPorBim: 4,
    mediaMinima: 6.0,
    faltasMaxPct: 25,
    presencaMinPct: 75,
    escola: '',         // legacy - migrado pra escolas[]
    professor: '',
    anoLetivo: String(new Date().getFullYear()),
    avisoPadraoDias: 3,
    openai: {              // legacy - mantido pra retrocompat
      apiKey: '',
      model: 'gpt-4o-mini'
    },
    ia: {
      provedor: 'gemini',          // 'gemini' (default), 'openai' futuro
      apiKey: '',
      model: 'gemini-2.5-flash'
    },
    alertas: {
      faltas: true,
      comportamento: true,
      participacao: true,
      atividade: true,
      nota: true
    }
  }
};

function loadDB() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) return JSON.parse(JSON.stringify(defaultDB));
    const parsed = JSON.parse(raw);
    const merged = { ...defaultDB, ...parsed };
    merged.config = { ...defaultDB.config, ...(parsed.config || {}) };
    merged.config.alertas = { ...defaultDB.config.alertas, ...((parsed.config && parsed.config.alertas) || {}) };
    merged.config.openai = { ...defaultDB.config.openai, ...((parsed.config && parsed.config.openai) || {}) };
    merged.config.ia = { ...defaultDB.config.ia, ...((parsed.config && parsed.config.ia) || {}) };
    // Migração suave: se tinha openai antiga, transfere para ia
    if (parsed.config?.openai?.apiKey && !merged.config.ia.apiKey) {
      merged.config.ia.apiKey = parsed.config.openai.apiKey;
      merged.config.ia.provedor = 'openai';
    }
    if (!Array.isArray(merged.materias)) merged.materias = [];
    if (!Array.isArray(merged.notas)) merged.notas = [];
    if (!Array.isArray(merged.escolas)) merged.escolas = [];
    if (!Array.isArray(merged.eventos)) merged.eventos = [];

    // Migração: escola string legacy -> escolas[]
    if (merged.config.escola && merged.escolas.length === 0 && merged.users[0]) {
      merged.escolas.push({
        id: Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4),
        userId: merged.users[0].id,
        nome: merged.config.escola,
        cidade: '', uf: '', endereco: '', diretor: '', telefone: ''
      });
    }
    return merged;
  } catch { return JSON.parse(JSON.stringify(defaultDB)); }
}
function saveDB() { localStorage.setItem(DB_KEY, JSON.stringify(db)); }
let db = loadDB();

function getSession() { return localStorage.getItem(SESSION_KEY) || null; }
function setSession(uid) { localStorage.setItem(SESSION_KEY, uid); }
function clearSession() { localStorage.removeItem(SESSION_KEY); }

/* ============= 2. UTILS ============= */
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const today = () => new Date().toISOString().slice(0, 10);
const fmtDateLong = (iso) => {
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};
const fmtDateShort = (iso) => {
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
};
const initials = (name) => {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};
const daysAgoIso = (n) => {
  const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10);
};

function toast(msg, variant = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show ' + (variant ? `toast--${variant}` : '');
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.className = 'toast hidden'; }, 1900);
}

/* ============= 3. ROTEAMENTO simples por estado ============= */
let state = { view: 'auth', turmaId: null, alunoId: null, tab: 'aula', visaoFilter: 'all', tlFilter: 'semana', aulaFocus: 'presenca' };

function navigate(view, params = {}) {
  state = { ...state, view, ...params };
  $$('.view').forEach(v => v.classList.add('hidden'));
  $('#view-' + view).classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (view === 'turmas') renderHome();
  if (view === 'turma') renderTurma();
  if (view === 'aluno') renderAluno();
  if (view === 'settings') renderSettings();
}
window.navigate = navigate;

/* ============= 4. AUTH ============= */
function findUserByEmail(email) {
  return db.users.find(u => u.email.toLowerCase() === email.toLowerCase());
}
function currentUser() {
  const sid = getSession();
  return sid ? db.users.find(u => u.id === sid) : null;
}

/* === Modo Firebase (se configurado) ou localStorage (fallback demo) === */
function fbReady() { return window.classControlFirebase && window.classControlFirebase.isConfigured; }

function bootAuth() {
  // Se Firebase tá configurado, espera o estado de auth dele
  if (fbReady()) {
    window.classControlFirebase.onAuthChange(async (fbUser) => {
      if (fbUser) {
        // Garante que existe um user local correspondente (pra ligar com os dados)
        let localUser = db.users.find(u => u.email && u.email.toLowerCase() === fbUser.email.toLowerCase());
        if (!localUser) {
          // Cria um user local "espelho" do Firebase (sem senha — auth é via Firebase)
          localUser = {
            id: fbUser.uid,
            name: fbUser.displayName || fbUser.email.split('@')[0],
            email: fbUser.email,
            createdAt: Date.now(),
            firebase: true
          };
          db.users.push(localUser);
          saveDB();
        }
        setSession(localUser.id);
        fillUserChip();
        navigate('turmas');
      } else {
        clearSession();
        navigate('auth');
      }
    });
    return;
  }
  // Modo localStorage
  const u = currentUser();
  if (u) {
    fillUserChip();
    navigate('turmas');
  } else {
    navigate('auth');
  }
}

function fillUserChip() {
  const u = currentUser(); if (!u) return;
  $$('[data-user-name]').forEach(el => el.textContent = u.name);
  $$('[data-user-firstname]').forEach(el => el.textContent = u.name.split(' ')[0] || u.name);
}

/* Form switching */
$$('[data-switch]').forEach(b => b.addEventListener('click', () => switchAuthForm(b.dataset.switch)));
$$('[data-forgot]').forEach(b => b.addEventListener('click', () => switchAuthForm('forgot')));
function switchAuthForm(which) {
  $$('.auth-form').forEach(f => f.classList.add('hidden'));
  $('#form-' + which).classList.remove('hidden');
}

/* Login */
$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const email = (fd.get('email') || '').toString().trim();
  const password = (fd.get('password') || '').toString();

  // === Modo Firebase ===
  if (fbReady()) {
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Entrando...';
    try {
      await window.classControlFirebase.signIn(email, password);
      // O onAuthChange acima cuida do resto
      toast('Bem-vinda de volta!', 'sage');
    } catch (err) {
      toast(window.classControlFirebase.errorMessage(err), 'clay');
      btn.disabled = false; btn.textContent = 'Entrar';
    }
    return;
  }

  // === Modo localStorage ===
  const u = findUserByEmail(email);
  if (!u || u.password !== password) {
    toast('E-mail ou senha incorretos', 'clay'); return;
  }
  setSession(u.id);
  fillUserChip();
  toast(`Olá, ${u.name.split(' ')[0]}!`, 'sage');
  navigate('turmas');
});

/* Cadastro */
$('#form-signup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const name = (fd.get('name') || '').toString().trim();
  const email = (fd.get('email') || '').toString().trim();
  const password = (fd.get('password') || '').toString();

  // === Modo Firebase ===
  if (fbReady()) {
    if (!name || !email || password.length < 6) {
      toast('Senha deve ter pelo menos 6 caracteres', 'clay'); return;
    }
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Criando conta...';
    try {
      await window.classControlFirebase.signUp(name, email, password);
      toast('Conta criada! Bem-vinda.', 'sage');
    } catch (err) {
      toast(window.classControlFirebase.errorMessage(err), 'clay');
      btn.disabled = false; btn.textContent = 'Criar conta gratuita';
    }
    return;
  }

  // === Modo localStorage ===
  if (!name || !email || password.length < 4) { toast('Verifique os dados informados', 'clay'); return; }
  if (findUserByEmail(email)) { toast('Este e-mail já está cadastrado', 'clay'); return; }

  const user = { id: uid(), name, email, password, createdAt: Date.now() };
  db.users.push(user);
  saveDB();
  setSession(user.id);
  fillUserChip();
  toast('Conta criada! Vamos começar.', 'sage');
  navigate('turmas');
});

/* Esqueci senha */
$('#form-forgot').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const email = (fd.get('email') || '').toString().trim();

  // === Modo Firebase ===
  if (fbReady()) {
    try {
      await window.classControlFirebase.sendReset(email);
      toast('Email de recuperação enviado! Verifique sua caixa de entrada.', 'sage');
      setTimeout(() => switchAuthForm('login'), 1200);
    } catch (err) {
      toast(window.classControlFirebase.errorMessage(err), 'clay');
    }
    return;
  }

  // === Modo localStorage (simulado) ===
  if (findUserByEmail(email)) {
    toast('Instruções enviadas para seu e-mail (simulado — modo demo)', 'sage');
  } else {
    toast('E-mail não encontrado', 'clay');
  }
  setTimeout(() => switchAuthForm('login'), 800);
});

/* Logout */
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-logout]')) {
    if (fbReady()) {
      try { await window.classControlFirebase.signOut(); } catch {}
    }
    clearSession();
    toast('Você saiu da conta');
    setTimeout(() => location.reload(), 400);
  }
});

/* ============= 5. HOME (Lista de turmas) ============= */
function userTurmas() {
  const u = currentUser(); if (!u) return [];
  return db.turmas.filter(t => t.userId === u.id);
}
function turmaAlunos(turmaId) {
  return db.alunos.filter(a => a.turmaId === turmaId);
}
function alunoRegistros(alunoId) {
  return db.registros.filter(r => r.alunoId === alunoId);
}

function renderHome() {
  fillUserChip();
  const turmas = userTurmas();
  const totalAlunos = turmas.reduce((acc, t) => acc + turmaAlunos(t.id).length, 0);

  // alertas globais
  let totalAlerts = 0, totalCritic = 0;
  turmas.forEach(t => {
    turmaAlunos(t.id).forEach(a => {
      const s = computeStatus(a.id);
      if (s.level === 'alert') totalAlerts++;
      if (s.level === 'crit') totalCritic++;
    });
  });

  $('#home-stats').innerHTML = `
    <div class="stat-card stat-card--accent">
      <p class="stat-card__label">Turmas ativas</p>
      <div class="stat-card__value">${turmas.length}</div>
      <p class="stat-card__hint">${totalAlunos} alunos no total</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Atenção</p>
      <div class="stat-card__value">${totalAlerts}</div>
      <p class="stat-card__hint">alunos a observar</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Crítico</p>
      <div class="stat-card__value">${totalCritic}</div>
      <p class="stat-card__hint">requerem ação imediata</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Hoje</p>
      <div class="stat-card__value" style="text-transform:capitalize;font-size:1.4rem;">${new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</div>
      <p class="stat-card__hint">${new Date().toLocaleDateString('pt-BR', { weekday: 'long' })}</p>
    </div>
  `;

  const grid = $('#turmas-grid');
  if (turmas.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <div class="empty-state__art">🎒</div>
        <h3>Você ainda não tem turmas</h3>
        <p>Crie sua primeira turma para começar a registrar a aula em tempo real.</p>
        <button class="btn btn--primary btn--sm" onclick="openTurmaModal()">Criar primeira turma</button>
      </div>`;
    return;
  }

  grid.innerHTML = turmas.map(t => {
    const alunos = turmaAlunos(t.id);
    const statuses = alunos.map(a => computeStatus(a.id).level);
    const ok = statuses.filter(s => s === 'ok').length;
    const alert = statuses.filter(s => s === 'alert').length;
    const crit = statuses.filter(s => s === 'crit').length;
    return `
      <article class="turma-card" data-turma-id="${t.id}">
        <div class="turma-card__top">
          <span class="turma-card__period">${t.periodo}</span>
          <button class="turma-card__menu" onclick="event.stopPropagation(); openTurmaMenu('${t.id}')" aria-label="Opções">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg>
          </button>
        </div>
        <h3 class="turma-card__name">${escape(t.nome)}</h3>
        <p class="turma-card__count">${alunos.length} ${alunos.length === 1 ? 'aluno' : 'alunos'}</p>
        <div class="turma-card__footer">
          <div class="turma-card__alerts">
            <span><i style="background:var(--sage)"></i>${ok}</span>
            <span><i style="background:var(--mustard)"></i>${alert}</span>
            <span><i style="background:var(--rust)"></i>${crit}</span>
          </div>
          <span class="turma-card__cta">Entrar →</span>
        </div>
      </article>
    `;
  }).join('');

  $$('.turma-card').forEach(c => {
    c.addEventListener('click', () => navigate('turma', { turmaId: c.dataset.turmaId, tab: 'aula' }));
  });

  renderHomeAvisos();
}

window.openTurmaMenu = function(turmaId) {
  const t = db.turmas.find(x => x.id === turmaId); if (!t) return;
  openModal(`
    <h2>Opções da turma</h2>
    <p class="modal__sub">${escape(t.nome)} · ${t.periodo}</p>
    <div style="display:flex;flex-direction:column;gap:8px;">
      <button class="btn btn--ghost" onclick="closeModal(); openTurmaModal('${t.id}');">✏️  Editar turma</button>
      <button class="btn btn--ghost" onclick="closeModal(); navigate('turma',{turmaId:'${t.id}',tab:'alunos'});">👥  Gerenciar alunos</button>
      <button class="btn btn--danger" onclick="deleteTurma('${t.id}')">🗑  Excluir turma</button>
    </div>
    <div class="modal__actions">
      <button class="btn btn--ghost btn--sm" onclick="closeModal()">Fechar</button>
    </div>
  `);
};

window.deleteTurma = function(turmaId) {
  if (!confirm('Excluir esta turma? Todos os alunos e registros associados serão removidos.')) return;
  db.turmas = db.turmas.filter(t => t.id !== turmaId);
  const alunosToDelete = db.alunos.filter(a => a.turmaId === turmaId).map(a => a.id);
  db.alunos = db.alunos.filter(a => a.turmaId !== turmaId);
  db.registros = db.registros.filter(r => !alunosToDelete.includes(r.alunoId));
  db.ocorrencias = db.ocorrencias.filter(o => !alunosToDelete.includes(o.alunoId));
  saveDB();
  closeModal();
  toast('Turma excluída', 'clay');
  renderHome();
};

/* ============= 6. CRUD TURMA (modal) ============= */
window.openTurmaModal = function(turmaId = null) {
  const t = turmaId ? db.turmas.find(x => x.id === turmaId) : null;
  const u = currentUser();
  const escolas = db.escolas.filter(e => e.userId === u.id);

  const escolaSelectHTML = escolas.length > 0
    ? `<label class="field">
         <span>Escola</span>
         <select name="escolaId">
           <option value="">— Sem escola vinculada —</option>
           ${escolas.map(e => `<option value="${e.id}" ${t?.escolaId === e.id ? 'selected' : ''}>${escape(e.nome)}${e.cidade ? ` · ${escape(e.cidade)}` : ''}</option>`).join('')}
         </select>
       </label>`
    : `<div style="background:var(--terracota-tint);border:1px solid var(--terracota-soft);border-radius:var(--radius);padding:10px 14px;font-size:0.86rem;color:var(--terracota-deep);margin-bottom:14px;">
         💡 Você ainda não cadastrou nenhuma escola. Vá em <strong>Configurações → Escolas</strong> para cadastrar e poder vincular suas turmas.
       </div>`;

  openModal(`
    <h2>${t ? 'Editar turma' : 'Nova turma'}</h2>
    <p class="modal__sub">Defina nome, período e escola. Você pode mudar a qualquer momento.</p>
    <form id="form-turma" onsubmit="return saveTurma(event, ${t ? `'${t.id}'` : 'null'})">
      <label class="field">
        <span>Nome da turma</span>
        <input type="text" name="nome" required placeholder="Ex: 3º Ano A" value="${t ? escape(t.nome) : ''}" autofocus />
      </label>
      <label class="field">
        <span>Período</span>
        <select name="periodo" required>
          <option value="Manhã" ${t?.periodo === 'Manhã' ? 'selected' : ''}>Manhã</option>
          <option value="Tarde" ${t?.periodo === 'Tarde' ? 'selected' : ''}>Tarde</option>
          <option value="Integral" ${t?.periodo === 'Integral' ? 'selected' : ''}>Integral</option>
        </select>
      </label>
      ${escolaSelectHTML}
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost btn--sm" onclick="closeModal()">Cancelar</button>
        <button type="submit" class="btn btn--primary btn--sm">${t ? 'Salvar' : 'Criar turma'}</button>
      </div>
    </form>
  `);
};

window.saveTurma = function(e, turmaId) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = {
    nome: (fd.get('nome') || '').toString().trim(),
    periodo: (fd.get('periodo') || '').toString(),
    escolaId: (fd.get('escolaId') || '').toString() || null
  };
  if (turmaId) {
    const t = db.turmas.find(x => x.id === turmaId);
    Object.assign(t, data);
    toast('Turma atualizada', 'sage');
  } else {
    db.turmas.push({ id: uid(), userId: currentUser().id, ...data, createdAt: Date.now() });
    toast('Turma criada!', 'sage');
  }
  saveDB();
  closeModal();
  if (state.view === 'turmas') renderHome();
  if (state.view === 'turma') renderTurmaHeader();
  return false;
};

/* ============= 7. TELA TURMA ============= */
function renderTurma() {
  const t = db.turmas.find(x => x.id === state.turmaId);
  if (!t) { navigate('turmas'); return; }

  renderTurmaHeader();
  switchTab(state.tab || 'aula');
  $('[data-current-date]').textContent = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  $('[data-aula-date]').textContent = fmtDateLong(today());
}

function renderTurmaHeader() {
  const t = db.turmas.find(x => x.id === state.turmaId); if (!t) return;
  const alunos = turmaAlunos(t.id);
  $('[data-turma-nome]').textContent = t.nome;
  $('[data-turma-periodo]').textContent = t.periodo;
  $('[data-turma-alunos]').textContent = `${alunos.length} ${alunos.length === 1 ? 'aluno' : 'alunos'}`;
}

function switchTab(tab) {
  state.tab = tab;
  $$('.tab').forEach(b => b.classList.toggle('is-active', b.dataset.tab === tab));
  $$('.tab-pane').forEach(p => p.classList.toggle('is-active', p.dataset.pane === tab));
  if (tab === 'aula') renderAula();
  if (tab === 'visao') renderVisao();
  if (tab === 'agenda') renderAgenda();
  if (tab === 'notas') renderNotas();
  if (tab === 'boletim') renderBoletim();
  if (tab === 'alunos') renderAlunos();
  if (tab === 'relatorios') renderRelatoriosTab();
  if (tab === 'ocorrencias') renderOcorrencias();
}
$$('.tab').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

/* Botões da tela */
$('[data-action="back-home"]').addEventListener('click', () => navigate('turmas'));
$('[data-action="back-turma"]').addEventListener('click', () => navigate('turma', { turmaId: state.turmaId, tab: state.tab || 'aula' }));
$('[data-action="new-turma"]').addEventListener('click', () => openTurmaModal());

/* ============= 8. MODO AULA — CORE ============= */
const DIMENSOES = {
  presenca:    { label: 'Presença',    options: [
    { val: 'presente', label: 'Presente', cls: 'act--sage' },
    { val: 'falta',    label: 'Falta',    cls: 'act--clay' }
  ]},
  comportamento:{ label: 'Comportamento', options: [
    { val: 'positivo', label: 'Positivo', cls: 'act--sage' },
    { val: 'neutro',   label: 'Neutro',   cls: 'act--mustard' },
    { val: 'negativo', label: 'Negativo', cls: 'act--clay' }
  ]},
  participacao:{ label: 'Participação', options: [
    { val: 'alta',  label: 'Alta',  cls: 'act--sage' },
    { val: 'media', label: 'Média', cls: 'act--mustard' },
    { val: 'baixa', label: 'Baixa', cls: 'act--clay' }
  ]},
  atividade:   { label: 'Atividade', options: [
    { val: 'completo',   label: 'Completo',   cls: 'act--sage' },
    { val: 'incompleto', label: 'Incompleto', cls: 'act--mustard' },
    { val: 'naofez',     label: 'Não fez',    cls: 'act--clay' }
  ]}
};

function getRegistroHoje(alunoId, tipo, data = today()) {
  return db.registros.find(r => r.alunoId === alunoId && r.tipo === tipo && r.data === data);
}

function setRegistro(alunoId, tipo, valor, data = today()) {
  const t = db.turmas.find(t => t.id === state.turmaId);
  let r = getRegistroHoje(alunoId, tipo, data);
  if (r) {
    if (r.valor === valor) {
      // toggle: clicar de novo limpa
      db.registros = db.registros.filter(x => x.id !== r.id);
    } else {
      r.valor = valor;
      r.ts = Date.now();
    }
  } else {
    db.registros.push({ id: uid(), alunoId, turmaId: t.id, data, tipo, valor, ts: Date.now() });
  }
  saveDB();
}

// Event delegation única (anexa apenas 1x)
let _aulaWired = false;
function wireAulaList() {
  if (_aulaWired) return;
  _aulaWired = true;
  const list = $('#aula-list');

  list.addEventListener('click', (e) => {
    // Avatar → linha do tempo
    const avatar = e.target.closest('.avatar');
    if (avatar && avatar.dataset.aluno) {
      navigate('aluno', { alunoId: avatar.dataset.aluno });
      return;
    }
    // Botão de ação
    const btn = e.target.closest('.act');
    if (!btn) return;

    const alunoId = btn.dataset.aluno;
    const tipo = btn.dataset.tipo;
    const valor = btn.dataset.valor;
    setRegistro(alunoId, tipo, valor);

    // Re-renderiza só essa linha
    const row = btn.closest('.aula-row');
    const aluno = db.alunos.find(x => x.id === alunoId);
    if (row && aluno) {
      row.outerHTML = renderAulaRow(aluno);
      // animação no botão recém-clicado
      const newRow = list.querySelector(`[data-row="${alunoId}"]`);
      const justClicked = newRow?.querySelector(`.act[data-tipo="${tipo}"][data-valor="${valor}"]`);
      if (justClicked) {
        justClicked.classList.add('just-clicked');
        setTimeout(() => justClicked.classList.remove('just-clicked'), 240);
      }
    }
    updateAulaProgressFromDOM(turmaAlunos(state.turmaId));
  });
}

function renderAula() {
  const turma = db.turmas.find(t => t.id === state.turmaId);
  const alunos = turmaAlunos(turma.id).slice().sort((a, b) => a.nome.localeCompare(b.nome));
  const list = $('#aula-list');
  const empty = $('#aula-empty');

  if (alunos.length === 0) {
    list.innerHTML = '';
    list.classList.add('hidden');
    empty.classList.remove('hidden');
    updateAulaProgress(0, 0);
    return;
  }
  list.classList.remove('hidden');
  empty.classList.add('hidden');

  list.innerHTML = alunos.map(a => renderAulaRow(a)).join('');
  updateAulaProgressFromDOM(alunos);
  wireAulaList();
}

function renderAulaRow(aluno) {
  const status = computeStatus(aluno.id);
  const presReg = getRegistroHoje(aluno.id, 'presenca');
  const isFalta = presReg?.valor === 'falta';
  const focus = state.aulaFocus || 'presenca';
  const isAll = focus === 'all';

  const classes = ['aula-row'];
  if (isFalta) classes.push('is-falta');
  if (!isAll) classes.push('aula-row--focus');

  // Quais dimensões mostrar?
  let dimsToRender;
  if (isAll) {
    dimsToRender = isFalta ? ['presenca'] : ['presenca', 'comportamento', 'participacao', 'atividade'];
  } else {
    dimsToRender = [focus];
  }

  const cells = dimsToRender.map(dim => {
    const reg = getRegistroHoje(aluno.id, dim);
    return `
      <div class="action-group">
        <span class="action-group__label">${DIMENSOES[dim].label}</span>
        ${DIMENSOES[dim].options.map(opt => `
          <button class="act ${opt.cls} ${reg?.valor === opt.val ? 'is-active' : ''}"
                  data-aluno="${aluno.id}" data-tipo="${dim}" data-valor="${opt.val}"
                  title="${opt.label}">
            ${opt.label}
          </button>
        `).join('')}
      </div>
    `;
  }).join('');

  // Se for falta E modo all, completa colunas vazias para manter grid de 5
  const padding = (isAll && isFalta) ? `<div></div><div></div><div></div>` : '';

  // Tag de FALTA visível no modo focado para destacar quando aluno faltou
  const faltaTag = (isFalta && !isAll && focus !== 'presenca')
    ? '<span class="aula-row__falta-tag">Faltou</span>' : '';

  return `
    <div class="${classes.join(' ')}" data-row="${aluno.id}">
      <div class="aula-row__name">
        <div class="avatar" data-aluno="${aluno.id}" title="Ver linha do tempo">${initials(aluno.nome)}</div>
        <div class="aula-row__nameblock">
          <strong>${escape(aluno.nome)}${faltaTag}</strong>
          <span class="status-mini status-mini--${status.level}">${status.label}</span>
        </div>
      </div>
      ${cells}
      ${padding}
    </div>
  `;
}

function updateAulaProgressFromDOM(alunos) {
  const total = alunos.length;
  const marcados = alunos.filter(a => getRegistroHoje(a.id, 'presenca')).length;
  updateAulaProgress(marcados, total);
}
function updateAulaProgress(marc, total) {
  const pct = total === 0 ? 0 : Math.round((marc / total) * 100);
  $('[data-progress-bar]').style.width = pct + '%';
  $('[data-progress-label]').textContent = `${marc} de ${total} ${marc === 1 ? 'aluno' : 'alunos'} com chamada`;
}

// Wire dos chips de foco
$$('[data-focus]').forEach(c => {
  c.addEventListener('click', () => {
    state.aulaFocus = c.dataset.focus;
    $$('[data-focus]').forEach(b => b.classList.toggle('is-active', b.dataset.focus === state.aulaFocus));
    renderAula();
  });
});

$('[data-action="reset-day"]').addEventListener('click', () => {
  if (!confirm('Limpar todos os registros de hoje desta turma?')) return;
  db.registros = db.registros.filter(r => !(r.turmaId === state.turmaId && r.data === today()));
  saveDB();
  renderAula();
  toast('Registros de hoje limpos', 'clay');
});

/* ============= 9. ALUNOS ============= */
$$('[data-action="new-aluno"]').forEach(b => b.addEventListener('click', () => openAlunoModal()));

window.openAlunoModal = function(alunoId = null) {
  const a = alunoId ? db.alunos.find(x => x.id === alunoId) : null;
  openModal(`
    <h2>${a ? 'Editar aluno' : 'Novo aluno'}</h2>
    <p class="modal__sub">Cadastro rápido. Apenas o nome é obrigatório.</p>
    <form onsubmit="return saveAluno(event, ${a ? `'${a.id}'` : 'null'})">
      <label class="field">
        <span>Nome do aluno</span>
        <input type="text" name="nome" required placeholder="Ex: Ana Silva" value="${a ? escape(a.nome) : ''}" autofocus />
      </label>
      <label class="field">
        <span>Observação inicial (opcional)</span>
        <textarea name="observacao" placeholder="Ex: alergias, necessidades especiais, contexto familiar...">${a ? escape(a.observacao || '') : ''}</textarea>
      </label>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost btn--sm" onclick="closeModal()">Cancelar</button>
        <button type="submit" class="btn btn--primary btn--sm">${a ? 'Salvar' : 'Adicionar'}</button>
      </div>
    </form>
  `);
};

window.saveAluno = function(e, alunoId) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = {
    nome: (fd.get('nome') || '').toString().trim(),
    observacao: (fd.get('observacao') || '').toString().trim()
  };
  if (alunoId) {
    Object.assign(db.alunos.find(x => x.id === alunoId), data);
    toast('Aluno atualizado', 'sage');
  } else {
    db.alunos.push({ id: uid(), turmaId: state.turmaId, ...data, createdAt: Date.now() });
    toast('Aluno cadastrado!', 'sage');
  }
  saveDB();
  closeModal();
  renderTurmaHeader();
  if (state.tab === 'aula')   renderAula();
  if (state.tab === 'alunos') renderAlunos();
  if (state.tab === 'visao')  renderVisao();
  return false;
};

window.deleteAluno = function(alunoId) {
  if (!confirm('Remover este aluno? Todos os registros serão excluídos.')) return;
  db.alunos = db.alunos.filter(a => a.id !== alunoId);
  db.registros = db.registros.filter(r => r.alunoId !== alunoId);
  db.ocorrencias = db.ocorrencias.filter(o => o.alunoId !== alunoId);
  saveDB();
  toast('Aluno removido', 'clay');
  renderTurmaHeader();
  if (state.tab === 'alunos') renderAlunos();
  if (state.tab === 'aula') renderAula();
  if (state.tab === 'visao') renderVisao();
};

function renderAlunos() {
  const alunos = turmaAlunos(state.turmaId).slice().sort((a, b) => a.nome.localeCompare(b.nome));
  const list = $('#alunos-list');
  if (alunos.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__art">👥</div>
        <h3>Nenhum aluno ainda</h3>
        <p>Cadastre o primeiro aluno desta turma.</p>
        <button class="btn btn--primary btn--sm" onclick="openAlunoModal()">Adicionar aluno</button>
      </div>`;
    return;
  }
  list.innerHTML = alunos.map(a => `
    <div class="aluno-line">
      <div class="avatar" onclick="navigate('aluno',{alunoId:'${a.id}'})">${initials(a.nome)}</div>
      <div class="aluno-line__main" onclick="navigate('aluno',{alunoId:'${a.id}'})">
        <strong>${escape(a.nome)}</strong>
        <span>${a.observacao ? escape(a.observacao) : 'Sem observações'}</span>
      </div>
      <div class="aluno-line__actions">
        <button class="btn btn--ghost btn--sm" onclick="openAlunoModal('${a.id}')">Editar</button>
        <button class="btn btn--danger btn--sm" onclick="deleteAluno('${a.id}')">Remover</button>
      </div>
    </div>
  `).join('');
}

/* ============= 10. STATUS / ALERTAS ============= */
function computeStatus(alunoId) {
  const regs = alunoRegistros(alunoId);
  const cfg = db.config.alertas || {};
  const reasons = [];
  let level = 'ok';

  // 1) Faltas recentes
  if (cfg.faltas !== false) {
    const faltasOrdenadas = regs.filter(r => r.tipo === 'presenca' && r.valor === 'falta')
      .map(r => r.data).sort();
    const recentFaltas = faltasOrdenadas.filter(d => d >= daysAgoIso(7)).length;
    if (recentFaltas >= 3) { reasons.push(`${recentFaltas} faltas recentes`); level = 'crit'; }
  }

  // 2) Comportamento negativo recorrente
  if (cfg.comportamento !== false) {
    const negRec = regs.filter(r => r.tipo === 'comportamento' && r.valor === 'negativo' && r.data >= daysAgoIso(14)).length;
    if (negRec >= 3) {
      reasons.push(`${negRec} comportamentos negativos recentes`);
      level = level === 'crit' ? 'crit' : (negRec >= 5 ? 'crit' : 'alert');
    } else if (negRec >= 2) {
      reasons.push('comportamento a observar');
      if (level === 'ok') level = 'alert';
    }
  }

  // 3) Queda de participação
  if (cfg.participacao !== false) {
    const partRecente = regs.filter(r => r.tipo === 'participacao' && r.data >= daysAgoIso(7));
    const partAntigo  = regs.filter(r => r.tipo === 'participacao' && r.data < daysAgoIso(7) && r.data >= daysAgoIso(21));
    if (partRecente.length >= 2 && partAntigo.length >= 2) {
      const score = arr => arr.reduce((acc, r) => acc + ({ alta: 3, media: 2, baixa: 1 }[r.valor] || 0), 0) / arr.length;
      if (score(partRecente) < score(partAntigo) - 0.5) {
        reasons.push('queda de participação');
        if (level === 'ok') level = 'alert';
      }
    }
  }

  // 4) Atividades não feitas frequentes
  if (cfg.atividade !== false) {
    const naofez = regs.filter(r => r.tipo === 'atividade' && r.valor === 'naofez' && r.data >= daysAgoIso(14)).length;
    if (naofez >= 3) {
      reasons.push(`${naofez} atividades não feitas`);
      if (level === 'ok') level = 'alert';
    }
  }

  // 5) Nota baixa em alguma matéria (NOVO)
  if (cfg.nota !== false) {
    const aluno = db.alunos.find(a => a.id === alunoId);
    if (aluno) {
      const materias = db.materias.filter(m => m.turmaId === aluno.turmaId);
      const mediaMin = db.config.mediaMinima || 6.0;
      const materiasAbaixo = [];
      let qualquerCritica = false;
      materias.forEach(m => {
        const media = mediaMateriaAcumulada(alunoId, m.id);
        if (media === null) return; // sem nota ainda
        if (media < mediaMin) {
          materiasAbaixo.push(m.nome);
          if (media < mediaMin - 2) qualquerCritica = true; // 2 pontos abaixo = crítico
        }
      });
      if (materiasAbaixo.length > 0) {
        const lista = materiasAbaixo.length <= 2 ? materiasAbaixo.join(' e ') : `${materiasAbaixo.length} matérias`;
        reasons.push(`média baixa em ${lista}`);
        if (qualquerCritica) level = 'crit';
        else if (level === 'ok') level = 'alert';
      }
    }
  }

  if (regs.length === 0 && reasons.length === 0) return { level: 'ok', label: 'OK', reasons: [] };

  const labels = { ok: 'OK', alert: 'Atenção', crit: 'Crítico' };
  return { level, label: labels[level], reasons };
}

/* ============= 11. VISÃO DA TURMA ============= */
function renderVisao() {
  const alunos = turmaAlunos(state.turmaId).slice().sort((a, b) => a.nome.localeCompare(b.nome));
  const grid = $('#visao-grid');

  let dataset = alunos.map(a => ({ aluno: a, status: computeStatus(a.id), summary: alunoSummary(a.id) }));

  // filtros
  const f = state.visaoFilter;
  if (f === 'problema') dataset = dataset.filter(d => d.status.level !== 'ok');
  if (f === 'faltosos') dataset = dataset.filter(d => d.summary.faltas >= 1);
  if (f === 'comportamento') dataset = dataset.filter(d => d.summary.compNegativo >= 1);

  if (dataset.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <div class="empty-state__art">✨</div>
        <h3>Nenhum aluno se enquadra neste filtro</h3>
        <p>Tente "Todos" para ver a turma completa.</p>
      </div>`;
    return;
  }

  grid.innerHTML = dataset.map(({ aluno, status, summary }) => `
    <article class="visao-card visao-card--${status.level}" onclick="navigate('aluno',{alunoId:'${aluno.id}'})">
      <div class="visao-card__head">
        <strong>${escape(aluno.nome)}</strong>
        <span class="status-pill status-pill--${status.level}">${status.label}</span>
      </div>
      <div class="visao-card__metrics">
        <div class="visao-card__metric"><strong>${summary.presencaPct}%</strong>presença</div>
        <div class="visao-card__metric"><strong>${summary.compPositivo}</strong>👍 comp.</div>
        <div class="visao-card__metric"><strong>${summary.compNegativo}</strong>👎 comp.</div>
        <div class="visao-card__metric"><strong>${summary.atividadesOk}</strong>✓ ativ.</div>
      </div>
      ${status.reasons.length > 0 ? `<p class="visao-card__notes">⚠️ ${status.reasons.join(' · ')}</p>` : ''}
    </article>
  `).join('');
}

$$('[data-filter]').forEach(c => {
  c.addEventListener('click', () => {
    state.visaoFilter = c.dataset.filter;
    $$('[data-filter]').forEach(b => b.classList.toggle('is-active', b.dataset.filter === state.visaoFilter));
    renderVisao();
  });
});

function alunoSummary(alunoId, fromDate = null) {
  const regs = alunoRegistros(alunoId).filter(r => !fromDate || r.data >= fromDate);
  const presencas = regs.filter(r => r.tipo === 'presenca');
  const presentes = presencas.filter(r => r.valor === 'presente').length;
  const faltas    = presencas.filter(r => r.valor === 'falta').length;
  const presencaPct = presencas.length === 0 ? 0 : Math.round((presentes / presencas.length) * 100);

  const comportamentos = regs.filter(r => r.tipo === 'comportamento');
  const compPositivo = comportamentos.filter(r => r.valor === 'positivo').length;
  const compNeutro   = comportamentos.filter(r => r.valor === 'neutro').length;
  const compNegativo = comportamentos.filter(r => r.valor === 'negativo').length;

  const participacoes = regs.filter(r => r.tipo === 'participacao');
  const partAlta  = participacoes.filter(r => r.valor === 'alta').length;
  const partMedia = participacoes.filter(r => r.valor === 'media').length;
  const partBaixa = participacoes.filter(r => r.valor === 'baixa').length;

  const atividades = regs.filter(r => r.tipo === 'atividade');
  const atividadesOk      = atividades.filter(r => r.valor === 'completo').length;
  const atividadesIncomp  = atividades.filter(r => r.valor === 'incompleto').length;
  const atividadesNaofez  = atividades.filter(r => r.valor === 'naofez').length;

  return {
    totalRegs: regs.length,
    presentes, faltas, presencaPct,
    compPositivo, compNeutro, compNegativo,
    partAlta, partMedia, partBaixa,
    atividadesOk, atividadesIncomp, atividadesNaofez
  };
}

/* ============= 12. RELATÓRIOS COM "IA" ============= */
function renderRelatoriosTab() {
  const alunos = turmaAlunos(state.turmaId).slice().sort((a, b) => a.nome.localeCompare(b.nome));
  const sel = $('#report-aluno');
  sel.innerHTML = alunos.length === 0
    ? '<option value="">Nenhum aluno cadastrado</option>'
    : alunos.map(a => `<option value="${a.id}">${escape(a.nome)}</option>`).join('');
  $('#report-output').classList.add('hidden');
}

$('[data-action="gen-report"]').addEventListener('click', () => {
  const alunoId  = $('#report-aluno').value;
  const tipo     = $('#report-tipo').value;
  const periodo  = $('#report-periodo').value;
  const extensao = $('#report-extensao').value;
  if (!alunoId) { toast('Selecione um aluno', 'clay'); return; }
  generateReport(alunoId, tipo, periodo, extensao);
});

function periodoToDate(periodo) {
  if (periodo === 'semana') return daysAgoIso(7);
  if (periodo === 'mes') return daysAgoIso(30);
  if (periodo === 'bimestre') return daysAgoIso(60);
  return null;
}
function periodoLabel(p) {
  return ({ semana:'Última semana', mes:'Último mês', bimestre:'Bimestre', all:'Todo o histórico' })[p];
}
function extensaoLabel(e) {
  return ({ resumido:'Resumido', padrao:'Padrão', estendido:'Estendido' })[e] || 'Padrão';
}

function generateReport(alunoId, tipo, periodo, extensao = 'padrao') {
  const aluno = db.alunos.find(a => a.id === alunoId);
  const turma = db.turmas.find(t => t.id === state.turmaId);
  const fromDate = periodoToDate(periodo);
  const sum = alunoSummary(alunoId, fromDate);
  const status = computeStatus(alunoId);

  let conteudo = '';
  if (tipo === 'pedagogico') {
    conteudo = textoPedagogico(aluno, turma, sum, status, periodo, extensao);
  } else {
    conteudo = textoComportamental(aluno, turma, sum, status, periodo, extensao);
  }

  const out = $('#report-output');
  out.classList.remove('hidden');
  $('[data-report-tipo]').textContent = `Relatório ${tipo === 'pedagogico' ? 'pedagógico' : 'comportamental'}`;
  $('[data-report-aluno]').textContent = aluno.nome + ' · ' + turma.nome;
  $('[data-report-periodo]').textContent = `${periodoLabel(periodo)} · ${extensaoLabel(extensao)} · gerado em ${new Date().toLocaleDateString('pt-BR')}`;
  // Badge template
  const badge = $('#report-source-badge');
  if (badge) {
    badge.classList.remove('hidden', 'report-source-badge--ia');
    badge.classList.add('report-source-badge--template');
    badge.textContent = '📋 Gerado por template';
  }

  $('#report-stats').innerHTML = `
    <div class="report-stats__item"><span>Presença</span><strong>${sum.presencaPct}%</strong></div>
    <div class="report-stats__item"><span>Faltas</span><strong>${sum.faltas}</strong></div>
    <div class="report-stats__item"><span>Comportamento +</span><strong>${sum.compPositivo}</strong></div>
    <div class="report-stats__item"><span>Comportamento −</span><strong>${sum.compNegativo}</strong></div>
    <div class="report-stats__item"><span>Participação alta</span><strong>${sum.partAlta}</strong></div>
    <div class="report-stats__item"><span>Atividades ok</span><strong>${sum.atividadesOk}</strong></div>
    <div class="report-stats__item"><span>Média geral</span><strong>${fmtNum(mediaGeral(alunoId, turma.id), 2)}</strong></div>
  `;

  $('#report-text').value = conteudo;
  out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function textoPedagogico(aluno, turma, s, status, periodo, extensao = 'padrao') {
  const nome = aluno.nome;
  const primeiro = nome.split(' ')[0];
  const partes = [];

  partes.push(`RELATÓRIO PEDAGÓGICO — ${nome.toUpperCase()}`);
  partes.push(`Turma: ${turma.nome} · Período: ${turma.periodo} · ${periodoLabel(periodo)}`);
  partes.push(`Gerado em ${new Date().toLocaleDateString('pt-BR')}`);
  partes.push('');

  // === VERSÃO RESUMIDA — só os pontos essenciais em parágrafo único ===
  if (extensao === 'resumido') {
    const materias = turmaMaterias(turma.id);
    const mGeral = mediaGeral(aluno.id, turma.id);
    const trechos = [];
    trechos.push(`Frequência de ${s.presencaPct}% (${s.faltas} faltas no período).`);
    if (mGeral !== null) trechos.push(`Média geral acumulada: ${fmtNum(mGeral, 2)}.`);
    const totalAtiv = s.atividadesOk + s.atividadesIncomp + s.atividadesNaofez;
    if (totalAtiv > 0) trechos.push(`Atividades: ${s.atividadesOk} completas, ${s.atividadesIncomp} incompletas, ${s.atividadesNaofez} não realizadas.`);
    partes.push(`No período avaliado, ${primeiro} apresentou os seguintes indicadores: ${trechos.join(' ')}`);
    partes.push('');
    partes.push('CONCLUSÃO');
    if (status.level === 'ok') {
      partes.push(`Desempenho satisfatório. Manter acompanhamento regular.`);
    } else if (status.level === 'alert') {
      partes.push(`Pontos de atenção: ${status.reasons.join(', ')}. Recomenda-se acompanhamento próximo.`);
    } else {
      partes.push(`Quadro crítico: ${status.reasons.join(', ')}. Necessária intervenção imediata com família e coordenação.`);
    }
    return partes.join('\n');
  }

  // === VERSÃO PADRÃO ou ESTENDIDA ===
  partes.push(`No período observado, ${primeiro} apresentou frequência de ${s.presencaPct}% (${s.presentes} presenças e ${s.faltas} faltas). ${avaliaPresenca(s.presencaPct)}`);
  partes.push('');

  // Participação
  const totalPart = s.partAlta + s.partMedia + s.partBaixa;
  if (totalPart > 0) {
    const pctAlta = Math.round((s.partAlta / totalPart) * 100);
    const pctBaixa = Math.round((s.partBaixa / totalPart) * 100);
    partes.push(`Quanto à participação em sala, ${primeiro} demonstrou ${avaliaParticipacao(s.partAlta, s.partMedia, s.partBaixa, primeiro)}. Em ${pctAlta}% das aulas registradas teve participação alta, e em ${pctBaixa}% baixa.`);
  } else {
    partes.push(`Ainda não há registros suficientes de participação no período para análise consistente.`);
  }
  partes.push('');

  // Atividades
  const totalAtiv = s.atividadesOk + s.atividadesIncomp + s.atividadesNaofez;
  if (totalAtiv > 0) {
    partes.push(`Em relação ao desenvolvimento das atividades propostas, foram registrados ${s.atividadesOk} entregas completas, ${s.atividadesIncomp} incompletas e ${s.atividadesNaofez} não realizadas. ${avaliaAtividades(s.atividadesOk, s.atividadesIncomp, s.atividadesNaofez, primeiro)}`);
  } else {
    partes.push(`Não há registros formais de atividades no período avaliado.`);
  }
  partes.push('');

  // === ESTENDIDO: análise comportamental detalhada também aparece ===
  if (extensao === 'estendido') {
    const totalComp = s.compPositivo + s.compNeutro + s.compNegativo;
    if (totalComp > 0) {
      partes.push(`No aspecto comportamental, registraram-se ${totalComp} marcadores no período: ${s.compPositivo} positivos, ${s.compNeutro} neutros e ${s.compNegativo} negativos. ${avaliaComportamentoTexto(s, primeiro)}`);
      partes.push('');
    }
  }

  // Quadro de notas e médias
  const materias = turmaMaterias(turma.id);
  if (materias.length > 0) {
    partes.push('DESEMPENHO POR MATÉRIA');
    let temNota = false;
    materias.forEach(m => {
      const mediaAcc = mediaMateriaAcumulada(aluno.id, m.id);
      if (mediaAcc !== null) {
        temNota = true;
        // Estendido: mostra também as notas por bimestre
        if (extensao === 'estendido') {
          const totalBims = db.config.bimestres || 4;
          const bims = [];
          for (let b = 1; b <= totalBims; b++) {
            const mb = mediaMateriaBimestre(aluno.id, m.id, b);
            if (mb !== null) bims.push(`${b}º bim: ${fmtNum(mb, 1)}`);
          }
          partes.push(`• ${m.nome}: média ${fmtNum(mediaAcc, 1)} ${bims.length > 0 ? `(${bims.join(' · ')})` : ''}`);
        } else {
          partes.push(`• ${m.nome}: média ${fmtNum(mediaAcc, 1)}`);
        }
      }
    });
    if (!temNota) {
      partes.push('Ainda não há notas lançadas no período.');
    } else {
      const mGeral = mediaGeral(aluno.id, turma.id);
      const fa = totalFaltas(aluno.id);
      partes.push('');
      partes.push(`Média geral acumulada: ${fmtNum(mGeral, 2)}. Total de faltas no ano: ${fa.faltas} (${fmtNum(fa.pct, 0)}% das aulas registradas).`);
      partes.push(avaliaMediaGeral(mGeral, primeiro));
    }
    partes.push('');
  }

  // === ESTENDIDO: ocorrências formais também ===
  if (extensao === 'estendido') {
    const fromDate = periodoToDate(periodo);
    const ocorrencias = db.ocorrencias
      .filter(o => o.alunoId === aluno.id && (!fromDate || o.data >= fromDate))
      .sort((a, b) => a.data.localeCompare(b.data));
    if (ocorrencias.length > 0) {
      partes.push('OCORRÊNCIAS REGISTRADAS NO PERÍODO');
      ocorrencias.forEach(o => {
        partes.push(`• ${fmtDateShort(o.data)} — ${o.descricao}${o.acaoTomada ? ` Ação: ${o.acaoTomada}` : ''}`);
      });
      partes.push('');
    }
  }

  // Considerações finais
  partes.push('CONSIDERAÇÕES FINAIS');
  if (status.level === 'ok') {
    partes.push(`${primeiro} segue progredindo de forma satisfatória. Recomenda-se manter o estímulo às práticas pedagógicas atuais e propor desafios graduais que potencializem o desenvolvimento já demonstrado.`);
  } else if (status.level === 'alert') {
    partes.push(`Identificam-se pontos de atenção: ${status.reasons.join(', ')}. Sugere-se acompanhamento mais próximo nas próximas semanas, com possível conversa individual e alinhamento com a família para apoio conjunto.`);
  } else {
    partes.push(`O quadro atual demanda ação imediata. Aspectos críticos identificados: ${status.reasons.join(', ')}. Recomenda-se reunião com a família, articulação com a coordenação pedagógica e plano de intervenção individualizado.`);
  }

  // === ESTENDIDO: recomendações concretas ===
  if (extensao === 'estendido') {
    partes.push('');
    partes.push('RECOMENDAÇÕES PEDAGÓGICAS');
    const recs = [];
    if (s.presencaPct < 75) recs.push(`Acompanhar a frequência de ${primeiro} de perto, identificando as causas das ausências em diálogo com a família.`);
    if (s.atividadesNaofez >= 3) recs.push(`Estabelecer rotina de checagem da agenda no início e fim de cada aula, garantindo registro das tarefas de casa.`);
    if (s.partBaixa > s.partAlta) recs.push(`Criar oportunidades de participação em duplas ou pequenos grupos, ambientes em que ${primeiro} pode se sentir mais à vontade.`);
    const mGeralVal = mediaGeral(aluno.id, turma.id);
    if (mGeralVal !== null && mGeralVal < (db.config.mediaMinima || 6)) recs.push(`Plano de recuperação focado nas matérias com menor desempenho, com avaliações progressivas e feedback frequente.`);
    if (recs.length === 0) recs.push(`Manter as estratégias atuais que vêm trazendo bons resultados, propondo desafios graduais que estimulem o desenvolvimento.`);
    recs.forEach(r => partes.push(`• ${r}`));
  }

  if (aluno.observacao) {
    partes.push('');
    partes.push(`Observações iniciais registradas no cadastro: ${aluno.observacao}`);
  }

  return partes.join('\n');
}

function textoComportamental(aluno, turma, s, status, periodo, extensao = 'padrao') {
  const nome = aluno.nome;
  const primeiro = nome.split(' ')[0];
  const partes = [];

  partes.push(`RELATÓRIO COMPORTAMENTAL — ${nome.toUpperCase()}`);
  partes.push(`Turma: ${turma.nome} · Período: ${turma.periodo} · ${periodoLabel(periodo)}`);
  partes.push(`Gerado em ${new Date().toLocaleDateString('pt-BR')}`);
  partes.push('');

  // Ocorrências
  const fromDate = periodoToDate(periodo);
  const ocorrencias = db.ocorrencias
    .filter(o => o.alunoId === aluno.id && (!fromDate || o.data >= fromDate))
    .sort((a, b) => a.data.localeCompare(b.data));

  // === RESUMIDO ===
  if (extensao === 'resumido') {
    const totalComp = s.compPositivo + s.compNeutro + s.compNegativo;
    const linha = totalComp > 0
      ? `Registraram-se ${totalComp} marcadores comportamentais (${s.compPositivo} positivos, ${s.compNeutro} neutros, ${s.compNegativo} negativos)`
      : 'Sem registros comportamentais no período';
    partes.push(`${linha}. Ocorrências formais: ${ocorrencias.length}.`);
    partes.push('');
    partes.push('CONCLUSÃO');
    partes.push(montarConclusaoComportamental(primeiro, s, status, ocorrencias));
    return partes.join('\n');
  }

  const totalComp = s.compPositivo + s.compNeutro + s.compNegativo;
  if (totalComp > 0) {
    partes.push(`No período avaliado, foram registrados ${totalComp} marcadores comportamentais para ${primeiro}: ${s.compPositivo} positivos, ${s.compNeutro} neutros e ${s.compNegativo} negativos.`);
    partes.push('');
    partes.push(avaliaComportamentoTexto(s, primeiro));
  } else {
    partes.push(`Ainda não há registros comportamentais suficientes no período. Recomenda-se continuar o acompanhamento para análise futura.`);
  }
  partes.push('');

  // === ESTENDIDO: análise de participação e relação com aprendizado ===
  if (extensao === 'estendido') {
    const totalPart = s.partAlta + s.partMedia + s.partBaixa;
    if (totalPart > 0) {
      partes.push(`No que se refere à participação em sala, ${primeiro} demonstrou ${avaliaParticipacao(s.partAlta, s.partMedia, s.partBaixa, primeiro)}. Esse perfil de participação ${s.partBaixa > s.partAlta ? 'sugere possível timidez ou insegurança que pode ser trabalhada com atividades em duplas e pequenos grupos' : 'reflete um envolvimento saudável com a dinâmica da turma'}.`);
      partes.push('');
    }
    if (s.faltas > 0) {
      partes.push(`Foram registradas ${s.faltas} faltas no período (frequência de ${s.presencaPct}%). ${s.presencaPct < 75 ? 'A baixa frequência impacta diretamente o convívio com os colegas e a continuidade dos vínculos socioemocionais.' : 'A frequência adequada favorece o desenvolvimento das relações sociais.'}`);
      partes.push('');
    }
  }

  if (ocorrencias.length > 0) {
    partes.push('OCORRÊNCIAS REGISTRADAS NO PERÍODO');
    ocorrencias.forEach(o => {
      partes.push(`• ${fmtDateShort(o.data)} — ${o.descricao}${o.acaoTomada ? ` Ação tomada: ${o.acaoTomada}` : ''}`);
    });
    partes.push('');
  }

  // Conclusão
  partes.push('CONCLUSÃO E RECOMENDAÇÕES');
  partes.push(montarConclusaoComportamental(primeiro, s, status, ocorrencias));

  // === ESTENDIDO: plano de ação detalhado ===
  if (extensao === 'estendido') {
    partes.push('');
    partes.push('PLANO DE ACOMPANHAMENTO');
    const acoes = [];
    if (s.compNegativo >= 3) acoes.push('Estabelecer "combinados" da turma com participação ativa do(a) aluno(a), revisitando-os semanalmente.');
    if (ocorrencias.length >= 2) acoes.push('Manter registro detalhado das próximas situações para acompanhar evolução e identificar gatilhos comuns.');
    if (s.partBaixa > s.partAlta) acoes.push('Propor atividades em duplas estratégicas, escolhendo colegas com perfil acolhedor.');
    const ocorrComFamilia = ocorrencias.filter(o => /família|famila|responsáve|responsave|pais\b|mãe\b|pai\b/i.test(o.acaoTomada || '')).length;
    if (ocorrComFamilia === 0 && (status.level === 'alert' || status.level === 'crit')) {
      acoes.push('Agendar reunião com os responsáveis para alinhamento de estratégias casa-escola.');
    } else if (ocorrComFamilia > 0) {
      acoes.push('Manter o canal de comunicação aberto com a família, com atualizações periódicas sobre evolução.');
    }
    if (status.level === 'crit') acoes.push('Articular com a coordenação pedagógica para avaliar encaminhamento ao serviço de orientação educacional.');
    if (acoes.length === 0) acoes.push('Manter o reforço positivo das atitudes adequadas e o ambiente acolhedor que vêm dando bons resultados.');
    acoes.forEach(a => partes.push(`• ${a}`));
  }

  return partes.join('\n');
}

/**
 * Monta a conclusão do relatório comportamental considerando:
 * - quantidade e gravidade das ocorrências do período
 * - indicadores comportamentais (positivos x negativos)
 * - status calculado
 * Em todos os casos, se houver ocorrências, a conclusão menciona-as explicitamente.
 */
function montarConclusaoComportamental(primeiro, s, status, ocorrencias) {
  const totalOcc = ocorrencias.length;
  const totalComp = s.compPositivo + s.compNeutro + s.compNegativo;
  const pctPos = totalComp > 0 ? s.compPositivo / totalComp : 0;
  const pctNeg = totalComp > 0 ? s.compNegativo / totalComp : 0;

  // Quantas ocorrências tiveram ação tomada (sinaliza encaminhamento da família)
  const ocorrComAcao = ocorrencias.filter(o => o.acaoTomada && o.acaoTomada.trim().length > 0).length;
  const ocorrComFamilia = ocorrencias.filter(o => /família|famila|responsáve|responsave|pais\b|mãe\b|pai\b/i.test(o.acaoTomada || '')).length;

  // CASO 1: Sem ocorrências e indicadores positivos
  if (totalOcc === 0 && (status.level === 'ok' || pctPos >= 0.5)) {
    return `${primeiro} apresenta comportamento social adequado ao contexto escolar, com boa convivência e respeito às regras do grupo. Não houve ocorrências formais no período. Sugere-se manter o reforço positivo e o ambiente acolhedor que vêm dando bons resultados.`;
  }

  // CASO 2: Sem ocorrências mas com sinais de atenção nos indicadores
  if (totalOcc === 0 && status.level === 'alert') {
    return `Embora não tenham sido registradas ocorrências formais no período, ${status.reasons.join(', ')} indica${status.reasons.length === 1 ? '' : 'm'} pontos a observar. Recomenda-se diálogo individual com ${primeiro} para compreender possíveis causas e acompanhamento próximo nas próximas semanas.`;
  }

  // CASO 3: Sem ocorrências mas situação crítica nos indicadores
  if (totalOcc === 0 && status.level === 'crit') {
    return `O quadro de indicadores comportamentais merece atenção imediata: ${status.reasons.join(', ')}. Apesar de ainda não haver ocorrências formalmente registradas, recomenda-se conversa individualizada, comunicação com a família e formalização das próximas situações que merecerem documentação.`;
  }

  // CASO 4: Existem ocorrências — texto referencia explicitamente
  const partes = [];

  if (totalOcc === 1) {
    partes.push(`No período foi registrada uma ocorrência formal envolvendo ${primeiro}, descrita acima.`);
  } else {
    partes.push(`No período foram registradas ${totalOcc} ocorrências formais envolvendo ${primeiro}, detalhadas acima.`);
  }

  // Combinação ocorrências + indicadores positivos = situação isolada
  if (totalOcc <= 2 && pctPos >= 0.5 && status.level !== 'crit') {
    partes.push(`Ainda assim, ${primeiro} apresenta predominantemente atitudes positivas no dia a dia, o que sugere que ${totalOcc === 1 ? 'a situação registrada foi pontual' : 'as situações registradas foram pontuais'} e não configura${totalOcc === 1 ? '' : 'm'} um padrão consolidado. Recomenda-se manter o acompanhamento próximo, retomar com ${primeiro} as combinações da turma e reforçar as atitudes positivas observadas.`);
  }
  // Várias ocorrências ou indicadores negativos
  else if (totalOcc >= 3 || pctNeg >= 0.4 || status.level === 'crit') {
    partes.push(`O conjunto de registros (ocorrências formais e indicadores comportamentais) sinaliza uma situação que requer ação coordenada. Sugere-se:`);
    partes.push('  • Conversa individual estruturada com ' + primeiro + ', acolhendo possíveis causas (questões emocionais, familiares, dificuldades de socialização);');
    if (ocorrComFamilia === 0) {
      partes.push('  • Reunião com os responsáveis para alinhamento de estratégias casa-escola, ainda não realizada formalmente no período;');
    } else {
      partes.push('  • Continuidade do diálogo com a família, dando seguimento aos contatos já realizados;');
    }
    partes.push('  • Articulação com a coordenação pedagógica para definir um plano de mediação;');
    if (status.level === 'crit') {
      partes.push('  • Avaliação de encaminhamento ao serviço de orientação educacional ou psicopedagógico, se disponível na escola.');
    }
  }
  // Caso padrão: ocorrências moderadas
  else {
    partes.push(`Recomenda-se acompanhamento próximo nas próximas semanas, retomando com ${primeiro} o conteúdo das ocorrências de forma reflexiva e mantendo a família informada do andamento.`);
    if (ocorrComAcao < totalOcc) {
      partes.push(`Importante também documentar a ação tomada em cada ocorrência registrada, para garantir o seguimento adequado de cada situação.`);
    }
  }

  return partes.join('\n');
}

function avaliaPresenca(pct) {
  if (pct >= 95) return 'A presença é exemplar, demonstrando alto comprometimento com a rotina escolar.';
  if (pct >= 85) return 'A frequência é boa, dentro do esperado para a faixa.';
  if (pct >= 70) return 'A presença está em nível regular, mas merece atenção para evitar prejuízos pedagógicos.';
  return 'A baixa frequência é preocupante e impacta diretamente o aprendizado. Recomenda-se contato com a família.';
}
function avaliaParticipacao(alta, media, baixa, nome) {
  if (alta > media + baixa) return `engajamento ativo e iniciativa nas discussões`;
  if (media >= alta && media >= baixa) return `participação regular, contribuindo de forma equilibrada`;
  if (baixa > alta) return `pouca participação espontânea, sendo importante criar oportunidades para que ${nome} se sinta à vontade para expor ideias`;
  return 'participação dentro da média da turma';
}
function avaliaAtividades(ok, inc, naofez, nome) {
  const total = ok + inc + naofez;
  const pctOk = total === 0 ? 0 : Math.round((ok / total) * 100);
  if (pctOk >= 80) return `A entrega das atividades é consistente, refletindo organização e responsabilidade.`;
  if (pctOk >= 50) return `${nome} cumpre parte das atividades, mas há margem para maior consistência. Sugere-se acompanhamento da rotina de estudo em casa.`;
  return `O baixo índice de atividades concluídas indica dificuldade de engajamento ou organização. Importante investigar causas e oferecer suporte.`;
}
function avaliaComportamentoTexto(s, nome) {
  const total = s.compPositivo + s.compNeutro + s.compNegativo;
  if (total === 0) return '';
  const pctPos = Math.round((s.compPositivo / total) * 100);
  const pctNeg = Math.round((s.compNegativo / total) * 100);
  if (pctPos >= 60) return `${nome} demonstra atitudes positivas com frequência (${pctPos}% dos registros), incluindo cooperação, respeito aos colegas e atitudes proativas em sala.`;
  if (pctNeg >= 50) return `O elevado índice de registros negativos (${pctNeg}%) sugere dificuldade de ${nome} na regulação emocional ou no cumprimento das combinações da turma. É importante uma escuta atenta para compreender o que está por trás.`;
  if (pctNeg >= 25) return `Há registros negativos pontuais (${pctNeg}%) que merecem atenção, embora não configurem padrão consolidado. Sugere-se acompanhamento próximo nas próximas semanas.`;
  return `O comportamento de ${nome} é predominantemente neutro, sem destaques negativos relevantes.`;
}
function avaliaMediaGeral(media, nome) {
  if (media === null) return '';
  const min = db.config.mediaMinima || 6.0;
  if (media >= min + 2) return `Os resultados acadêmicos de ${nome} são consistentemente acima da média esperada, refletindo dedicação e bom aproveitamento dos conteúdos trabalhados.`;
  if (media >= min + 1) return `${nome} apresenta desempenho acadêmico bom, dentro do esperado para a etapa, com indicadores positivos de aprendizagem.`;
  if (media >= min) return `O desempenho acadêmico está dentro do mínimo exigido, mas há espaço para evolução. Recomenda-se reforço dos conteúdos em que houver maior dificuldade.`;
  if (media >= min - 1) return `${nome} apresenta resultados acadêmicos abaixo do esperado, indicando lacunas de aprendizagem que precisam ser endereçadas com apoio direcionado.`;
  return `O desempenho acadêmico atual de ${nome} é preocupante e requer plano de recuperação imediato. Sugere-se reforço escolar, acompanhamento individualizado e diálogo com a família.`;
}

/* Copiar relatório */
$('[data-action="copy-report"]').addEventListener('click', () => {
  const txt = $('#report-text').value;
  navigator.clipboard.writeText(txt).then(() => toast('Texto copiado', 'sage'));
});

/* Exportar PDF (jsPDF) */
$('[data-action="export-pdf"]').addEventListener('click', () => {
  const text = $('#report-text').value;
  const tipo = $('[data-report-tipo]').textContent;
  const aluno = $('[data-report-aluno]').textContent;
  exportToPDF(tipo, aluno, text);
});

function exportToPDF(titulo, subtitulo, texto) {
  if (!window.jspdf) { toast('Biblioteca PDF não carregada', 'clay'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  const margin = 56;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const maxW = pageW - margin * 2;

  // Header colorido com marca
  doc.setFillColor(184, 75, 38);
  doc.rect(0, 0, pageW, 28, 'F');
  doc.setTextColor(255, 251, 245);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('CLASSCONTROL', margin, 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(new Date().toLocaleDateString('pt-BR'), pageW - margin, 18, { align: 'right' });

  let y = 56;

  // Cabeçalho institucional (escola, cidade, ano letivo, professor)
  const turma = state.turmaId ? db.turmas.find(t => t.id === state.turmaId) : null;
  const escola = turma ? turmaEscola(turma.id) : null;
  const cabecalho = montarCabecalhoInstitucional(escola);
  if (cabecalho.length > 0) {
    doc.setTextColor(31, 23, 20);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(cabecalho[0], pageW / 2, y, { align: 'center' });
    y += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(107, 93, 84);
    for (let i = 1; i < cabecalho.length; i++) {
      doc.text(cabecalho[i], pageW / 2, y, { align: 'center' });
      y += 12;
    }
    // Separador fino institucional
    doc.setDrawColor(217, 202, 176);
    doc.setLineWidth(0.5);
    doc.line(margin, y + 4, pageW - margin, y + 4);
    y += 22;
  } else {
    y = 70;
  }

  // Título do relatório
  doc.setTextColor(31, 23, 20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(titulo, margin, y);
  y += 22;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(107, 93, 84);
  doc.text(subtitulo, margin, y);
  y += 24;

  // separador
  doc.setDrawColor(217, 202, 176);
  doc.setLineWidth(0.6);
  doc.line(margin, y, pageW - margin, y);
  y += 22;

  // Corpo
  doc.setTextColor(31, 23, 20);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'normal');

  const lines = doc.splitTextToSize(texto, maxW);
  for (const line of lines) {
    if (y > pageH - 60) {
      doc.addPage();
      y = 70;
    }
    if (/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ ]{6,}/.test(line.trim())) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(11);
    }
    doc.text(line, margin, y);
    y += 16;
  }

  // Footer
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(154, 138, 126);
    doc.text(`Página ${i} de ${pageCount} · ClassControl`, pageW / 2, pageH - 24, { align: 'center' });
  }

  const fileName = (titulo + ' - ' + subtitulo).replace(/[^\w\s-]/g, '').replace(/\s+/g, '_').slice(0, 60) + '.pdf';
  doc.save(fileName);
  toast('PDF exportado!', 'sage');
}

/* ============= 13. OCORRÊNCIAS ============= */
$('[data-action="new-ocorrencia"]').addEventListener('click', () => openOcorrenciaModal());

window.openOcorrenciaModal = function(ocorrenciaId = null) {
  const o = ocorrenciaId ? db.ocorrencias.find(x => x.id === ocorrenciaId) : null;
  const alunos = turmaAlunos(state.turmaId);
  if (alunos.length === 0) { toast('Cadastre alunos antes', 'clay'); return; }

  openModal(`
    <h2>${o ? 'Editar ocorrência' : 'Nova ocorrência'}</h2>
    <p class="modal__sub">Use para registros formais que merecem documentação.</p>
    <form onsubmit="return saveOcorrencia(event, ${o ? `'${o.id}'` : 'null'})">
      <label class="field">
        <span>Aluno</span>
        <select name="alunoId" required>
          ${alunos.map(a => `<option value="${a.id}" ${o?.alunoId === a.id ? 'selected' : ''}>${escape(a.nome)}</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>Data</span>
        <input type="date" name="data" required value="${o?.data || today()}" />
      </label>
      <label class="field">
        <span>Descrição</span>
        <textarea name="descricao" required placeholder="Descreva objetivamente o ocorrido...">${o ? escape(o.descricao) : ''}</textarea>
      </label>
      <label class="field">
        <span>Ação tomada</span>
        <textarea name="acaoTomada" placeholder="Ex: conversa individual, comunicado à família, encaminhamento à coordenação...">${o ? escape(o.acaoTomada || '') : ''}</textarea>
      </label>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost btn--sm" onclick="closeModal()">Cancelar</button>
        <button type="submit" class="btn btn--primary btn--sm">${o ? 'Salvar' : 'Registrar'}</button>
      </div>
    </form>
  `);
};

window.saveOcorrencia = function(e, ocId) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = {
    alunoId: fd.get('alunoId').toString(),
    data: fd.get('data').toString(),
    descricao: fd.get('descricao').toString().trim(),
    acaoTomada: fd.get('acaoTomada').toString().trim()
  };
  if (ocId) {
    Object.assign(db.ocorrencias.find(x => x.id === ocId), data);
    toast('Ocorrência atualizada', 'sage');
  } else {
    db.ocorrencias.push({ id: uid(), turmaId: state.turmaId, ...data, ts: Date.now() });
    toast('Ocorrência registrada', 'sage');
  }
  saveDB();
  closeModal();
  renderOcorrencias();
  return false;
};

window.deleteOcorrencia = function(id) {
  if (!confirm('Excluir esta ocorrência?')) return;
  db.ocorrencias = db.ocorrencias.filter(o => o.id !== id);
  saveDB();
  renderOcorrencias();
  toast('Ocorrência excluída', 'clay');
};

function renderOcorrencias() {
  const list = $('#ocorrencias-list');
  const ocs = db.ocorrencias.filter(o => o.turmaId === state.turmaId).sort((a, b) => b.data.localeCompare(a.data));
  if (ocs.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__art">📋</div>
        <h3>Nenhuma ocorrência registrada</h3>
        <p>Use ocorrências para documentar formalmente situações que mereçam atenção.</p>
        <button class="btn btn--primary btn--sm" onclick="openOcorrenciaModal()">Nova ocorrência</button>
      </div>`;
    return;
  }
  list.innerHTML = ocs.map(o => {
    const aluno = db.alunos.find(a => a.id === o.alunoId);
    return `
      <article class="ocorrencia-card">
        <div class="ocorrencia-card__head">
          <div>
            <strong>${aluno ? escape(aluno.nome) : 'Aluno removido'}</strong>
            <span> · ${fmtDateLong(o.data)}</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn--ghost btn--sm" onclick="openOcorrenciaModal('${o.id}')">Editar</button>
            <button class="btn btn--danger btn--sm" onclick="deleteOcorrencia('${o.id}')">Excluir</button>
          </div>
        </div>
        <div class="ocorrencia-card__body">${escape(o.descricao)}</div>
        ${o.acaoTomada ? `<div class="ocorrencia-card__action"><strong>Ação tomada:</strong> ${escape(o.acaoTomada)}</div>` : ''}
      </article>
    `;
  }).join('');
}

/* ============= 14. ALUNO — Linha do tempo ============= */
function renderAluno() {
  const aluno = db.alunos.find(a => a.id === state.alunoId); if (!aluno) { navigate('turmas'); return; }
  const turma = db.turmas.find(t => t.id === aluno.turmaId);
  state.turmaId = turma.id;

  $('[data-aluno-nome]').textContent = aluno.nome;
  $('[data-aluno-turma]').textContent = turma.nome + ' · ' + turma.periodo;

  const status = computeStatus(aluno.id);
  const pill = $('[data-aluno-status]');
  pill.textContent = status.label;
  pill.className = 'status-pill status-pill--' + status.level;

  // KPIs do aluno
  const sum = alunoSummary(aluno.id);
  const mGeral = mediaGeral(aluno.id, turma.id);
  const mGeralColor = mGeral === null ? 'var(--ink-3)' : (mediaClass(mGeral) === 'bad' ? 'var(--rust)' : (mediaClass(mGeral) === 'mid' ? 'var(--mustard)' : 'var(--sage)'));
  $('#aluno-summary').innerHTML = `
    <div class="stat-card">
      <p class="stat-card__label">Média geral</p>
      <div class="stat-card__value" style="color:${mGeralColor};">${fmtNum(mGeral, 2)}</div>
      <p class="stat-card__hint">acumulada das matérias</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Presença</p>
      <div class="stat-card__value">${sum.presencaPct}%</div>
      <p class="stat-card__hint">${sum.presentes} presenças · ${sum.faltas} faltas</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Comportamento</p>
      <div class="stat-card__value" style="color:var(--sage)">${sum.compPositivo}<span style="font-size:0.9rem;color:var(--ink-3)"> / ${sum.compNegativo}</span></div>
      <p class="stat-card__hint">positivos / negativos</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Participação</p>
      <div class="stat-card__value">${sum.partAlta}<span style="font-size:0.9rem;color:var(--ink-3)"> / ${sum.partBaixa}</span></div>
      <p class="stat-card__hint">alta / baixa</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Atividades</p>
      <div class="stat-card__value">${sum.atividadesOk}<span style="font-size:0.9rem;color:var(--ink-3)"> / ${sum.atividadesNaofez}</span></div>
      <p class="stat-card__hint">ok / não fez</p>
    </div>
  `;

  renderTimeline();
}

$$('[data-tl]').forEach(c => {
  c.addEventListener('click', () => {
    state.tlFilter = c.dataset.tl;
    $$('[data-tl]').forEach(b => b.classList.toggle('is-active', b.dataset.tl === state.tlFilter));
    renderTimeline();
  });
});

function renderTimeline() {
  const aluno = db.alunos.find(a => a.id === state.alunoId); if (!aluno) return;
  const fromDate = state.tlFilter === 'semana' ? daysAgoIso(7)
                : state.tlFilter === 'mes' ? daysAgoIso(30)
                : state.tlFilter === 'bimestre' ? daysAgoIso(60)
                : null;

  const regs = alunoRegistros(aluno.id).filter(r => !fromDate || r.data >= fromDate);
  const ocs = db.ocorrencias.filter(o => o.alunoId === aluno.id && (!fromDate || o.data >= fromDate));

  // agrupar por data
  const grouped = {};
  regs.forEach(r => { (grouped[r.data] = grouped[r.data] || { regs: [], ocs: [] }).regs.push(r); });
  ocs.forEach(o => { (grouped[o.data] = grouped[o.data] || { regs: [], ocs: [] }).ocs.push(o); });

  const dates = Object.keys(grouped).sort((a, b) => b.localeCompare(a));
  const tl = $('#timeline');

  if (dates.length === 0) {
    tl.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__art">📅</div>
        <h3>Nenhum registro neste período</h3>
        <p>Tente ampliar o filtro ou comece a registrar no Modo Aula.</p>
      </div>`;
    return;
  }

  const labels = {
    presenca: { presente: 'Presente', falta: 'Falta' },
    comportamento: { positivo: 'Positivo', neutro: 'Neutro', negativo: 'Negativo' },
    participacao: { alta: 'Alta', media: 'Média', baixa: 'Baixa' },
    atividade: { completo: 'Completo', incompleto: 'Incompleto', naofez: 'Não fez' }
  };
  const colorOf = (tipo, valor) => {
    const goodVals = ['presente', 'positivo', 'alta', 'completo'];
    const badVals  = ['falta', 'negativo', 'baixa', 'naofez'];
    if (goodVals.includes(valor)) return 'sage';
    if (badVals.includes(valor)) return 'clay';
    return 'mustard';
  };
  const tipoLabel = { presenca: 'Presença', comportamento: 'Comportamento', participacao: 'Participação', atividade: 'Atividade' };

  tl.innerHTML = dates.map(d => {
    const item = grouped[d];
    const pills = item.regs.map(r => `
      <span class="tl-pill tl-pill--${colorOf(r.tipo, r.valor)}">
        <span class="tl-pill__label">${tipoLabel[r.tipo]}:</span> ${labels[r.tipo][r.valor] || r.valor}
      </span>
    `).join('');
    const ocsHTML = item.ocs.map(o => `
      <div class="tl-occ">
        <strong>Ocorrência</strong>
        ${escape(o.descricao)}
        ${o.acaoTomada ? `<div style="margin-top:4px;color:var(--ink-3);font-size:0.85rem;"><em>Ação:</em> ${escape(o.acaoTomada)}</div>` : ''}
      </div>
    `).join('');

    return `
      <div class="timeline-day">
        <h4 class="timeline-day__date">${fmtDateLong(d)}</h4>
        <div class="timeline-day__entries">${pills}</div>
        ${ocsHTML}
      </div>
    `;
  }).join('');
}

/* ============= 15. MODAIS ============= */
function openModal(html) {
  $('#modal').innerHTML = html;
  $('#modal-root').classList.remove('hidden');
  setTimeout(() => $('#modal input, #modal select, #modal textarea')?.focus(), 60);
}
function closeModal() {
  $('#modal-root').classList.add('hidden');
  $('#modal').innerHTML = '';
}
window.closeModal = closeModal;
$$('[data-modal-close]').forEach(el => el.addEventListener('click', closeModal));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

/* =========================================================
   ============   NOTAS / MÉDIAS   ==========================
   ========================================================= */

function turmaMaterias(turmaId) {
  return db.materias.filter(m => m.turmaId === turmaId).slice().sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
}

function notasDoAluno(alunoId, materiaId = null, bimestre = null) {
  return db.notas.filter(n =>
    n.alunoId === alunoId &&
    (materiaId === null || n.materiaId === materiaId) &&
    (bimestre === null || n.bimestre === bimestre)
  );
}

/**
 * Média de uma matéria em um bimestre específico (ponderada se houver pesos).
 * Retorna null se não houver notas.
 */
function mediaMateriaBimestre(alunoId, materiaId, bimestre) {
  const ns = notasDoAluno(alunoId, materiaId, bimestre);
  if (ns.length === 0) return null;
  let totalPeso = 0, soma = 0;
  ns.forEach(n => {
    const peso = Number(n.peso) || 1;
    soma += Number(n.valor) * peso;
    totalPeso += peso;
  });
  return totalPeso === 0 ? null : soma / totalPeso;
}

/**
 * Média acumulada de uma matéria (média das médias bimestrais lançadas).
 */
function mediaMateriaAcumulada(alunoId, materiaId) {
  const totalBims = db.config.bimestres || 4;
  const medias = [];
  for (let b = 1; b <= totalBims; b++) {
    const m = mediaMateriaBimestre(alunoId, materiaId, b);
    if (m !== null) medias.push(m);
  }
  if (medias.length === 0) return null;
  return medias.reduce((a, b) => a + b, 0) / medias.length;
}

/**
 * Média geral do aluno (média de todas as matérias acumuladas).
 */
function mediaGeral(alunoId, turmaId) {
  const materias = turmaMaterias(turmaId);
  const medias = [];
  materias.forEach(m => {
    const med = mediaMateriaAcumulada(alunoId, m.id);
    if (med !== null) medias.push(med);
  });
  if (medias.length === 0) return null;
  return medias.reduce((a, b) => a + b, 0) / medias.length;
}

/**
 * Total de faltas do aluno e percentual sobre presenças+faltas registradas.
 */
function totalFaltas(alunoId) {
  const presencas = db.registros.filter(r => r.alunoId === alunoId && r.tipo === 'presenca');
  const faltas = presencas.filter(r => r.valor === 'falta').length;
  const presentes = presencas.filter(r => r.valor === 'presente').length;
  const total = faltas + presentes;
  const pct = total === 0 ? 0 : (faltas / total) * 100;
  return { faltas, presentes, total, pct };
}

function notaClass(valor) {
  if (valor === null || valor === undefined || isNaN(valor)) return '';
  const min = db.config.mediaMinima || 6.0;
  if (valor >= min + 2) return 'good';
  if (valor >= min) return 'mid';
  return 'bad';
}
function mediaClass(valor) {
  if (valor === null || valor === undefined || isNaN(valor)) return '';
  const min = db.config.mediaMinima || 6.0;
  if (valor >= min + 1) return 'good';
  if (valor >= min) return 'mid';
  return 'bad';
}
function fmtNum(v, dec = 1) {
  if (v === null || v === undefined || isNaN(v)) return '—';
  return Number(v).toFixed(dec).replace('.', ',');
}

/* ============= ABA NOTAS ============= */
function renderNotas() {
  const turma = db.turmas.find(t => t.id === state.turmaId);
  if (!turma) return;
  const alunos = turmaAlunos(turma.id).slice().sort((a, b) => a.nome.localeCompare(b.nome));
  const materias = turmaMaterias(turma.id);

  // Selects: bimestre e matéria
  const selBim = $('#notas-bimestre');
  const selMat = $('#notas-materia');
  const totalBims = db.config.bimestres || 4;
  const bimAtual = state.notasBimestre || db.config.bimestreAtual || 1;
  const matAtual = state.notasMateria || (materias[0]?.id || '');

  selBim.innerHTML = '';
  for (let b = 1; b <= totalBims; b++) {
    const opt = document.createElement('option');
    opt.value = b;
    opt.textContent = `${b}º ${totalBims === 2 ? 'semestre' : (totalBims === 3 ? 'trimestre' : 'bimestre')}`;
    if (b === bimAtual) opt.selected = true;
    selBim.appendChild(opt);
  }
  selMat.innerHTML = materias.length === 0
    ? '<option value="">— Nenhuma matéria configurada —</option>'
    : materias.map(m => `<option value="${m.id}" ${m.id === matAtual ? 'selected' : ''}>${escape(m.nome)}</option>`).join('');

  // bind change
  selBim.onchange = () => { state.notasBimestre = Number(selBim.value); renderNotas(); };
  selMat.onchange = () => { state.notasMateria = selMat.value; renderNotas(); };

  const wrap = $('#notas-table-wrap');

  if (alunos.length === 0) {
    wrap.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__art">📝</div>
        <h3>Nenhum aluno cadastrado nesta turma</h3>
        <p>Adicione alunos antes de lançar notas.</p>
      </div>`;
    return;
  }
  if (materias.length === 0) {
    wrap.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__art">📚</div>
        <h3>Nenhuma matéria configurada</h3>
        <p>Vá em <strong>Configurações → Turma e Matérias</strong> para cadastrar as matérias desta turma.</p>
        <button class="btn btn--primary btn--sm" onclick="navigate('settings')">Abrir configurações</button>
      </div>`;
    return;
  }

  const materiaId = matAtual;
  const bimestre = bimAtual;

  // Tabela: aluno | nota1 | nota2 | nota3 | + (até N avaliações) | média
  const MAX_AVS = Number(db.config.avaliacoesPorBim) || 4;
  let html = '<table class="notas-table"><thead><tr><th>Aluno</th>';
  for (let i = 1; i <= MAX_AVS; i++) {
    html += `<th>Av. ${i}</th>`;
  }
  html += '<th>Média</th></tr></thead><tbody>';

  alunos.forEach(a => {
    const ns = notasDoAluno(a.id, materiaId, bimestre).slice().sort((x, y) => (x.ts || 0) - (y.ts || 0));
    const media = mediaMateriaBimestre(a.id, materiaId, bimestre);

    html += `<tr><td><div class="cell-aluno">
      <div class="avatar" onclick="navigate('aluno',{alunoId:'${a.id}'})">${initials(a.nome)}</div>
      <strong>${escape(a.nome)}</strong>
    </div></td>`;

    for (let i = 0; i < MAX_AVS; i++) {
      const n = ns[i];
      const val = n ? n.valor : '';
      const cls = n ? `nota-input--${notaClass(n.valor)}` : '';
      html += `<td><input type="number" class="nota-input ${cls}"
                  data-aluno="${a.id}" data-materia="${materiaId}" data-bim="${bimestre}" data-idx="${i}"
                  value="${val !== '' ? val : ''}" min="0" max="10" step="0.1"
                  placeholder="—" /></td>`;
    }
    html += `<td class="media-cell media-cell--${mediaClass(media)}">${fmtNum(media)}</td>`;
    html += '</tr>';
  });

  html += '</tbody></table>';
  wrap.innerHTML = html;

  wireNotasTable();
}

let _notasWired = false;
function wireNotasTable() {
  const wrap = $('#notas-table-wrap');
  if (_notasWired) return;
  _notasWired = true;

  // Save on blur ou enter
  wrap.addEventListener('change', (e) => {
    const inp = e.target.closest('.nota-input'); if (!inp) return;
    saveNotaFromInput(inp);
  });
  wrap.addEventListener('keydown', (e) => {
    const inp = e.target.closest('.nota-input'); if (!inp) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      saveNotaFromInput(inp);
      // Pula pro próximo input
      const inputs = $$('.nota-input', wrap);
      const idx = inputs.indexOf(inp);
      if (idx >= 0 && idx + 1 < inputs.length) inputs[idx + 1].focus();
    }
  });
}

function saveNotaFromInput(inp) {
  const alunoId = inp.dataset.aluno;
  const materiaId = inp.dataset.materia;
  const bimestre = Number(inp.dataset.bim);
  const idx = Number(inp.dataset.idx);
  let valor = inp.value.trim().replace(',', '.');

  // Pega notas existentes desse aluno/materia/bim ordenadas
  const existing = notasDoAluno(alunoId, materiaId, bimestre).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const target = existing[idx];

  if (valor === '') {
    // Vazio: deletar a nota se existir
    if (target) {
      db.notas = db.notas.filter(n => n.id !== target.id);
      saveDB();
      inp.className = 'nota-input';
    }
    refreshMediaCell(inp);
    return;
  }

  const num = Number(valor);
  if (isNaN(num) || num < 0 || num > 10) {
    toast('Nota deve estar entre 0 e 10', 'clay');
    inp.value = target ? target.valor : '';
    return;
  }

  if (target) {
    target.valor = num;
    target.ts = Date.now();
  } else {
    const turma = db.alunos.find(a => a.id === alunoId)?.turmaId;
    db.notas.push({
      id: uid(),
      alunoId, turmaId: turma, materiaId,
      bimestre, valor: num, peso: 1,
      descricao: `Avaliação ${idx + 1}`,
      data: today(),
      ts: Date.now()
    });
  }
  saveDB();
  inp.className = 'nota-input nota-input--' + notaClass(num);
  refreshMediaCell(inp);
}

function refreshMediaCell(inp) {
  const row = inp.closest('tr');
  if (!row) return;
  const alunoId = inp.dataset.aluno;
  const materiaId = inp.dataset.materia;
  const bimestre = Number(inp.dataset.bim);
  const media = mediaMateriaBimestre(alunoId, materiaId, bimestre);
  const cell = row.querySelector('.media-cell');
  if (cell) {
    cell.textContent = fmtNum(media);
    cell.className = 'media-cell media-cell--' + mediaClass(media);
  }
}

/* ============= ABA BOLETIM ============= */
function renderBoletim() {
  const turma = db.turmas.find(t => t.id === state.turmaId); if (!turma) return;
  const alunos = turmaAlunos(turma.id).slice().sort((a, b) => a.nome.localeCompare(b.nome));
  const materias = turmaMaterias(turma.id);

  // Filtros de bimestre
  const totalBims = db.config.bimestres || 4;
  const bolBim = state.bolBim || 'all';
  const filtersDiv = $('[data-bol-bim]')?.parentElement;
  if (filtersDiv) {
    filtersDiv.innerHTML =
      `<button class="chip ${bolBim === 'all' ? 'is-active' : ''}" data-bol-bim="all">Acumulado</button>` +
      Array.from({ length: totalBims }, (_, i) => i + 1).map(b =>
        `<button class="chip ${bolBim == b ? 'is-active' : ''}" data-bol-bim="${b}">${b}º bim.</button>`
      ).join('');
    $$('[data-bol-bim]').forEach(c => {
      c.onclick = () => { state.bolBim = c.dataset.bolBim === 'all' ? 'all' : Number(c.dataset.bolBim); renderBoletim(); };
    });
  }

  // Summary cards
  const aprovados = alunos.filter(a => {
    const m = mediaGeral(a.id, turma.id);
    return m !== null && m >= (db.config.mediaMinima || 6.0);
  }).length;
  const reprovados = alunos.filter(a => {
    const m = mediaGeral(a.id, turma.id);
    return m !== null && m < (db.config.mediaMinima || 6.0);
  }).length;
  const totalFaltasTurma = alunos.reduce((acc, a) => acc + totalFaltas(a.id).faltas, 0);
  const mediaTurma = (() => {
    const ms = alunos.map(a => mediaGeral(a.id, turma.id)).filter(m => m !== null);
    if (ms.length === 0) return null;
    return ms.reduce((a, b) => a + b, 0) / ms.length;
  })();

  $('#boletim-summary').innerHTML = `
    <div class="stat-card">
      <p class="stat-card__label">Média da turma</p>
      <div class="stat-card__value">${fmtNum(mediaTurma, 2)}</div>
      <p class="stat-card__hint">média geral</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Aprovados</p>
      <div class="stat-card__value" style="color:var(--sage);">${aprovados}</div>
      <p class="stat-card__hint">de ${alunos.length} alunos</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Em risco</p>
      <div class="stat-card__value" style="color:var(--rust);">${reprovados}</div>
      <p class="stat-card__hint">média abaixo de ${fmtNum(db.config.mediaMinima || 6, 1)}</p>
    </div>
    <div class="stat-card">
      <p class="stat-card__label">Faltas totais</p>
      <div class="stat-card__value">${totalFaltasTurma}</div>
      <p class="stat-card__hint">acumulado da turma</p>
    </div>
  `;

  const wrap = $('#boletim-table-wrap');

  if (alunos.length === 0 || materias.length === 0) {
    wrap.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__art">📋</div>
        <h3>Boletim vazio</h3>
        <p>${alunos.length === 0 ? 'Cadastre alunos' : 'Cadastre matérias em Configurações'} para gerar o boletim.</p>
      </div>`;
    return;
  }

  // Função pra pegar média conforme filtro
  const getMedia = (alunoId, materiaId) => {
    if (bolBim === 'all') return mediaMateriaAcumulada(alunoId, materiaId);
    return mediaMateriaBimestre(alunoId, materiaId, Number(bolBim));
  };

  let html = '<table class="boletim-table"><thead><tr><th>Aluno</th>';
  materias.forEach(m => html += `<th>${escape(m.nome).slice(0, 14)}</th>`);
  html += '<th>Média</th><th>Faltas</th><th>Situação</th></tr></thead><tbody>';

  alunos.forEach(a => {
    html += `<tr><td onclick="navigate('aluno',{alunoId:'${a.id}'})"><strong>${escape(a.nome)}</strong></td>`;
    let mediasAluno = [];
    materias.forEach(m => {
      const med = getMedia(a.id, m.id);
      if (med !== null) mediasAluno.push(med);
      const cls = med === null ? 'bolet-empty' : 'bolet-cell-' + (mediaClass(med) === 'bad' ? 'bad' : 'good');
      html += `<td class="${cls}">${fmtNum(med)}</td>`;
    });
    const mediaG = mediasAluno.length > 0 ? mediasAluno.reduce((x, y) => x + y, 0) / mediasAluno.length : null;
    const f = totalFaltas(a.id);
    const minMedia = db.config.mediaMinima || 6.0;
    const maxFaltas = db.config.faltasMaxPct || 25;
    let situacao, situacaoCls;
    if (mediaG === null) { situacao = '—'; situacaoCls = 'alert'; }
    else if (mediaG >= minMedia && f.pct <= maxFaltas) { situacao = 'Aprovado'; situacaoCls = 'ok'; }
    else if (mediaG < minMedia - 1 || f.pct > maxFaltas) { situacao = 'Reprovado'; situacaoCls = 'crit'; }
    else { situacao = 'Atenção'; situacaoCls = 'alert'; }

    const mclass = mediaG === null ? 'bolet-empty' : 'bolet-cell-' + (mediaClass(mediaG) === 'bad' ? 'bad' : 'good');
    html += `<td class="${mclass}"><strong>${fmtNum(mediaG)}</strong></td>`;
    html += `<td>${f.faltas} <span style="color:var(--ink-4);font-size:0.78rem;">(${fmtNum(f.pct, 0)}%)</span></td>`;
    html += `<td><span class="bolet-situacao bolet-situacao--${situacaoCls}">${situacao}</span></td>`;
    html += '</tr>';
  });
  html += '</tbody></table>';
  wrap.innerHTML = html;
}

/* Exportar boletim em PDF */
function exportBoletimToPDF() {
  if (!window.jspdf) { toast('Biblioteca PDF não carregada', 'clay'); return; }
  const turma = db.turmas.find(t => t.id === state.turmaId); if (!turma) return;
  const alunos = turmaAlunos(turma.id).slice().sort((a, b) => a.nome.localeCompare(b.nome));
  const materias = turmaMaterias(turma.id);
  const bolBim = state.bolBim || 'all';
  const getMedia = (aId, mId) => bolBim === 'all'
    ? mediaMateriaAcumulada(aId, mId)
    : mediaMateriaBimestre(aId, mId, Number(bolBim));

  const { jsPDF } = window.jspdf;
  // Landscape para caber as colunas
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });
  const margin = 36;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();

  // Header
  doc.setFillColor(184, 75, 38);
  doc.rect(0, 0, pageW, 28, 'F');
  doc.setTextColor(255, 251, 245);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('CLASSCONTROL · BOLETIM', margin, 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(new Date().toLocaleDateString('pt-BR'), pageW - margin, 18, { align: 'right' });

  // Cabeçalho institucional centralizado
  const escola = turmaEscola(turma.id);
  const cabecalho = montarCabecalhoInstitucional(escola);
  let yh = 50;
  if (cabecalho.length > 0) {
    doc.setTextColor(31, 23, 20);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(cabecalho[0], pageW / 2, yh, { align: 'center' });
    yh += 12;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(107, 93, 84);
    for (let i = 1; i < cabecalho.length; i++) {
      doc.text(cabecalho[i], pageW / 2, yh, { align: 'center' });
      yh += 11;
    }
    doc.setDrawColor(217, 202, 176);
    doc.setLineWidth(0.5);
    doc.line(margin, yh + 2, pageW - margin, yh + 2);
    yh += 14;
  }

  // Título
  doc.setTextColor(31, 23, 20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`${turma.nome} — ${turma.periodo}`, margin, yh + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(107, 93, 84);
  const periodoLabel = bolBim === 'all' ? 'Acumulado do ano' : `${bolBim}º bimestre`;
  doc.text(periodoLabel, pageW - margin, yh + 4, { align: 'right' });

  // Tabela
  let y = yh + 22;
  const headers = ['Aluno', ...materias.map(m => m.nome.slice(0, 12)), 'Média', 'Faltas', 'Situação'];
  const colCount = headers.length;
  const tableW = pageW - margin * 2;
  const colW0 = 130; // aluno
  const colWLast = 70; // situação
  const remaining = tableW - colW0 - colWLast - 60 - 60; // média, faltas
  const colWMat = remaining / materias.length;

  function colX(i) {
    if (i === 0) return margin;
    if (i <= materias.length) return margin + colW0 + colWMat * (i - 1);
    if (i === colCount - 3) return margin + colW0 + colWMat * materias.length; // média
    if (i === colCount - 2) return margin + colW0 + colWMat * materias.length + 60; // faltas
    return pageW - margin - colWLast; // situação
  }

  // Header row
  doc.setFillColor(250, 241, 223);
  doc.rect(margin, y, tableW, 22, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(107, 93, 84);
  headers.forEach((h, i) => {
    const x = colX(i) + (i === 0 ? 6 : 4);
    doc.text(h.toUpperCase(), x, y + 14);
  });
  y += 22;

  // Rows
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(31, 23, 20);

  alunos.forEach((a, idx) => {
    if (y > pageH - 50) {
      doc.addPage();
      y = 60;
    }
    if (idx % 2 === 0) {
      doc.setFillColor(254, 249, 240);
      doc.rect(margin, y, tableW, 20, 'F');
    }
    doc.setTextColor(31, 23, 20);
    doc.setFont('helvetica', 'bold');
    doc.text(a.nome.slice(0, 28), colX(0) + 6, y + 13);

    doc.setFont('helvetica', 'normal');
    let medias = [];
    materias.forEach((m, i) => {
      const v = getMedia(a.id, m.id);
      if (v !== null) medias.push(v);
      doc.setTextColor(v === null ? 154 : (v < (db.config.mediaMinima || 6) ? 168 : 31), v === null ? 138 : (v < (db.config.mediaMinima || 6) ? 46 : 23), v === null ? 126 : (v < (db.config.mediaMinima || 6) ? 31 : 20));
      doc.text(fmtNum(v), colX(i + 1) + colWMat / 2, y + 13, { align: 'center' });
    });

    const mediaG = medias.length > 0 ? medias.reduce((x, y) => x + y, 0) / medias.length : null;
    doc.setTextColor(31, 23, 20);
    doc.setFont('helvetica', 'bold');
    doc.text(fmtNum(mediaG), colX(colCount - 3) + 30, y + 13, { align: 'center' });

    const f = totalFaltas(a.id);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(107, 93, 84);
    doc.text(`${f.faltas} (${fmtNum(f.pct, 0)}%)`, colX(colCount - 2) + 30, y + 13, { align: 'center' });

    // Situação
    const min = db.config.mediaMinima || 6.0;
    const maxF = db.config.faltasMaxPct || 25;
    let sit;
    if (mediaG === null) sit = '—';
    else if (mediaG >= min && f.pct <= maxF) sit = 'Aprovado';
    else if (mediaG < min - 1 || f.pct > maxF) sit = 'Reprovado';
    else sit = 'Atenção';

    if (sit === 'Aprovado') doc.setTextColor(107, 142, 90);
    else if (sit === 'Reprovado') doc.setTextColor(168, 46, 31);
    else doc.setTextColor(184, 134, 11);
    doc.setFont('helvetica', 'bold');
    doc.text(sit, pageW - margin - colWLast / 2, y + 13, { align: 'center' });

    y += 20;
  });

  // Footer
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(154, 138, 126);
    doc.text(`Página ${i} de ${pageCount} · ClassControl · ${turma.nome}`, pageW / 2, pageH - 16, { align: 'center' });
  }

  doc.save(`Boletim_${turma.nome.replace(/\s+/g, '_')}_${periodoLabel.replace(/\s+/g, '_')}.pdf`);
  toast('Boletim exportado!', 'sage');
}

/* =========================================================
   ============   CONFIGURAÇÕES   ===========================
   ========================================================= */

let _settingsTurmaId = null;

function openSettings() {
  navigate('settings');
}
function renderSettings() {
  // Preenche selects e campos com config atual
  const turmas = userTurmas();
  const sel = $('#set-turma-select');
  if (turmas.length === 0) {
    sel.innerHTML = '<option value="">Nenhuma turma cadastrada</option>';
  } else {
    sel.innerHTML = turmas.map(t => `<option value="${t.id}">${escape(t.nome)} · ${t.periodo}</option>`).join('');
    if (!_settingsTurmaId || !turmas.find(t => t.id === _settingsTurmaId)) {
      _settingsTurmaId = state.turmaId && turmas.find(t => t.id === state.turmaId) ? state.turmaId : turmas[0].id;
    }
    sel.value = _settingsTurmaId;
  }
  sel.onchange = () => { _settingsTurmaId = sel.value; renderMateriasList(); };

  // Calendário e notas
  $('#set-bimestres').value = String(db.config.bimestres || 4);
  rebuildBimAtualSelect();
  $('#set-bimestres').onchange = () => rebuildBimAtualSelect();
  $('#set-bimestre-atual').value = String(db.config.bimestreAtual || 1);
  $('#set-avaliacoes').value = String(db.config.avaliacoesPorBim || 4);
  $('#set-media-minima').value = String(db.config.mediaMinima ?? 6.0);
  $('#set-presenca-min').value = String(db.config.presencaMinPct ?? (100 - (db.config.faltasMaxPct || 25)));

  // Alertas
  const a = db.config.alertas || {};
  $('#set-alert-faltas').checked = a.faltas !== false;
  $('#set-alert-comp').checked   = a.comportamento !== false;
  $('#set-alert-part').checked   = a.participacao !== false;
  $('#set-alert-ativ').checked   = a.atividade !== false;
  $('#set-alert-nota').checked   = a.nota !== false;

  // Professor
  $('#set-professor').value  = db.config.professor || (currentUser()?.name || '');
  $('#set-ano-letivo').value = db.config.anoLetivo || String(new Date().getFullYear());

  // IA
  const ia = db.config.ia || {};
  $('#set-ia-provedor').value = ia.provedor || 'gemini';
  $('#set-ia-key').value      = ia.apiKey || '';
  $('#set-ia-model').value    = ia.model || 'gemini-2.5-flash';
  // Atualiza opções do modelo conforme provedor
  $('#set-ia-provedor').onchange = () => updateModelOptions();
  updateModelOptions();
  // Limpa resultado de teste anterior
  if ($('#ia-test-result')) $('#ia-test-result').textContent = '';

  renderMateriasList();
  renderEscolasList();
}

function updateModelOptions() {
  const provedor = $('#set-ia-provedor').value;
  const sel = $('#set-ia-model');
  const currentVal = sel.value;
  const opts = provedor === 'openai' ? [
    ['gpt-4o-mini', 'GPT-4o Mini (rápido, mais barato)'],
    ['gpt-4o',      'GPT-4o (melhor qualidade)']
  ] : [
    ['gemini-2.5-flash',      'Gemini 2.5 Flash (rápido, gratuito)'],
    ['gemini-2.5-flash-lite', 'Gemini 2.5 Flash-Lite (mais rápido)'],
    ['gemini-2.5-pro',        'Gemini 2.5 Pro (melhor qualidade)']
  ];
  sel.innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  // Mantém valor se compatível, senão pega primeiro
  if (opts.find(o => o[0] === currentVal)) sel.value = currentVal;
  else sel.value = opts[0][0];
}

function rebuildBimAtualSelect() {
  const total = Number($('#set-bimestres').value) || 4;
  const cur = db.config.bimestreAtual || 1;
  const sel = $('#set-bimestre-atual');
  sel.innerHTML = '';
  for (let i = 1; i <= total; i++) {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = `${i}º`;
    if (i === cur) opt.selected = true;
    sel.appendChild(opt);
  }
}

function renderMateriasList() {
  const list = $('#set-materias-list');
  if (!_settingsTurmaId) {
    list.innerHTML = '<p style="color:var(--ink-3);padding:12px;text-align:center;">Selecione uma turma.</p>';
    return;
  }
  const materias = turmaMaterias(_settingsTurmaId);
  if (materias.length === 0) {
    list.innerHTML = '<p style="color:var(--ink-3);padding:14px;text-align:center;">Nenhuma matéria. Clique em "Adicionar matéria".</p>';
    return;
  }
  list.innerHTML = materias.map(m => `
    <div class="materia-row" data-materia-id="${m.id}">
      <span class="materia-row__handle">⋮⋮</span>
      <input type="text" value="${escape(m.nome)}" data-materia-input="${m.id}" />
      <button data-action="delete-materia" data-materia-id="${m.id}" title="Excluir">✕</button>
    </div>
  `).join('');

  // bind
  $$('[data-materia-input]', list).forEach(inp => {
    inp.addEventListener('change', () => {
      const id = inp.dataset.materiaInput;
      const mat = db.materias.find(m => m.id === id);
      if (mat) { mat.nome = inp.value.trim() || 'Sem nome'; saveDB(); }
    });
  });
  $$('[data-action="delete-materia"]', list).forEach(b => {
    b.addEventListener('click', () => {
      const id = b.dataset.materiaId;
      if (!confirm('Excluir esta matéria? As notas associadas também serão removidas.')) return;
      db.materias = db.materias.filter(m => m.id !== id);
      db.notas = db.notas.filter(n => n.materiaId !== id);
      saveDB();
      renderMateriasList();
      toast('Matéria removida', 'clay');
    });
  });
}

function saveSettings() {
  db.config.bimestres        = Number($('#set-bimestres').value) || 4;
  db.config.bimestreAtual    = Number($('#set-bimestre-atual').value) || 1;
  db.config.avaliacoesPorBim = Number($('#set-avaliacoes').value) || 4;
  db.config.mediaMinima      = Number($('#set-media-minima').value) || 6.0;
  const presMin = Number($('#set-presenca-min').value);
  if (!isNaN(presMin) && presMin >= 0 && presMin <= 100) {
    db.config.presencaMinPct = presMin;
    db.config.faltasMaxPct = 100 - presMin;
  }
  db.config.alertas = {
    faltas:        $('#set-alert-faltas').checked,
    comportamento: $('#set-alert-comp').checked,
    participacao:  $('#set-alert-part').checked,
    atividade:     $('#set-alert-ativ').checked,
    nota:          $('#set-alert-nota').checked
  };
  db.config.professor = $('#set-professor').value.trim();
  db.config.anoLetivo = $('#set-ano-letivo').value.trim();
  // IA
  db.config.ia = {
    provedor: $('#set-ia-provedor').value,
    apiKey:   $('#set-ia-key').value.trim(),
    model:    $('#set-ia-model').value
  };
  saveDB();
  toast('Configurações salvas', 'sage');
  navigate('turmas');
}

/* =========================================================
   ============   EVENT BINDINGS   ==========================
   ========================================================= */

document.addEventListener('click', (e) => {
  // Abrir configurações
  if (e.target.closest('[data-action="open-settings"]')) {
    openSettings();
    return;
  }
  // Voltar de configurações
  if (e.target.closest('[data-action="back-from-settings"]')) {
    navigate('turmas');
    return;
  }
  // Salvar configurações
  if (e.target.closest('[data-action="save-settings"]')) {
    saveSettings();
    return;
  }
  // Adicionar matéria
  if (e.target.closest('[data-action="add-materia"]')) {
    if (!_settingsTurmaId) { toast('Selecione uma turma primeiro', 'clay'); return; }
    const ordem = (turmaMaterias(_settingsTurmaId).length || 0) + 1;
    db.materias.push({ id: uid(), turmaId: _settingsTurmaId, nome: 'Nova matéria', ordem });
    saveDB();
    renderMateriasList();
    // foca no novo input
    setTimeout(() => {
      const inputs = $$('[data-materia-input]');
      if (inputs.length > 0) {
        const last = inputs[inputs.length - 1];
        last.focus();
        last.select();
      }
    }, 50);
    return;
  }
  // Trocar tab nas configs
  const setTab = e.target.closest('[data-set-tab]');
  if (setTab) {
    const t = setTab.dataset.setTab;
    $$('.settings-nav-btn').forEach(b => b.classList.toggle('is-active', b.dataset.setTab === t));
    $$('.settings-section').forEach(s => s.classList.toggle('is-active', s.dataset.setPane === t));
    return;
  }
  // Exportar boletim PDF
  if (e.target.closest('[data-action="export-boletim-pdf"]')) {
    exportBoletimToPDF();
    return;
  }
});


/* =========================================================
   ============   ESCOLAS   =================================
   ========================================================= */

function userEscolas() {
  const u = currentUser();
  if (!u) return [];
  return db.escolas.filter(e => e.userId === u.id);
}

function escolaById(id) {
  return db.escolas.find(e => e.id === id) || null;
}

function turmaEscola(turmaId) {
  const t = db.turmas.find(x => x.id === turmaId);
  if (!t || !t.escolaId) return null;
  return escolaById(t.escolaId);
}

/**
 * Monta linhas de cabeçalho institucional para o PDF.
 * Retorna [linha1, linha2, ...] já prontas pra renderizar.
 */
function montarCabecalhoInstitucional(escola) {
  const linhas = [];
  if (escola && escola.nome) {
    linhas.push(escola.nome.toUpperCase());
    const loc = [];
    if (escola.cidade) loc.push(escola.cidade);
    if (escola.uf) loc.push(escola.uf);
    if (loc.length > 0) linhas.push(loc.join(' - '));
    if (escola.endereco) linhas.push(escola.endereco);
    const meta = [];
    if (escola.diretor) meta.push('Direção: ' + escola.diretor);
    if (escola.telefone) meta.push('Tel.: ' + escola.telefone);
    if (meta.length > 0) linhas.push(meta.join(' · '));
  }
  // Linha de ano letivo + professor
  const fim = [];
  if (db.config.anoLetivo) fim.push('Ano letivo: ' + db.config.anoLetivo);
  if (db.config.professor) fim.push('Prof(a): ' + db.config.professor);
  if (fim.length > 0) linhas.push(fim.join(' · '));
  return linhas;
}

function renderEscolasList() {
  const list = $('#set-escolas-list');
  if (!list) return;
  const escolas = userEscolas();
  if (escolas.length === 0) {
    list.innerHTML = `<p style="color:var(--ink-3);padding:14px;text-align:center;font-size:0.9rem;">
      Nenhuma escola cadastrada ainda. Clique em "Adicionar escola" abaixo.
    </p>`;
    return;
  }
  list.innerHTML = escolas.map(e => `
    <div class="escola-card">
      <div class="escola-card__main">
        <h4 class="escola-card__nome">${escape(e.nome)}</h4>
        <div class="escola-card__loc">
          ${e.cidade ? escape(e.cidade) : ''}${e.uf ? ` · ${escape(e.uf)}` : ''}${(!e.cidade && !e.uf) ? '<em style="color:var(--ink-4);">Sem cidade definida</em>' : ''}
        </div>
        ${(e.diretor || e.telefone) ? `<div class="escola-card__extra">${e.diretor ? `Direção: ${escape(e.diretor)}` : ''}${e.diretor && e.telefone ? ' · ' : ''}${e.telefone ? `Tel: ${escape(e.telefone)}` : ''}</div>` : ''}
      </div>
      <div class="escola-card__actions">
        <button class="btn btn--ghost btn--sm" onclick="openEscolaModal('${e.id}')">Editar</button>
        <button class="btn btn--danger btn--sm" onclick="deleteEscola('${e.id}')">Excluir</button>
      </div>
    </div>
  `).join('');
}

window.openEscolaModal = function(escolaId = null) {
  const e = escolaId ? escolaById(escolaId) : null;
  openModal(`
    <h2>${e ? 'Editar escola' : 'Nova escola'}</h2>
    <p class="modal__sub">Estes dados aparecem no cabeçalho dos PDFs gerados.</p>
    <form onsubmit="return saveEscola(event, ${e ? `'${e.id}'` : 'null'})">
      <label class="field">
        <span>Nome da escola</span>
        <input type="text" name="nome" required placeholder="Ex: EMEF Pequeno Príncipe" value="${e ? escape(e.nome) : ''}" autofocus />
      </label>
      <div class="field-group">
        <label class="field">
          <span>Cidade</span>
          <input type="text" name="cidade" placeholder="Ex: São Paulo" value="${e ? escape(e.cidade || '') : ''}" />
        </label>
        <label class="field">
          <span>UF</span>
          <input type="text" name="uf" maxlength="2" placeholder="SP" value="${e ? escape(e.uf || '') : ''}" style="text-transform:uppercase;" />
        </label>
      </div>
      <label class="field">
        <span>Endereço (opcional)</span>
        <input type="text" name="endereco" placeholder="Rua, número, bairro" value="${e ? escape(e.endereco || '') : ''}" />
      </label>
      <div class="field-group">
        <label class="field">
          <span>Direção (opcional)</span>
          <input type="text" name="diretor" value="${e ? escape(e.diretor || '') : ''}" />
        </label>
        <label class="field">
          <span>Telefone (opcional)</span>
          <input type="text" name="telefone" value="${e ? escape(e.telefone || '') : ''}" />
        </label>
      </div>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost btn--sm" onclick="closeModal()">Cancelar</button>
        <button type="submit" class="btn btn--primary btn--sm">${e ? 'Salvar' : 'Adicionar'}</button>
      </div>
    </form>
  `);
};

window.saveEscola = function(ev, escolaId) {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  const data = {
    nome:     (fd.get('nome') || '').toString().trim(),
    cidade:   (fd.get('cidade') || '').toString().trim(),
    uf:       (fd.get('uf') || '').toString().trim().toUpperCase(),
    endereco: (fd.get('endereco') || '').toString().trim(),
    diretor:  (fd.get('diretor') || '').toString().trim(),
    telefone: (fd.get('telefone') || '').toString().trim()
  };
  if (escolaId) {
    Object.assign(escolaById(escolaId), data);
    toast('Escola atualizada', 'sage');
  } else {
    db.escolas.push({ id: uid(), userId: currentUser().id, ...data, createdAt: Date.now() });
    toast('Escola cadastrada!', 'sage');
  }
  saveDB();
  closeModal();
  renderEscolasList();
  return false;
};

window.deleteEscola = function(escolaId) {
  const turmasVinculadas = db.turmas.filter(t => t.escolaId === escolaId).length;
  let msg = 'Excluir esta escola?';
  if (turmasVinculadas > 0) msg += `\n\n${turmasVinculadas} turma(s) ficarão sem escola vinculada (mas serão preservadas).`;
  if (!confirm(msg)) return;
  // Desvincula turmas
  db.turmas.forEach(t => { if (t.escolaId === escolaId) t.escolaId = null; });
  db.escolas = db.escolas.filter(e => e.id !== escolaId);
  saveDB();
  toast('Escola removida', 'clay');
  renderEscolasList();
};

/* =========================================================
   ============   AGENDA / EVENTOS   ========================
   ========================================================= */

const TIPOS_EVENTO = {
  prova:    { label: 'Prova',    icon: '📝' },
  trabalho: { label: 'Trabalho', icon: '📚' },
  evento:   { label: 'Evento',   icon: '🎉' },
  lembrete: { label: 'Lembrete', icon: '🔔' }
};

function turmaEventos(turmaId) {
  return db.eventos.filter(ev => ev.turmaId === turmaId).sort((a, b) => a.data.localeCompare(b.data));
}

function userTodosEventos() {
  const u = currentUser(); if (!u) return [];
  // Filtra eventos das turmas do usuário
  const turmaIds = db.turmas.filter(t => t.userId === u.id).map(t => t.id);
  return db.eventos.filter(ev => turmaIds.includes(ev.turmaId)).sort((a, b) => a.data.localeCompare(b.data));
}

/** Eventos cuja janela de aviso já começou e ainda não passaram. */
function eventosProximos() {
  const hoje = today();
  const todos = userTodosEventos();
  return todos.filter(ev => {
    if (ev.data < hoje) return false; // já passou
    const dias = diasAteEvento(ev.data);
    const aviso = Number(ev.avisarDiasAntes ?? db.config.avisoPadraoDias ?? 3);
    return dias <= aviso;
  });
}

function diasAteEvento(dataIso) {
  const hoje = new Date(today() + 'T12:00:00');
  const dt = new Date(dataIso + 'T12:00:00');
  return Math.round((dt - hoje) / (1000 * 60 * 60 * 24));
}

function rotuloDias(dias) {
  if (dias === 0) return { label: 'Hoje', cls: 'today' };
  if (dias === 1) return { label: 'Amanhã', cls: 'today' };
  if (dias <= 3) return { label: `Em ${dias} dias`, cls: 'soon' };
  if (dias <= 7) return { label: `Em ${dias} dias`, cls: 'later' };
  return { label: fmtDateShort(today()), cls: 'later' };
}

/* Renderizar agenda da turma */
function renderAgenda() {
  const filter = state.evFilter || 'upcoming';
  const turma = db.turmas.find(t => t.id === state.turmaId); if (!turma) return;
  let eventos = turmaEventos(turma.id);

  const hoje = today();
  if (filter === 'upcoming') eventos = eventos.filter(ev => ev.data >= hoje);
  if (filter === 'past')     eventos = eventos.filter(ev => ev.data <  hoje);

  $$('[data-ev-filter]').forEach(c => c.classList.toggle('is-active', c.dataset.evFilter === filter));

  const list = $('#agenda-list');
  if (eventos.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__art">📅</div>
        <h3>Nenhum evento ${filter === 'upcoming' ? 'futuro' : (filter === 'past' ? 'passado' : '')}</h3>
        <p>Cadastre provas, trabalhos e lembretes para acompanhar a turma.</p>
        <button class="btn btn--primary btn--sm" onclick="openEventoModal()">Novo evento</button>
      </div>`;
    return;
  }

  list.innerHTML = eventos.map(ev => {
    const passou = ev.data < hoje;
    const dt = new Date(ev.data + 'T12:00:00');
    const dia = dt.getDate().toString().padStart(2, '0');
    const mes = dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
    const tipoInfo = TIPOS_EVENTO[ev.tipo] || TIPOS_EVENTO.evento;
    const materia = ev.materiaId ? db.materias.find(m => m.id === ev.materiaId) : null;
    const aviso = Number(ev.avisarDiasAntes ?? db.config.avisoPadraoDias ?? 3);

    return `
      <article class="agenda-item agenda-item--${ev.tipo} ${passou ? 'agenda-item--passou' : ''}">
        <div class="agenda-item__date">
          <strong>${dia}</strong>
          <span>${mes}</span>
        </div>
        <div class="agenda-item__main">
          <div class="agenda-item__title">
            ${tipoInfo.icon} ${escape(ev.titulo)}
            <span class="agenda-item__type agenda-item__type--${ev.tipo}">${tipoInfo.label}</span>
          </div>
          ${ev.descricao ? `<div class="agenda-item__desc">${escape(ev.descricao)}</div>` : ''}
          <div class="agenda-item__meta">
            ${fmtDateLong(ev.data)}${materia ? ` · ${escape(materia.nome)}` : ''}${!passou ? ` · Avisar ${aviso} dia${aviso !== 1 ? 's' : ''} antes` : ''}
          </div>
        </div>
        <div class="agenda-item__actions">
          <button class="btn btn--ghost btn--sm" onclick="openEventoModal('${ev.id}')">Editar</button>
          <button class="btn btn--danger btn--sm" onclick="deleteEvento('${ev.id}')">Excluir</button>
        </div>
      </article>
    `;
  }).join('');
}

window.openEventoModal = function(eventoId = null) {
  const ev = eventoId ? db.eventos.find(x => x.id === eventoId) : null;
  const turma = db.turmas.find(t => t.id === state.turmaId);
  const materias = turma ? turmaMaterias(turma.id) : [];
  const avisoDef = db.config.avisoPadraoDias ?? 3;

  openModal(`
    <h2>${ev ? 'Editar evento' : 'Novo evento'}</h2>
    <p class="modal__sub">Cadastre provas, trabalhos e lembretes para a turma.</p>
    <form onsubmit="return saveEvento(event, ${ev ? `'${ev.id}'` : 'null'})">
      <div class="field-group">
        <label class="field">
          <span>Tipo</span>
          <select name="tipo" required>
            <option value="prova"    ${ev?.tipo === 'prova'    ? 'selected' : ''}>📝 Prova</option>
            <option value="trabalho" ${ev?.tipo === 'trabalho' ? 'selected' : ''}>📚 Trabalho</option>
            <option value="evento"   ${ev?.tipo === 'evento'   ? 'selected' : ''}>🎉 Evento</option>
            <option value="lembrete" ${ev?.tipo === 'lembrete' ? 'selected' : ''}>🔔 Lembrete</option>
          </select>
        </label>
        <label class="field">
          <span>Data</span>
          <input type="date" name="data" required value="${ev?.data || today()}" />
        </label>
      </div>
      <label class="field">
        <span>Título</span>
        <input type="text" name="titulo" required placeholder="Ex: Prova bimestral de Matemática" value="${ev ? escape(ev.titulo) : ''}" autofocus />
      </label>
      ${materias.length > 0 ? `
        <label class="field">
          <span>Matéria (opcional)</span>
          <select name="materiaId">
            <option value="">— Sem matéria específica —</option>
            ${materias.map(m => `<option value="${m.id}" ${ev?.materiaId === m.id ? 'selected' : ''}>${escape(m.nome)}</option>`).join('')}
          </select>
        </label>` : ''}
      <label class="field">
        <span>Descrição (opcional)</span>
        <textarea name="descricao" placeholder="Conteúdo, instruções, materiais necessários...">${ev ? escape(ev.descricao || '') : ''}</textarea>
      </label>
      <label class="field">
        <span>Avisar quantos dias antes?</span>
        <input type="number" name="avisarDiasAntes" min="0" max="30" value="${ev?.avisarDiasAntes ?? avisoDef}" />
      </label>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost btn--sm" onclick="closeModal()">Cancelar</button>
        <button type="submit" class="btn btn--primary btn--sm">${ev ? 'Salvar' : 'Cadastrar'}</button>
      </div>
    </form>
  `);
};

window.saveEvento = function(e, eventoId) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = {
    tipo:             (fd.get('tipo') || 'evento').toString(),
    data:             (fd.get('data') || today()).toString(),
    titulo:           (fd.get('titulo') || '').toString().trim(),
    descricao:        (fd.get('descricao') || '').toString().trim(),
    materiaId:        (fd.get('materiaId') || '').toString() || null,
    avisarDiasAntes:  Number(fd.get('avisarDiasAntes') ?? db.config.avisoPadraoDias ?? 3)
  };
  if (eventoId) {
    Object.assign(db.eventos.find(x => x.id === eventoId), data);
    toast('Evento atualizado', 'sage');
  } else {
    const u = currentUser();
    db.eventos.push({ id: uid(), userId: u.id, turmaId: state.turmaId, ...data, ts: Date.now() });
    toast('Evento cadastrado!', 'sage');
  }
  saveDB();
  closeModal();
  renderAgenda();
  return false;
};

window.deleteEvento = function(eventoId) {
  if (!confirm('Excluir este evento?')) return;
  db.eventos = db.eventos.filter(ev => ev.id !== eventoId);
  saveDB();
  toast('Evento excluído', 'clay');
  renderAgenda();
};

/* Banner de avisos na home */
function renderHomeAvisos() {
  const banner = $('#home-avisos');
  if (!banner) return;
  const proximos = eventosProximos();
  if (proximos.length === 0) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div class="avisos-banner__head">
      <span>🔔</span>
      <span>${proximos.length === 1 ? 'Você tem 1 evento próximo' : `Você tem ${proximos.length} eventos próximos`}</span>
    </div>
    ${proximos.map(ev => {
      const turma = db.turmas.find(t => t.id === ev.turmaId);
      const dias = diasAteEvento(ev.data);
      const r = rotuloDias(dias);
      const tipoInfo = TIPOS_EVENTO[ev.tipo] || TIPOS_EVENTO.evento;
      return `
        <div class="aviso-item" onclick="navigate('turma',{turmaId:'${ev.turmaId}',tab:'agenda'})">
          <div class="aviso-item__main">
            <div class="aviso-item__title">${tipoInfo.icon} ${escape(ev.titulo)}</div>
            <div class="aviso-item__sub">${turma ? escape(turma.nome) : ''} · ${fmtDateLong(ev.data)}</div>
          </div>
          <span class="aviso-item__when aviso-item__when--${r.cls}">${r.label}</span>
        </div>
      `;
    }).join('')}
  `;
}

/* =========================================================
   ============   IA / GEMINI / OPENAI   ====================
   ========================================================= */

/**
 * Chama a IA configurada nas configurações.
 * Retorna o texto gerado, ou lança erro com mensagem amigável.
 */
async function chamarIA(systemPrompt, userPrompt, opts = {}) {
  const cfg = db.config.ia || {};
  const provedor = cfg.provedor || 'gemini';
  const apiKey = (cfg.apiKey || '').trim();
  if (!apiKey) throw new Error('Configure a chave de API em Configurações → Inteligência Artificial.');

  if (provedor === 'gemini') return await chamarGemini(apiKey, cfg.model || 'gemini-2.5-flash', systemPrompt, userPrompt, opts);
  if (provedor === 'openai') return await chamarOpenAI(apiKey, cfg.model || 'gpt-4o-mini', systemPrompt, userPrompt, opts);
  throw new Error(`Provedor desconhecido: ${provedor}`);
}

async function chamarGemini(apiKey, model, systemPrompt, userPrompt, opts = {}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: {
      temperature: opts.temperature ?? 0.7,
      maxOutputTokens: opts.maxTokens ?? 4096,
      // Desliga ou minimiza o "thinking" do Gemini 2.5 — sem isso, o modelo
      // gasta tokens pensando antes de responder e acaba devolvendo texto curto.
      thinkingConfig: { thinkingBudget: 0 }
    }
  };
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (e) {
    throw new Error('Falha de rede ao contatar o Gemini. Verifique sua conexão.');
  }
  if (!resp.ok) {
    let detail = '';
    try { const j = await resp.json(); detail = j.error?.message || ''; } catch {}
    if (resp.status === 400 && detail.toLowerCase().includes('api key')) throw new Error('Chave de API inválida. Verifique em Configurações → IA.');
    if (resp.status === 429) throw new Error('Limite de uso atingido. Aguarde alguns minutos ou troque para um modelo Lite.');
    if (resp.status === 403) throw new Error('Chave sem permissão para este modelo. Verifique se a chave do Gemini está ativa.');
    throw new Error(`Erro do Gemini (${resp.status})${detail ? ': ' + detail : ''}`);
  }
  const data = await resp.json();
  const candidate = data?.candidates?.[0];
  const text = candidate?.content?.parts?.map(p => p.text).join('').trim();
  // Se a resposta foi bloqueada por filtro de segurança
  if (!text && candidate?.finishReason === 'SAFETY') {
    throw new Error('A IA bloqueou a resposta por filtro de segurança. Tente reformular ou use o template.');
  }
  if (!text) throw new Error('A IA não retornou conteúdo. Tente novamente.');
  // Se truncou (MAX_TOKENS), avisa no log mas devolve o que tem
  if (candidate?.finishReason === 'MAX_TOKENS') {
    console.warn('[Gemini] Resposta truncada por MAX_TOKENS. Considere aumentar maxOutputTokens.');
  }
  return text;
}

async function chamarOpenAI(apiKey, model, systemPrompt, userPrompt, opts = {}) {
  const url = 'https://api.openai.com/v1/chat/completions';
  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 4096
  };
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify(body)
    });
  } catch { throw new Error('Falha de rede ao contatar a OpenAI.'); }
  if (!resp.ok) {
    let detail = '';
    try { const j = await resp.json(); detail = j.error?.message || ''; } catch {}
    if (resp.status === 401) throw new Error('Chave inválida. Verifique em Configurações → IA.');
    if (resp.status === 429) throw new Error('Limite atingido. Aguarde ou cheque seu saldo na OpenAI.');
    throw new Error(`Erro da OpenAI (${resp.status})${detail ? ': ' + detail : ''}`);
  }
  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('A IA não retornou conteúdo.');
  return text;
}

/**
 * Gera relatório usando IA. Constrói o prompt com todos os dados estruturados do aluno.
 */
async function generateReportComIA(alunoId, tipo, periodo, extensao = 'padrao') {
  const aluno = db.alunos.find(a => a.id === alunoId);
  const turma = db.turmas.find(t => t.id === state.turmaId);
  const escola = turmaEscola(turma.id);
  const fromDate = periodoToDate(periodo);
  const sum = alunoSummary(alunoId, fromDate);
  const status = computeStatus(alunoId);
  const materias = turmaMaterias(turma.id);
  const primeiroNome = aluno.nome.split(' ')[0];

  // Dados estruturados
  const ocorrencias = db.ocorrencias
    .filter(o => o.alunoId === alunoId && (!fromDate || o.data >= fromDate))
    .sort((a, b) => a.data.localeCompare(b.data));

  const notasPorMateria = materias.map(m => {
    const med = mediaMateriaAcumulada(alunoId, m.id);
    const bims = [];
    const totalBims = db.config.bimestres || 4;
    for (let b = 1; b <= totalBims; b++) {
      const mb = mediaMateriaBimestre(alunoId, m.id, b);
      if (mb !== null) bims.push({ bimestre: b, media: Number(mb.toFixed(1)) });
    }
    return { materia: m.nome, media_acumulada: med !== null ? Number(med.toFixed(2)) : null, bimestres: bims };
  }).filter(n => n.media_acumulada !== null);

  const mGeral = mediaGeral(alunoId, turma.id);
  const minMed = db.config.mediaMinima || 6.0;

  const dados = {
    aluno: { nome_completo: aluno.nome, primeiro_nome: primeiroNome, observacao_inicial: aluno.observacao || null },
    contexto: {
      turma: turma.nome,
      periodo_letivo: turma.periodo,
      escola: escola?.nome || null,
      cidade: escola?.cidade ? `${escola.cidade}${escola.uf ? '/' + escola.uf : ''}` : null,
      professor: db.config.professor || currentUser()?.name || null,
      ano_letivo: db.config.anoLetivo || String(new Date().getFullYear()),
      periodo_avaliado: periodoLabel(periodo),
      media_minima_aprovacao: minMed,
      data_geracao: new Date().toLocaleDateString('pt-BR')
    },
    presenca: {
      presentes: sum.presentes,
      faltas: sum.faltas,
      percentual_presenca: sum.presencaPct
    },
    comportamento: {
      registros_positivos: sum.compPositivo,
      registros_neutros: sum.compNeutro,
      registros_negativos: sum.compNegativo,
      total: sum.compPositivo + sum.compNeutro + sum.compNegativo
    },
    participacao: {
      alta: sum.partAlta,
      media: sum.partMedia,
      baixa: sum.partBaixa
    },
    atividades: {
      completas: sum.atividadesOk,
      incompletas: sum.atividadesIncomp,
      nao_realizadas: sum.atividadesNaofez
    },
    desempenho_academico: {
      media_geral: mGeral !== null ? Number(mGeral.toFixed(2)) : null,
      atinge_media_minima: mGeral !== null ? mGeral >= minMed : null,
      notas_por_materia: notasPorMateria
    },
    avaliacao_geral: {
      status: status.label,
      sinais_de_alerta: status.reasons
    },
    ocorrencias_formais: ocorrencias.map(o => ({
      data: o.data,
      data_formatada: fmtDateLong(o.data),
      descricao: o.descricao,
      acao_tomada: o.acaoTomada || null
    }))
  };

  const tipoLabel = tipo === 'pedagogico' ? 'PEDAGÓGICO' : 'COMPORTAMENTAL';

  // ============= SYSTEM PROMPT =============
  const systemPrompt = `Você é uma pedagoga brasileira experiente, com 20 anos de prática no ensino fundamental I. Sua especialidade é redigir relatórios escolares descritivos que sejam ao mesmo tempo formais (linguagem institucional adequada para arquivo escolar e leitura por famílias) e humanizados (que tratam a criança como sujeito real, não estatística).

ESTILO DA SUA ESCRITA:
- Prosa fluida em parágrafos (NUNCA bullet points, NUNCA markdown, NUNCA asteriscos).
- Frases construídas, com conectivos. Evite frases curtas em sequência ("Ana é boa. Ana participa. Ana melhora.").
- Use o primeiro nome da criança várias vezes no texto, alternando com pronomes e termos como "a aluna", "o estudante".
- Tom respeitoso com a criança e com a família. Mesmo críticas vêm com acolhimento.

REGRAS ABSOLUTAS — descumprir é falha grave:
1. NUNCA invente fatos. Use APENAS o que está no JSON. Se um dado não está lá, não mencione.
2. CITE NÚMEROS ESPECÍFICOS sempre que relevante: "frequência de 92%", "5 registros positivos de comportamento", "média 7,8 em Matemática". Nada de "boa frequência" ou "bom desempenho" sem o dado por trás.
3. SE houver ocorrências formais, cada uma deve ser MENCIONADA NO CORPO DO TEXTO (não só listada), com a data e o que aconteceu, integrando-as à narrativa do desenvolvimento da criança.
4. SE houver ações já tomadas em ocorrências (ex: "contato com a família"), NÃO recomende essa mesma ação como se fosse nova. Recomende continuidade ou próximo passo.
5. CONCLUSÃO deve ser COERENTE com os dados:
   - Não diga "comportamento exemplar" se houver registros negativos ou ocorrências.
   - Não diga "rendimento satisfatório" se a média geral está abaixo da mínima.
   - Não diga "frequência adequada" se o percentual de presença está abaixo de 75%.
6. PROIBIDO usar clichês vazios como "demonstra interesse", "vem evoluindo", "mostra potencial" SEM a evidência concreta dos dados ao lado.
7. NÃO invente diagnósticos ou hipóteses clínicas (TDAH, dislexia etc.) — você é pedagoga, não médica.

EXTENSÃO ESPERADA: ${
    extensao === 'resumido'   ? '2 parágrafos curtos (apresentação + conclusão), entre 120 e 200 palavras. Direto ao ponto, sem entrar em detalhes.'
    : extensao === 'estendido' ? '6 a 8 parágrafos no corpo + conclusão + lista de recomendações concretas. Total entre 700 e 1000 palavras. Aprofunde cada aspecto.'
    : '4 a 6 parágrafos no corpo + 1 parágrafo de conclusão. Total entre 400 e 700 palavras.'
  }`;

  // ============= USER PROMPT =============
  const focoEspecifico = tipo === 'pedagogico'
    ? `FOCO PEDAGÓGICO: Aprofunde nas notas por matéria (citando matérias específicas e médias), no percentual de presença e suas implicações pedagógicas, no engajamento com atividades propostas e na participação em sala. Comportamento aparece apenas se afetar a aprendizagem.`
    : `FOCO COMPORTAMENTAL: Aprofunde no perfil socioemocional do aluno, na convivência com colegas e adultos, no cumprimento de combinações da turma, e PRINCIPALMENTE nas ocorrências formais (cada uma deve ser tratada narrativamente, não apenas citada). Notas só aparecem tangencialmente, se houver correlação clara.`;

    // === Estrutura muda conforme extensão ===
  let estruturaInstrucoes;
  if (extensao === 'resumido') {
    estruturaInstrucoes = `[PARÁGRAFO 1 — Síntese do período]
Em 3-4 frases, apresente ${primeiroNome} e os indicadores principais (frequência, ${tipo === 'pedagogico' ? 'média geral, desempenho acadêmico geral' : 'perfil comportamental, ocorrências se houver'}).

CONCLUSÃO

[PARÁGRAFO 2 — Avaliação direta]
Em 2-3 frases, dê a conclusão objetiva e UMA recomendação principal. Status atual: "${status.label}"${status.reasons.length > 0 ? `. Alertas: ${status.reasons.join(', ')}` : ''}.`;
  } else if (extensao === 'estendido') {
    estruturaInstrucoes = `[PARÁGRAFO 1 — Apresentação contextual]
Apresente ${primeiroNome} dentro da turma e do período. Cite presença, número de registros disponíveis, e o tom geral.

[PARÁGRAFO 2 — ${tipo === 'pedagogico' ? 'Análise detalhada das notas por matéria' : 'Perfil comportamental detalhado'}]
${tipo === 'pedagogico'
  ? `Comente CADA matéria que tem nota lançada. Aponte tendências (matéria que está crescendo, caindo, estável). Compare com a média mínima (${minMed}).`
  : `Descreva o perfil comportamental usando os números. Discuta nuances entre marcadores positivos, neutros e negativos.`}

[PARÁGRAFO 3 — ${tipo === 'pedagogico' ? 'Participação em sala' : 'Ocorrências formais'}]
${tipo === 'pedagogico'
  ? `Analise os números de participação. Discuta o engajamento.`
  : ocorrencias.length > 0
    ? `Trate cada uma das ${ocorrencias.length} ocorrências detalhadamente, com data, conteúdo e ação tomada.`
    : `Discuta a ausência de ocorrências formais como sinal positivo, contextualizando.`}

[PARÁGRAFO 4 — ${tipo === 'pedagogico' ? 'Atividades propostas' : 'Convivência social'}]
${tipo === 'pedagogico'
  ? `Analise os números de atividades completas, incompletas e não realizadas. O que isso indica sobre rotina de estudo?`
  : `${primeiroNome} se mostra integrado à turma? Reservado? Faça hipóteses prudentes.`}

[PARÁGRAFO 5 — ${tipo === 'pedagogico' ? 'Aspectos comportamentais que afetam o aprendizado' : 'Frequência e impacto socioemocional'}]
${tipo === 'pedagogico'
  ? `Comente comportamento e participação somente onde se conectam ao desempenho acadêmico.`
  : `Discuta como a frequência afeta a continuidade dos vínculos sociais.`}

[PARÁGRAFO 6 — Análise integrada]
Síntese articulando todos os dados. Status: "${status.label}"${status.reasons.length > 0 ? `. Sinais de alerta: ${status.reasons.join(', ')}` : ''}.

[PARÁGRAFO 7 — Histórico e contexto]
Se houver observação inicial cadastrada, incorpore. Reflita sobre como o histórico se conecta ao perfil de ${primeiroNome}.

CONCLUSÃO E RECOMENDAÇÕES

[PARÁGRAFO DE CONCLUSÃO]
Conclusão coerente com tudo acima.

PLANO DE AÇÃO

Liste 4 a 6 recomendações pedagógicas CONCRETAS, cada uma em uma linha começando com "• ". Exemplos de concreto: "Propor exercícios extras de leitura compartilhada às quartas-feiras", "Agendar reunião com os responsáveis até o fim do mês", "Incluir ${primeiroNome} em atividades em duplas com colegas mais comunicativos". Evite genéricos como "incentivar o aluno" ou "trabalhar a autoestima".`;
  } else {
    // Padrão (estrutura original de 5 parágrafos)
    estruturaInstrucoes = `[PARÁGRAFO 1 — Apresentação]
Apresente ${primeiroNome} dentro do contexto da turma e do período avaliado. Cite o número de aulas registradas, percentual de presença, e dê o tom geral do desempenho.

[PARÁGRAFO 2 — ${tipo === 'pedagogico' ? 'Desempenho acadêmico por matéria' : 'Perfil de comportamento e relação com a turma'}]
${tipo === 'pedagogico'
  ? `Discuta as notas por matéria. Destaque pontos fortes (matérias com média mais alta) e pontos a desenvolver (médias mais baixas). Cite os números. Compare com a média mínima de aprovação (${minMed}).`
  : `Descreva o perfil comportamental usando os números de registros positivos, neutros e negativos. Discuta como ${primeiroNome} se relaciona com a rotina da sala.`}

[PARÁGRAFO 3 — ${tipo === 'pedagogico' ? 'Participação e atividades' : 'Ocorrências formais (se houver)'}]
${tipo === 'pedagogico'
  ? `Analise os números de participação e o engajamento com as atividades propostas. Conecte com o desempenho nas notas.`
  : ocorrencias.length > 0
    ? `Trate as ${ocorrencias.length} ocorrência(s) formal(is) registrada(s) — cite cada uma com a data e o conteúdo, integrando-as à narrativa de desenvolvimento da criança. Mencione as ações já tomadas.`
    : `Mencione que não houve ocorrências formais no período, e relacione isso com o perfil comportamental observado.`}

[PARÁGRAFO 4 — ${tipo === 'pedagogico' ? 'Aspectos transversais' : 'Desenvolvimento socioemocional'}]
${tipo === 'pedagogico'
  ? `Comente brevemente o aspecto comportamental e participativo, na medida em que afeta o aprendizado.`
  : `Discuta o desenvolvimento socioemocional de ${primeiroNome} a partir dos sinais observados, incluindo presença/ausência (que afeta socialização).`}

[PARÁGRAFO 5 — Análise integrada]
Faça uma síntese conectando os dados. Status atual avaliado: "${status.label}"${status.reasons.length > 0 ? `. Sinais de alerta detectados: ${status.reasons.join(', ')}` : ''}. Discuta esse quadro.

CONCLUSÃO E RECOMENDAÇÕES

[PARÁGRAFO FINAL]
Conclusão coerente com tudo acima. Apresente 2 a 4 recomendações pedagógicas CONCRETAS — não genéricas. Exemplos de concreto: "propor exercícios extras de leitura compartilhada às quartas-feiras", "agendar reunião com os responsáveis até o fim do mês", "incluir ${primeiroNome} em atividades em duplas para estimular socialização". Exemplos do que EVITAR: "incentivar o aluno", "trabalhar a autoestima", "estimular a participação" (vazio demais).`;
  }

  const userPrompt = `Gere o relatório ${tipoLabel} desta criança seguindo EXATAMENTE a estrutura abaixo.

${focoEspecifico}

═══════════════════════════════════════════
ESTRUTURA OBRIGATÓRIA DO TEXTO (siga literalmente):
═══════════════════════════════════════════

RELATÓRIO ${tipoLabel} — ${aluno.nome.toUpperCase()}
Turma ${turma.nome} · Período ${turma.periodo} · ${periodoLabel(periodo)}
${escola ? `${escola.nome}${escola.cidade ? ` — ${escola.cidade}${escola.uf ? '/' + escola.uf : ''}` : ''}` : ''}
Gerado em ${new Date().toLocaleDateString('pt-BR')}

${estruturaInstrucoes}

═══════════════════════════════════════════
DADOS DA CRIANÇA (use APENAS estes — não invente nada):
═══════════════════════════════════════════

${JSON.stringify(dados, null, 2)}

Comece a redação agora. Não escreva "Aqui está o relatório" nem qualquer introdução — comece direto pelo cabeçalho "RELATÓRIO ${tipoLabel} — ${aluno.nome.toUpperCase()}".`;

  return await chamarIA(systemPrompt, userPrompt, { temperature: 0.7, maxTokens: 4096 });
}

/* =========================================================
   ============   EVENTOS DE CLICK ADICIONAIS   =============
   ========================================================= */

document.addEventListener('click', async (e) => {
  // Nova evento na agenda
  if (e.target.closest('[data-action="new-evento"]')) {
    openEventoModal();
    return;
  }
  // Filtros agenda
  const evFilter = e.target.closest('[data-ev-filter]');
  if (evFilter) {
    state.evFilter = evFilter.dataset.evFilter;
    renderAgenda();
    return;
  }
  // Adicionar escola
  if (e.target.closest('[data-action="add-escola"]')) {
    openEscolaModal();
    return;
  }
  // Testar IA
  if (e.target.closest('[data-action="test-ia"]')) {
    const result = $('#ia-test-result');
    result.textContent = '⏳ Testando...';
    result.style.color = 'var(--ink-3)';
    // salva temporariamente os campos pra teste
    const provedor = $('#set-ia-provedor').value;
    const apiKey = $('#set-ia-key').value.trim();
    const model = $('#set-ia-model').value;
    if (!apiKey) {
      result.textContent = '✗ Cole uma chave primeiro.';
      result.style.color = 'var(--rust)';
      return;
    }
    const prevCfg = JSON.parse(JSON.stringify(db.config.ia));
    db.config.ia = { provedor, apiKey, model };
    try {
      const out = await chamarIA(
        'Você responde em português, sem formatação.',
        'Diga apenas: Conexão funcionando!'
      );
      result.textContent = '✓ ' + (out.length > 60 ? out.slice(0, 60) + '...' : out);
      result.style.color = 'var(--sage)';
    } catch (err) {
      result.textContent = '✗ ' + err.message;
      result.style.color = 'var(--rust)';
      db.config.ia = prevCfg; // restaura
    }
    return;
  }
  // Gerar relatório com IA
  if (e.target.closest('[data-action="gen-report-ia"]')) {
    const alunoId  = $('#report-aluno').value;
    const tipo     = $('#report-tipo').value;
    const periodo  = $('#report-periodo').value;
    const extensao = $('#report-extensao').value;
    if (!alunoId) { toast('Selecione um aluno', 'clay'); return; }

    const cfg = db.config.ia || {};
    if (!cfg.apiKey) {
      toast('Configure uma chave de IA primeiro', 'clay');
      setTimeout(() => navigate('settings'), 600);
      return;
    }

    // Mostra estado de loading
    const out = $('#report-output');
    out.classList.remove('hidden');
    const aluno = db.alunos.find(a => a.id === alunoId);
    const turma = db.turmas.find(t => t.id === state.turmaId);
    $('[data-report-tipo]').textContent = `Relatório ${tipo === 'pedagogico' ? 'pedagógico' : 'comportamental'}`;
    $('[data-report-aluno]').textContent = aluno.nome + ' · ' + turma.nome;
    $('[data-report-periodo]').textContent = `${periodoLabel(periodo)} · ${extensaoLabel(extensao)} · gerado em ${new Date().toLocaleDateString('pt-BR')}`;
    $('#report-text').value = '';
    $('#report-text').placeholder = 'Aguardando resposta da IA...';
    $('#report-stats').innerHTML = `<div class="report-loading"><div class="report-loading__spinner"></div>Gerando relatório com IA, isso pode levar alguns segundos...</div>`;
    const badge = $('#report-source-badge');
    badge.classList.remove('hidden', 'report-source-badge--template');
    badge.classList.add('report-source-badge--ia');
    badge.textContent = '✨ Gerado por IA';

    try {
      const texto = await generateReportComIA(alunoId, tipo, periodo, extensao);
      $('#report-text').value = texto;
      // Re-renderiza stats agora que terminou
      const sum = alunoSummary(alunoId, periodoToDate(periodo));
      $('#report-stats').innerHTML = `
        <div class="report-stats__item"><span>Presença</span><strong>${sum.presencaPct}%</strong></div>
        <div class="report-stats__item"><span>Faltas</span><strong>${sum.faltas}</strong></div>
        <div class="report-stats__item"><span>Comportamento +</span><strong>${sum.compPositivo}</strong></div>
        <div class="report-stats__item"><span>Comportamento −</span><strong>${sum.compNegativo}</strong></div>
        <div class="report-stats__item"><span>Participação alta</span><strong>${sum.partAlta}</strong></div>
        <div class="report-stats__item"><span>Atividades ok</span><strong>${sum.atividadesOk}</strong></div>
        <div class="report-stats__item"><span>Média geral</span><strong>${fmtNum(mediaGeral(alunoId, turma.id), 2)}</strong></div>
      `;
      toast('Relatório gerado pela IA!', 'sage');
      out.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      $('#report-stats').innerHTML = `
        <div class="report-stats__item" style="grid-column:1/-1;background:var(--rust-tint);">
          <span style="color:var(--rust);">✗ Erro ao gerar com IA</span>
          <strong style="color:var(--rust);font-size:0.92rem;font-family:var(--font-body);">${escape(err.message)}</strong>
        </div>`;
      $('#report-text').placeholder = 'A IA não respondeu. Tente novamente ou use "Gerar com template".';
      badge.classList.add('hidden');
      toast(err.message, 'clay');
    }
  }
});


function seedIfEmpty() {
  if (db.users.length > 0) return;
  // cria usuária demo
  const userId = uid();
  db.users.push({ id: userId, name: 'Maria Silva', email: 'demo@classcontrol.com', password: 'demo', createdAt: Date.now() });

  // 2 turmas
  const t1 = { id: uid(), userId, nome: '3º Ano A', periodo: 'Manhã', createdAt: Date.now() };
  const t2 = { id: uid(), userId, nome: '4º Ano B', periodo: 'Tarde', createdAt: Date.now() };
  db.turmas.push(t1, t2);

  const nomes1 = ['Ana Beatriz Souza', 'Bruno Carvalho', 'Clara Mendes', 'Davi Oliveira', 'Eduarda Lima', 'Felipe Santos', 'Gabriela Rocha', 'Heitor Almeida', 'Isabela Ferreira', 'João Pedro Castro', 'Letícia Barbosa', 'Mateus Ribeiro'];
  const nomes2 = ['Alice Nogueira', 'Bernardo Cunha', 'Catarina Dias', 'Diogo Faria', 'Elis Marques'];

  const tipos = ['presenca', 'comportamento', 'participacao', 'atividade'];
  const valores = {
    presenca: ['presente', 'presente', 'presente', 'presente', 'falta'],
    comportamento: ['positivo', 'positivo', 'neutro', 'negativo', 'neutro'],
    participacao: ['alta', 'media', 'media', 'baixa', 'alta'],
    atividade: ['completo', 'completo', 'incompleto', 'naofez', 'completo']
  };

  function seedAlunos(turmaId, nomes) {
    nomes.forEach((nome, idx) => {
      const a = { id: uid(), turmaId, nome, observacao: idx === 0 ? 'Demonstra interesse por leitura.' : '', createdAt: Date.now() };
      db.alunos.push(a);
      // gerar registros nos últimos 14 dias
      for (let d = 14; d >= 0; d--) {
        const data = daysAgoIso(d);
        // pula domingos
        if (new Date(data + 'T12:00:00').getDay() === 0) continue;
        tipos.forEach(tipo => {
          // 80% chance de ter registro
          if (Math.random() > 0.85) return;
          // o aluno 3 e 8 são "problemáticos" para demonstrar alertas
          let pool = valores[tipo].slice();
          if (idx === 2) pool.push('falta', 'falta', 'negativo', 'baixa', 'naofez');
          if (idx === 7) pool.push('negativo', 'negativo', 'baixa');
          const valor = pool[Math.floor(Math.random() * pool.length)];
          db.registros.push({ id: uid(), alunoId: a.id, turmaId, data, tipo, valor, ts: Date.now() - d * 86400000 });
        });
      }
    });
  }
  seedAlunos(t1.id, nomes1);
  seedAlunos(t2.id, nomes2);

  // Matérias padrão para cada turma
  const materiasPadrao = ['Português', 'Matemática', 'Ciências', 'História', 'Geografia', 'Arte'];
  [t1, t2].forEach(turma => {
    materiasPadrao.forEach((nome, i) => {
      db.materias.push({ id: uid(), turmaId: turma.id, nome, ordem: i + 1 });
    });
  });

  // Notas demo: 1º bimestre completo, 2º parcial, alunos "problemáticos" com notas baixas
  function seedNotas(turmaId) {
    const alunos = db.alunos.filter(a => a.turmaId === turmaId);
    const materias = db.materias.filter(m => m.turmaId === turmaId);
    alunos.forEach((a, idx) => {
      // Define perfil de notas pra cada aluno
      let baseNota = 7.5;
      if (idx === 2) baseNota = 4.5;          // aluno em risco
      if (idx === 7) baseNota = 5.5;          // aluno com atenção
      if (idx === 0 || idx === 5) baseNota = 8.5; // alunos bons

      materias.forEach(m => {
        // 1º bimestre completo
        for (let av = 1; av <= 3; av++) {
          const variacao = (Math.random() - 0.5) * 2;
          const valor = Math.max(0, Math.min(10, +(baseNota + variacao).toFixed(1)));
          db.notas.push({
            id: uid(),
            alunoId: a.id, turmaId, materiaId: m.id,
            bimestre: 1, valor, peso: 1,
            descricao: `Avaliação ${av}`,
            data: daysAgoIso(60 - av * 15),
            ts: Date.now() - (60 - av * 15) * 86400000
          });
        }
        // 2º bimestre parcial (2 avaliações)
        for (let av = 1; av <= 2; av++) {
          if (Math.random() > 0.7) continue;
          const variacao = (Math.random() - 0.5) * 2;
          const valor = Math.max(0, Math.min(10, +(baseNota + variacao).toFixed(1)));
          db.notas.push({
            id: uid(),
            alunoId: a.id, turmaId, materiaId: m.id,
            bimestre: 2, valor, peso: 1,
            descricao: `Avaliação ${av}`,
            data: daysAgoIso(20 - av * 7),
            ts: Date.now() - (20 - av * 7) * 86400000
          });
        }
      });
    });
  }
  seedNotas(t1.id);
  seedNotas(t2.id);

  // Configurações iniciais
  db.config.bimestreAtual = 2;
  db.config.professor = 'Maria Silva';

  // Escola estruturada
  const escolaId = uid();
  db.escolas.push({
    id: escolaId,
    userId,
    nome: 'EMEF Pequeno Príncipe',
    cidade: 'São Paulo',
    uf: 'SP',
    endereco: 'Rua das Flores, 123 - Vila Madalena',
    diretor: 'Profª Joana Albuquerque',
    telefone: '(11) 3456-7890',
    createdAt: Date.now()
  });
  // Vincula as turmas à escola
  t1.escolaId = escolaId;
  t2.escolaId = escolaId;

  // uma ocorrência
  const aluno3 = db.alunos.find(a => a.turmaId === t1.id && a.nome === 'Clara Mendes');
  if (aluno3) {
    db.ocorrencias.push({
      id: uid(),
      alunoId: aluno3.id,
      turmaId: t1.id,
      descricao: 'Apresentou desconforto durante a aula e teve dificuldade em manter o foco. Conversamos individualmente após a atividade.',
      data: daysAgoIso(3),
      acaoTomada: 'Conversa individual e contato inicial com a família.',
      ts: Date.now()
    });
  }

  // Alguns eventos demo (próximos)
  const matMatT1 = db.materias.find(m => m.turmaId === t1.id && m.nome === 'Matemática');
  const matPortT1 = db.materias.find(m => m.turmaId === t1.id && m.nome === 'Português');
  db.eventos.push({
    id: uid(), userId, turmaId: t1.id, tipo: 'prova',
    data: daysAgoIso(-2), // daqui a 2 dias
    titulo: 'Prova bimestral de Matemática',
    descricao: 'Conteúdo: frações, multiplicação e divisão de números naturais.',
    materiaId: matMatT1?.id || null,
    avisarDiasAntes: 5,
    ts: Date.now()
  });
  db.eventos.push({
    id: uid(), userId, turmaId: t1.id, tipo: 'trabalho',
    data: daysAgoIso(-7), // daqui a 7 dias
    titulo: 'Entrega do trabalho de Português',
    descricao: 'Releitura do livro "O Pequeno Príncipe" em formato de cartaz.',
    materiaId: matPortT1?.id || null,
    avisarDiasAntes: 7,
    ts: Date.now()
  });
  db.eventos.push({
    id: uid(), userId, turmaId: t2.id, tipo: 'evento',
    data: daysAgoIso(-12),
    titulo: 'Passeio ao Museu de Ciências',
    descricao: 'Trazer lanche e autorização assinada pelos pais.',
    avisarDiasAntes: 7,
    ts: Date.now()
  });
  db.eventos.push({
    id: uid(), userId, turmaId: t1.id, tipo: 'lembrete',
    data: daysAgoIso(-1),
    titulo: 'Reunião de pais',
    descricao: 'Reunião com responsáveis sobre o desempenho do bimestre.',
    avisarDiasAntes: 3,
    ts: Date.now()
  });

  saveDB();
}

/* ============= 17. INIT ============= */
seedIfEmpty();
bootAuth();

// dica console
console.log('%c🎒 ClassControl', 'color:#B84B26;font-weight:bold;font-size:14px');
console.log('Conta demo: demo@classcontrol.com / senha: demo');
