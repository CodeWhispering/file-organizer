/**
 * A parte que mexe no disco: lê a pasta, monta o plano (shared/plan.js), move os arquivos e
 * registra cada execução em <pasta>/.gaveta/historico para poder desfazer.
 *
 * Nunca apaga arquivo: duplicados vão para "Duplicados", conflitos de nome ganham " (2)" e o
 * desfazer só devolve o que ainda está onde foi deixado (mesmo tamanho).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, rename, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, parse, relative, resolve, sep } from 'node:path';
import { DEFAULT_RULES, DUPLICATES, OTHERS, PlanError, buildPlan, normalizeRules } from './shared/plan.js';

export class OrganizerError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const JOURNAL_DIR = join('.gaveta', 'historico');
const MAX_FILES = 50_000;

/**
 * Pasta que pode ser organizada: existe, é pasta e não é a raiz do disco, a pasta do usuário
 * inteira nem uma pasta de sistema (organizar essas quebraria programas).
 */
export async function checkRoot(input, { home = homedir() } = {}) {
  const raw = String(input ?? '').trim().replace(/^"(.*)"$/, '$1');
  if (!raw) throw new OrganizerError('invalid_folder', 'Informe a pasta.');
  const root = resolve(raw.replace(/^~(?=$|[\\/])/, home));
  let st;
  try {
    st = await stat(root);
  } catch {
    throw new OrganizerError('folder_not_found', `A pasta "${root}" não existe.`, 404);
  }
  if (!st.isDirectory()) throw new OrganizerError('not_a_folder', `"${root}" é um arquivo, não uma pasta.`);
  const norm = (p) => resolve(p).toLowerCase().replace(/[\\/]+$/, '');
  if (parse(root).root === root || root === sep) throw new OrganizerError('unsafe_folder', 'A raiz do disco não pode ser organizada: escolha uma pasta como Downloads ou Área de Trabalho.');
  const blocked = [home, join(home, 'AppData'), join(home, 'Library'), join(home, '.config'), 'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData', '/usr', '/etc', '/bin', '/sbin', '/var', '/System', '/Applications', '/opt', '/boot'];
  const r = norm(root);
  for (const b of blocked) {
    const nb = norm(b);
    if (r === nb || (nb !== norm(home) && r.startsWith(`${nb}${sep}`))) throw new OrganizerError('unsafe_folder', r === norm(home) ? 'A pasta do usuário inteira não pode ser organizada: escolha uma pasta dentro dela, como Downloads.' : `"${root}" é uma pasta de sistema ou de programas e não pode ser organizada.`);
  }
  return root;
}

function hashFile(path) {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('end', () => ok(h.digest('hex')))
      .on('error', fail);
  });
}

const toRel = (root, p) => relative(root, p).split(sep).join('/');

/**
 * Lista os arquivos (e, à parte, o que já existe nas pastas de destino, para não sobrescrever).
 * Atalhos/links simbólicos não são seguidos nem movidos.
 */
export async function scan(root, { recursive = false, rules = DEFAULT_RULES, hashes = false } = {}) {
  const managed = new Set([...rules.map((r) => r.folder.toLowerCase()), OTHERS.toLowerCase(), DUPLICATES.toLowerCase()]);
  const files = [];
  const existing = [];
  let links = 0;
  async function walk(dir, depth, insideManaged) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // sem permissão: segue com o resto
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isSymbolicLink()) {
        links += 1;
        continue;
      }
      if (e.isDirectory()) {
        if (e.name === '.gaveta') continue;
        const isManaged = depth === 0 && managed.has(e.name.toLowerCase());
        if (isManaged || insideManaged) await walk(full, depth + 1, true);
        else if (recursive && !e.name.startsWith('.')) await walk(full, depth + 1, false);
        continue;
      }
      if (!e.isFile()) continue;
      if (insideManaged) {
        existing.push(toRel(root, full));
        continue;
      }
      if (files.length >= MAX_FILES) throw new OrganizerError('too_many_files', `Mais de ${MAX_FILES.toLocaleString('pt-BR')} arquivos: organize uma pasta menor ou sem incluir as subpastas.`);
      const st = await lstat(full);
      files.push({ path: toRel(root, full), name: e.name, size: st.size, mtime: st.mtimeMs });
    }
  }
  await walk(root, 0, false);
  if (hashes) {
    // só compara conteúdo de arquivos com o mesmo tamanho (rápido mesmo com muitas fotos)
    const bySize = new Map();
    for (const f of files) bySize.set(f.size, (bySize.get(f.size) ?? 0) + 1);
    for (const f of files) if (f.size > 0 && bySize.get(f.size) > 1) f.hash = await hashFile(join(root, ...f.path.split('/')));
  }
  return { files, existing, links };
}

