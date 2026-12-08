import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createNeonObjectStorage } from '../server/neon-storage';

// Optional real-SDK protocol check; no Neon account, real files or credentials are used.
const calls: { method: string; url: URL; authorization: string; contentType: string; body: Buffer }[] = [];
let rejectUpload = false;
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  calls.push({ method: req.method!, url: new URL(req.url!, 'http://localhost'), authorization: String(req.headers.authorization || ''), contentType: String(req.headers['content-type'] || ''), body: Buffer.concat(chunks) });
  if (rejectUpload) { res.writeHead(403, { 'Content-Type': 'application/xml' }); res.end('<Error><Code>AccessDenied</Code><Message>Internal provider details</Message></Error>'); return; }
  if (req.method === 'PUT') { res.writeHead(200, { ETag: 'test-etag' }); res.end(); return; }
  assert.equal(req.headers.range, 'bytes=1-2');
  res.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes 1-2/4', 'Accept-Ranges': 'bytes', 'Content-Length': 2 });
  res.end(Buffer.from([2, 3]));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const address = server.address(); assert(address && typeof address !== 'string');
  const objects = createNeonObjectStorage({ endpoint: 'http://127.0.0.1:' + address.port, region: 'eu-central-1', accessKeyId: 'test-access-key', secretAccessKey: 'test-secret-key' });
  await objects.upload('live/test-record', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' }));
  assert.equal(calls[0].method, 'PUT');
  assert.equal(calls[0].url.pathname, '/nyb-media/live/test-record');
  assert.equal(calls[0].contentType, 'audio/mpeg');
  assert.deepEqual(calls[0].body, Buffer.from([1, 2, 3, 4]));
  assert.match(calls[0].authorization, /^AWS4-HMAC-SHA256 /);

  const signed = new URL(await objects.signedURL('live/test-record'));
  assert.equal(signed.pathname, '/nyb-media/live/test-record');
  assert.equal(signed.searchParams.get('X-Amz-Expires'), '60');
  assert.equal(signed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert(!signed.href.includes('test-secret-key'));
  const response = await fetch(signed, { headers: { Range: 'bytes=1-2' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('Content-Range'), 'bytes 1-2/4');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([2, 3]));

  for (const key of ['../record', 'other/record', 'live/../record', 'live/record?x=1']) {
    await assert.rejects(objects.signedURL(key), { code: 'INVALID_MEDIA', status: 400 });
  }
  rejectUpload = true;
  await assert.rejects(objects.upload('live/unavailable', new Blob(['x'])), (error: unknown) => {
    assert(error instanceof Error);
    assert(!error.message.includes('Internal provider') && !error.message.includes('test-secret'));
    assert.equal((error as Error & { status: number }).status, 503);
    return true;
  });
  console.log(JSON.stringify({ passed: true, checks: 17, protocol: 'real AWS SDK, path-style SigV4, private signed GET 60s, Range 206, invalid paths, sanitized upload errors', providerRequests: calls.length }));
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
