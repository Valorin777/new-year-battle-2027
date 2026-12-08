import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** Freedesktop fallback; dataHome is injectable for an isolated filesystem check. */
export function freedesktopRecycle(path: string, dataHome: string): string {
  const original = resolve(path); const root = join(dataHome, 'Trash');
  const files = join(root, 'files'); const info = join(root, 'info');
  mkdirSync(files, { recursive: true, mode: 0o700 }); mkdirSync(info, { recursive: true, mode: 0o700 });
  const id = `${Date.now()}-${randomUUID()}`; const target = join(files, id);
  const now = new Date(); const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const encoded = encodeURIComponent(original).replace(/%2F/g, '/');
  // Metadata is created exclusively before the move, so the original location
  // is recorded even if the process is interrupted immediately after rename.
  writeFileSync(join(info, id + '.trashinfo'), `[Trash Info]\nPath=${encoded}\nDeletionDate=${date}\n`, { flag: 'wx', mode: 0o600 });
  renameSync(original, target); return target;
}

/** Recoverable only: native Trash, Freedesktop Trash, or a retained fallback. */
export function recycle(path: string, fallbackBase: string): void {
  const original = resolve(path); if (!existsSync(original)) return;
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) { execFileSync('/usr/bin/trash', [original]); return; }
  if (process.platform === 'linux') {
    try { execFileSync('gio', ['trash', '--', original], { stdio: 'ignore', timeout: 10_000 }); return; } catch { if (!existsSync(original)) return; }
    const configured = process.env.XDG_DATA_HOME;
    const dataHome = configured && isAbsolute(configured) ? configured : join(homedir(), '.local', 'share');
    try { freedesktopRecycle(original, dataHome); return; } catch { if (!existsSync(original)) return; }
  }
  // A different mount or unavailable desktop Trash must retain the data too.
  const retained = join(resolve(fallbackBase), 'trash'); mkdirSync(retained, { recursive: true, mode: 0o700 });
  const id = `${Date.now()}-${randomUUID()}`;
  writeFileSync(join(retained, id + '.restore.json'), JSON.stringify({ originalPath: original, movedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
  renameSync(original, join(retained, id));
}
