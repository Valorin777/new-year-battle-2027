import type { ServerHealth } from '../../shared/model';

export function phoneLink(health: ServerHealth, backend: string) {
  const page = new URL(health.serverUrl || location.href.split('#')[0]);
  const server = new URL(backend || page.origin);
  const local = ['127.0.0.1','localhost','[::1]'].includes(server.hostname);
  const params = new URLSearchParams();
  if ((!local || ['127.0.0.1','localhost','[::1]'].includes(page.hostname)) && (server.origin !== page.origin || server.pathname !== '/')) params.set('server', backend);
  if (health.joinCode) params.set('code',health.joinCode);
  page.hash = '/join?' + params;
  return page;
}
