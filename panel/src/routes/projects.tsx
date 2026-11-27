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
export function ProjectApps(props: { rows: DashboardRow[]; apps: {id:string;envs:string[];secretCount:number}[]; enabled:boolean }) {
  const envs = new Map(props.apps.map(a => [a.id,a]));
  return <div class="table-scroll"><table>
    <thead><tr><th>App</th><th>Workflow</th><th>Server</th><th>Live</th><th>Last deploy</th><th>Environments</th><th></th></tr></thead>
    <tbody>{props.rows.map(a => <tr>
      <td><a href={`/apps/${a.name}`}><b>{a.name}</b></a><div class="muted">{a.kind === 'static' ? 'Static site' : 'Container'}</div></td>
      <td>{a.workflow ? <a class="mono" href={`https://github.com/${a.repo}/actions/workflows/${a.workflow}`} target="_blank" rel="noopener noreferrer">{a.workflow}</a> : <span class="muted">Not configured</span>}</td>
      <td>{a.serverName ? <>{a.serverName} <span class="pill">{a.arch}</span></> : <span class="muted">—</span>}</td>
      <td class="mono">{a.live ? <>{deployedVersion(a.live)?.slice(0,7) ?? 'previous release'} <span class="muted">{ago(a.live.updatedAt)}</span></> : <span class="muted">—</span>}</td>
      <td><StatusPill d={a.last}/></td>
      <td>{(envs.get(a.id)?.envs ?? []).map(e => <a class="pill" href={`/apps/${a.name}?env=${e}`}>{e}</a>)} <span class="muted">{envs.get(a.id)?.secretCount ?? 0} values</span></td>
      <td>{props.enabled && a.workflow ? <form method="post" action={`/apps/${a.name}/deploy?from=home`} class="inline"><button class="primary" disabled={!!a.last && isActive(a.last.status)}>Deploy</button></form> : <a href={`/apps/${a.name}`}>Open</a>}</td>
    </tr>)}</tbody>
  </table></div>;
}
