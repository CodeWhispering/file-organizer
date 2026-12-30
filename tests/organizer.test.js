import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkRoot, createOrganizer } from '../server/organizer.js';

let dir;
let org;
const HOME = join(tmpdir(), 'casa-que-nao-existe');
const put = (rel, content = rel, mtime) => {
  const p = join(dir, ...rel.split('/'));
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, content);
  if (mtime) utimesSync(p, mtime, mtime);
};
/** Árvore da pasta (sem o registro .gaveta), com "/" em qualquer sistema. */
const tree = (sub = '') =>
  readdirSync(join(dir, sub), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath ?? e.path, e.name).slice(dir.length + 1).split(/[\\/]/).join('/'))
    .filter((p) => !p.startsWith('.gaveta/'))
    .sort();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gaveta-'));
  org = createOrganizer({ configFile: join(dir, '..', `${dir.split(/[\\/]/).pop()}.json`), home: HOME, now: () => new Date('2026-12-07T12:00:00Z') });
});

describe('pastas permitidas', () => {
  it('recusa raiz, pasta do usuário inteira, pastas de sistema e o que não existe', async () => {
    await expect(checkRoot('/', { home: HOME })).rejects.toThrow('A raiz do disco');
    mkdirSync(HOME, { recursive: true });
    await expect(checkRoot(HOME, { home: HOME })).rejects.toThrow('A pasta do usuário inteira');
    mkdirSync(join(HOME, 'AppData', 'Local'), { recursive: true });
    await expect(checkRoot(join(HOME, 'AppData', 'Local'), { home: HOME })).rejects.toThrow('pasta de sistema');
    await expect(checkRoot(join(dir, 'nao-existe'), { home: HOME })).rejects.toThrow('não existe');
    put('a.txt');
    await expect(checkRoot(join(dir, 'a.txt'), { home: HOME })).rejects.toThrow('é um arquivo');
    expect(await checkRoot(`"${dir}"`, { home: HOME })).toBe(dir); // aspas de "copiar como caminho" do Windows
  });
});

