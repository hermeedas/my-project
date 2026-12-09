// Browser fixture only. Neither this port nor its backend is user-configurable.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { request } from 'node:http';
import { createServer } from 'node:https';

const dir = process.env.KARIXO_E2E_TLS_DIR;
if (process.env.KARIXO_E2E_ISOLATED !== '1' || !dir || !/^\/tmp\/karixo-qa\.[a-zA-Z0-9]{8}$/.test(dir) ||
    realpathSync(dir) !== dir || statSync(dir).uid !== process.getuid?.() || (statSync(dir).mode & 0o077) !== 0) {
  throw new Error('HTTPS fixture requires the private browser acceptance workspace');
}
const proxy = createServer({ key: readFileSync(join(dir, 'browser-key.pem')), cert: readFileSync(join(dir, 'browser-cert.pem')) }, (front, response) => {
  if (front.headers.host !== 'localhost:3443' || !front.url?.startsWith('/') || front.url.startsWith('//')) {
    response.writeHead(400).end();
    return;
  }
  const headers = { ...front.headers, 'x-forwarded-host': 'localhost:3443', 'x-forwarded-port': '3443', 'x-forwarded-proto': 'https' };
  const started = performance.now();
  const back = request({ host: '127.0.0.1', port: 3100, path: front.url, method: front.method, headers }, upstream => {
    response.writeHead(upstream.statusCode ?? 502, { ...upstream.headers,
      'x-fixture-upstream-ms': (performance.now() - started).toFixed(2) });
    upstream.pipe(response);
  });
  back.on('error', () => {
    if (response.headersSent) response.destroy(); else response.writeHead(502).end();
  });
  response.on('close', () => { if (!response.writableFinished) back.destroy(); });
  front.pipe(back);
});
proxy.listen(3443, '127.0.0.1');
