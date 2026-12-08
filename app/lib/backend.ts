export interface LiveConfig { serverUrl: string; joinCode?: string; openAdmin?: boolean; supabaseUrl?: string; publishableKey?: string }
const onPages = () => location.hostname.endsWith('github.io');
let config: LiveConfig = { serverUrl: import.meta.env.VITE_SHOW_SERVER_URL || (onPages() ? '' : location.origin) };
export function normalizeServerUrl(raw: string): string {
  const url = new URL(raw, location.origin);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Адрес игры недействителен.');
  url.search = ''; url.hash = '';
  return url.origin + url.pathname.replace(/\/+$/, '');
}
export const getLiveConfig = () => config;
export const getDefaultServerUrl = () => config.serverUrl;
export const isNeonServer = (server: string) => /\.compute\.[a-z0-9.-]+\.neon\.tech$/i.test(new URL(server || location.origin, location.origin).hostname);
export const isCloudServer = (server: string) => /\/functions\/v1\//.test(server) || isNeonServer(server);
export const apiUrl = (server: string, path: string) => normalizeServerUrl(server || location.origin) + '/' + path.replace(/^\/+/, '');
let loading: Promise<LiveConfig> | undefined;
export function loadLiveConfig(): Promise<LiveConfig> {
  return loading ??= (async () => {
    if (!onPages() || import.meta.env.VITE_SHOW_SERVER_URL) return config;
    try {
      const response = await fetch(new URL('assets/live.json', location.href.split('#')[0]), { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error();
      const next = await response.json() as LiveConfig;
      if (!next.serverUrl) throw new Error();
      config = { ...next, serverUrl: normalizeServerUrl(next.serverUrl) };
      localStorage.setItem('nyb2027.connection.v2', JSON.stringify(config));
    } catch {
      try { const saved = JSON.parse(localStorage.getItem('nyb2027.connection.v2') || 'null') as LiveConfig | null; if (saved?.serverUrl) config = { ...saved, serverUrl: normalizeServerUrl(saved.serverUrl) }; } catch {}
    }
    return config;
  })();
}
