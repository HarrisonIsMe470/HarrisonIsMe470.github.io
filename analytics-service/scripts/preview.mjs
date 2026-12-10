// Explicit, local-only fixture. No Neon URL, real IPs or production writes.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createHandler } from '../lib/analytics.mjs';
const db = new PGlite();
await db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
const countries=['AU','US','CN','JP','GB','DE','NZ','SG','ZZ'];
const paths=['/','/about/','/blog/','/blog/Katex-Guide/','/stats/','/music/'];
const midnight = new Date();midnight.setUTCHours(0,0,0,0);
if (!process.argv.includes('--empty')) {
 const visitors=Array.from({length:42},(_,i)=>({hash:`fixture-${i}`,country:countries[i%countries.length]}));
 await db.query('INSERT INTO analytics_visitors SELECT hash,country,now() FROM jsonb_to_recordset($1::jsonb) AS v(hash text,country text)',[JSON.stringify(visitors)]);
 const events=[];
 for(let day=0;day<30;day++)for(let i=0;i<4+(day*7)%31;i++)events.push({id:randomUUID(),hash:`fixture-${(i+day)%42}`,path:paths[(i+day)%paths.length],device:['desktop','desktop','mobile','tablet'][i%4],time:new Date(+midnight-day*86400000+((i*3)%24)*3600000).toISOString()});
 await db.query('INSERT INTO analytics_events SELECT id::uuid,hash,path,device,time::timestamptz FROM jsonb_to_recordset($1::jsonb) AS e(id text,hash text,path text,device text,time text)',[JSON.stringify(events)]);
}
const handle=createHandler({query:async(s,p)=>(await db.query(s,p)).rows,env:{DATABASE_URL:'fixture',ANALYTICS_SECRET:'local-fixture-secret-not-for-production',SITE_ORIGIN:'http://localhost:4322'}});
const server=createServer(async(req,res)=>{
 const origin=req.headers.origin||'';
 if(/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))res.setHeader('Access-Control-Allow-Origin',origin);
 res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Cache-Control','no-store');
 if(req.method==='OPTIONS'||req.url==='/api/collect'){res.writeHead(204);res.end();return;}
 if(process.argv.includes('--error')){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Local fixture error'}));return;}
 const response=await handle(new Request(`http://fixture${req.url}`));
 const data=await response.json();
 res.writeHead(response.status,{'Content-Type':'application/json'});res.end(JSON.stringify({...data,demo:true}));
});
server.listen(8789,'localhost',()=>console.log('LOCAL TEST DATA ONLY: http://localhost:8789; no real visitor collection.'));
