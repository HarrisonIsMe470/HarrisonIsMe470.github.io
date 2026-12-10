import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startTracking } from '../src/lib/visitor-tracker.mjs';
function browser() {
 const b=new EventTarget();b.document=new EventTarget();b.location={pathname:'/',search:'?token=secret',hash:'#secret'};b.navigator={};b.crypto={randomUUID};b.calls=[];
 b.fetch=(url,options)=>{b.calls.push({url,...options,body:JSON.parse(options.body)});return Promise.resolve({ok:true});};return b;
}
test('counts initial and Astro navigation once, omits credentials and ignores private paths',()=>{
 const b=browser(),stop=startTracking('https://analytics.test',b);
 b.document.dispatchEvent(new Event('astro:page-load'));assert.equal(b.calls.length,1);
 b.location.pathname='/about/';b.document.dispatchEvent(new Event('astro:page-load'));
 b.location.pathname='/';b.document.dispatchEvent(new Event('astro:page-load'));assert.equal(b.calls.length,3);
 b.location.pathname='/time-machine/';b.document.dispatchEvent(new Event('astro:page-load'));assert.equal(b.calls.length,3);
 const e=new Event('pageshow');Object.defineProperty(e,'persisted',{value:true});b.location.pathname='/';b.dispatchEvent(e);assert.equal(b.calls.length,4);
 assert.equal(new Set(b.calls.map(c=>c.body.id)).size,4);
 assert(b.calls.every(c=>c.credentials==='omit' && !JSON.stringify(c.body).includes('secret')));
 stop();b.location.pathname='/stats/';b.document.dispatchEvent(new Event('astro:page-load'));assert.equal(b.calls.length,4);
});
test('respects browser privacy preferences',()=>{
 for(const prefs of [{doNotTrack:'1'},{globalPrivacyControl:true}]){const b=browser();b.navigator=prefs;startTracking('https://analytics.test',b);assert.equal(b.calls.length,0);}
});
