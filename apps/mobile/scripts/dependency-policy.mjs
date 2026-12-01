const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];
const DEPENDENCY_COUNTS = ['prod', 'dev', 'optional', 'peer', 'peerOptional', 'total'];

export function validateAuditReport(report, status, error, signal) {
  if (error || signal || !Number.isInteger(status)) return 'npm audit process failed';
  if (status !== 0 && status !== 1) return `unexpected npm audit exit status ${status}`;
  if (report?.error) return `npm audit reported an error: ${report.error.summary ?? report.error.code ?? 'unknown error'}`;
  if (!report || typeof report !== 'object' || report.auditReportVersion !== 2 ||
      !report.vulnerabilities || typeof report.vulnerabilities !== 'object' || Array.isArray(report.vulnerabilities) ||
      !report.metadata?.vulnerabilities || !report.metadata?.dependencies) return 'incomplete npm audit v2 report';
  const counts = report.metadata.vulnerabilities;
  if (SEVERITIES.some((key) => !Number.isInteger(counts[key]) || counts[key] < 0) ||
      !Number.isInteger(counts.total) || counts.total < 0) return 'invalid npm audit vulnerability counts';
  if (DEPENDENCY_COUNTS.some((key) => !Number.isInteger(report.metadata.dependencies[key]) || report.metadata.dependencies[key] < 0)) {
    return 'invalid npm audit dependency counts';
  }
  if (counts.total !== Object.keys(report.vulnerabilities).length ||
      counts.total !== SEVERITIES.reduce((sum, key) => sum + counts[key], 0)) return 'npm audit vulnerability metadata mismatch';
  for (const [name, item] of Object.entries(report.vulnerabilities)) {
    if (!item || typeof item.name !== 'string' || !Array.isArray(item.via) || !Array.isArray(item.effects) ||
        !Array.isArray(item.nodes) || typeof item.severity !== 'string' || typeof item.isDirect !== 'boolean' ||
        typeof item.range !== 'string' || !Object.hasOwn(item, 'fixAvailable') || item.name !== name) {
      return 'invalid npm audit vulnerability entry';
    }
    if (item.via.some((via) => typeof via === 'string'
      ? !Object.hasOwn(report.vulnerabilities, via)
      : !via || typeof via !== 'object' || !(typeof via.source === 'number' || typeof via.url === 'string') ||
          typeof via.title !== 'string' || typeof via.severity !== 'string' || typeof via.range !== 'string')) {
      return 'invalid npm audit advisory entry';
    }
  }
  if ((counts.total === 0 && status !== 0) || (counts.total > 0 && status !== 1)) return 'npm audit exit status does not match report';
  return null;
}

export function exceptionStatus(exception, now = new Date()) {
  if (!exception || exception.status !== 'APPROVED') return 'UNAPPROVED';
  if (!exception.owner?.trim() || !exception.reason?.trim() || !exception.reviewedBy?.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(exception.expires ?? '')) return 'INVALID_APPROVAL';
  const expiry = new Date(`${exception.expires}T23:59:59.999Z`);
  if (!Number.isFinite(expiry.getTime()) || expiry < now) return 'EXPIRED';
  return 'APPROVED';
}

function resolveAdvisories(name, report, seen = new Set()) {
  if (seen.has(name)) return [];
  seen.add(name);
  const entry = report.vulnerabilities[name];
  if (!entry) return [];
  const ids = [];
  for (const via of entry.via) {
    if (typeof via === 'string') ids.push(...resolveAdvisories(via, report, seen));
    else if (typeof via.source === 'number') ids.push(String(via.source));
    else if (typeof via.url === 'string') ids.push(via.url);
  }
  return [...new Set(ids)];
}

export function auditFindings(project, report, exceptions, now = new Date()) {
  if (!report || typeof report.vulnerabilities !== 'object' || report.vulnerabilities === null) {
    return [{ project, id: null, name: 'audit report', severity: 'unknown', status: 'INCOMPLETE_REPORT' }];
  }
  const findings = [];
  for (const [name, item] of Object.entries(report.vulnerabilities)) {
    const ids = resolveAdvisories(name, report);
    if (!ids.length) {
      findings.push({ project, id: null, name, severity: item.severity, status: 'AMBIGUOUS_ADVISORY_CHAIN' });
      continue;
    }
    for (const id of ids) {
      const matching = exceptions.filter((candidate) => candidate.project === project && candidate.id === id);
      const status = matching.length === 1 ? exceptionStatus(matching[0], now) : matching.length ? 'AMBIGUOUS_APPROVAL' : 'UNAPPROVED';
      if (status !== 'APPROVED') findings.push({ project, id, name, severity: item.severity, status });
    }
  }
  return findings;
}

export function exceptionFileErrors(exceptions) {
  if (!Array.isArray(exceptions)) return ['exception file must be a JSON array'];
  const errors = [];
  const seen = new Set();
  for (const exception of exceptions) {
    if (!exception || typeof exception.project !== 'string' || !/^\d+$/.test(exception.id ?? '')) {
      errors.push('exception must identify a project and numeric npm advisory ID');
      continue;
    }
    const key = `${exception.project}:${exception.id}`;
    if (seen.has(key)) errors.push(`duplicate exception ${key}`);
    seen.add(key);
    if (exception.status === 'APPROVED' && exceptionStatus(exception) !== 'APPROVED') {
      errors.push(`approval ${key} requires owner, reason, reviewer and valid future expiry`);
    }
  }
  return errors;
}
