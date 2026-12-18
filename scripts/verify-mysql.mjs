// Optional local MySQL 8 path for machines without Docker. Uses a fresh data directory on every run.
import {spawn,spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {mkdirSync,mkdtempSync,writeFileSync,existsSync,unlinkSync,readFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {once} from 'node:events'

const root=fileURLToPath(new URL('../',import.meta.url))
const windows=process.platform==='win32'
const bin=process.env.MYSQL_BIN || (windows ? 'C:/Program Files/MySQL/MySQL Server 8.0/bin' : '')
const exe=name=>join(bin,name+(windows?'.exe':''))
const local=join(root,'.local')
mkdirSync(local,{recursive:true})
const dir=mkdtempSync(join(local,'verify-'))
const data=join(dir,'data')
const config=join(dir,'client.cnf')
const bootstrap=join(dir,'bootstrap.sql')
const log=join(dir,'server.log')
const scratch=createServer()
scratch.listen(0,'127.0.0.1')
await once(scratch,'listening')
const {port}=scratch.address()
await new Promise(resolve=>scratch.close(resolve))
const secret=()=>randomBytes(32).toString('hex')
const pw=secret()
const admin=secret()
const renderCheck=process.argv.includes('--check-render')
const synthetic=process.argv.includes('--rehearse-synthetic')
const demo=process.argv.includes('--rehearse') || synthetic || renderCheck
const database=demo?'foodbridge_demo':'foodbridge_test'
const base={windowsHide:true,encoding:'utf8'}
const init=spawnSync(exe('mysqld'),['--no-defaults','--initialize-insecure','--datadir='+data,'--log-error='+log],base)
if(init.status!==0) throw Error('MySQL initialization failed. Check MYSQL_BIN and '+log)
writeFileSync(config,`[client]
host=127.0.0.1
protocol=TCP
port=${port}
user=root
password=${admin}
`,{mode:0o600})
writeFileSync(bootstrap,`ALTER USER 'root'@'localhost' IDENTIFIED BY '${admin}';
CREATE DATABASE ${database};
CREATE USER 'foodbridge'@'localhost' IDENTIFIED BY '${pw}';
GRANT ALL ON ${database}.* TO 'foodbridge'@'localhost';
`,{mode:0o600})
const mysql=spawn(exe('mysqld'),['--no-defaults','--datadir='+data,'--bind-address=127.0.0.1',
  '--port='+port,'--mysqlx=OFF','--default-time-zone=+00:00','--init-file='+bootstrap,'--log-error='+log],
  {windowsHide:true,stdio:'ignore'})
const mysqladmin=command=>spawnSync(exe('mysqladmin'),['--defaults-file='+config,command],{...base,timeout:15000})
const env={...process.env,FB_TEST_URL:'jdbc:mysql://127.0.0.1:'+port+'/foodbridge_test?connectionTimeZone=UTC&allowPublicKeyRetrieval=true',
  FB_TEST_PASSWORD:pw,FB_TEST_USER:'foodbridge'}
const maven=(...goals)=>{
  const args=['-B',...goals]
  const cmd=windows ? ['cmd.exe',['/d','/c','mvnw.cmd',...args]] : ['sh',['./mvnw',...args]]
  const result=spawnSync(cmd[0],cmd[1],{cwd:join(root,'backend'),env,stdio:'inherit',windowsHide:true})
  return result.status ?? 1
}
// Run the packaged application in a separate working directory with its own ../.env.
// Keep only synthetic demo logins from the root file, never database or signing keys.
async function rehearsal() {
  const {parseEnv}=await import('node:util')
  const {REVIEWER_EMAIL,REVIEWER_PASSWORD,DEMO_PASSWORD}=synthetic ? {
    REVIEWER_EMAIL:'reviewer@example.test',REVIEWER_PASSWORD:'LocalReviewerFeedback42!',DEMO_PASSWORD:'LocalDemoFeedback42!'
  } : parseEnv(readFileSync(join(root,'.env'),'utf8'))
  if(!REVIEWER_EMAIL?.endsWith('@example.test') || REVIEWER_PASSWORD===DEMO_PASSWORD ||
      [REVIEWER_PASSWORD,DEMO_PASSWORD].some(p=>!p || [...p].length<12 || Buffer.byteLength(p)>72 || /[\r\n\\]/.test(p)))
    throw Error('Use distinct synthetic demo credentials in .env')
  const cwd=join(dir,'backend')
  mkdirSync(cwd)
  const props={MYSQL_DATABASE:database,MYSQL_PORT:port,MYSQL_PASSWORD:pw,MYSQL_USER:'foodbridge',
    REVIEWER_EMAIL,REVIEWER_PASSWORD,DEMO_PASSWORD,JWT_KEY:secret(),PICKUP_KEY:secret()}
  const file=join(dir,'.env')
  writeFileSync(file,Object.entries(props).map(([k,v])=>k+'='+v).join('\n'),{mode:0o600})
  const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>
    /^(PATH|SYSTEMROOT|TEMP|TMP|HOME|USERPROFILE|JAVA_HOME|WINDIR)$/i.test(k)))
  try {
    // Windows javapath can launch a second process that survives termination of its shim.
    const home=spawnSync('java',['-XshowSettings:properties','-version'],base).stderr
      .match(/java\.home = (.+)/)?.[1].trim()
    const java=spawn(home ? join(home,'bin','java') : 'java',['-jar',join(root,'backend/target/foodbridge-1.0.0-SNAPSHOT.jar'),
      '--spring.profiles.active=local,demo'],{cwd,env:clean,windowsHide:true,stdio:'inherit'})
    const stop=()=>java.kill()
    process.once('SIGINT',stop)
    process.once('SIGTERM',stop)
    const timer=setInterval(()=>{if(existsSync(join(dir,'stop'))) stop()},1000)
    console.log('Rehearsal directory '+dir)
    try { await once(java,'exit') } finally { clearInterval(timer) }
  } finally { unlinkSync(file) }
}
try {
  const end=Date.now()+60000
  while(mysql.exitCode===null && Date.now()<end && mysqladmin('status').status!==0) await delay(200)
  if(mysql.exitCode!==null || mysqladmin('status').status!==0) throw Error('MySQL startup failed. See '+log)
  unlinkSync(bootstrap)
  if(renderCheck) await checkRender()
  else if(demo) await rehearsal()
  else {
    console.log('Ready on loopback. Running Maven verify against fresh foodbridge_test.')
    process.exitCode=maven('verify')
    if(process.exitCode===0) process.exitCode=maven('-Dtest=ContractCheck','test')
  }
} finally {
  if(mysql.exitCode===null && mysqladmin('shutdown').status!==0) mysql.kill()
  if(existsSync(bootstrap)) unlinkSync(bootstrap)
  if(existsSync(config)) unlinkSync(config)
  console.log('Local test instance stopped. Data and MySQL log remain in '+dir)
}

