import {beforeAll,afterAll,expect,test} from 'bun:test';import {generateKeyPairSync} from 'node:crypto';
import {setup} from './helpers';import {DeployStore} from '../src/deploy-store';import {defaultProfile} from '../src/deployment-config';
let t:Awaited<ReturnType<typeof setup>>;let app:any;let server:any;let key:string;let cookie:string;
const sub='repo:joyboy-ae@123/wabridge@456:environment:production';
const claims=()=>({...t.gh.job('joyboy-ae/wabridge'),sub,workflow_ref:'joyboy-ae/wabridge/.github/workflows/deploy-backend.yml@refs/heads/main'});
async function request(phase:string,configHash?:string,override:Record<string,unknown>={}){return t.app.request('http://localhost:8080/api/v1/deployment',{method:'POST',headers:{authorization:`Bearer ${await t.gh.token({...claims(),...override})}`,'content-type':'application/json'},body:JSON.stringify({app:'api',phase,configHash})});}
beforeAll(async()=>{
 t=await setup();cookie=(await t.app.request('http://localhost:8080/auth/dev')).headers.get('set-cookie')!.split(';')[0]!;
 app=await t.store.createApp('api','joyboy-ae/wabridge','ameer');
 const ds=new DeployStore(t.store.sql);await ds.addServer('server','203.0.113.10','amd64','','ameer');[server]=await ds.listServers();
 await ds.saveSettings(app,{kind:'container',workflow:'deploy-backend.yml',deployRef:'main',serverId:server.id},'ameer');
 for(const env of ['prod','deploy'])await t.store.upsertEnv(app,env,[sub],'ameer');
 await t.store.setSecrets(app,'prod',{DATABASE_URL:'runtime-private-value'},'ameer');
 await t.store.setSecrets(app,'deploy',{PROFILE:JSON.stringify({...defaultProfile('container'),remoteDir:'/opt/api'})},'ameer');
 key=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}).toString();
 await t.store.setServerAccess(server.id,{user:'deploy',port:22,privateKey:key,knownHosts:'203.0.113.10 ssh-ed25519 AAAATEST'},'ameer');
});
afterAll(async()=>{await t.teardown();});
test('build phase excludes runtime secrets and SSH access; deploy is pinned to its config',async()=>{
 const build=await request('build');expect(build.status).toBe(200);const b=await build.json();expect(b.buildEnv).toEqual({});expect(JSON.stringify(b)).not.toContain('runtime-private-value');expect(b.server).toBeUndefined();
 const deploy=await request('deploy',b.configHash);expect(deploy.status).toBe(200);const d=await deploy.json();expect(d.server.privateKey).toBe(key);expect(d.runtimeEnv.DATABASE_URL).toBe('runtime-private-value');
 expect((await request('deploy','wrong-hash')).status).toBe(409);
 const rows=await t.store.sql`select * from server_access`;expect(JSON.stringify(rows)).not.toContain(key);expect(JSON.stringify(rows)).not.toContain('AAAATEST');
});
test('SSH access requires exact repository identity, environment, and assigned workflow on main',async()=>{
 for(const override of [{repository:'other/repo'},{sub:sub.replace('@456','@999')},{sub:sub.replace('production','staging')},{workflow_ref:'joyboy-ae/wabridge/.github/workflows/other.yml@refs/heads/main'},{workflow_ref:claims().workflow_ref.replace('main','untrusted')}, {workflow_ref:undefined}])expect((await request('build',undefined,override)).status).toBe(403);
});
test('missing, garbage and wrong-audience tokens get 401',async()=>{
 const post=(auth?:string)=>t.app.request('http://localhost:8080/api/v1/deployment',{method:'POST',headers:{'content-type':'application/json',...(auth?{authorization:auth}:{})},body:JSON.stringify({app:'api',phase:'build'})});
 expect((await post()).status).toBe(401);
 expect((await post('Bearer garbage')).status).toBe(401);
 expect((await post(`Bearer ${await t.gh.token(claims(),{aud:'https://someone-else.example'})}`)).status).toBe(401);
});
test('an unknown app and another repository get the same refusal, and owner or repo ID changes are refused',async()=>{
 const other=await request('build',undefined,{repository:'joyboy-ae/evil'});
 const unknown=await t.app.request('http://localhost:8080/api/v1/deployment',{method:'POST',headers:{authorization:`Bearer ${await t.gh.token(claims())}`,'content-type':'application/json'},body:JSON.stringify({app:'nope',phase:'build'})});
 expect(other.status).toBe(403);expect(unknown.status).toBe(403);expect(await other.text()).toBe(await unknown.text());
 for(const wrong of [sub.replace('@123','@999'),'repo:joyboy-ae/wabridge:environment:production'])expect((await request('build',undefined,{sub:wrong})).status).toBe(403);
});
test('fetches and denials are audited, and values never land in the audit log',async()=>{
 const rows=(await t.store.sql`select action, detail from audit`) as any[];
 expect(rows.some(r=>r.action==='env.fetch')).toBe(true);expect(rows.some(r=>r.action==='deployment.denied')).toBe(true);
 for(const r of rows){expect(String(r.detail)).not.toContain('runtime-private-value');expect(String(r.detail)).not.toContain(key);}
});
test('server access UI never renders saved private keys',async()=>{
 const r=await t.app.request('http://localhost:8080/servers/server/access',{headers:{cookie}});expect(r.status).toBe(200);expect(await r.text()).not.toContain(key);
});
test('static builds reject private variable names instead of leaking them into bundles',async()=>{
 const ds=new DeployStore(t.store.sql);await ds.saveSettings(app,{kind:'static',workflow:'deploy-backend.yml',deployRef:'main',serverId:server.id},'ameer');
 await t.store.setSecrets(app,'deploy',{PROFILE:JSON.stringify({...defaultProfile('static'),remoteDir:'/var/www/api',buildCommand:'bun run build'})},'ameer');
 expect((await request('build')).status).toBe(409);
 await t.store.deleteSecret(app,'prod','DATABASE_URL','ameer');await t.store.setSecrets(app,'prod',{PUBLIC_URL:'https://example.test'},'ameer');
 const b=await(await request('build')).json();expect(b.buildEnv).toEqual({PUBLIC_URL:'https://example.test'});
});
test('SSH keys pasted with Windows line endings are handed to ssh with plain newlines',async()=>{
 // Browsers submit textareas with \r\n; OpenSSH then rejects its own key format as "invalid format".
 const {mkdtempSync,readFileSync,writeFileSync,chmodSync}=await import('node:fs');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
 const {encryptValue,newDataKey,unwrapDataKey}=await import('../src/crypto');
 const dir=mkdtempSync(join(tmpdir(),'ops-key-'));const keyFile=join(dir,'id');
 expect(Bun.spawnSync(['ssh-keygen','-q','-t','ed25519','-N','','-f',keyFile]).exitCode).toBe(0);
 const crlf=readFileSync(keyFile,'utf8').replace(/\n/g,'\r\n');
 const usable=async()=>{const d=await (await request('deploy',(await (await request('build')).json()).configHash)).json();
  expect(d.server.privateKey).not.toContain('\r');writeFileSync(keyFile,d.server.privateKey+'\n');chmodSync(keyFile,0o600);
  return Bun.spawnSync(['ssh-keygen','-y','-f',keyFile]).exitCode;};
 // Saved through Ops now.
 await t.store.setServerAccess(server.id,{user:'deploy',port:22,privateKey:crlf,knownHosts:'203.0.113.10 ssh-ed25519 AAAATEST\r\n'},'ameer');
 expect(await usable()).toBe(0);
 // Saved before the fix, with \r\n still in the encrypted payload.
 const scope=`server:${server.id}`;const wrapped=newDataKey((t.store as any).master,scope);
 const payload=encryptValue(unwrapDataKey((t.store as any).master,wrapped,scope),scope,'ssh','access',JSON.stringify({user:'deploy',port:22,privateKey:crlf,knownHosts:'203.0.113.10 ssh-ed25519 AAAATEST'}));
 await t.store.sql`update server_access set data_key=${wrapped},payload=${payload} where server_id=${server.id}`;
 expect(await usable()).toBe(0);
});
