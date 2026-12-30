#!/usr/bin/env node
/**
 * Gaveta na linha de comando.
 *
 *   gaveta simular   <pasta> [opções]    mostra o que seria feito (não mexe em nada)
 *   gaveta organizar <pasta> [opções]    organiza (pede confirmação; -s pula a pergunta)
 *   gaveta historico <pasta>             execuções registradas
 *   gaveta desfazer  <pasta> [execução]  devolve os arquivos (padrão: a última)
 *   gaveta painel                        abre o painel em http://localhost:3020
 *
 * Opções: --subpastas  --por-data ano|mes  --sem-outros  --duplicados  -s/--sim
 */
import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { createOrganizer } from '../server/organizer.js';
import { formatBytes } from '../server/shared/plan.js';

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint(1);
const dim = paint(2);
const green = paint(32);
const yellow = paint(33);
const red = paint(31);

export function parseArgs(argv) {
  const out = { command: argv[0], folder: null, runId: null, options: { recursive: false, byDate: 'none', others: true, duplicates: false }, yes: false };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--subpastas') out.options.recursive = true;
    else if (a === '--sem-outros') out.options.others = false;
    else if (a === '--duplicados') out.options.duplicates = true;
    else if (a === '-s' || a === '--sim') out.yes = true;
    else if (a === '--por-data') {
      const v = argv[++i];
      if (!['ano', 'mes', 'mês'].includes(v)) throw new Error('--por-data aceita "ano" ou "mes".');
      out.options.byDate = v === 'ano' ? 'year' : 'month';
    } else if (a.startsWith('-')) throw new Error(`Opção desconhecida: ${a}`);
    else if (!out.folder) out.folder = a;
    else if (!out.runId) out.runId = a;
    else throw new Error(`Argumento a mais: ${a}`);
  }
  return out;
}

function printPlan(p, log) {
  log(`${bold(p.root)}: ${p.totals.files} arquivo(s) encontrados, ${bold(p.totals.moving)} para organizar (${formatBytes(p.totals.bytes)})`);
  for (const f of p.folders) {
    log(`\n  ${bold(f.folder)} ${dim(`(${f.count}, ${formatBytes(f.size)})`)}`);
    const list = p.moves.filter((m) => m.folder === f.folder);
    for (const m of list.slice(0, 8)) log(`    ${m.from} ${dim('→')} ${m.to}${m.renamed ? yellow(' (nome já existia)') : ''}${m.duplicateOf ? yellow(` (igual a ${m.duplicateOf})`) : ''}`);
    if (list.length > 8) log(dim(`    … e mais ${list.length - 8}`));
  }
  if (p.skipped.length) {
    log(`\n  ${yellow(`Ficam onde estão (${p.skipped.length}):`)}`);
    for (const s of p.skipped.slice(0, 8)) log(`    ${s.path} ${dim(`— ${s.reason}`)}`);
    if (p.skipped.length > 8) log(dim(`    … e mais ${p.skipped.length - 8}`));
  }
}

export async function main(argv = process.argv.slice(2), { organizer = createOrganizer(), log = console.log, ask = null } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    log(red(error.message));
    return 2;
  }
  const need = () => {
    if (!args.folder) throw Object.assign(new Error('Informe a pasta. Ex.: gaveta simular "C:\\Users\\voce\\Downloads"'), { usage: true });
  };
  try {
    switch (args.command) {
      case 'simular': {
        need();
        const p = await organizer.plan(args.folder, args.options);
        printPlan(p, log);
        if (!p.moves.length) log(green('\nNada para organizar.'));
        else log(dim('\nNada foi movido. Para organizar: gaveta organizar <pasta> (com as mesmas opções).'));
        return 0;
      }
      case 'organizar': {
        need();
        const p = await organizer.plan(args.folder, args.options);
        if (!p.moves.length) {
          log(green('Nada para organizar.'));
          return 0;
        }
        printPlan(p, log);
        if (!args.yes) {
          const answer = ask ? await ask() : await (async () => {
            const rl = createInterface({ input: process.stdin, output: process.stdout });
            const a = await rl.question(`\nMover ${p.moves.length} arquivo(s)? [s/N] `);
            rl.close();
            return a;
          })();
          if (!/^s(im)?$/i.test(String(answer).trim())) {
            log('Cancelado. Nada foi movido.');
            return 1;
          }
        }
        const r = await organizer.apply(args.folder, args.options);
        log(green(`\n${r.moved} arquivo(s) organizados (${formatBytes(r.bytes)}).`));
        for (const f of r.failed) log(red(`  Não movido: ${f.path} — ${f.reason}`));
        if (r.id) log(dim(`Para desfazer: gaveta desfazer "${p.root}" ${r.id}`));
        return r.failed.length ? 3 : 0;
      }
      case 'historico': {
        need();
        const h = await organizer.history(args.folder);
        if (!h.runs.length) log('Nenhuma execução registrada nesta pasta.');
        for (const r of h.runs) log(`${r.id}  ${new Date(r.at).toLocaleString('pt-BR')}  ${r.moved} arquivo(s), ${formatBytes(r.bytes)}${r.undoneAt ? dim('  (desfeita)') : ''}`);
        return 0;
      }
      case 'desfazer': {
        need();
        let id = args.runId;
        if (!id) {
          const last = (await organizer.history(args.folder)).runs.find((r) => !r.undoneAt);
          if (!last) {
            log('Nada para desfazer nesta pasta.');
            return 1;
          }
          id = last.id;
        }
        const r = await organizer.undo(args.folder, id);
        log(green(`${r.restored} arquivo(s) devolvidos ao lugar de origem.`));
        for (const k of r.kept) log(yellow(`  Ficou: ${k.path} — ${k.reason}`));
        return 0;
      }
      case 'painel': {
        await import('../server/index.js');
        return 0;
      }
      default:
        log(`Uso:
  gaveta simular   <pasta> [opções]    mostra o que seria feito (não mexe em nada)
  gaveta organizar <pasta> [opções]    organiza (pede confirmação; -s pula a pergunta)
  gaveta historico <pasta>             execuções registradas
  gaveta desfazer  <pasta> [execução]  devolve os arquivos (padrão: a última)
  gaveta painel                        abre o painel em http://localhost:3020

Opções:
  --subpastas        inclui os arquivos das subpastas
  --por-data ano|mes separa cada categoria por ano (ou ano e mês) da modificação
  --sem-outros       deixa onde está o que não tem categoria
  --duplicados       arquivos com conteúdo igual vão para "Duplicados" (nada é apagado)
  -s, --sim          não pergunta antes de organizar`);
        return args.command ? 2 : 0;
    }
  } catch (error) {
    log(red(error.message));
    return error.usage ? 2 : 1;
  }
}

// executado direto (node bin/gaveta.js, npm run gaveta ou o comando "gaveta" instalado)
const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();
if (isMain) {
  main().then((code) => {
    if (process.argv[2] !== 'painel') process.exitCode = code;
  });
}
