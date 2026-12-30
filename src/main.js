import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/sometype-mono/400.css';
import './style.css';

import { formatBytes } from '../server/shared/plan.js';
import { get, post, request } from './lib/api.js';
import { $, $$, closeDialog, errorText, fail, fill, fullTime, h, openDialog, relTime, toast } from './lib/dom.js';

const state = { folder: '', options: { recursive: false, duplicates: false, others: true, byDate: 'none' }, plan: null, config: null, lastRun: null };
const COLORS = ['#c0562c', '#2f6f8f', '#5b7f2a', '#8a4fb3', '#b0832a', '#a43d5c', '#2f7d6d', '#6b5b3e', '#c2185b', '#3d66b5', '#7c6a12', '#4b7a2a'];
const colorOf = (folder) => {
  const i = state.config?.rules.findIndex((r) => r.folder === folder) ?? -1;
  return folder === 'Duplicados' ? '#8d7f73' : folder === 'Outros' ? '#6f6258' : COLORS[(i < 0 ? 0 : i) % COLORS.length];
};

// ------------------------------------------------------------------ escolher a pasta
function folderPicker(onChange) {
  const input = h('input', { id: 'folder', class: 'folder__input', value: state.folder, spellcheck: 'false', placeholder: 'C:\\Users\\voce\\Downloads', 'aria-label': 'Pasta para organizar', 'aria-describedby': 'folder-error' });
  input.addEventListener('change', () => {
    state.folder = input.value.trim();
    onChange?.();
  });
  const chip = (f) => h('button', { type: 'button', class: 'chip', title: f.path, onclick: () => ((input.value = state.folder = f.path), onChange?.()) }, f.label);
  const recent = (state.config?.recent ?? []).filter((r) => !state.config.suggested.some((s) => s.path === r)).slice(0, 4);
  return h(
    'section',
    { class: 'folder' },
    h('label', { class: 'label', for: 'folder' }, 'Pasta'),
    h('div', { class: 'folder__row' }, input, h('button', { type: 'button', class: 'btn btn--ghost', id: 'browse', onclick: () => browse(input.value || null, (p) => ((input.value = state.folder = p), onChange?.())) }, 'Escolher…')),
    h('p', { class: 'error', id: 'folder-error', role: 'alert' }),
    state.config?.suggested.length || recent.length ? h('div', { class: 'chips' }, state.config.suggested.map(chip), recent.map((r) => chip({ path: r, label: r.split(/[\\/]/).pop() || r }))) : '',
  );
}

async function browse(start, pick) {
  let data;
  try {
    data = await get(`/api/browse${start ? `?path=${encodeURIComponent(start)}` : ''}`);
  } catch {
    data = await get('/api/browse').catch((e) => (fail(e), null));
  }
  if (!data) return;
  openDialog(
    h('h2', {}, 'Escolher pasta'),
    h('p', { class: 'mono path' }, data.path),
    h(
      'ul',
      { class: 'browser', id: 'browser' },
      data.parent ? h('li', {}, h('button', { type: 'button', class: 'browser__item', onclick: () => browse(data.parent, pick) }, '↑ pasta de cima')) : '',
      data.folders.map((f) => h('li', {}, h('button', { type: 'button', class: 'browser__item', onclick: () => browse(f.path, pick) }, h('span', { class: 'browser__icon', 'aria-hidden': 'true' }), f.name))),
    ),
    h('p', { class: 'muted small' }, `${data.files} arquivo(s) soltos nesta pasta.`),
    h('div', { class: 'dialog__actions' }, h('button', { type: 'button', class: 'btn btn--ghost', onclick: closeDialog }, 'Cancelar'), h('button', { type: 'button', class: 'btn', onclick: () => (closeDialog(), pick(data.path)) }, 'Usar esta pasta')),
  );
}

