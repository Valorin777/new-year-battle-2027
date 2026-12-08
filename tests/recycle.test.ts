import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { freedesktopRecycle, recycle } from '../server/recycle';

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) recycle(directory, resolve('.verification')); });
it('moves a directory to Freedesktop Trash with metadata that restores its original location', () => {
  mkdirSync('.verification', { recursive: true }); const directory = mkdtempSync(resolve('.verification/recycle-')); directories.push(directory);
  const original = join(directory, 'Исходная копия #1'); mkdirSync(original); writeFileSync(join(original, 'score.txt'), '27');
  const dataHome = join(directory, 'xdg-data'); const target = freedesktopRecycle(original, dataHome);
  expect(existsSync(original)).toBe(false); expect(readFileSync(join(target,'score.txt'),'utf8')).toBe('27');
  const info = readFileSync(join(dataHome,'Trash','info',basename(target)+'.trashinfo'),'utf8');
  expect(info.startsWith('[Trash Info]\n')).toBe(true);
  expect(decodeURIComponent(info.split('\n').find(line=>line.startsWith('Path='))!.slice(5))).toBe(original);
  expect(info).toMatch(/\nDeletionDate=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\n$/);
});
