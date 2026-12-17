import {readFileSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'

const secrets = new Set(['MYSQL_PASSWORD','MYSQL_ROOT_PASSWORD','JWT_KEY','PICKUP_KEY','REVIEWER_PASSWORD','DEMO_PASSWORD'])
const template = readFileSync(new URL('../.env.example',import.meta.url),'utf8')
const local = template.replace(/^([A-Z_]+)=$/gm,(line,key) =>
  secrets.has(key) ? key+'='+randomBytes(32).toString('hex') : line)
writeFileSync(new URL('../.env',import.meta.url),local,{flag:'wx',mode:0o600})
console.log('Created .env with independent local values. Keep this file private.')
