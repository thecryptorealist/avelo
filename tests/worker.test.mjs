import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../store.mjs';
import {step,execute} from '../worker.mjs';

test('a worker completes a persisted job with workspace memory',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'letronna-test-'));
  const server=openStore(dir), worker=openStore(dir);
  try {
    server.remember('Use short headings');
    const id=server.queue('checklist','Launch','Confirm copy',Date.now());
    assert.equal(await step(worker),true);
    const artifact=server.artifact(id);
    assert.match(artifact.artifact,/- \[ \] Confirm copy/);
    assert.match(artifact.artifact,/Use short headings/);
    assert.equal(server.state().runs[0].status,'completed');
  } finally {server.close();worker.close();rmSync(dir,{recursive:true});}
});
test('scheduled runs respect due time and cancellation invalidates outstanding leases',()=>{
  const dir=mkdtempSync(join(tmpdir(),'letronna-test-'));
  const store=openStore(dir);
  try {
    const at=Date.now()+1000;
    const id=store.queue('brief','Later','',at);
    assert.equal(store.claim(at-1),undefined);
    const lease=store.claim(at);
    assert.equal(lease.id,id);
    assert.equal(store.claim(at),undefined);
    assert.equal(store.cancel(id),true);
    store.finish(lease,{filename:'brief.md',content:'stale'});
    assert.equal(store.artifact(id),undefined);
  } finally {store.close();rmSync(dir,{recursive:true});}
});
test('generated pages escape supplied markup',()=>{
  assert.match(execute({kind:'page',goal:'<script>',notes:'<p>'},[]).content,/&lt;script&gt;/);
});

test('recurrence, file references, activity and inbound replay use the same durable queue',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'letronna-test-'));
  const store=openStore(dir);
  try {
    store.putFile('notes.md','Project codename');
    store.schedule('brief','Scheduled brief','file: notes.md',Date.now()-1,300000);
    assert.equal(await step(store),true);
    const task=store.state().runs[0];
    assert.match(store.artifact(task.id).artifact,/Project codename/);
    assert.deepEqual(store.logs(task.id).map(event=>event.stage),['Workspace context loaded']);
    assert.equal(await step(store),false);
    assert.equal(store.queueEvent('test:1','New run',''),store.queueEvent('test:1','Duplicate',''));
    assert.equal(store.state().runs.length,2);
  } finally {store.close();rmSync(dir,{recursive:true});}
});

test('module build runs only the syntax checker',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'letronna-test-'));
  const store=openStore(dir);
  try {
    const id=store.queue('code','Build','throw new Error("execution would fail");',Date.now());
    assert.equal(await step(store),true);
    assert.equal(store.artifact(id).filename,'program.mjs');
    const invalid=store.queue('code','Invalid','export const =',Date.now());
    assert.equal(await step(store),true);
    assert.equal(store.artifact(invalid),undefined);
  } finally {store.close();rmSync(dir,{recursive:true});}
});

test('restricted JavaScript computes output with no Node or network globals',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'letronna-test-'));
  const store=openStore(dir);
  try {
    const id=store.queue('script','Compute','JSON.stringify([2+3,typeof process,typeof fetch,typeof require])',Date.now());
    assert.equal(await step(store),true);
    assert.equal(store.artifact(id).artifact.trim(),'[5,"undefined","undefined","undefined"]');
  } finally {store.close();rmSync(dir,{recursive:true});}
});

test('runtime records heartbeat and connector activity without exposing payment data',()=>{
  const dir=mkdtempSync(join(tmpdir(),'letronna-test-'));
  const store=openStore(dir);
  try {
    assert.equal(store.runtime().worker,null);
    store.heartbeat({model:true,webOrigins:2});
    store.queueEvent('telegram:123','Accepted','Input');
    const runtime=store.runtime();
    assert.equal(runtime.worker.model,true);
    assert.equal(runtime.worker.webOrigins,2);
    assert.equal(runtime.connectors[0].service,'telegram');
    assert.equal(runtime.connectors[0].accepted,1);
    assert.ok(runtime.connectors[0].latest>0);
  } finally {store.close();rmSync(dir,{recursive:true});}
});
