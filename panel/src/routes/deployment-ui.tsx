/** @jsxImportSource hono/jsx */
import {Hono} from 'hono';import {requireUser,type Env} from '../auth';import type {Config} from '../config';
import {UserError,type Store} from '../store';import type {DeployStore} from '../deploy-store';
import {deploymentProfile,defaultProfile} from '../deployment-config';import {Layout,Flash,back,guard,PageHead,Card} from './layout';
export function deploymentUi(cfg:Config,store:Store,ds:DeployStore){
 const r=new Hono<Env>();r.use('*',requireUser(cfg));
 r.get('/apps/:name/deployment',async c=>{
  const app=await store.getApp(c.req.param('name'));if(!app)return c.notFound();
  const settings=await ds.getSettings(app.id);const access=await store.getEnv(app.id,'deploy');
  const values=access?await store.readEnv(app,'deploy',c.get('user'),'secret.reveal','deployment profile editor'):{};
  let profile=defaultProfile(settings.kind);if(values.PROFILE)profile=deploymentProfile(JSON.parse(values.PROFILE));
  const labels:Record<string,[string,string?]>={runtimeVersion:['Bun version'],installCommand:['Install command'],buildCommand:['Build command'],outputDir:['Static output folder'],remoteDir:['Server deployment folder'],dockerfile:['Dockerfile'],composeFile:['Compose file'],service:['Compose service'],migrateCommand:['Migration command','Runs before the new version goes live.'],platform:['Container platform'],healthTimeout:['Health timeout','Seconds'],keepReleases:['Static releases to keep']};
  return c.html(<Layout title="Deployment settings" user={c.get('user')} crumbs={[['Projects','/'],[app.name,`/apps/${app.name}`]]}>
   <PageHead title="Deployment settings" sub="Ops supplies these to the app's workflow. SSH access comes from the assigned server."/>
   <Flash ok={c.req.query('ok')} err={c.req.query('err')}/>
   <form method="post">
    <input type="hidden" name="kind" value={settings.kind}/>
    <Card title="Build and run">
     <div class="fields">{(['runtimeVersion','installCommand','buildCommand','outputDir','remoteDir','dockerfile','composeFile','service','migrateCommand','platform','healthTimeout','keepReleases'] as const).map(key=><div class="field"><label>{labels[key]![0]}</label><input name={key} class="mono" value={String(profile[key])}/>{labels[key]![1]&&<p class="hint">{labels[key]![1]}</p>}</div>)}</div>
    </Card>
    <Card title="Who can fetch these settings" sub="Exact GitHub OIDC subjects, one per line.">
     <textarea name="subjects" class="mono">{access?.allowedSubjects.join('\n')??''}</textarea>
    </Card>
    <div class="actions" style="justify-content:flex-end"><a class="btn" href={`/apps/${app.name}`}>Cancel</a><button class="primary">Save deployment settings</button></div>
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
  return c.html(<Layout title="SSH access" user={c.get('user')} nav="servers" crumbs={[['Servers','/servers'],[server.name,'/servers']]}>
   <PageHead title="Shared SSH access" sub="Stored encrypted in Ops and given only to this server's deployment workflows."/>
   <Flash ok={c.req.query('ok')} err={c.req.query('err')}/>
   <form method="post"><Card title={server.name} sub={server.host} foot={<button class="primary">Save shared access</button>}>
    <div class="fields">
     <div class="field"><label>Host</label><input name="host" class="mono" value={server.host} required/></div>
     <div class="field"><label>SSH user</label><input name="user" class="mono" value={access?.user??'deploy'} required/></div>
     <div class="field"><label>SSH port</label><input name="port" type="number" value={access?.port??22} required/></div>
    </div>
    <div class="field"><label>Pinned known_hosts</label><textarea name="knownHosts" class="mono" required>{access?.knownHosts??''}</textarea></div>
    <div class="field"><label>SSH private key</label><textarea name="privateKey" class="mono" autocomplete="off" placeholder={access?'Saved. Leave blank to keep it.':'-----BEGIN OPENSSH PRIVATE KEY-----'}/>{access&&<p class="hint">A key is saved. Leave blank to keep it.</p>}</div>
   </Card></form></Layout>);
 });
 r.post('/servers/:name/access',guard(c=>`/servers/${c.req.param('name')}/access`,async c=>{
  const server=(await ds.listServers()).find(s=>s.name===c.req.param('name'));if(!server)return c.notFound();const f=await c.req.parseBody();
  const host=String(f.host??'').trim();if(!/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(host))throw new UserError('Invalid server host');
  const old=await store.getServerAccess(server.id);await store.setServerAccess(server.id,{user:String(f.user??''),port:Number(f.port),knownHosts:String(f.knownHosts??''),privateKey:String(f.privateKey??'').trim()||old?.privateKey||''},c.get('user'));
  await store.sql`update servers set host=${host}, host_keys = case when host=${host} then host_keys else '' end where id=${server.id}`;
  return c.redirect(back(`/servers/${server.name}/access`,'ok','Shared SSH access saved in Ops.'));
 },e=>e instanceof UserError));
 return r;
}
