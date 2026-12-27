// Small https front ends for nextcloud/tests/cross-origin.sh: each `<port>=<upstream port>=<host>`
// forwards to http://127.0.0.1:<upstream port> as <host> (X-Forwarded-Proto: https). Usage:
//   node tls-proxy.mjs <key.pem> <cert.pem> 8443=8080=host.example 8444=8091=app.example
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const [key, cert, ...routes] = process.argv.slice(2);
const tls = { key: readFileSync(key), cert: readFileSync(cert) };
for (const r of routes) {
  const [port, upstream, host] = r.split('=');
  https
    .createServer(tls, (req, res) => {
      const up = http.request({ host: '127.0.0.1', port: Number(upstream), method: req.method, path: req.url, headers: { ...req.headers, host, 'x-forwarded-proto': 'https' } }, (u) => {
        res.writeHead(u.statusCode ?? 502, u.headers);
        u.pipe(res);
      });
      up.on('error', () => res.destroy());
      req.pipe(up);
    })
    .listen(Number(port), '127.0.0.1');
}
