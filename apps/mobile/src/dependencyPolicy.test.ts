import { describe, expect, it } from 'vitest';
import { auditFindings, exceptionFileErrors, exceptionStatus, validateAuditReport } from '../scripts/dependency-policy.mjs';
import { projects, runDependencyGate } from '../scripts/dependency-gate.mjs';

type SyntheticAuditResult = { stdout: string | null; stderr?: string; status: number | null; signal: NodeJS.Signals | null; error: Error | null };

describe('dependency release policy', () => {
  const now = new Date('2026-11-30T00:00:00Z');
  const cleanReport = (): any => ({
    auditReportVersion: 2,
    vulnerabilities: {},
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 },
      dependencies: { prod: 0, dev: 0, optional: 0, peer: 0, peerOptional: 0, total: 0 },
    },
  });
  const vulnerable = (name: string, via: any[]) => ({
    name, severity: 'high', via, effects: [], nodes: [`node_modules/${name}`],
    isDirect: false, range: '*', fixAvailable: false,
  });
  const processResult = (report = cleanReport(), status = 0): SyntheticAuditResult => ({
    stdout: JSON.stringify(report), stderr: '', status, signal: null, error: null,
  });
  const gate = (result: SyntheticAuditResult, exceptions?: Array<{ project: string; id: string; status: string; expires: string; owner?: string; reason?: string; reviewedBy?: string }>) => runDependencyGate({
    root: new URL('../../..', import.meta.url).pathname,
    now,
    runAudit: async () => result,
    log: { log() {}, error() {} },
    exceptions,
  });

  it('does not treat a finding as approved by default', () => {
    expect(exceptionStatus(undefined, now)).toBe('UNAPPROVED');
    expect(auditFindings('apps/mobile', {}, [], now)[0].status).toBe('INCOMPLETE_REPORT');
    expect(auditFindings('apps/mobile', { vulnerabilities: {} }, [], now)).toEqual([]);
    const report = cleanReport();
    report.vulnerabilities.pkg = vulnerable('pkg', [{ source: 42, title: 'advisory', severity: 'high', range: '*' }]);
    expect(auditFindings('apps/mobile', report, [], now)).toEqual([
      { project: 'apps/mobile', id: '42', name: 'pkg', severity: 'high', status: 'UNAPPROVED' },
    ]);
  });

  it('blocks expired or malformed exceptions and accepts only explicitly approved, current entries', () => {
    const approved = { status: 'APPROVED', expires: '2026-12-01', owner: 'maintainer', reason: 'tracked remediation', reviewedBy: 'reviewer' };
    expect(exceptionStatus({ ...approved, expires: '2026-11-29' }, now)).toBe('EXPIRED');
    expect(exceptionStatus({ ...approved, expires: 'not a date' }, now)).toBe('INVALID_APPROVAL');
    expect(exceptionStatus({ ...approved, reason: '' }, now)).toBe('INVALID_APPROVAL');
    expect(exceptionStatus(approved, now)).toBe('APPROVED');
  });

  it('refuses package-name waivers for string dependents and rejects ambiguous chains', () => {
    const report = cleanReport();
    report.vulnerabilities.pkg = vulnerable('pkg', ['missing']);
    expect(auditFindings('apps/mobile', report, [], now)[0].status).toBe('AMBIGUOUS_ADVISORY_CHAIN');
    expect(exceptionFileErrors([{ project: 'apps/mobile', id: 'pkg', status: 'APPROVED' }])).toHaveLength(1);
  });

  it('applies only a fully reviewed, unexpired numeric advisory approval to its project', () => {
    const report = cleanReport();
    report.vulnerabilities.pkg = vulnerable('pkg', ['leaf']);
    report.vulnerabilities.leaf = vulnerable('leaf', [{ source: 42, title: 'advisory', severity: 'high', range: '*' }]);
    report.metadata.vulnerabilities = { info: 0, low: 0, moderate: 0, high: 2, critical: 0, total: 2 };
    const exception = [{ project: 'apps/mobile', id: '42', status: 'APPROVED', expires: '2026-12-01', owner: 'owner', reason: 'tracked', reviewedBy: 'reviewer' }];
    expect(auditFindings('apps/mobile', report, exception, now)).toEqual([]);
    expect(auditFindings('packages/storage', report, exception, now)).toHaveLength(2);
  });

  it('validates recognized complete npm v2 reports against exit status and metadata', () => {
    const good = cleanReport();
    expect(validateAuditReport(good, 0, null, null)).toBeNull();
    expect(validateAuditReport(good, 1, null, null)).toContain('status');
    expect(validateAuditReport(null, 0, null, null)).toContain('incomplete');
    expect(validateAuditReport({ ...good, metadata: undefined }, 0, null, null)).toContain('incomplete');
    expect(validateAuditReport({ ...good, metadata: { ...good.metadata, vulnerabilities: { ...good.metadata.vulnerabilities, total: 1 } } }, 0, null, null)).toContain('mismatch');
    expect(validateAuditReport(good, null, null, 'SIGTERM')).toContain('process failed');
  });

  it('rejects a missing dependency advisory even beside an identifiable advisory', () => {
    const report = cleanReport();
    report.vulnerabilities.pkg = vulnerable('pkg', [{ source: 42, title: 'known', severity: 'high', range: '*' }, 'missing']);
    report.metadata.vulnerabilities.high = report.metadata.vulnerabilities.total = 1;
    expect(validateAuditReport(report, 1, null, null)).toContain('invalid npm audit advisory');
  });

  const cliCases: Array<[string, SyntheticAuditResult, number]> = [
    ['successful empty audit', processResult(), 0],
    ['spawn failure with empty output', { stdout: '', status: null, error: new Error('ENOENT'), signal: null }, 1],
    ['audit timeout', { stdout: null, status: null, error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }), signal: null }, 1],
    ['signal termination with empty JSON', { stdout: '{}', status: null, error: null, signal: 'SIGTERM' as NodeJS.Signals }, 1],
    ['null output', { stdout: null, status: 0, error: null, signal: null }, 1],
    ['malformed JSON', { ...processResult(), stdout: '{' }, 1],
    ['nonzero with empty audit report', processResult(cleanReport(), 1), 1],
    ['unsupported process status', processResult(cleanReport(), 2), 1],
    ['unapproved finding', (() => {
      const report = cleanReport();
      report.vulnerabilities.pkg = vulnerable('pkg', [{ source: 99, title: 'advisory', severity: 'high', range: '*' }]);
      report.metadata.vulnerabilities = { info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 1 };
      return processResult(report, 1);
    })(), 1],
  ];
  it.each(cliCases)('CLI gate result for %s', async (_label, result, expected) => {
    expect(await gate(result)).toBe(expected);
  });

  it('CLI gate blocks expired advisory approvals and accepts only a reviewed, current advisory record', async () => {
    const report = cleanReport();
    report.vulnerabilities.pkg = vulnerable('pkg', [{ source: 42, title: 'advisory', severity: 'high', range: '*' }]);
    report.metadata.vulnerabilities = { info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 1 };
    const result = processResult(report, 1);
    const approval = { project: 'apps/mobile', id: '42', status: 'APPROVED', owner: 'owner', reason: 'tracked', reviewedBy: 'reviewer' };
    const run = (expires: string) => runDependencyGate({
      root: new URL('../../..', import.meta.url).pathname,
      now,
      exceptions: [{ ...approval, expires }],
      runAudit: async (cwd) => cwd.endsWith('apps/mobile') ? result : processResult(),
      log: { log() {}, error() {} },
    });
    expect(await run('2026-11-29')).toBe(1);
    expect(await run('2026-12-01')).toBe(0);
  });

  it('continues checking every independent project for valid reports', async () => {
    let calls = 0;
    const code = await runDependencyGate({
      root: new URL('../../..', import.meta.url).pathname,
      runAudit: async (): Promise<SyntheticAuditResult> => { calls++; return processResult(); },
      log: { log() {}, error() {} },
    });
    expect(code).toBe(0);
    expect(calls).toBe(projects.length);
  });
});
