/** @jsxImportSource hono/jsx */
import type { DashboardRow } from '../deploy-store';
import { deployedVersion } from '../deploy-store';
import { isActive } from '../deploys';
import { ago, StatusPill } from './deploy-ui';
export const projectPath = (repo: string) => `/projects/${repo.toLowerCase()}`;
export function groupProjects(rows: DashboardRow[]) {
  const projects = new Map<string, { repo: string; name: string; apps: DashboardRow[] }>();
  for (const app of rows) {
    const key = app.repo.toLowerCase();
    if (!projects.has(key)) projects.set(key, { repo: app.repo, name: app.repo.split('/')[1]!, apps: [] });
    projects.get(key)!.apps.push(app);
  }
  return [...projects.values()].sort((a,b) => a.repo.toLowerCase().localeCompare(b.repo.toLowerCase()));
}
const FAILED = ['failure', 'dispatch_failed', 'lost', 'cancelled', 'timed_out', 'startup_failure'];
const failed = (d: DashboardRow['last']) => !!d && !isActive(d.status) && FAILED.includes(d.status === 'completed' ? d.conclusion ?? '' : d.status);
/** Overview numbers for a set of apps: how many, how many are live, deploying, or failed last time. */
export function appStats(rows: DashboardRow[]) {
  const bad = rows.filter(r => failed(r.last)).length;
  return [
    { label: 'Apps', value: rows.length },
    { label: 'Live', value: rows.filter(r => r.live).length, tone: 'ok' as const },
    { label: 'Deploying', value: rows.filter(r => r.last && isActive(r.last.status)).length, tone: 'run' as const },
    { label: 'Last deploy failed', value: bad, tone: bad ? 'bad' as const : undefined },
  ];
}
export function ProjectApps(props: { rows: DashboardRow[]; apps: {id:string;envs:string[];secretCount:number}[]; enabled:boolean }) {
  const envs = new Map(props.apps.map(a => [a.id,a]));
  return <div class="table-scroll"><table style="min-width:680px">
    <thead><tr><th>App</th><th>Server</th><th>Live</th><th>Last deploy</th><th>Variables</th><th class="right"></th></tr></thead>
    <tbody>{props.rows.map(a => {
      const e = envs.get(a.id);
      return <tr>
        <td>
          <a href={`/apps/${a.name}`} class="nowrap"><b>{a.name}</b></a>
          <div class="muted nowrap">{a.kind === 'static' ? 'Static site' : 'Container'} · {a.workflow ? <a class="mono muted" href={`https://github.com/${a.repo}/actions/workflows/${a.workflow}`} target="_blank" rel="noopener noreferrer">{a.workflow}</a> : 'no workflow'}</div>
        </td>
        <td>{a.serverName ? <span class="nowrap">{a.serverName} <span class="pill secondary">{a.arch}</span></span> : <span class="muted">—</span>}</td>
        <td class="nowrap">{a.live ? <><span class="mono">{deployedVersion(a.live)?.slice(0,7) ?? 'previous'}</span> <span class="muted">{ago(a.live.updatedAt)}</span></> : <span class="muted">—</span>}</td>
        <td><StatusPill d={a.last}/></td>
        <td class="nowrap">{(e?.envs ?? []).map(n => <a class="pill" href={`/apps/${a.name}?env=${n}`}>{n}</a>)}<span class="muted">{e?.secretCount ?? 0}</span></td>
        <td class="right">{props.enabled && a.workflow
          ? <form method="post" action={`/apps/${a.name}/deploy?from=home`} class="inline"><button class="primary sm" disabled={!!a.last && isActive(a.last.status)}>Deploy</button></form>
          : <a class="btn sm" href={`/apps/${a.name}`}>Open</a>}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}
