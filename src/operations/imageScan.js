/**
 * Reads the report of OSV-Scanner on the Docker image (`osv-scanner scan image --format json`).
 * A base image always has known vulnerabilities without a fix: failing on them would only teach everyone to ignore the check.
 * What matters is what an update of the image would remove.
 */

const HIGH = 7;

/** Fixed in the release the package comes from: a fix in another version of the distribution does not help. */
const isFixed = (vulnerability, { ecosystem, name }) => (vulnerability.affected || []).some((a) => a.package?.ecosystem === ecosystem && (!a.package.name || a.package.name === name)
  && (a.ranges || []).some((range) => (range.events || []).some((event) => event.fixed)));

/**
 * @param {{ results?: Array<{ packages?: Array<{ package: { ecosystem: string, name: string, version: string }, groups?: Array<{ ids: string[], max_severity?: string }>, vulnerabilities?: Array<{ id: string, affected?: Array<any> }> }> }> }} report
 * @returns {{ known: number, fixable: Array<{ id: string, name: string, version: string, severity: number }>, urgent: Array<{ id: string, name: string, version: string, severity: number }> }}
 */
export function summarizeImageScan(report) {
  if (!report || !Array.isArray(report.results)) throw new Error('Unreadable scan report: no list of results.');
  const known = new Set(); const fixable = new Map();
  for (const { package: pkg, groups = [], vulnerabilities = [] } of report.results.flatMap((r) => r.packages || [])) for (const v of vulnerabilities) {
    known.add(v.id);
    if (!isFixed(v, pkg)) continue;
    const severity = Number(groups.find((g) => g.ids.includes(v.id))?.max_severity) || 0;
    fixable.set(`${v.id} ${pkg.name}`, { id: v.id, name: pkg.name, version: pkg.version, severity });
  }
  const list = [...fixable.values()].sort((a, b) => b.severity - a.severity || a.id.localeCompare(b.id));
  return { known: known.size, fixable: list, urgent: list.filter((v) => v.severity >= HIGH) };
}
