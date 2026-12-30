/**
 * Cliente da API local do Gaveta. Todo pedido leva o cabeçalho X-Gaveta: o servidor recusa
 * pedidos sem ele, o que impede que outro site aberto no navegador mexa nas suas pastas.
 */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function request(path, { method = 'GET', body } = {}) {
  const headers = { 'X-Gaveta': '1' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'network', 'Sem conexão com o Gaveta. Ele está rodando (npm start)?');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Erro ${res.status}.`, data?.error?.details);
  return data;
}
export const get = (path) => request(path);
export const post = (path, body) => request(path, { method: 'POST', body });
