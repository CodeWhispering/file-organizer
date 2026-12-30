import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../bin/gaveta.js';
import { createOrganizerServer } from '../server/app.js';
import { createOrganizer } from '../server/organizer.js';

const HOME = join(tmpdir(), 'casa-que-nao-existe');
let dir;
let org;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gaveta-'));
  org = createOrganizer({ configFile: join(dir, '..', `${dir.split(/[\\/]/).pop()}.json`), home: HOME });
  for (const n of ['foto.png', 'nota.pdf', 'musica.mp3']) writeFileSync(join(dir, n), n);
});
const top = () => readdirSync(dir).filter((n) => n !== '.gaveta').sort();

describe('API local', () => {
  let server;
  let base;
  beforeAll(async () => {
    server = createOrganizerServer({ organizer: { plan: (...a) => org.plan(...a), apply: (...a) => org.apply(...a), history: (...a) => org.history(...a), undo: (...a) => org.undo(...a), getConfig: () => org.getConfig(), saveConfig: (p) => org.saveConfig(p), resetRules: () => org.resetRules() }, home: HOME });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  const call = async (method, path, body, headers = { 'X-Gaveta': '1' }) => {
    const res = await fetch(base + path, { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };

  it('protege contra outros sites: exige o cabeçalho X-Gaveta e Host local', async () => {
    expect((await call('POST', '/api/organize', { folder: dir }, {})).body.error.code).toBe('missing_header');
    // DNS rebinding: o navegador mandaria o Host do site malicioso (o fetch do Node não deixa trocar o Host)
    const rebinding = await new Promise((ok) => {
      const req = request(`${base}/api/organize`, { method: 'POST', headers: { Host: 'evil.example', 'X-Gaveta': '1', 'Content-Type': 'application/json' } }, (res) => (res.resume(), ok(res.statusCode)));
      req.end(JSON.stringify({ folder: dir }));
    });
    expect(rebinding).toBe(403);
    const pre = await fetch(`${base}/api/organize`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-gaveta' } });
    expect(pre.headers.get('access-control-allow-origin')).toBeNull(); // preflight não liberado
    expect(top()).toEqual(['foto.png', 'musica.mp3', 'nota.pdf']);
  });

  it('simula, organiza, lista o histórico e desfaz', async () => {
    const p = (await call('POST', '/api/plan', { folder: dir })).body;
    expect(p.folders.map((f) => [f.folder, f.count])).toEqual([
      ['Áudio', 1],
      ['Imagens', 1],
      ['PDFs', 1],
    ]);
    const r = (await call('POST', '/api/organize', { folder: dir })).body;
    expect(r.moved).toBe(3);
    expect(top()).toEqual(['Imagens', 'PDFs', 'Áudio']);
    const h = (await call('GET', `/api/history?folder=${encodeURIComponent(dir)}`)).body;
    expect(h.runs[0]).toMatchObject({ id: r.id, moved: 3 });
    expect((await call('POST', '/api/undo', { folder: dir, runId: r.id })).body.restored).toBe(3);
    expect(top()).toEqual(['foto.png', 'musica.mp3', 'nota.pdf']);
    expect((await call('GET', '/api/config')).body.recent).toEqual([dir]);
  });

  it('erros explicados: pasta perigosa, regras inválidas, opção errada', async () => {
    expect((await call('POST', '/api/plan', { folder: '/' })).body.error).toMatchObject({ code: 'unsafe_folder' });
    expect((await call('PUT', '/api/config', { rules: [{ folder: 'A|B', extensions: 'x' }] })).body.error.message).toMatch(/Windows/);
    expect((await call('POST', '/api/plan', { folder: dir, byDate: 'semana' })).body.error.code).toBe('invalid_option');
  });

  it('navega pelas pastas para escolher', async () => {
    mkdirSync(join(dir, 'Clientes'));
    mkdirSync(join(dir, '.oculta'));
    const b = (await call('GET', `/api/browse?path=${encodeURIComponent(dir)}`)).body;
    expect(b).toMatchObject({ path: dir, folders: [{ name: 'Clientes', path: join(dir, 'Clientes') }], files: 3 });
    expect(b.parent).toBe(resolve(dir, '..'));
  });
});

describe('linha de comando', () => {
  const run = async (args, ask) => {
    const out = [];
    const code = await main(args, { organizer: org, log: (s = '') => out.push(String(s)), ask: ask && (async () => ask) });
    return { code, text: out.join('\n') };
  };

  it('simular mostra o plano e não mexe; organizar pergunta antes', async () => {
    const s = await run(['simular', dir]);
    expect(s.code).toBe(0);
    expect(s.text).toContain('3 arquivo(s) encontrados, 3 para organizar');
    expect(s.text).toContain('nota.pdf → PDFs/nota.pdf');
    expect(top()).toEqual(['foto.png', 'musica.mp3', 'nota.pdf']);
    expect((await run(['organizar', dir], 'n')).text).toContain('Cancelado. Nada foi movido.');
    expect(top()).toEqual(['foto.png', 'musica.mp3', 'nota.pdf']);
    const o = await run(['organizar', dir], 'sim');
    expect(o.text).toContain('3 arquivo(s) organizados');
    expect(o.text).toMatch(/Para desfazer: gaveta desfazer ".+" [\w-]+/);
    expect((await run(['historico', dir])).text).toMatch(/3 arquivo\(s\)/);
    expect((await run(['desfazer', dir])).text).toContain('3 arquivo(s) devolvidos');
    expect(top()).toEqual(['foto.png', 'musica.mp3', 'nota.pdf']);
  });

  it('opções e erros de uso', async () => {
    expect((await run(['simular', dir, '--por-data', 'semana'])).code).toBe(2);
    expect((await run(['simular'])).text).toContain('Informe a pasta');
    expect((await run(['qualquer'])).code).toBe(2);
    const s = await run(['simular', dir, '--por-data', 'ano', '--sem-outros', '--subpastas']);
    expect(s.text).toMatch(/PDFs\/\d{4}\/nota\.pdf/);
  });

  it('o comando de verdade (processo separado) com -s', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [resolve(__dirname, '../bin/gaveta.js'), 'organizar', dir, '-s'], { env: { ...process.env, NO_COLOR: '1', HOME: join(dir, '..', 'casa'), USERPROFILE: join(dir, '..', 'casa') } });
    expect(stdout).toContain('3 arquivo(s) organizados');
    expect(top()).toEqual(['Imagens', 'PDFs', 'Áudio']);
  });
});