/**
 * @param {{ configFile?: string, now?: () => Date, rename?: typeof rename, home?: string }} [deps]
 */
export function createOrganizer({ configFile = join(homedir(), '.gaveta.json'), now = () => new Date(), rename: move = rename, home = homedir() } = {}) {
  // ------------------------------------------------------------------ configuração
  async function getConfig() {
    let saved = {};
    try {
      saved = JSON.parse(await readFile(configFile, 'utf8'));
    } catch {
      saved = {};
    }
    return { rules: saved.rules ?? DEFAULT_RULES, ignore: saved.ignore ?? [], recent: saved.recent ?? [] };
  }
  async function saveConfig(patch) {
    const current = await getConfig();
    const next = { ...current, ...patch };
    if (patch.rules) {
      try {
        next.rules = normalizeRules(patch.rules);
      } catch (error) {
        if (error instanceof PlanError) throw new OrganizerError('invalid_rules', error.message, 422);
        throw error;
      }
    }
    if (patch.ignore) next.ignore = patch.ignore.map((s) => String(s).trim()).filter(Boolean).slice(0, 100);
    await mkdir(dirname(configFile), { recursive: true });
    await writeFile(configFile, `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }
  async function remember(root) {
    const c = await getConfig();
    await saveConfig({ recent: [root, ...c.recent.filter((r) => r !== root)].slice(0, 8) });
  }
  const resetRules = () => saveConfig({ rules: DEFAULT_RULES });

  // ------------------------------------------------------------------ simular
  async function plan(folder, { recursive = false, byDate = 'none', others = true, duplicates = false } = {}) {
    if (!['none', 'year', 'month'].includes(byDate)) throw new OrganizerError('invalid_option', '"byDate": none, year ou month.');
    const root = await checkRoot(folder, { home });
    const cfg = await getConfig();
    const found = await scan(root, { recursive, rules: cfg.rules, hashes: duplicates });
    let p;
    try {
      p = buildPlan(found.files, { rules: cfg.rules, ignore: cfg.ignore, others, byDate, duplicates, existing: found.existing });
    } catch (error) {
      if (error instanceof PlanError) throw new OrganizerError('invalid_rules', error.message, 422);
      throw error;
    }
    const total = p.moves.reduce((s, m) => s + m.size, 0);
    return { root, options: { recursive, byDate, others, duplicates }, ...p, totals: { files: found.files.length, moving: p.moves.length, bytes: total, renamed: p.moves.filter((m) => m.renamed).length, duplicates: p.moves.filter((m) => m.duplicateOf).length, links: found.links } };
  }

  // ------------------------------------------------------------------ organizar
  /** Move um arquivo; entre discos diferentes (EXDEV), copia, confere o tamanho e só então apaga a origem. */
  async function moveFile(from, to) {
    try {
      await move(from, to);
    } catch (error) {
      if (error.code !== 'EXDEV') throw error;
      const st = await stat(from);
      await copyFile(from, to);
      if ((await stat(to)).size !== st.size) {
        await unlink(to);
        throw new Error('cópia incompleta');
      }
      await utimes(to, st.atime, st.mtime);
      await unlink(from);
    }
  }

  async function exists(p) {
    try {
      await lstat(p);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Refaz o plano na hora (a pasta pode ter mudado desde a simulação) e move. Cada movimento
   * entra no registro; se um falhar (arquivo aberto em outro programa), os outros continuam.
   */
  async function apply(folder, options = {}) {
    const p = await plan(folder, options);
    const root = p.root;
    const id = `${now().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`;
    const done = [];
    const failed = [];
    const created = new Set();
    for (const m of p.moves) {
      const from = join(root, ...m.from.split('/'));
      let to = join(root, ...m.to.split('/'));
      try {
        const dir = dirname(to);
        if (!(await exists(dir))) {
          await mkdir(dir, { recursive: true });
          for (let d = dir; d !== root && d.startsWith(root); d = dirname(d)) created.add(toRel(root, d));
        }
        // apareceu um arquivo com o mesmo nome depois da simulação: escolhe outro nome
        for (let n = 2; await exists(to); n += 1) {
          const parsed = parse(join(root, ...m.to.split('/')));
          to = join(parsed.dir, `${parsed.name.replace(/ \(\d+\)$/, '')} (${n})${parsed.ext}`);
        }
        await moveFile(from, to);
        done.push({ from: m.from, to: toRel(root, to), size: m.size, folder: m.folder });
      } catch (error) {
        failed.push({ path: m.from, reason: error.code === 'EBUSY' || error.code === 'EPERM' ? 'arquivo em uso ou sem permissão (feche o programa que está com ele aberto)' : error.code === 'ENOENT' ? 'o arquivo sumiu antes de ser movido' : `não foi possível mover (${error.code ?? error.message})` });
      }
    }
    const run = { id, at: now().toISOString(), root, options: p.options, moved: done, failed, skipped: p.skipped, createdFolders: [...created].sort((a, b) => b.length - a.length), undoneAt: null };
    if (done.length) {
      await mkdir(join(root, JOURNAL_DIR), { recursive: true });
      await writeFile(join(root, JOURNAL_DIR, `${id}.json`), `${JSON.stringify(run, null, 2)}\n`);
    }
    await remember(root);
    return { id: done.length ? id : null, moved: done.length, bytes: done.reduce((s, m) => s + m.size, 0), failed, skipped: p.skipped.length, folders: p.folders };
  }

  // ------------------------------------------------------------------ histórico e desfazer
  async function history(folder) {
    const root = await checkRoot(folder, { home });
    let names = [];
    try {
      names = (await readdir(join(root, JOURNAL_DIR))).filter((n) => n.endsWith('.json'));
    } catch {
      return { root, runs: [] };
    }
    const runs = [];
    for (const n of names) {
      try {
        const r = JSON.parse(await readFile(join(root, JOURNAL_DIR, n), 'utf8'));
        runs.push({ id: r.id, at: r.at, moved: r.moved.length, failed: r.failed.length, bytes: r.moved.reduce((s, m) => s + m.size, 0), options: r.options, undoneAt: r.undoneAt, undo: r.undo ?? null });
      } catch {
        // registro corrompido: ignora
      }
    }
    runs.sort((a, b) => b.at.localeCompare(a.at));
    return { root, runs };
  }

  /**
   * Devolve cada arquivo de uma execução ao lugar de origem, se ainda estiver onde foi deixado e
   * com o mesmo tamanho. Se a origem já tiver outro arquivo com o mesmo nome, devolve com " (2)".
   * Remove as pastas criadas pela execução que ficaram vazias.
   */
  async function undo(folder, runId) {
    const root = await checkRoot(folder, { home });
    if (!/^[\w-]{10,80}$/.test(String(runId ?? ''))) throw new OrganizerError('invalid_run', 'Execução inválida.');
    const file = join(root, JOURNAL_DIR, `${runId}.json`);
    let run;
    try {
      run = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      throw new OrganizerError('run_not_found', 'Execução não encontrada no histórico desta pasta.', 404);
    }
    if (run.undoneAt) throw new OrganizerError('already_undone', 'Esta execução já foi desfeita.', 409);
    const restored = [];
    const kept = [];
    for (const m of [...run.moved].reverse()) {
      const at = join(root, ...m.to.split('/'));
      let back = join(root, ...m.from.split('/'));
      try {
        const st = await stat(at);
        if (st.size !== m.size) {
          kept.push({ path: m.to, reason: 'foi alterado depois de organizado' });
          continue;
        }
      } catch {
        kept.push({ path: m.to, reason: 'não está mais onde foi deixado' });
        continue;
      }
      try {
        await mkdir(dirname(back), { recursive: true });
        for (let n = 2; await exists(back); n += 1) {
          const parsed = parse(join(root, ...m.from.split('/')));
          back = join(parsed.dir, `${parsed.name} (${n})${parsed.ext}`);
        }
        await moveFile(at, back);
        restored.push(m.to);
      } catch (error) {
        kept.push({ path: m.to, reason: `não foi possível devolver (${error.code ?? error.message})` });
      }
    }
    let removedFolders = 0;
    for (const d of run.createdFolders) {
      try {
        await rmdir(join(root, ...d.split('/'))); // só apaga se estiver vazia
        removedFolders += 1;
      } catch {
        // tem arquivo (de antes ou novo): fica
      }
    }
    run.undoneAt = now().toISOString();
    run.undo = { restored: restored.length, kept };
    await writeFile(file, `${JSON.stringify(run, null, 2)}\n`);
    return { restored: restored.length, kept, removedFolders };
  }

  return { getConfig, saveConfig, resetRules, plan, apply, history, undo };
}
