// Runs only on the trusted CI runner. Responses are mode-600 temporary files.
import {mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
const mode=process.argv[2];
const data=await Bun.file(process.env.OPS_FILE!).json();
const p=data.profile;
const q=(s:string)=>"'"+s.replace(/'/g,"'\\''")+"'";
async function run(args:string[],input?:string|Uint8Array){
 const child=Bun.spawn(args,{stdin:input===undefined?'inherit':'pipe',stdout:'inherit',stderr:'inherit'});
 if(input!==undefined){child.stdin.write(input);child.stdin.end();}
 if(await child.exited!==0)throw new Error(`Command failed: ${args[0]}`);
}
if(mode==='build-static'){
 await run(['bash','-euo','pipefail','-c',p.installCommand]);
 await run(['bash','-euo','pipefail','-c',p.buildCommand]);
 if(!await Bun.file(join(p.outputDir,'index.html')).exists())throw new Error('Build output has no index.html');
 await run(['tar','-C',p.outputDir,'-czf',join(process.env.RUNNER_TEMP!,'ops-site.tgz'),'.']);
}else{
 const s=data.server;
 if(!/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(s.host)||! /^[A-Za-z_][A-Za-z0-9_-]*$/.test(s.user)||!Number.isInteger(s.port))throw new Error('Invalid SSH target');
 const dir=join(process.env.RUNNER_TEMP!,'ops-ssh');await mkdir(dir,{recursive:true,mode:0o700});
 const config=join(dir,'config');
 const ssh=(command:string,input?:string|Uint8Array)=>run(['ssh','-F',config,'target',command],input);
 try{
  // Browser forms can store a multiline OpenSSH key with CRLF line endings.
  await writeFile(join(dir,'key'),s.privateKey.replace(/\r\n/g,'\n')+'\n',{mode:0o600});
  await writeFile(join(dir,'known_hosts'),s.knownHosts.replace(/\r\n/g,'\n')+'\n',{mode:0o600});
  await writeFile(config,`Host target\n HostName ${s.host}\n User ${s.user}\n Port ${s.port}\n IdentityFile ${JSON.stringify(join(dir,'key'))}\n IdentitiesOnly yes\n UserKnownHostsFile ${JSON.stringify(join(dir,'known_hosts'))}\n StrictHostKeyChecking yes\n BatchMode yes\n ServerAliveInterval 15\n ServerAliveCountMax 8\n`,{mode:0o600});
  await ssh('true');
  if(mode==='deploy-static'){
   if(process.env.OPS_ROLLBACK==='true')await ssh(`bash -s -- rollback ${q(p.remoteDir)}`,await Bun.file('.ops/scripts/remote-static.sh').text());
   else{
    const id=`${process.env.GITHUB_SHA}-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`;
    const archive=`/tmp/ops-${process.env.OPS_APP}-${id}.tgz`;
    await run(['scp','-F',config,'-q',join(process.env.RUNNER_TEMP!,'ops-site.tgz'),`target:${archive}`]);
    await ssh(`bash -s -- activate ${q(p.remoteDir)} ${q(id)} ${q(archive)} ${p.keepReleases}`,await Bun.file('.ops/scripts/remote-static.sh').text());
   }
  }else if(mode==='deploy-container'){
   const image=process.env.OPS_IMAGE!;
   if(!/^ghcr\.io\/[a-z0-9._/-]+:[A-Za-z0-9_.-]+$/.test(image))throw new Error('Invalid image');
   await ssh(`install -d -m 750 ${q(p.remoteDir)}`);
   await run(['scp','-F',config,'-q',p.composeFile,`target:${p.remoteDir}/compose.yml.next`]);
   const values=data.runtimeEnv as Record<string,string>;
   const env=Object.entries(values).map(([k,v])=>{if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||/[\r\n]/.test(v))throw new Error('Invalid raw runtime environment');return `${k}=${v}\n`;}).join('');
   if(!env)throw new Error('Runtime environment is empty');
   await ssh(`umask 077; cat > ${q(p.remoteDir+'/app.env.next')}`,env);
   const registry=`${p.remoteDir}/.ops-registry-${process.env.GITHUB_RUN_ID}`;
   try{
    await ssh(`umask 077; mkdir -p ${q(registry)}; docker --config ${q(registry)} login ghcr.io -u ${q(process.env.GITHUB_ACTOR!)} --password-stdin >/dev/null`,process.env.GHCR_TOKEN!);
    try{await ssh(`timeout 300 docker --config ${q(registry)} pull -q ${q(image)}`);}catch{
     await run(['docker','login','ghcr.io','-u',process.env.GITHUB_ACTOR!,'--password-stdin'],process.env.GHCR_TOKEN!);
     await run(['docker','pull','--platform',p.platform,image]);
     await run(['bash','-euo','pipefail','-c',`docker save ${q(image)} | gzip -1 | ssh -F ${q(config)} target 'gzip -dc | docker load -q'`]);
    }
   }finally{await ssh(`rm -rf -- ${q(registry)}`);}
   await ssh(`bash -s -- ${q(p.remoteDir)} ${q(image)} ${q(p.service)} ${p.healthTimeout} ${q(p.migrateCommand||'-')} ${q(process.env.GITHUB_SHA!)}`,await Bun.file('.ops/scripts/remote-container.sh').text());
  }else throw new Error('Unknown deployment mode');
 }finally{await rm(dir,{recursive:true,force:true});}
}
