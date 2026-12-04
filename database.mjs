export async function openDatabase() {
  if(process.env.DATABASE_URL) {
    const {openPostgres}=await import('./postgres.mjs');
    return openPostgres(process.env.DATABASE_URL);
  }
  const {openStore}=await import('./store.mjs');
  return openStore();
}