// ------------------------------------------------------------------ organizar
async function showOrganize(root) {
  state.plan = null;
  const o = state.options;
  const opt = (name, label, hint) => h('label', { class: 'opt' }, h('input', { type: 'checkbox', name, checked: name === 'others' ? !o.others : o[name], onchange: (e) => ((o[name] = name === 'others' ? !e.target.checked : e.target.checked), clearPlan()) }), h('span', {}, h('b', {}, label), h('small', {}, hint)));
  fill(
    root,
    h(
      'form',
      { class: 'setup', id: 'setup', onsubmit: (e) => (e.preventDefault(), simulate()) },
      folderPicker(clearPlan),
      h(
        'fieldset',
        { class: 'opts' },
        h('legend', { class: 'label' }, 'Como organizar'),
        opt('recursive', 'Incluir subpastas', 'arquivos dentro de outras pastas também'),
        opt('duplicates', 'Separar duplicados', 'conteúdo igual vai para "Duplicados" — nada é apagado'),
        opt('others', 'Deixar o desconhecido onde está', 'em vez de mandar para "Outros"'),
        h('label', { class: 'opt opt--select' }, h('span', {}, h('b', {}, 'Separar por data'), h('small', {}, 'dentro de cada categoria')), h('select', { name: 'byDate', onchange: (e) => ((o.byDate = e.target.value), clearPlan()) }, [['none', 'Não'], ['year', 'Por ano'], ['month', 'Por ano e mês']].map(([v, l]) => h('option', { value: v, selected: v === o.byDate }, l)))),
      ),
      h('div', { class: 'setup__go' }, h('button', { type: 'submit', class: 'btn btn--big', id: 'simulate' }, 'Simular'), h('p', { class: 'muted small' }, 'Simular só mostra o que seria feito. Nada é movido até você confirmar.')),
    ),
    h('section', { id: 'plan', class: 'plan', 'aria-live': 'polite' }),
  );
}

function clearPlan() {
  state.plan = null;
  if ($('#plan')) fill($('#plan'));
  if ($('#folder-error')) $('#folder-error').textContent = '';
}

async function simulate() {
  state.folder = $('#folder').value.trim();
  $('#simulate').disabled = true;
  try {
    state.plan = await post('/api/plan', { folder: state.folder, ...state.options });
    state.folder = state.plan.root;
    $('#folder').value = state.plan.root;
    drawPlan();
  } catch (error) {
    $('#folder-error').textContent = errorText(error);
    fill($('#plan'));
  } finally {
    $('#simulate').disabled = false;
  }
}

function drawPlan() {
  const p = state.plan;
  const max = Math.max(1, ...p.folders.map((f) => f.count));
  const groups = p.folders.map((f) => {
    const list = p.moves.filter((m) => m.folder === f.folder);
    return h(
      'details',
      { class: 'drawer', style: { '--tab': colorOf(f.folder) }, open: p.folders.length <= 3 },
      h('summary', {}, h('span', { class: 'drawer__label' }, f.folder), h('span', { class: 'drawer__bar', 'aria-hidden': 'true' }, h('i', { style: { width: `${(f.count / max) * 100}%` } })), h('span', { class: 'drawer__count' }, `${f.count} · ${formatBytes(f.size)}`)),
      h(
        'ul',
        { class: 'moves' },
        list.slice(0, 50).map((m) => h('li', {}, h('span', { class: 'mono' }, m.from), h('span', { class: 'arrow', 'aria-label': 'vai para' }, '→'), h('span', { class: 'mono' }, m.to), m.renamed ? h('span', { class: 'badge' }, 'nome já existia') : '', m.duplicateOf ? h('span', { class: 'badge badge--dup', title: `igual a ${m.duplicateOf}` }, `igual a ${m.duplicateOf}`) : '')),
        list.length > 50 ? h('li', { class: 'muted' }, `… e mais ${list.length - 50}`) : '',
      ),
    );
  });
  fill(
    $('#plan'),
    h(
      'header',
      { class: 'plan__head' },
      h('div', {}, h('h2', {}, p.totals.moving ? `${p.totals.moving} arquivo(s) para organizar` : 'Nada para organizar'), h('p', { class: 'muted', id: 'plan-summary' }, `${p.totals.files} arquivo(s) encontrados · ${formatBytes(p.totals.bytes)} para mover${p.totals.renamed ? ` · ${p.totals.renamed} com nome ajustado` : ''}${p.totals.duplicates ? ` · ${p.totals.duplicates} duplicado(s)` : ''}`)),
      p.totals.moving ? h('button', { type: 'button', class: 'btn btn--big btn--go', id: 'organize', onclick: organize }, `Organizar ${p.totals.moving} arquivo(s)`) : '',
    ),
    p.totals.moving ? h('div', { class: 'drawers', id: 'drawers' }, groups) : h('p', { class: 'empty' }, 'Esta pasta já está organizada (ou só tem o que fica de fora).'),
    p.skipped.length
      ? h('details', { class: 'skipped' }, h('summary', {}, `${p.skipped.length} arquivo(s) ficam onde estão`), h('ul', {}, p.skipped.slice(0, 100).map((s) => h('li', {}, h('span', { class: 'mono' }, s.path), h('span', { class: 'muted' }, ` — ${s.reason}`)))))
      : '',
  );
}

