import {afterAll,beforeAll,expect,test} from 'bun:test';
import {setup} from './helpers';
let t: Awaited<ReturnType<typeof setup>>;
let cookie: string;
beforeAll(async()=>{
 t=await setup();
 cookie=(await t.app.request('http://localhost:8080/auth/dev')).headers.get('set-cookie')!.split(';')[0]!;
 for(const [name,repo] of [['wabridge-api','joyboy-ae/wabridge'],['wabridge-web','Joyboy-ae/WaBridge'],['other-api','other/wabridge']]) {
  const app=await t.store.createApp(name!,repo!,'ameer');
  await t.store.upsertEnv(app,'prod',[`repo:${repo}:environment:production`],'ameer');
 }
 const app=(await t.store.getApp('wabridge-api'))!;
 await t.store.setSecrets(app,'prod',{API_KEY:'private-production-value'},'ameer');
});
afterAll(async()=>{await t.teardown();});
const req=(path:string)=>t.app.request(`http://localhost:8080${path}`,{headers:{cookie}});
test('dashboard groups monorepo apps into projects without mixing owners',async()=>{
 const html=await(await req('/')).text();
 expect(html).toContain('<h1>Projects</h1>');
 expect(html.match(/>Open project</g)?.length).toBe(2);
 expect(html).toContain('2 apps');
 expect(html).toContain('/projects/joyboy-ae/wabridge');
 expect(html).toContain('/projects/other/wabridge');
 expect(html).not.toContain('private-production-value');
});
test('project page lists only its apps and links their environment and repository workflows',async()=>{
 const html=await(await req('/projects/JOYBOY-AE/WABRIDGE')).text();
 expect(html).toContain('wabridge-api'); expect(html).toContain('wabridge-web');
 expect(html).not.toContain('other-api');
 expect(html).toContain('/apps/wabridge-api?env=prod');
 expect(html).toContain('https://github.com/joyboy-ae/wabridge/actions');
 expect(html).not.toContain('private-production-value');
 expect((await req('/projects/missing/repo')).status).toBe(404);
});
test('project pages require sign-in and adding an app keeps the selected repository',async()=>{
 const r=await t.app.request('http://localhost:8080/projects/joyboy-ae/wabridge');
 expect(r.status).toBe(302); expect(r.headers.get('location')).toBe('/login');
 const html=await(await req('/?repo=joyboy-ae%2Fwabridge')).text();
 expect(html).toContain('value="joyboy-ae/wabridge"');
});
