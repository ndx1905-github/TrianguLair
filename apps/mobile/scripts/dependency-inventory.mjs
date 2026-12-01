#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const projects = ['apps/mobile', 'packages/crypto', 'packages/data', 'packages/import', 'packages/osm', 'packages/storage', 'packages/sync'];
const components = [];
for (const project of projects) {
  const projectDir = join(root, project);
  const lock = JSON.parse(await readFile(join(projectDir, 'package-lock.json'), 'utf8'));
  for (const [lockPath, entry] of Object.entries(lock.packages ?? {})) {
    if (!lockPath || !lockPath.includes('node_modules/')) continue;
    const local = entry.link === true;
    let name = lockPath.slice(lockPath.lastIndexOf('node_modules/') + 'node_modules/'.length);
    let version = entry.version ?? 'unversioned';
    if (local && entry.resolved) {
      const target = resolve(projectDir, entry.resolved);
      const linkedPackage = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
      name = linkedPackage.name ?? name;
      version = linkedPackage.version ?? version;
    }
    components.push({
      project,
      path: local ? entry.resolved : lockPath,
      name,
      version,
      source: local ? 'local-link' : 'npm-lock',
      dev: Boolean(entry.dev),
      optional: Boolean(entry.optional),
    });
  }
}
components.sort((a, b) => a.project.localeCompare(b.project) || a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
const artifact = {
  schemaVersion: 1,
  scope: 'npm package-lock.json component inventory; excludes native components not represented in npm locks',
  components,
};
await writeFile(join(root, 'docs/component-inventory.json'), `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`Wrote deterministic inventory of ${components.length} npm lock components to docs/component-inventory.json`);
