export const projects: string[];
interface AuditResult {
  stdout: string | null;
  status: number | null;
  error: Error | null;
  signal: NodeJS.Signals | null;
}
export function runDependencyGate(options: {
  root: string;
  runAudit?: (cwd: string) => AuditResult | Promise<AuditResult>;
  now?: Date;
  log?: { log(message: string): void; error(message: string): void };
  exceptions?: Array<{ project: string; id: string; status: string; expires: string; owner?: string; reason?: string; reviewedBy?: string }>;
}): Promise<number>;
