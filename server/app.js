/**
 * API local do Gaveta. Escuta só em 127.0.0.1 e aceita apenas pedidos:
 *  - com Host localhost/127.0.0.1 (protege contra DNS rebinding);
 *  - com o cabeçalho X-Gaveta (um site qualquer não consegue mandar sem preflight de CORS,
 *    que o servidor não libera). Assim, abrir um site malicioso não move os seus arquivos.
 */
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, parse, resolve } from 'node:path';
import { HttpError, createHttpServer, createRouter, readJson, sendJson } from './http.js';
import { OrganizerError, checkRoot } from './organizer.js';
import { DEFAULT_RULES } from './shared/plan.js';

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** Pastas sugeridas: as que existem entre Downloads, Área de Trabalho e Documentos. */
export function suggestedFolders(home = homedir()) {
  const names = [
    ['Downloads', 'Downloads'],
    ['Desktop', 'Área de Trabalho'],
    ['Área de Trabalho', 'Área de Trabalho'],
    ['Documents', 'Documentos'],
    ['Documentos', 'Documentos'],
    ['Pictures', 'Imagens'],
    ['Imagens', 'Imagens'],
  ];
  const seen = new Set();
  return names
    .map(([dir, label]) => ({ path: join(home, dir), label }))
    .filter((f) => existsSync(f.path) && !seen.has(f.label) && seen.add(f.label));
}

/**
 * @param {{ organizer: ReturnType<import('./organizer.js').createOrganizer>, staticDir?: string|null, home?: string, now?: () => number }} o
 */
export function createOrganizerServer({ organizer, staticDir = null, home = homedir(), now = () => Date.now() }) {
  const guard = (handler) => async (ctx) => {
    const host = String(ctx.req.headers.host ?? '');
    if (!LOCAL_HOST.test(host)) throw new HttpError(403, 'forbidden_host', 'O Gaveta só atende pelo endereço local (localhost).');
    if (ctx.req.headers['x-gaveta'] !== '1') throw new HttpError(403, 'missing_header', 'Pedido sem o cabeçalho X-Gaveta: use o painel ou a linha de comando.');
    try {
      return await handler(ctx);
    } catch (error) {
      if (error instanceof OrganizerError) throw new HttpError(error.status, error.code, error.message);
      throw error;
    }
  };
  const options = (b) => ({ recursive: b?.recursive === true, byDate: b?.byDate ?? 'none', others: b?.others !== false, duplicates: b?.duplicates === true });

  const router = createRouter()
    .get('/api/health', ({ res }) => sendJson(res, 200, { status: 'ok' }))
    .get('/api/config', guard(async ({ res }) => sendJson(res, 200, { ...(await organizer.getConfig()), defaults: DEFAULT_RULES, suggested: suggestedFolders(home) })))
    .put('/api/config', guard(async ({ req, res }) => {
      const b = await readJson(req, { limit: 64 * 1024 });
      const patch = {};
      if (b?.rules !== undefined) patch.rules = b.rules;
      if (b?.ignore !== undefined) {
        if (!Array.isArray(b.ignore)) throw new HttpError(422, 'validation_failed', '"ignore" deve ser uma lista de padrões.');
        patch.ignore = b.ignore;
      }
      sendJson(res, 200, await organizer.saveConfig(patch));
    }))
    .post('/api/config/reset', guard(async ({ res }) => sendJson(res, 200, await organizer.resetRules())))
    /** Navegar pelas pastas para escolher (o navegador não entrega o caminho de uma pasta). */
    .get('/api/browse', guard(async ({ res, query }) => {
      const path = resolve(query.get('path') || home);
      let entries;
      try {
        entries = await readdir(path, { withFileTypes: true });
      } catch {
        throw new HttpError(404, 'folder_not_found', `Não foi possível abrir "${path}".`);
      }
      const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')).map((e) => ({ name: e.name, path: join(path, e.name) })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      const files = entries.filter((e) => e.isFile()).length;
      sendJson(res, 200, { path, parent: parse(path).root === path ? null : dirname(path), folders: folders.slice(0, 500), files });
    }))
    .post('/api/plan', guard(async ({ req, res }) => {
      const b = await readJson(req);
      sendJson(res, 200, await organizer.plan(b?.folder, options(b)));
    }))
    .post('/api/organize', guard(async ({ req, res }) => {
      const b = await readJson(req);
      sendJson(res, 200, await organizer.apply(b?.folder, options(b)));
    }))
    .get('/api/history', guard(async ({ res, query }) => sendJson(res, 200, await organizer.history(query.get('folder')))))
    .post('/api/undo', guard(async ({ req, res }) => {
      const b = await readJson(req);
      sendJson(res, 200, await organizer.undo(b?.folder, b?.runId));
    }))
    .get('/api/check', guard(async ({ res, query }) => sendJson(res, 200, { folder: await checkRoot(query.get('folder'), { home }) })));

  return createHttpServer({ router, staticDir, corsOrigins: [], rateLimit: { limit: 600, windowMs: 60_000 }, now });
}
