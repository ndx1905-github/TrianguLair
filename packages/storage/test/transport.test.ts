import { describe, expect, it } from 'vitest';
import { AuthError, HttpsReadOnlyAdapter, S3Adapter, WebDavAdapter, isLocalNetworkHost, type FetchLike } from '../src/index.ts';

const answering = (): { fetch: FetchLike; urls: string[] } => {
  const urls: string[] = [];
  return {
    urls,
    fetch: async (input) => {
      urls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return new Response('ok', { status: 200, headers: { ETag: '"1"' } });
    },
  };
};

describe('credentials never in clear outside the local network', () => {
  it('tells local-network hosts apart', () => {
    for (const h of ['localhost', '127.0.0.1', '10.0.0.5', '172.16.1.1', '172.31.255.1', '192.168.1.10', '169.254.3.4', '100.101.102.103', '[::1]', '[fd12:3456::1]', '[fe80::1]', 'nas', 'nas.local', 'box.lan', 'pi.home.arpa', 'srv.internal', 'app.localhost'])
      expect(isLocalNetworkHost(h), h).toBe(true);
    for (const h of ['cloud.example.org', '8.8.8.8', '172.32.0.1', '192.169.0.1', '100.128.0.1', '[2001:db8::1]', 'local.example.com'])
      expect(isLocalNetworkHost(h), h).toBe(false);
  });

  it('WebDAV with a password: refused over http to a public host, before anything is sent', async () => {
    const f = answering();
    const dav = new WebDavAdapter({ baseUrl: 'http://cloud.example.org/dav/', auth: { username: 'a', password: 'secret' }, fetch: f.fetch });
    await expect(dav.get('index.json')).rejects.toBeInstanceOf(AuthError);
    await expect(dav.put('index.json', new Uint8Array([1]))).rejects.toThrow(/in clear \(http\).*https/);
    expect(f.urls).toEqual([]);
  });

  it('WebDAV over http keeps working on the local network, and over https anywhere', async () => {
    for (const baseUrl of ['http://192.168.1.10/dav/', 'http://nas.local:8080/dav/', 'http://127.0.0.1:8081/dav/', 'https://cloud.example.org/dav/']) {
      const f = answering();
      const dav = new WebDavAdapter({ baseUrl, auth: { username: 'a', password: 'secret' }, fetch: f.fetch });
      await dav.get('index.json');
      expect(f.urls).toHaveLength(1);
    }
  });

  it('S3 keys: refused over http to a public endpoint, fine on localhost', async () => {
    const f = answering();
    const keys = { bucket: 'b', region: 'us-east-1', accessKeyId: 'AK', secretAccessKey: 'SK', pathStyle: true };
    await expect(new S3Adapter({ ...keys, endpoint: 'http://s3.example.org', fetch: f.fetch }).get('index.json')).rejects.toBeInstanceOf(AuthError);
    expect(f.urls).toEqual([]);
    await new S3Adapter({ ...keys, endpoint: 'http://localhost:9000', fetch: f.fetch }).get('index.json');
    expect(f.urls).toHaveLength(1);
  });

  it('anonymous reads are not concerned', async () => {
    const f = answering();
    await new HttpsReadOnlyAdapter({ baseUrl: 'http://files.example.org/pub/', fetch: f.fetch }).get('index.json');
    await new WebDavAdapter({ baseUrl: 'http://files.example.org/dav/', fetch: f.fetch }).get('index.json');
    expect(f.urls).toHaveLength(2);
  });
});
