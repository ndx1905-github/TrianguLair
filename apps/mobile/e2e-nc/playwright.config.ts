/**
 * The web app against a real Nextcloud with the TrianguLair app, from another origin
 * (nextcloud/tests/cross-origin.sh, called by nextcloud/tests/smoke.sh when TL_E2E_WEB names a web
 * export): the Nextcloud at TL_NC_PUBLIC and the web app at TL_APP_ORIGIN, both https behind small
 * TLS proxies, the names mapped to 127.0.0.1 in the browser only.
 */
import { defineConfig } from '@playwright/test';

const map = process.env['TL_HOST_RULES'] ?? '';

export default defineConfig({
  testDir: '.',
  timeout: 420_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: 'list',
  outputDir: '../test-results/e2e-nc',
  use: {
    ignoreHTTPSErrors: true,
    // No trace: it fetches the bodies of HEAD answers again, without the guest's token (401s that Nextcloud's brute force protection counts).
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: {
      ...(process.env['TL_CHROME'] && { executablePath: process.env['TL_CHROME'] }),
      args: [
        ...(map ? [`--host-resolver-rules=${map}`] : []),
        '--no-proxy-server',
        '--ignore-certificate-errors',
        // Both names resolve to 127.0.0.1 here: the browser's local network protection would stop the
        // web app (a "public" site) from reaching the Nextcloud ("loopback"); a real deployment has public addresses.
        '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults',
      ],
    },
  },
});
