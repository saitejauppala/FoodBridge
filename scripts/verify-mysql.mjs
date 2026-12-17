// Optional local MySQL 8 path for machines without Docker. Uses a fresh data directory on every run.
import {spawn,spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {mkdirSync,mkdtempSync,writeFileSync,existsSync,unlinkSync} from 'node:fs'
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
CREATE DATABASE foodbridge_test;
CREATE USER 'foodbridge'@'localhost' IDENTIFIED BY '${pw}';
GRANT ALL ON foodbridge_test.* TO 'foodbridge'@'localhost';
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
try {
  const end=Date.now()+60000
  while(mysql.exitCode===null && Date.now()<end && mysqladmin('status').status!==0) await delay(200)
  if(mysql.exitCode!==null || mysqladmin('status').status!==0) throw Error('MySQL startup failed. See '+log)
  unlinkSync(bootstrap)
  console.log('Ready on loopback. Running Maven verify against fresh foodbridge_test.')
  process.exitCode=maven('verify')
  if(process.exitCode===0) process.exitCode=maven('-Dtest=ContractCheck','test')
} finally {
  if(mysql.exitCode===null && mysqladmin('shutdown').status!==0) mysql.kill()
  if(existsSync(bootstrap)) unlinkSync(bootstrap)
  if(existsSync(config)) unlinkSync(config)
  console.log('Local test instance stopped. Data and MySQL log remain in '+dir)
}