// Use only this runner's disposable MySQL instance, with no developer .env or Render credentials.
async function checkRender() {
  const server=createServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const httpPort=server.address().port
  await new Promise(resolve=>server.close(resolve))
  const url='http://127.0.0.1:'+httpPort
  const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>
    /^(PATH|SYSTEMROOT|TEMP|TMP|HOME|USERPROFILE|JAVA_HOME|WINDIR)$/i.test(k)))
  const testEnv={...clean,PORT:String(httpPort),SPRING_PROFILES_ACTIVE:'render,cloud-demo',
    UI_ORIGINS:'https://ui.example.test',
    REVIEWER_EMAIL:'reviewer@example.test',
    DEMO_PASSWORD:secret(),REVIEWER_PASSWORD:secret(),JWT_KEY:secret(),PICKUP_KEY:secret(),
    DB_URL:'jdbc:mysql://127.0.0.1:'+port+'/'+database+'?sslMode=REQUIRED',DB_USER:'foodbridge',DB_PASSWORD:pw}
  const home=spawnSync('java',['-XshowSettings:properties','-version'],base).stderr
    .match(/java\.home = (.+)/)?.[1].trim()
  let persistentSession
  for(const mode of ['--create','--verify']) {
    const app=spawn(home?join(home,'bin','java'):'java',['-Xmx230m','-XX:+UseSerialGC','-Xss512k',
      '-XX:ActiveProcessorCount=2','-jar',join(root,'backend/target/foodbridge-1.0.0-SNAPSHOT.jar'),
      '--server.address=127.0.0.1'],{cwd:dir,env:testEnv,windowsHide:true,stdio:'inherit'})
    const exited=once(app,'exit')
    try {
      const deadline=Date.now()+90000
      while(true) {
        if(app.exitCode!==null || Date.now()>deadline) throw Error('Readiness failed')
        const res=await fetch(url+'/health',{signal:AbortSignal.timeout(4000)}).catch(()=>null)
        if(res?.status===200 && (await res.text())==='') break
        await delay(750)
      }
      const result=spawnSync(process.execPath,['scripts/check-demo.mjs',url,mode],{
        cwd:root,env:testEnv,windowsHide:true,stdio:'inherit'})
      if(result.status!==0) throw Error('Demo check failed')
      if(mode==='--create') {
        const response=await fetch(url+'/api/auth/login',{method:'POST',headers:{
          Origin:testEnv.UI_ORIGINS,'Content-Type':'application/json'},
          body:JSON.stringify({email:testEnv.REVIEWER_EMAIL,password:testEnv.REVIEWER_PASSWORD})})
        if(response.status!==200) throw Error('Persistent-session login failed')
        const setCookie=response.headers.get('set-cookie') || ''
        if(!/HttpOnly/.test(setCookie) || !/Secure/.test(setCookie) ||
            !/SameSite=Lax/.test(setCookie) || !/Path=\/api\/auth/.test(setCookie))
          throw Error('Refresh cookie protections are missing')
        persistentSession={cookie:setCookie.split(';',1)[0],token:(await response.json()).accessToken}
      } else {
        if(!persistentSession) throw Error('Persistent-session state is unavailable')
        const access=await fetch(url+'/api/me',{headers:{Authorization:'Bearer '+persistentSession.token}})
        if(access.status!==200) throw Error('Access token did not survive backend restart')
        const response=await fetch(url+'/api/auth/refresh',{method:'POST',
          headers:{Origin:testEnv.UI_ORIGINS,Cookie:persistentSession.cookie}})
        if(response.status!==200) throw Error('Refresh session did not survive backend restart')
        if(!(response.headers.get('set-cookie') || '').includes('HttpOnly'))
          throw Error('Refresh cookie was not rotated after backend restart')
      }
      const query=spawnSync(exe('mysql'),['--defaults-file='+config,database,'-N','-B','-e',
        'SELECT COUNT(*) FROM flyway_schema_history WHERE success=1; SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND ENGINE="InnoDB"; SELECT COUNT(*) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE(); SELECT COUNT(*) FROM organization; SELECT COUNT(*) FROM account; SELECT COUNT(*) FROM food_listing; SELECT COUNT(*) FROM verification WHERE verified_at IS NOT NULL;'],base)
      const counts=query.stdout?.trim().split(/\s+/).map(Number)
      console.log('Migrations, InnoDB tables, FKs, organizations, accounts, lots, verified:',counts)
      if(query.status!==0 || counts[0]!==5 || counts[1]!==13 || !counts[2] ||
        counts.slice(3).join(',')!=='5,6,4,2') throw Error('Unexpected database state')
    } finally {
      if(app.exitCode===null) app.kill()
      await exited
    }
  }
}
