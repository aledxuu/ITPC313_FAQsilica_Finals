// ETL: SORS export (inconsistent codes, statuses, amounts) -> FBS fund table.
// Run inside the fbs container:
//   docker compose exec fbs node src/etl/reconcile-orgs.js src/etl/sors_export_messy.csv
// Add --dry-run to print the result without writing.
const fs = require('fs');
const { Pool } = require('pg');
const { parseCsv, reconcile } = require('./normalize');

(async () => {
  const file = process.argv[2];
  const dryRun = process.argv.includes('--dry-run');
  if (!file) { console.error('usage: node src/etl/reconcile-orgs.js <export.csv> [--dry-run]'); process.exit(2); }
  const { accepted, rejected } = reconcile(parseCsv(fs.readFileSync(file, 'utf8')));
  console.table(accepted);
  if (rejected.length) { console.log('Rejected rows:'); console.table(rejected); }
  if (dryRun) return;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  for (const r of accepted) {
    await pool.query(
      `INSERT INTO fund (org_ref, balance) VALUES ($1, $2)
       ON CONFLICT (org_ref) DO UPDATE SET balance = EXCLUDED.balance, updated_at = now()`,
      [r.orgId, r.balance]
    );
  }
  console.log(`Loaded ${accepted.length} fund rows into FBS; rejected ${rejected.length}.`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