async function organize() {
  const btn = $('#organize');
  btn.disabled = true;
  btn.textContent = 'Organizando…';
  try {
    const r = await post('/api/organize', { folder: state.folder, ...state.options });
    state.lastRun = r.id;
    fill(
      $('#plan'),
      h(
        'section',
        { class: 'done', id: 'done' },
        h('h2', {}, `${r.moved} arquivo(s) organizados`),
        h('p', {}, `${formatBytes(r.bytes)} em ${r.folders.length} pasta(s). ${r.skipped ? `${r.skipped} ficaram onde estavam.` : ''}`),
        r.failed.length ? h('ul', { class: 'failed' }, r.failed.map((f) => h('li', {}, h('span', { class: 'mono' }, f.path), ` — ${f.reason}`))) : '',
        h('div', { class: 'row' }, r.id ? h('button', { type: 'button', class: 'btn btn--ghost', id: 'undo-last', onclick: () => undo(r.id).then(() => showOrganize($('#main'))) }, 'Desfazer') : '', h('a', { class: 'btn btn--ghost', href: '#historico' }, 'Ver histórico')),
      ),
    );
  } catch (error) {
    fail(error);
    btn.disabled = false;
    btn.textContent = 'Organizar';
  }
}

async function undo(runId) {
  try {
    const r = await post('/api/undo', { folder: state.folder, runId });
    toast(`${r.restored} arquivo(s) devolvidos${r.kept.length ? `; ${r.kept.length} ficaram (foram mexidos depois)` : ''}.`);
    return r;
  } catch (error) {
    fail(error);
    return null;
  }
}

// ------------------------------------------------------------------ histórico
async function showHistory(root) {
  const load = async () => {
    const box = $('#runs');
    if (!state.folder) return fill(box, h('p', { class: 'empty' }, 'Escolha uma pasta para ver o que já foi organizado nela.'));
    try {
      const { runs } = await get(`/api/history?folder=${encodeURIComponent(state.folder)}`);
      $('#folder-error').textContent = '';
      return fill(
        box,
        runs.length
          ? h(
              'ol',
              { class: 'runs' },
              runs.map((r) =>
                h(
                  'li',
                  { class: `run${r.undoneAt ? ' run--undone' : ''}` },
                  h('div', {}, h('b', {}, `${r.moved} arquivo(s) · ${formatBytes(r.bytes)}`), h('p', { class: 'muted small' }, `${fullTime(r.at)} (${relTime(r.at)})${r.options.recursive ? ' · com subpastas' : ''}${r.options.byDate !== 'none' ? ' · por data' : ''}${r.options.duplicates ? ' · duplicados' : ''}`), r.undoneAt ? h('p', { class: 'small' }, `Desfeita ${relTime(r.undoneAt)}${r.undo?.kept.length ? ` · ${r.undo.kept.length} ficaram` : ''}`) : ''),
                  r.undoneAt ? h('span', { class: 'badge' }, 'desfeita') : h('button', { type: 'button', class: 'btn btn--ghost', onclick: async () => (await undo(r.id)) && load() }, 'Desfazer'),
                ),
              ),
            )
          : h('p', { class: 'empty' }, 'Nada organizado nesta pasta pelo Gaveta ainda.'),
      );
    } catch (error) {
      $('#folder-error').textContent = errorText(error);
      return fill(box);
    }
  };
  fill(root, h('div', { class: 'setup setup--narrow' }, folderPicker(load)), h('section', { id: 'runs' }));
  await load();
}

