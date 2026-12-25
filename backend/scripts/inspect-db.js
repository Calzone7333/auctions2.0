/**
 * READ-ONLY schema inspection for the existing database.
 *
 * Safety:
 *  - Runs inside `START TRANSACTION READ ONLY`, so MySQL itself rejects any write.
 *  - Reads only information_schema and SHOW CREATE TABLE output: structure, not data rows.
 *  - Ends with ROLLBACK. Creates nothing and changes nothing in the database.
 *  - Never prints the password.
 *
 * Output: backend/db-schema-report.md (git-ignored).
 */
import { writeFile } from 'node:fs/promises';
import { getPool, closeDb } from '../src/config/db.js';
import { env, describeDbTarget } from '../src/config/env.js';

let conn;
try {
  const pool = getPool(); // validates env vars first
  console.log(`Connecting to ${describeDbTarget()} (read-only)…`);
  conn = await pool.getConnection();
  await conn.query('START TRANSACTION READ ONLY');

  const db = env.db.database;
  const q = async (sql, params) => (await conn.execute(sql, params))[0];

  const [{ version }] = await q('SELECT VERSION() AS version');

  const tables = await q(
    `SELECT TABLE_NAME AS name, TABLE_ROWS AS approxRows, ENGINE AS engine, TABLE_COLLATION AS collation
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = :db AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_NAME`,
    { db },
  );

  const views = await q(
    `SELECT TABLE_NAME AS name FROM information_schema.VIEWS WHERE TABLE_SCHEMA = :db ORDER BY TABLE_NAME`,
    { db },
  );

  const fks = await q(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc
       FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = :db AND REFERENCED_TABLE_NAME IS NOT NULL
      ORDER BY TABLE_NAME, COLUMN_NAME`,
    { db },
  );

  let out = `# Schema report: ${db}\n\nGenerated ${new Date().toISOString()} · MySQL ${version}\n\n`;
  out += `Row counts are InnoDB estimates from information_schema, not exact counts.\n\n`;
  out += `| Table | ~Rows | Engine | Collation |\n|---|---:|---|---|\n`;
  for (const t of tables) out += `| ${t.name} | ${t.approxRows ?? ''} | ${t.engine} | ${t.collation} |\n`;
  if (views.length) out += `\nViews: ${views.map((v) => v.name).join(', ')}\n`;

  out += `\n## Foreign keys\n\n`;
  out += fks.length ? fks.map((f) => `- ${f.t}.${f.c} → ${f.rt}.${f.rc}`).join('\n') : '_None declared._';
  out += '\n';

  for (const t of tables) {
    const safeName = t.name.replace(/`/g, '');
    const [rows] = await conn.query(`SHOW CREATE TABLE \`${safeName}\``);
    out += `\n## ${t.name}\n\n\`\`\`sql\n${rows[0]['Create Table']}\n\`\`\`\n`;
  }

  await conn.query('ROLLBACK');
  await writeFile(new URL('../db-schema-report.md', import.meta.url), out);
  console.log(`Done. Wrote backend/db-schema-report.md (${tables.length} tables, ${views.length} views).`);
} catch (err) {
  // mysql2 error messages do not contain the password; print code + message only.
  console.error(`Inspection failed: ${err.code ? `${err.code}: ` : ''}${err.message}`);
  process.exitCode = 1;
} finally {
  conn?.release();
  await closeDb();
}
