/**
 * Plano de organização: a partir da lista de arquivos de uma pasta, decide para onde cada um vai.
 * Código puro (sem acesso ao disco): o mesmo plano é mostrado na simulação e executado depois, e os
 * testes cobrem todas as regras sem criar arquivos.
 */

/** Categorias padrão. A extensão é comparada sem maiúsculas e sem o ponto. */
export const DEFAULT_RULES = [
  { folder: 'Imagens', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'svg', 'avif', 'raw', 'cr2', 'nef', 'arw', 'dng', 'psd', 'ai'] },
  { folder: 'PDFs', extensions: ['pdf'] },
  { folder: 'Documentos', extensions: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'epub'] },
  { folder: 'Planilhas', extensions: ['xls', 'xlsx', 'xlsm', 'ods', 'csv', 'numbers'] },
  { folder: 'Apresentações', extensions: ['ppt', 'pptx', 'odp', 'key'] },
  { folder: 'Áudio', extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'wma', 'opus'] },
  { folder: 'Vídeos', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'm4v', '3gp'] },
  { folder: 'Compactados', extensions: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'] },
  { folder: 'Instaladores', extensions: ['exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'appimage'] },
  { folder: 'Código', extensions: ['js', 'ts', 'json', 'html', 'css', 'py', 'java', 'c', 'cpp', 'cs', 'php', 'sql', 'sh', 'bat', 'ps1', 'pas', 'dpr', 'xml', 'yml', 'yaml'] },
  { folder: 'Fontes', extensions: ['ttf', 'otf', 'woff', 'woff2'] },
];
export const OTHERS = 'Outros';
export const DUPLICATES = 'Duplicados';

/** Nunca mexe nestes: downloads em andamento, arquivos temporários e de sistema. */
export const ALWAYS_SKIP = {
  partial: ['crdownload', 'part', 'partial', 'download', 'opdownload', 'tmp', 'temp'],
  system: ['desktop.ini', 'thumbs.db', '.ds_store', 'icon\r'],
};

export class PlanError extends Error {}

/** "Foto.JPEG" → "jpeg"; "arquivo" → ""; ".gitignore" → "" (arquivo oculto sem extensão). */
export function extensionOf(name) {
  const base = String(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Valida e normaliza as regras (vindas do arquivo de configuração ou do painel). */
export function normalizeRules(rules) {
  if (!Array.isArray(rules) || !rules.length) throw new PlanError('Informe pelo menos uma categoria.');
  const seen = new Map();
  const out = [];
  for (const [i, r] of rules.entries()) {
    const folder = String(r?.folder ?? '').trim();
    if (!folder || folder.length > 60) throw new PlanError(`Categoria ${i + 1}: nome da pasta de 1 a 60 caracteres.`);
    if (/[<>:"/\\|?*\u0000-\u001f]/.test(folder) || /^\.+$/.test(folder) || /[. ]$/.test(folder)) throw new PlanError(`Categoria "${folder}": o nome tem caracteres que o Windows não aceita em pastas.`);
    const extensions = [...new Set((Array.isArray(r.extensions) ? r.extensions : String(r.extensions ?? '').split(/[\s,;]+/)).map((e) => String(e).trim().toLowerCase().replace(/^\*?\./, '')).filter(Boolean))];
    if (!extensions.length) throw new PlanError(`Categoria "${folder}": informe pelo menos uma extensão.`);
    for (const e of extensions) {
      if (!/^[a-z0-9_+-]{1,15}$/.test(e)) throw new PlanError(`Categoria "${folder}": extensão inválida "${e}".`);
      if (seen.has(e)) throw new PlanError(`A extensão .${e} está em "${seen.get(e)}" e em "${folder}". Deixe em uma só.`);
      seen.set(e, folder);
    }
    out.push({ folder, extensions });
  }
  const names = out.map((r) => r.folder.toLowerCase());
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new PlanError(`A pasta "${dup}" aparece em duas categorias.`);
  return out;
}

/** Padrões simples de "ignorar": *.log, rascunho*, nome exato. Sem maiúsculas. */
export function compileIgnore(patterns = []) {
  const res = patterns
    .map((p) => String(p).trim())
    .filter(Boolean)
    .map((p) => new RegExp(`^${p.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`));
  return (name) => res.some((re) => re.test(name.toLowerCase()));
}

const MONTHS = ['01-janeiro', '02-fevereiro', '03-março', '04-abril', '05-maio', '06-junho', '07-julho', '08-agosto', '09-setembro', '10-outubro', '11-novembro', '12-dezembro'];

/** "nome.ext" → "nome (2).ext", "nome (3).ext"… até achar um livre. */
export function freeName(name, taken) {
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n += 1) {
    const candidate = `${stem} (${n})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * @param {Array<{ path: string, name: string, size: number, mtime: number, hash?: string }>} files
 *   arquivos encontrados (path relativo com "/", só arquivos comuns)
 * @param {{ rules?: object[], others?: boolean, byDate?: 'none'|'year'|'month', ignore?: string[],
 *   duplicates?: boolean, existing?: Iterable<string> }} [options]
 *   existing: caminhos relativos que já existem nas pastas de destino (para não sobrescrever)
 * @returns {{ moves: Array<{ from: string, to: string, folder: string, size: number, renamed: boolean, duplicateOf?: string }>,
 *   skipped: Array<{ path: string, reason: string }>, folders: Array<{ folder: string, count: number, size: number }> }}
 */
export function buildPlan(files, { rules = DEFAULT_RULES, others = true, byDate = 'none', ignore = [], duplicates = false, existing = [] } = {}) {
  const valid = normalizeRules(rules);
  const byExt = new Map(valid.flatMap((r) => r.extensions.map((e) => [e, r.folder])));
  const managed = new Set([...valid.map((r) => r.folder.toLowerCase()), OTHERS.toLowerCase(), DUPLICATES.toLowerCase(), '.gaveta']);
  const ignored = compileIgnore(ignore);
  const taken = new Map(); // pasta de destino → nomes ocupados (minúsculas: Windows não diferencia)
  for (const p of existing) {
    const i = p.lastIndexOf('/');
    const dir = i < 0 ? '' : p.slice(0, i).toLowerCase();
    if (!taken.has(dir)) taken.set(dir, new Set());
    taken.get(dir).add(p.slice(i + 1).toLowerCase());
  }
  const moves = [];
  const skipped = [];
  const firstByHash = new Map();
  const sorted = [...files].sort((a, b) => a.mtime - b.mtime || a.path.localeCompare(b.path));
  for (const f of sorted) {
    const top = f.path.split('/')[0].toLowerCase();
    if (f.path.includes('/') && managed.has(top)) continue; // já está numa pasta organizada
    const lower = f.name.toLowerCase();
    const ext = extensionOf(f.name);
    if (ALWAYS_SKIP.system.includes(lower)) continue;
    if (f.name.startsWith('.') || f.name.startsWith('~$')) {
      skipped.push({ path: f.path, reason: f.name.startsWith('~$') ? 'arquivo temporário do Office (documento aberto)' : 'arquivo oculto' });
      continue;
    }
    if (ALWAYS_SKIP.partial.includes(ext)) {
      skipped.push({ path: f.path, reason: 'download ou arquivo temporário em andamento' });
      continue;
    }
    if (ignored(f.name)) {
      skipped.push({ path: f.path, reason: 'combina com um padrão para ignorar' });
      continue;
    }
    let folder = byExt.get(ext);
    if (!folder) {
      if (!others) {
        skipped.push({ path: f.path, reason: ext ? `extensão .${ext} sem categoria` : 'arquivo sem extensão' });
        continue;
      }
      folder = OTHERS;
    }
    let duplicateOf;
    if (duplicates && f.hash) {
      const first = firstByHash.get(`${f.size}:${f.hash}`);
      if (first) {
        duplicateOf = first;
        folder = DUPLICATES;
      } else firstByHash.set(`${f.size}:${f.hash}`, f.path);
    }
    let dir = folder;
    if (byDate !== 'none' && folder !== DUPLICATES) {
      const d = new Date(f.mtime);
      dir += `/${d.getFullYear()}`;
      if (byDate === 'month') dir += `/${MONTHS[d.getMonth()]}`;
    }
    const key = dir.toLowerCase();
    if (!taken.has(key)) taken.set(key, new Set());
    const name = freeName(f.name, taken.get(key));
    taken.get(key).add(name.toLowerCase());
    moves.push({ from: f.path, to: `${dir}/${name}`, folder, size: f.size, renamed: name !== f.name, ...(duplicateOf ? { duplicateOf } : {}) });
  }
  const folders = new Map();
  for (const m of moves) {
    const s = folders.get(m.folder) ?? { folder: m.folder, count: 0, size: 0 };
    s.count += 1;
    s.size += m.size;
    folders.set(m.folder, s);
  }
  return { moves, skipped, folders: [...folders.values()].sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder)) };
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[u]}`;
}
