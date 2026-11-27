import {Hono} from 'hono';
import {deploymentProfile} from '../deployment-config';
import {subjectMatches,type Verifier} from '../oidc';
import type {Store} from '../store';
import type {DeployStore} from '../deploy-store';
export function deploymentApi(store:Store,ds:DeployStore,verify:Verifier) {
 const api=new Hono();
 api.post('/v1/deployment',async c=>{
  c.header('Cache-Control','no-store');
  const token=c.req.header('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if(!token)return c.json({error:'missing bearer token'},401);
  let claims;try{claims=await verify(token);}catch{return c.json({error:'invalid token'},401);}
  const body=await c.req.json().catch(()=>null);
  if(!body||typeof body.app!=='string'||!['build','deploy'].includes(body.phase))return c.json({error:'app and phase are required'},400);
  const actor=`gha:${claims.sub}`;
  const deny=async()=>{await store.audit(actor,'deployment.denied',body.app,null,'repository, subject or workflow not allowed');return c.json({error:'not allowed'},403);};
  const app=await store.getApp(body.app);
  if(!app||app.repo.toLowerCase()!==claims.repository.toLowerCase())return deny();
  const access=await store.getEnv(app.id,'deploy');
  if(!access?.allowedSubjects.some(p=>subjectMatches(p,claims.sub)))return deny();
  const settings=await ds.getSettings(app.id);
  const workflow=`${app.repo}/.github/workflows/${settings.workflow}@refs/heads/${settings.deployRef||'main'}`;
  if(!settings.workflow||claims.workflow_ref?.toLowerCase()!==workflow.toLowerCase())return deny();
  const values=await store.readEnv(app,'deploy',actor,'env.fetch','deployment profile');
  let profile;try{profile=deploymentProfile(JSON.parse(values.PROFILE??''));}catch{return c.json({error:'deployment profile is not configured'},409);}
  if(profile.kind!==settings.kind)return c.json({error:'deployment type differs from app settings'},409);
  const server=(await ds.listServers()).find(s=>s.id===settings.serverId);
  if(!server)return c.json({error:'assign a server in app settings'},409);
  const runtimeAccess=await store.getEnv(app.id,'prod');
  if(!runtimeAccess?.allowedSubjects.some(p=>subjectMatches(p,claims.sub)))return deny();
  const configHash=new Bun.CryptoHasher('sha256').update(JSON.stringify({profile,serverId:server.id,host:server.host})).digest('hex');
  if(body.phase==='build'){
   let buildEnv:Record<string,string>={};
   if(profile.kind==='static'){
    buildEnv=await store.readEnv(app,'prod',actor,'env.fetch','public build environment');
    if(Object.keys(buildEnv).some(k=>! /^(VITE_|PUBLIC_|NEXT_PUBLIC_)/.test(k)))return c.json({error:'static build settings must use public variable prefixes'},409);
   }
   return c.json({schemaVersion:1,profile,configHash,buildEnv});
  }
  if(body.configHash!==configHash)return c.json({error:'deployment configuration changed; restart this run'},409);
  const ssh=await store.getServerAccess(server.id);
  if(!ssh)return c.json({error:'server SSH access is not configured'},409);
  const runtimeEnv=profile.kind==='container'?await store.readEnv(app,'prod',actor,'env.fetch','production runtime environment'):{};
  await store.audit(actor,'server.access.fetch',app.name,'deploy',`server ${server.id} run ${claims.run_id??'?'}`);
  return c.json({schemaVersion:1,profile,configHash,server:{host:server.host,...ssh},runtimeEnv});
 });
 return api;
}
