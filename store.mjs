import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

export function openStore(directory = process.env.LETRONNA_DATA_DIR || '.letronna') {
  mkdirSync(directory, {recursive: true, mode: 0o700});
  const db = new DatabaseSync(join(directory,'workspace.sqlite'));
  db.exec('PRAGMA busy_timeout=3000');
  const retry=new Int32Array(new SharedArrayBuffer(4));
  for(let attempt=0;;attempt++) {
    try {
      db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS memory (id TEXT PRIMARY KEY, note TEXT NOT NULL, added INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, goal TEXT NOT NULL, notes TEXT NOT NULL,
      due INTEGER NOT NULL, created INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'queued', lease INTEGER, token TEXT,
      filename TEXT, artifact TEXT, error TEXT);
    CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, content TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, kind TEXT NOT NULL, goal TEXT NOT NULL, notes TEXT NOT NULL,
      interval_ms INTEGER NOT NULL, next INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS inbox (event_id TEXT PRIMARY KEY, run_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS payment_tx (id TEXT PRIMARY KEY, hash TEXT NOT NULL, raw TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS runtime_state (name TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, stage TEXT NOT NULL, logged INTEGER NOT NULL);`);
      break;
    } catch(error) {
      if(![5,6].includes(error.errcode)||attempt===19) {
        db.close();
        throw error;
      }
      Atomics.wait(retry,0,0,50);
    }
  }
  return {
    state() {return {
      files: db.prepare('SELECT name,updated FROM files ORDER BY name LIMIT 100').all(),
      schedules: db.prepare('SELECT id,kind,goal,next,interval_ms FROM schedules ORDER BY next LIMIT 100').all(),
      memory: db.prepare('SELECT * FROM memory ORDER BY added DESC LIMIT 50').all(),
      runs: db.prepare('SELECT id,kind,goal,due,created,status,filename,error,EXISTS(SELECT 1 FROM payment_tx WHERE payment_tx.id=runs.id) AS signed FROM runs ORDER BY created DESC LIMIT 100').all()
    };},
    heartbeat(details) {
      db.prepare("INSERT INTO runtime_state VALUES('worker',?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value,updated=excluded.updated")
        .run(JSON.stringify(details),Date.now());
    },
    runtime() {
      const worker=db.prepare("SELECT value,updated FROM runtime_state WHERE name='worker'").get();
      const connectors=db.prepare(`SELECT substr(event_id,1,instr(event_id,':')-1) AS service,count(*) AS accepted,
        max(r.created) AS latest FROM inbox i JOIN runs r ON r.id=i.run_id GROUP BY service`).all();
      return {worker:worker?{...JSON.parse(worker.value),updated:worker.updated}:null,connectors};
    },
    run(id) {
      return db.prepare(`SELECT r.id,r.kind,r.goal,r.notes,r.due,r.created,r.status,r.filename,r.error,p.hash AS tx_hash
        FROM runs r LEFT JOIN payment_tx p ON p.id=r.id WHERE r.id=?`).get(id);
    },
    remember(note) {db.prepare('INSERT INTO memory VALUES (?,?,?)').run(randomUUID(),note,Date.now());},
    forget(id) {db.prepare('DELETE FROM memory WHERE id=?').run(id);},
    queue(kind,goal,notes,due) {
      const id=randomUUID();
      db.prepare('INSERT INTO runs(id,kind,goal,notes,due,created) VALUES(?,?,?,?,?,?)').run(id,kind,goal,notes,due,Date.now());
      return id;
    },
    putFile(name,content) {
      db.prepare('INSERT INTO files VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET content=excluded.content,updated=excluded.updated').run(name,content,Date.now());
    },
    deleteFile(name) {return db.prepare('DELETE FROM files WHERE name=?').run(name).changes>0;},
    getFile(name) {return db.prepare('SELECT content FROM files WHERE name=?').get(name)?.content;},
    schedule(kind,goal,notes,due,interval) {
      const id=randomUUID();
      db.prepare('INSERT INTO schedules VALUES(?,?,?,?,?,?)').run(id,kind,goal,notes,interval,due);
      return id;
    },
    unschedule(id) {db.prepare('DELETE FROM schedules WHERE id=?').run(id);},
    enqueueSchedules(now=Date.now()) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const due=db.prepare('SELECT * FROM schedules WHERE next<=? ORDER BY next LIMIT 32').all(now);
        for(const item of due) {
          this.queue(item.kind,item.goal,item.notes,item.next);
          const next=item.next+(Math.floor((now-item.next)/item.interval_ms)+1)*item.interval_ms;
          db.prepare('UPDATE schedules SET next=? WHERE id=?').run(next,item.id);
        }
        db.exec('COMMIT');
      } catch(error){db.exec('ROLLBACK');throw error;}
    },
    queueEvent(event,goal,notes) {
      db.exec('BEGIN IMMEDIATE');
      try {
        let id=db.prepare('SELECT run_id FROM inbox WHERE event_id=?').get(event)?.run_id;
        if(!id) {
          id=this.queue('team',goal,notes,Date.now());
          db.prepare('INSERT INTO inbox VALUES(?,?)').run(event,id);
        }
        db.exec('COMMIT');
        return id;
      } catch(error){db.exec('ROLLBACK');throw error;}
    },
    log(job,stage) {
      db.prepare('INSERT INTO logs(run_id,stage,logged) SELECT id,?,? FROM runs WHERE id=? AND token=?').run(stage,Date.now(),job.id,job.token);
    },
    logs(id) {return db.prepare('SELECT stage,logged FROM logs WHERE run_id=? ORDER BY id LIMIT 100').all(id);},
    hasPendingPayment(id) {
      return Boolean(db.prepare("SELECT 1 FROM payment_tx t JOIN runs r ON r.id=t.id WHERE r.status IN ('queued','running') AND t.id<>? LIMIT 1").get(id));
    },
    payment(id) {return db.prepare('SELECT * FROM payment_tx WHERE id=?').get(id);},
    savePayment(job,hash,raw) {
      return db.prepare(`INSERT OR IGNORE INTO payment_tx SELECT id,?,?,? FROM runs WHERE id=? AND token=?
        AND NOT EXISTS (SELECT 1 FROM payment_tx t JOIN runs r ON t.id=r.id WHERE r.status IN ('queued','running'))`)
        .run(hash,raw,Date.now(),job.id,job.token).changes>0;
    },
    defer(job) {
      db.prepare("UPDATE runs SET status='queued',due=?,lease=NULL,token=NULL WHERE id=? AND token=?")
        .run(Date.now()+20000,job.id,job.token);
    },
    cancel(id) {return db.prepare("UPDATE runs SET status='cancelled',token=NULL,lease=NULL WHERE id=? AND status IN ('queued','running') AND NOT EXISTS (SELECT 1 FROM payment_tx WHERE payment_tx.id=runs.id)").run(id).changes > 0;},
    claim(now=Date.now()) {
      return db.prepare(`UPDATE runs SET status='running',lease=?,token=? WHERE id=(
        SELECT id FROM runs WHERE (status='queued' AND due<=?) OR (status='running' AND lease<=?)
        ORDER BY due,created LIMIT 1) RETURNING *`).get(now+180000,randomUUID(),now,now);
    },
    finish(job, result, error) {
      db.prepare("UPDATE runs SET status=?,filename=?,artifact=?,error=?,token=NULL,lease=NULL WHERE id=? AND token=?")
        .run(error?'failed':'completed',result?.filename??null,result?.content??null,error??null,job.id,job.token);
    },
    artifact(id) {return db.prepare("SELECT filename,artifact FROM runs WHERE id=? AND status='completed'").get(id);},
    close() {db.close();}
  };
}
