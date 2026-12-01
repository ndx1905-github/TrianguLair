#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { auditFindings, exceptionFileErrors, validateAuditReport } from './dependency-policy.mjs';

export const projects = ['apps/mobile', 'packages/crypto', 'packages/data', 'packages/import', 'packages/osm', 'packages/storage', 'packages/sync'];

export async function runDependencyGate({ root, runAudit = defaultAudit, now = new Date(), log = console, exceptions: suppliedExceptions }) {
  const exceptions = suppliedExceptions ?? JSON.parse(await readFile(join(root, 'docs/dependency-exceptions.json'), 'utf8'));
  const failures = exceptionFileErrors(exceptions);
  for (const project of projects) {
    const result = await runAudit(join(root, project));
    let report;
    try {
      if (typeof result.stdout !== 'string' || result.stdout.length === 0) throw new Error('empty stdout');
      report = JSON.parse(result.stdout);
    } catch {
      failures.push(`${project}: unable to parse complete npm audit output`);
      continue;
    }
    const schemaError = validateAuditReport(report, result.status, result.error, result.signal);
    if (schemaError) {
      failures.push(`${project}: ${schemaError}`);
      continue;
    }
    failures.push(...auditFindings(project, report, exceptions, now)
      .map((f) => `${project}: ${f.id ?? 'unknown advisory'} ${f.name} (${f.severity}) is ${f.status}`));
  }
  if (failures.length) {
    log.error(`Dependency release gate FAILED:\n${failures.map((f) => `- ${f}`).join('\n')}`);
    return 1;
  }
  log.log('Dependency release gate passed.');
  return 0;
}

function defaultAudit(cwd) {
  return spawnSync('npm', ['audit', '--workspaces=false', '--omit=dev', '--json'], {
    cwd, encoding: 'utf8', timeout: 120_000,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const root = resolve(import.meta.dirname, '../../..');
  try {
    process.exitCode = await runDependencyGate({ root });
  } catch (error) {
    console.error(`Dependency release gate FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
