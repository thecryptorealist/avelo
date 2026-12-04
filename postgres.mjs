import pg from 'pg';
import {randomUUID} from 'node:crypto';

export async function openPostgres(connectionString) {
  const pool=new pg.Pool({
    connectionString, max:5, connectionTimeoutMillis:8000,
    types:{getTypeParser:(id,format)=>id===20&&format!=='binary'?Number:pg.types.getTypeParser(id,format)}
  });
  pool.on('error',()=>console.error('Letronna PostgreSQL idle connection closed unexpectedly.'));
  const query=(sql,params)=>pool.query(sql,params);
  const all=async(sql,params)=>(await query(sql,params)).rows;
  const one=async(sql,params)=>(await all(sql,params))[0];
  try{await query('SELECT id FROM letronna.runs LIMIT 0');}catch(error){await pool.end();throw error;}
  const transaction=async action=>{
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const value=await action((sql,params)=>client.query(sql,params));
      await client.query('COMMIT');
      return value;
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  };
  async function queue(kind,goal,notes,due,exec=query) {
    const id=randomUUID();
    await exec('INSERT INTO letronna.runs(id,kind,goal,notes,due,created) VALUES($1,$2,$3,$4,$5,$6)',[id,kind,goal,notes,due,Date.now()]);
    return id;
  }
  return {
    async state(){
      const [files,schedules,memory,runs]=await Promise.all([
        all('SELECT name,updated FROM letronna.files ORDER BY name LIMIT 100'),
        all('SELECT id,kind,goal,next,interval_ms FROM letronna.schedules ORDER BY next LIMIT 100'),
        all('SELECT * FROM letronna.memory ORDER BY added DESC LIMIT 50'),
        all(`SELECT r.id,r.kind,r.goal,r.due,r.created,r.status,r.filename,r.error,p.id IS NOT NULL AS signed
          FROM letronna.runs r LEFT JOIN letronna.payment_tx p ON p.id=r.id ORDER BY r.created DESC LIMIT 100`)
      ]);
      return {files,schedules,memory,runs};
    },
    heartbeat(details){return query(`INSERT INTO letronna.runtime_state VALUES('worker',$1,$2)
      ON CONFLICT(name) DO UPDATE SET value=excluded.value,updated=excluded.updated`,[JSON.stringify(details),Date.now()]);},
    async runtime(){
      const [worker,connectors]=await Promise.all([
        one("SELECT value,updated FROM letronna.runtime_state WHERE name='worker'"),
        all(`SELECT split_part(i.event_id,':',1) AS service,count(*) AS accepted,max(r.created) AS latest
          FROM letronna.inbox i JOIN letronna.runs r ON r.id=i.run_id GROUP BY service`)
      ]);
      return {worker:worker?{...worker.value,updated:worker.updated}:null,connectors};
    },
    run(id){return one(`SELECT r.id,r.kind,r.goal,r.notes,r.due,r.created,r.status,r.filename,r.error,p.hash AS tx_hash
      FROM letronna.runs r LEFT JOIN letronna.payment_tx p ON p.id=r.id WHERE r.id=$1`,[id]);},
    remember(note){return query('INSERT INTO letronna.memory VALUES($1,$2,$3)',[randomUUID(),note,Date.now()]);},
    forget(id){return query('DELETE FROM letronna.memory WHERE id=$1',[id]);},
    queue,
    putFile(name,content){return query(`INSERT INTO letronna.files VALUES($1,$2,$3)
      ON CONFLICT(name) DO UPDATE SET content=excluded.content,updated=excluded.updated`,[name,content,Date.now()]);},
    async deleteFile(name){return (await query('DELETE FROM letronna.files WHERE name=$1',[name])).rowCount>0;},
    async getFile(name){return (await one('SELECT content FROM letronna.files WHERE name=$1',[name]))?.content;},
    async schedule(kind,goal,notes,due,interval){
      const id=randomUUID();
      await query('INSERT INTO letronna.schedules VALUES($1,$2,$3,$4,$5,$6)',[id,kind,goal,notes,interval,due]);
      return id;
    },
    unschedule(id){return query('DELETE FROM letronna.schedules WHERE id=$1',[id]);},
    enqueueSchedules(now=Date.now()){
      return transaction(async exec=>{
        const {rows}=await exec('SELECT * FROM letronna.schedules WHERE next<=$1 ORDER BY next LIMIT 32 FOR UPDATE SKIP LOCKED',[now]);
        for(const item of rows){
          await queue(item.kind,item.goal,item.notes,item.next,exec);
          const next=item.next+(Math.floor((now-item.next)/item.interval_ms)+1)*item.interval_ms;
          await exec('UPDATE letronna.schedules SET next=$1 WHERE id=$2',[next,item.id]);
        }
      });
    },
    queueEvent(event,goal,notes){
      return transaction(async exec=>{
        await exec('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[event]);
        const {rows:[existing]}=await exec('SELECT run_id FROM letronna.inbox WHERE event_id=$1',[event]);
        if(existing)return existing.run_id;
        const id=await queue('team',goal,notes,Date.now(),exec);
        await exec('INSERT INTO letronna.inbox VALUES($1,$2)',[event,id]);
        return id;
      });
    },
    log(job,stage){return query('INSERT INTO letronna.logs(run_id,stage,logged) SELECT id,$1,$2 FROM letronna.runs WHERE id=$3 AND token=$4',[stage,Date.now(),job.id,job.token]);},
    logs(id){return all('SELECT stage,logged FROM letronna.logs WHERE run_id=$1 ORDER BY id LIMIT 100',[id]);},
    async hasPendingPayment(id){return Boolean(await one(`SELECT 1 FROM letronna.payment_tx p JOIN letronna.runs r ON p.id=r.id
      WHERE r.status IN ('queued','running') AND p.id<>$1 LIMIT 1`,[id]));},
    payment(id){return one('SELECT * FROM letronna.payment_tx WHERE id=$1',[id]);},
    savePayment(job,hash,raw){
      return transaction(async exec=>{
        await exec('SELECT pg_advisory_xact_lock(829101)');
        const {rowCount}=await exec(`INSERT INTO letronna.payment_tx SELECT r.id,$1,$2,$3 FROM letronna.runs r
          WHERE r.id=$4 AND r.token=$5 AND NOT EXISTS (SELECT 1 FROM letronna.payment_tx p JOIN letronna.runs active ON p.id=active.id
            WHERE active.status IN ('queued','running'))
          FOR UPDATE OF r ON CONFLICT DO NOTHING`,[hash,raw,Date.now(),job.id,job.token]);
        return rowCount>0;
      });
    },
    defer(job){return query("UPDATE letronna.runs SET status='queued',due=$1,lease=NULL,token=NULL WHERE id=$2 AND token=$3",[Date.now()+20000,job.id,job.token]);},
    cancel(id){
      return transaction(async exec=>{
        await exec('SELECT pg_advisory_xact_lock(829101)');
        const {rowCount}=await exec(`UPDATE letronna.runs r SET status='cancelled',token=NULL,lease=NULL
          WHERE id=$1 AND status IN ('queued','running') AND NOT EXISTS (SELECT 1 FROM letronna.payment_tx p WHERE p.id=r.id)`,[id]);
        return rowCount>0;
      });
    },
    claim(now=Date.now()){return one(`UPDATE letronna.runs SET status='running',lease=$1,token=$2 WHERE id=(
      SELECT id FROM letronna.runs WHERE (status='queued' AND due<=$3) OR (status='running' AND lease<=$3)
      ORDER BY due,created LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,[now+180000,randomUUID(),now]);},
    finish(job,result,error){return query(`UPDATE letronna.runs SET status=$1,filename=$2,artifact=$3,error=$4,token=NULL,lease=NULL
      WHERE id=$5 AND token=$6`,[error?'failed':'completed',result?.filename??null,result?.content??null,error??null,job.id,job.token]);},
    artifact(id){return one("SELECT filename,artifact FROM letronna.runs WHERE id=$1 AND status='completed'",[id]);},
    close(){return pool.end();}
  };
}
