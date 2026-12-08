import { defineConfig } from 'vite';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';

function offlineShell() {
  return {
    name: 'new-year-offline-shell',
    apply: 'build',
    async closeBundle() {
      const root = resolve('dist');
      const files = [];
      async function walk(directory, prefix = '') {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
          const path = prefix + entry.name;
          if (entry.isDirectory()) { if (entry.name !== 'concepts') await walk(join(directory, entry.name), path + '/'); }
          else if (/\.(html|js|css|woff2|svg)$/.test(path) && path !== 'sw.js') files.push(path);
        }
      }
      await walk(root); files.sort();
      const hash = createHash('sha256'); for (const path of files) hash.update(await readFile(join(root, path)));
      const version = 'nyb2027-' + hash.digest('hex').slice(0, 14);
      const script = `const CACHE=${JSON.stringify(version)},FILES=${JSON.stringify(files)};self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES.map(path=>new URL(path,self.registration.scope).href)))));self.addEventListener('activate',event=>event.waitUntil((async()=>{const keys=(await caches.keys()).filter(key=>key.startsWith('nyb2027-'));for(const key of keys.slice(0,-2))if(key!==CACHE)await caches.delete(key);await self.clients.claim()})()));self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.includes('/api/')||url.pathname.includes('/socket.io')||event.request.headers.has('authorization'))return;if(event.request.mode==='navigate'){event.respondWith(fetch(event.request).catch(()=>caches.open(CACHE).then(cache=>cache.match(new URL('index.html',self.registration.scope).href))));return}event.respondWith(caches.match(event.request).then(hit=>hit||fetch(event.request)))})`;
      await writeFile(join(root, 'sw.js'), script);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [offlineShell()],
  server: { proxy: { '/api': 'http://127.0.0.1:2027', '/socket.io': { target: 'http://127.0.0.1:2027', ws: true } } },
  build: { target: 'es2022', cssMinify: true },
});
