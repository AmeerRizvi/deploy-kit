/** @jsxImportSource hono/jsx */
import {Hono} from 'hono';import {requireUser,type Env} from '../auth';import type {Config} from '../config';
import {UserError,type Store} from '../store';import type {DeployStore} from '../deploy-store';
import {deploymentProfile,defaultProfile} from '../deployment-config';import {Layout,Flash,back,guard} from './layout';
export function deploymentUi(cfg:Config,store:Store,ds:DeployStore){
 const r=new Hono<Env>();r.use('*',requireUser(cfg));
 r.get('/apps/:name/deployment',async c=>{
  const app=await store.getApp(c.req.param('name'));if(!app)return c.notFound();
  const settings=await ds.getSettings(app.id);const access=await store.getEnv(app.id,'deploy');
  const values=access?await store.readEnv(app,'deploy',c.get('user'),'secret.reveal','deployment profile editor'):{};
  let profile=defaultProfile(settings.kind);if(values.PROFILE)profile=deploymentProfile(JSON.parse(values.PROFILE));
  return c.html(<Layout title={`${app.name} deployment`} user={c.get('user')}>
   <p><a href={`/apps/${app.name}`}>{app.name}</a> / Deployment settings</p><h1>Deployment settings</h1>
   <p class="sub">Ops supplies these settings to this app's workflow. SSH access is shared through its assigned server.</p><Flash ok={c.req.query('ok')} err={c.req.query('err')}/>
   <form class="card" method="post">
    <input type="hidden" name="kind" value={settings.kind}/>
    {(['runtimeVersion','installCommand','buildCommand','outputDir','remoteDir','dockerfile','composeFile','service','migrateCommand','platform','healthTimeout','keepReleases'] as const).map(key=><div><label>{({runtimeVersion:'Bun version',installCommand:'Install command',buildCommand:'Build command',outputDir:'Static output folder',remoteDir:'Server deployment folder',dockerfile:'Dockerfile',composeFile:'Compose file',service:'Compose service',migrateCommand:'Migration command',platform:'Container platform',healthTimeout:'Health timeout (seconds)',keepReleases:'Static releases to keep'})[key]}</label><input name={key} value={String(profile[key])}/></div>)}
    <label>Allowed GitHub OIDC subjects (one per line)</label><textarea name="subjects">{access?.allowedSubjects.join('\n')??''}</textarea>
    <p><button class="primary">Save deployment settings</button></p>
   </form></Layout>);
 });
 r.post('/apps/:name/deployment',guard(c=>`/apps/${c.req.param('name')}/deployment`,async c=>{
  const app=await store.getApp(c.req.param('name'));if(!app)return c.notFound();const f=await c.req.parseBody();
  const p:Record<string,unknown>={};for(const key of Object.keys(defaultProfile('container')))p[key]=['healthTimeout','keepReleases'].includes(key)?Number(f[key]):String(f[key]??'');
  const profile=deploymentProfile(p);const subjects=String(f.subjects??'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!subjects.length)throw new UserError('At least one exact production OIDC subject is required');
  await store.upsertEnv(app,'deploy',subjects,c.get('user'));await store.setSecrets(app,'deploy',{PROFILE:JSON.stringify(profile)},c.get('user'));
  return c.redirect(back(`/apps/${app.name}/deployment`,'ok','Deployment settings saved in Ops.'));
 },e=>e instanceof UserError));
 r.get('/servers/:name/access',async c=>{
  const server=(await ds.listServers()).find(s=>s.name===c.req.param('name'));if(!server)return c.notFound();
  const access=await store.getServerAccess(server.id);
  return c.html(<Layout title={`${server.name} SSH access`} user={c.get('user')}><p><a href="/servers">Servers</a> / {server.name}</p><h1>Shared SSH access</h1>
   <p class="sub">Stored encrypted in Ops and supplied only to this server's assigned deployment workflows.</p><Flash ok={c.req.query('ok')} err={c.req.query('err')}/>
   <form class="card" method="post"><label>Host</label><input name="host" value={server.host} required/><label>SSH user</label><input name="user" value={access?.user??'deploy'} required/><label>SSH port</label><input name="port" type="number" value={access?.port??22} required/>
    <label>Pinned known_hosts</label><textarea name="knownHosts" required>{access?.knownHosts??''}</textarea><label>SSH private key {access?'(saved; leave blank to keep it)':''}</label><textarea name="privateKey" autocomplete="off"/>
    <p><button class="primary">Save shared access</button></p></form></Layout>);
 });
 r.post('/servers/:name/access',guard(c=>`/servers/${c.req.param('name')}/access`,async c=>{
  const server=(await ds.listServers()).find(s=>s.name===c.req.param('name'));if(!server)return c.notFound();const f=await c.req.parseBody();
  const host=String(f.host??'').trim();if(!/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(host))throw new UserError('Invalid server host');
  const old=await store.getServerAccess(server.id);await store.setServerAccess(server.id,{user:String(f.user??''),port:Number(f.port),knownHosts:String(f.knownHosts??''),privateKey:String(f.privateKey??'').trim()||old?.privateKey||''},c.get('user'));
  await store.sql`update servers set host=${host} where id=${server.id}`;
  return c.redirect(back(`/servers/${server.name}/access`,'ok','Shared SSH access saved in Ops.'));
 },e=>e instanceof UserError));
 return r;
}