describe('simular, organizar e desfazer no disco', () => {
  it('simular não mexe em nada', async () => {
    put('foto.jpg');
    put('contrato.pdf');
    const p = await org.plan(dir);
    expect(p.totals).toMatchObject({ files: 2, moving: 2 });
    expect(tree()).toEqual(['contrato.pdf', 'foto.jpg']);
  });

  it('organiza, preserva data e conteúdo, não sobrescreve e registra; desfazer devolve tudo', async () => {
    const old = new Date('2024-05-02T10:00:00Z');
    put('foto.jpg', 'nova', old);
    put('Imagens/foto.jpg', 'antiga');
    put('relatorio.docx');
    put('sem-extensao');
    put('baixando.zip.crdownload');
    const r = await org.apply(dir);
    expect(r).toMatchObject({ moved: 3, failed: [], skipped: 1 });
    expect(tree()).toEqual(['Documentos/relatorio.docx', 'Imagens/foto (2).jpg', 'Imagens/foto.jpg', 'Outros/sem-extensao', 'baixando.zip.crdownload']);
    expect(readFileSync(join(dir, 'Imagens', 'foto.jpg'), 'utf8')).toBe('antiga'); // o que estava lá continua
    expect(readFileSync(join(dir, 'Imagens', 'foto (2).jpg'), 'utf8')).toBe('nova');
    expect(statSync(join(dir, 'Imagens', 'foto (2).jpg')).mtime.toISOString()).toBe(old.toISOString());
    const h = await org.history(dir);
    expect(h.runs).toEqual([expect.objectContaining({ id: r.id, moved: 3, undoneAt: null })]);
    const u = await org.undo(dir, r.id);
    expect(u).toMatchObject({ restored: 3, kept: [], removedFolders: 2 }); // Documentos e Outros; Imagens já existia
    expect(tree()).toEqual(['Imagens/foto.jpg', 'baixando.zip.crdownload', 'foto.jpg', 'relatorio.docx', 'sem-extensao']);
    await expect(org.undo(dir, r.id)).rejects.toThrow('já foi desfeita');
    expect((await org.history(dir)).runs[0].undoneAt).toBeTruthy();
  });

  it('desfazer não devolve o que foi mudado depois e não sobrescreve quem ocupou o lugar', async () => {
    put('a.pdf', '12345');
    put('b.pdf', 'b');
    const r = await org.apply(dir);
    writeFileSync(join(dir, 'PDFs', 'a.pdf'), 'editado depois'); // tamanho mudou
    put('b.pdf', 'outro b'); // alguém criou outro b.pdf na origem
    const u = await org.undo(dir, r.id);
    expect(u.restored).toBe(1);
    expect(u.kept).toEqual([{ path: 'PDFs/a.pdf', reason: 'foi alterado depois de organizado' }]);
    expect(tree()).toEqual(['PDFs/a.pdf', 'b (2).pdf', 'b.pdf']);
  });

  it('subpastas, por data e duplicados (nada é apagado)', async () => {
    const jan = new Date('2025-01-15T12:00:00Z');
    put('Viagem/praia.jpg', 'mar', jan);
    put('Viagem/praia-copia.jpg', 'mar', new Date('2025-01-16T12:00:00Z'));
    put('Viagem/roteiro.pdf', 'pdf', jan);
    put('.oculta/x.jpg');
    const p = await org.plan(dir, { recursive: true, byDate: 'month', duplicates: true });
    expect(p.totals).toMatchObject({ files: 3, moving: 3, duplicates: 1 });
    await org.apply(dir, { recursive: true, byDate: 'month', duplicates: true });
    expect(tree()).toEqual(['.oculta/x.jpg', 'Duplicados/praia-copia.jpg', 'Imagens/2025/01-janeiro/praia.jpg', 'PDFs/2025/01-janeiro/roteiro.pdf']);
    expect(existsSync(join(dir, 'Viagem'))).toBe(true); // a pasta vazia fica: não foi o Gaveta que criou
  });

  it('atalhos (links simbólicos) não são seguidos nem movidos', async (ctx) => {
    put('real.pdf');
    try {
      symlinkSync(join(dir, 'real.pdf'), join(dir, 'atalho.pdf'));
    } catch {
      ctx.skip(); // Windows sem permissão para criar link
    }
    const p = await org.plan(dir);
    expect(p.moves.map((m) => m.from)).toEqual(['real.pdf']);
    expect(p.totals.links).toBe(1);
  });

  it('entre discos diferentes (EXDEV): copia, confere e só então apaga a origem', async () => {
    const crossDevice = async () => {
      throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
    };
    const o = createOrganizer({ configFile: join(dir, '..', 'exdev.json'), home: HOME, rename: crossDevice });
    put('video.mp4', 'x'.repeat(1000));
    expect((await o.apply(dir)).moved).toBe(1);
    expect(tree()).toEqual(['Vídeos/video.mp4']);
  });

  it('arquivo em uso: os outros seguem e o motivo é explicado', async () => {
    const busy = async (from, to) => {
      if (from.endsWith('aberto.xlsx')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      return rename(from, to);
    };
    const o = createOrganizer({ configFile: join(dir, '..', 'busy.json'), home: HOME, rename: busy });
    put('aberto.xlsx');
    put('livre.xlsx');
    const r = await o.apply(dir);
    expect(r.moved).toBe(1);
    expect(r.failed).toEqual([{ path: 'aberto.xlsx', reason: 'arquivo em uso ou sem permissão (feche o programa que está com ele aberto)' }]);
  });

  it('regras e padrões personalizados ficam salvos; inválidos são recusados', async () => {
    await org.saveConfig({ rules: [{ folder: 'Notas fiscais', extensions: 'xml, pdf' }], ignore: ['*.log'] });
    put('nfe-123.xml');
    put('boleto.pdf');
    put('erro.log');
    put('foto.jpg');
    const p = await org.plan(dir, { others: false });
    expect(p.moves.map((m) => m.to).sort()).toEqual(['Notas fiscais/boleto.pdf', 'Notas fiscais/nfe-123.xml']);
    expect(p.skipped.map((s) => s.path).sort()).toEqual(['erro.log', 'foto.jpg']);
    await expect(org.saveConfig({ rules: [{ folder: 'X', extensions: 'pdf' }, { folder: 'Y', extensions: 'pdf' }] })).rejects.toThrow('A extensão .pdf está em "X" e em "Y"');
    await org.resetRules();
    expect((await org.getConfig()).rules[0].folder).toBe('Imagens');
    expect((await org.getConfig()).recent).toEqual([]);
  });
});
