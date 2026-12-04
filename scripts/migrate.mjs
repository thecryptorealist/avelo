import pg from 'pg';
import {readFile} from 'node:fs/promises';

if(!process.env.DATABASE_URL)throw new Error('Set DATABASE_URL before running migrations.');
const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:8000});
try {
  await client.connect();
  await client.query(await readFile(new URL('../supabase/migrations/20261202000100_workspace.sql',import.meta.url),'utf8'));
  console.log('Letronna PostgreSQL schema is ready.');
} catch {
  console.error('Database migration failed. Check the connection and schema privileges.');
  process.exitCode=1;
} finally {await client.end();}
