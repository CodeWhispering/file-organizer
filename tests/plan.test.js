import { describe, expect, it } from 'vitest';
import { buildPlan, compileIgnore, extensionOf, freeName, normalizeRules } from '../server/shared/plan.js';

const f = (path, size = 100, mtime = Date.parse('2026-11-20T15:00:00Z')) => ({ path, name: path.split('/').pop(), size, mtime });
const moves = (p) => p.moves.map((m) => [m.from, m.to]);

describe('plano', () => {
  it('cada arquivo para a pasta da sua categoria; extensão sem maiúsculas', () => {
    const p = buildPlan([f('Foto.JPEG'), f('nota.pdf'), f('planilha.xlsx'), f('musica.mp3'), f('setup.exe'), f('script.ps1')]);
    expect(moves(p)).toEqual([
      ['Foto.JPEG', 'Imagens/Foto.JPEG'],
      ['musica.mp3', 'Áudio/musica.mp3'],
      ['nota.pdf', 'PDFs/nota.pdf'],
      ['planilha.xlsx', 'Planilhas/planilha.xlsx'],
      ['script.ps1', 'Código/script.ps1'],
      ['setup.exe', 'Instaladores/setup.exe'],
    ]);
    expect(p.folders.map((x) => x.folder)).toEqual(['Áudio', 'Código', 'Imagens', 'Instaladores', 'PDFs', 'Planilhas']);
  });

  it('sem categoria vai para Outros (ou fica, se a pessoa preferir)', () => {
    expect(moves(buildPlan([f('LEIAME'), f('dados.xyz')]))).toEqual([
      ['dados.xyz', 'Outros/dados.xyz'],
      ['LEIAME', 'Outros/LEIAME'],
    ]);
    const p = buildPlan([f('LEIAME'), f('dados.xyz')], { others: false });
    expect(p.moves).toEqual([]);
    expect(p.skipped).toEqual([
      { path: 'dados.xyz', reason: 'extensão .xyz sem categoria' },
      { path: 'LEIAME', reason: 'arquivo sem extensão' },
    ]);
  });

  it('não mexe em download em andamento, temporário do Office, oculto e arquivo de sistema', () => {
    const p = buildPlan([f('filme.mp4.crdownload'), f('relatorio.docx.part'), f('~$relatorio.docx'), f('.env'), f('desktop.ini'), f('Thumbs.db')]);
    expect(p.moves).toEqual([]);
    expect(p.skipped.map((s) => [s.path, s.reason])).toEqual([
      ['.env', 'arquivo oculto'],
      ['~$relatorio.docx', 'arquivo temporário do Office (documento aberto)'],
      ['filme.mp4.crdownload', 'download ou arquivo temporário em andamento'],
      ['relatorio.docx.part', 'download ou arquivo temporário em andamento'],
    ]);
  });

  it('nome repetido não sobrescreve: ganha (2), (3), também contra o que já está na pasta', () => {
    const p = buildPlan([f('a/foto.jpg', 1, 1), f('b/foto.jpg', 2, 2), f('c/FOTO.jpg', 3, 3)], { existing: ['Imagens/foto.jpg'] });
    expect(moves(p)).toEqual([
      ['a/foto.jpg', 'Imagens/foto (2).jpg'],
      ['b/foto.jpg', 'Imagens/foto (3).jpg'],
      ['c/FOTO.jpg', 'Imagens/FOTO (4).jpg'], // o Windows não diferencia maiúsculas
    ]);
    expect(p.moves.every((m) => m.renamed)).toBe(true);
    expect(freeName('nome', new Set(['nome']))).toBe('nome (2)');
  });

  it('o que já está nas pastas organizadas fica; subpastas comuns entram', () => {
    expect(moves(buildPlan([f('Imagens/velha.jpg'), f('Outros/x.abc'), f('Viagem/praia.jpg')]))).toEqual([['Viagem/praia.jpg', 'Imagens/praia.jpg']]);
  });

  it('por data: ano ou ano e mês da última modificação', () => {
    const mar = Date.parse('2025-03-10T12:00:00Z');
    expect(buildPlan([f('a.pdf', 1, mar)], { byDate: 'year' }).moves[0].to).toBe('PDFs/2025/a.pdf');
    expect(buildPlan([f('a.pdf', 1, mar)], { byDate: 'month' }).moves[0].to).toBe('PDFs/2025/03-março/a.pdf');
  });

  it('duplicados (mesmo conteúdo) vão para Duplicados; o mais antigo fica na categoria', () => {
    const p = buildPlan(
      [
        { ...f('copia.jpg', 500, Date.parse('2026-06-02T12:00:00Z')), hash: 'abc' },
        { ...f('original.jpg', 500, Date.parse('2026-06-01T12:00:00Z')), hash: 'abc' },
        { ...f('outra.jpg', 500, Date.parse('2026-06-03T12:00:00Z')), hash: 'def' },
      ],
      { duplicates: true, byDate: 'year' },
    );
    expect(p.moves.map((m) => [m.from, m.to, m.duplicateOf])).toEqual([
      ['original.jpg', 'Imagens/2026/original.jpg', undefined],
      ['copia.jpg', 'Duplicados/copia.jpg', 'original.jpg'],
      ['outra.jpg', 'Imagens/2026/outra.jpg', undefined],
    ]);
  });

  it('padrões para ignorar', () => {
    const ig = compileIgnore(['*.log', 'rascunho*', 'notas.txt']);
    expect(['erro.LOG', 'rascunho final.docx', 'notas.txt', 'notas2.txt'].map(ig)).toEqual([true, true, true, false]);
    expect(buildPlan([f('erro.log'), f('a.txt')], { ignore: ['*.log'] }).skipped).toEqual([{ path: 'erro.log', reason: 'combina com um padrão para ignorar' }]);
  });
});

describe('categorias e nomes', () => {
  it('extensão', () => {
    expect(['a.TAR.GZ', 'arquivo', '.gitignore', 'x.', 'foto.jpeg'].map(extensionOf)).toEqual(['gz', '', '', '', 'jpeg']);
  });

  it('regras: aceita texto ou lista, com ponto ou *.; recusa o que o Windows não aceita e extensão repetida', () => {
    expect(normalizeRules([{ folder: 'Notas fiscais', extensions: '*.XML, .pdf  nfe' }])).toEqual([{ folder: 'Notas fiscais', extensions: ['xml', 'pdf', 'nfe'] }]);
    expect(() => normalizeRules([{ folder: 'A:B', extensions: ['x'] }])).toThrow('caracteres que o Windows não aceita');
    expect(() => normalizeRules([{ folder: 'Pasta.', extensions: ['x'] }])).toThrow('Windows');
    expect(() => normalizeRules([{ folder: 'A', extensions: ['pdf'] }, { folder: 'B', extensions: ['PDF'] }])).toThrow('A extensão .pdf está em "A" e em "B"');
    expect(() => normalizeRules([{ folder: 'A', extensions: ['x'] }, { folder: 'a', extensions: ['y'] }])).toThrow('aparece em duas categorias');
    expect(() => normalizeRules([{ folder: 'A', extensions: [] }])).toThrow('pelo menos uma extensão');
    expect(() => normalizeRules([])).toThrow('pelo menos uma categoria');
  });
});
