import { UserError } from './store';
export type DeploymentProfile = {
  kind: 'container' | 'static'; runtimeVersion: string; installCommand: string; buildCommand: string;
  outputDir: string; remoteDir: string; dockerfile: string; composeFile: string; service: string;
  migrateCommand: string; platform: string; healthTimeout: number; keepReleases: number;
};
export function deploymentProfile(value: unknown): DeploymentProfile {
  const p = value as DeploymentProfile;
  if (!p || !['container','static'].includes(p.kind)) throw new UserError('Deployment type must be container or static');
  for (const key of ['runtimeVersion','installCommand','buildCommand','outputDir','remoteDir','dockerfile','composeFile','service','migrateCommand','platform'] as const) {
    if (typeof p[key] !== 'string' || p[key].includes('\0')) throw new UserError(`Invalid deployment field: ${key}`);
  }
  if (!/^[A-Za-z0-9.*+-]+$/.test(p.runtimeVersion)) throw new UserError('Invalid runtime version');
  if (!/^\/[A-Za-z0-9_./-]+$/.test(p.remoteDir) || p.remoteDir.includes('..') || p.remoteDir === '/') throw new UserError('Use an absolute deployment folder');
  for (const path of [p.outputDir,p.dockerfile,p.composeFile]) {
    if (path && (!/^[A-Za-z0-9_./-]+$/.test(path) || path.startsWith('/') || path.split('/').includes('..'))) throw new UserError('Build paths must stay inside the repository');
  }
  if (!['linux/amd64','linux/arm64'].includes(p.platform)) throw new UserError('Invalid container platform');
  if (!/^[A-Za-z0-9_.-]+$/.test(p.service)) throw new UserError('Invalid Compose service');
  if (!Number.isInteger(p.healthTimeout) || p.healthTimeout < 10 || p.healthTimeout > 600) throw new UserError('Health timeout must be 10–600 seconds');
  if (!Number.isInteger(p.keepReleases) || p.keepReleases < 2 || p.keepReleases > 30) throw new UserError('Keep 2–30 releases');
  if (p.kind === 'static' && (!p.outputDir || !p.buildCommand)) throw new UserError('Static apps need a build command and output folder');
  if (p.kind === 'container' && (!p.dockerfile || !p.composeFile)) throw new UserError('Container apps need a Dockerfile and Compose file');
  return p;
}
export const defaultProfile = (kind: 'container'|'static'): DeploymentProfile => ({kind,runtimeVersion:'1.4.2',installCommand:'bun install --frozen-lockfile',buildCommand:'',outputDir:'dist',remoteDir:kind==='static'?'/var/www/app':'/opt/app',dockerfile:'Dockerfile',composeFile:'deploy/compose.yml',service:'app',migrateCommand:'',platform:'linux/amd64',healthTimeout:180,keepReleases:5});