// ------------------------------------------------------------------ categorias
async function showRules(root) {
  state.config = await get('/api/config');
  const rows = state.config.rules.map((r) => ({ ...r }));
  const draw = () =>
    fill(
      $('#rules'),
      rows.map((r, i) =>
        h(
          'li',
          { class: 'rule', style: { '--tab': COLORS[i % COLORS.length] } },
          h('input', { class: 'rule__folder', value: r.folder, 'aria-label': `Pasta da categoria ${i + 1}`, oninput: (e) => (r.folder = e.target.value) }),
          h('input', { class: 'rule__exts mono', value: (Array.isArray(r.extensions) ? r.extensions : [r.extensions]).join(', '), 'aria-label': `Extensões de ${r.folder || 'categoria'}`, oninput: (e) => (r.extensions = e.target.value) }),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remover ${r.folder}`, title: 'Remover', onclick: () => (rows.splice(i, 1), draw()) }, '×'),
        ),
      ),
    );
  const ignore = h('textarea', { id: 'ignore', rows: '3', class: 'mono', placeholder: '*.log\nrascunho*' }, state.config.ignore.join('\n'));
  fill(
    root,
    h(
      'section',
      { class: 'card' },
      h('header', { class: 'card__head' }, h('div', {}, h('h2', {}, 'Categorias'), h('p', { class: 'muted' }, 'Cada categoria vira uma pasta. Uma extensão só pode estar em uma categoria; o que não estiver em nenhuma vai para "Outros".'))),
      h('ul', { class: 'rules', id: 'rules' }),
      h('button', { type: 'button', class: 'btn btn--ghost', id: 'add-rule', onclick: () => (rows.push({ folder: '', extensions: '' }), draw(), $$('#rules .rule__folder').at(-1).focus()) }, '+ Categoria'),
      h('h3', {}, 'Ignorar'),
      h('p', { class: 'muted small' }, 'Um padrão por linha; * vale qualquer coisa. Downloads em andamento, arquivos ocultos e temporários do Office já ficam de fora.'),
      ignore,
      h('p', { class: 'error', id: 'rules-error', role: 'alert' }),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            id: 'save-rules',
            onclick: async () => {
              try {
                state.config = { ...state.config, ...(await request('/api/config', { method: 'PUT', body: { rules: rows, ignore: ignore.value.split('\n') } })) };
                $('#rules-error').textContent = '';
                toast('Categorias salvas.');
              } catch (error) {
                $('#rules-error').textContent = errorText(error);
              }
            },
          },
          'Salvar',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn--ghost',
            onclick: async () => {
              if (!window.confirm('Voltar às categorias padrão? As suas serão substituídas.')) return;
              await post('/api/config/reset').catch(fail);
              toast('Categorias padrão restauradas.');
              await showRules(root);
            },
          },
          'Restaurar padrão',
        ),
      ),
    ),
  );
  draw();
}

// ------------------------------------------------------------------ rotas
const PAGES = { organizar: showOrganize, historico: showHistory, categorias: showRules };
let seq = 0;
async function route() {
  const mine = ++seq;
  const page = Object.hasOwn(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'organizar';
  for (const a of $$('.nav a')) a.setAttribute('aria-current', a.getAttribute('href') === `#${page}` ? 'page' : 'false');
  document.body.dataset.state = 'loading';
  try {
    state.config ??= await get('/api/config');
    state.folder ||= state.config.recent[0] ?? state.config.suggested.find((s) => s.label === 'Downloads')?.path ?? '';
    await PAGES[page]($('#main'));
  } catch (error) {
    if (mine === seq) fill($('#main'), h('p', { class: 'empty' }, errorText(error)));
  }
  if (mine === seq) document.body.dataset.state = 'ready';
}
window.addEventListener('hashchange', route);
route();
