// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
let server;
let downloads;

async function waitFor(check, { timeout = 4000, message = 'condição' } = {}) {
  const start = Date.now();
  for (;;) {
    try {
      const value = check();
      if (value) return value;
    } catch {
      // ainda não
    }
    if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando ${message}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
function text(s, root) {
  const el = typeof s === 'string' ? $(s, root) : s;
  if (!el) return undefined;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const out = [];
  while (walker.nextNode()) out.push(walker.currentNode.nodeValue);
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
const ready = () => waitFor(() => document.body.dataset.state === 'ready', { message: 'página pronta' });
function go(hash) {
  const changed = new Promise((r) => window.addEventListener('hashchange', r, { once: true }));
  location.hash = hash;
  return changed.then(() => new Promise((r) => setTimeout(r, 0))).then(ready);
}
const button = (label, root = document) => $$('button', root).find((b) => b.textContent.trim() === label);
const top = () => readdirSync(downloads).filter((n) => n !== '.gaveta').sort();
const toastText = () => waitFor(() => !$('#toast').hidden && $('#toast').textContent, { message: 'aviso' });

beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  downloads = path.join(/HOME=(.+)/.exec(server.output)[1].trim(), 'Downloads');
  globalThis.fetch = (p, init) => nodeFetch(server.base + p, init);
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  window.confirm = vi.fn(() => true);
  document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  await import('../src/main.js');
  await ready();
});
afterAll(() => server?.stop());

describe('organizar', () => {
  it('sugere Downloads e Documentos e já começa pela pasta Downloads', () => {
    expect($$('.chips .chip').map((c) => c.textContent)).toEqual(['Downloads', 'Documentos']);
    expect($('#folder').value).toBe(downloads);
  });

  it('simula com duplicados: gavetas por categoria, nome repetido, duplicado e o que fica de fora', async () => {
    $('input[name="duplicates"]').click();
    button('Simular').click();
    await waitFor(() => $('#drawers'), { message: 'plano' });
    expect(text('#plan h2')).toBe('6 arquivo(s) para organizar');
    expect(text('#plan-summary')).toMatch(/^7 arquivo\(s\) encontrados · .+ para mover · 1 com nome ajustado · 1 duplicado\(s\)$/);
    expect($$('.drawer__label').map((l) => l.textContent).sort()).toEqual(['Duplicados', 'Imagens', 'Instaladores', 'Outros', 'PDFs', 'Planilhas']);
    const img = $$('.drawer').find((d) => text('.drawer__label', d) === 'Imagens');
    expect(text('.moves li', img)).toBe('foto-ferias.jpg → Imagens/foto-ferias (2).jpg nome já existia');
    expect(text('.skipped summary')).toBe('1 arquivo(s) ficam onde estão');
    expect(text('.skipped li')).toBe('filme.mp4.crdownload — download ou arquivo temporário em andamento');
    expect(top()).toContain('foto-ferias.jpg'); // simular não mexe
  });

  it('mudar uma opção limpa a simulação (o plano mostrado é sempre o que vai acontecer)', async () => {
    $('input[name="duplicates"]').click();
    expect($('#drawers')).toBeNull();
    $('input[name="duplicates"]').click();
    button('Simular').click();
    await waitFor(() => $('#organize'), { message: 'plano de novo' });
  });

  it('organiza de verdade e desfaz', async () => {
    $('#organize').click();
    await waitFor(() => $('#done'), { message: 'concluído' });
    expect(text('#done h2')).toBe('6 arquivo(s) organizados');
    expect(top()).toEqual(['Duplicados', 'Imagens', 'Instaladores', 'Outros', 'PDFs', 'Planilhas', 'filme.mp4.crdownload']);
    $('#undo-last').click();
    expect(await toastText()).toBe('6 arquivo(s) devolvidos.');
    await waitFor(() => $('#simulate'), { message: 'volta ao início' });
    expect(top()).toEqual(['Imagens', 'LEIAME', 'boleto-dezembro-copia.pdf', 'boleto-dezembro.pdf', 'filme.mp4.crdownload', 'foto-ferias.jpg', 'instalador.exe', 'planilha-gastos.xlsx']);
  });

  it('pasta perigosa ou inexistente: explica e não simula', async () => {
    $('#folder').value = '/';
    $('#folder').dispatchEvent(new Event('change'));
    button('Simular').click();
    await waitFor(() => text('#folder-error'), { message: 'erro' });
    expect(text('#folder-error')).toMatch(/^A raiz do disco não pode ser organizada/);
    $('#folder').value = downloads;
    $('#folder').dispatchEvent(new Event('change'));
  });

  it('escolher pasta navegando', async () => {
    $('#browse').click();
    await waitFor(() => $('#dialog[open] #browser'), { message: 'navegador de pastas' });
    expect($$('#browser .browser__item').map((b) => b.textContent)).toEqual(['↑ pasta de cima', 'Imagens']);
    button('↑ pasta de cima').click();
    await waitFor(() => $$('#browser .browser__item').some((b) => b.textContent === 'Downloads'), { message: 'pasta de cima' });
    $$('#browser .browser__item').find((b) => b.textContent === 'Documents').click();
    await waitFor(() => text('#dialog .path')?.endsWith('Documents'), { message: 'Documents' });
    button('Usar esta pasta').click();
    expect($('#folder').value.endsWith('Documents')).toBe(true);
    $('#folder').value = downloads;
    $('#folder').dispatchEvent(new Event('change'));
  });
});

describe('histórico e categorias', () => {
  it('histórico mostra a execução desfeita', async () => {
    await go('#historico');
    await waitFor(() => $('.run'), { message: 'execuções' });
    expect(text('.run b')).toMatch(/^6 arquivo\(s\) · /);
    expect(text('.run .badge')).toBe('desfeita');
  });

  it('categoria nova, erro de extensão repetida explicado e salvar', async () => {
    await go('#categorias');
    expect($$('#rules .rule__folder')[0].value).toBe('Imagens');
    button('+ Categoria').click();
    const last = $$('#rules .rule').at(-1);
    const folder = $('.rule__folder', last);
    const exts = $('.rule__exts', last);
    folder.value = 'Boletos';
    folder.dispatchEvent(new Event('input'));
    exts.value = 'pdf';
    exts.dispatchEvent(new Event('input'));
    $('#save-rules').click();
    await waitFor(() => text('#rules-error'), { message: 'erro' });
    expect(text('#rules-error')).toBe('A extensão .pdf está em "PDFs" e em "Boletos". Deixe em uma só.');
    exts.value = 'ofx, ret';
    exts.dispatchEvent(new Event('input'));
    $('#ignore').value = '*.log';
    $('#toast').hidden = true;
    $('#save-rules').click();
    expect(await toastText()).toBe('Categorias salvas.');
    const cfg = await (await nodeFetch(`${server.base}/api/config`, { headers: { 'X-Gaveta': '1' } })).json();
    expect(cfg.rules.at(-1)).toEqual({ folder: 'Boletos', extensions: ['ofx', 'ret'] });
    expect(cfg.ignore).toEqual(['*.log']);
  });
});
