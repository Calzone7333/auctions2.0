import { pingDb } from '../config/db.js';
import { ok } from '../utils/response.js';
import { env } from '../config/env.js';

export async function health(_req, res) {
  let database;
  try {
    const r = await pingDb();
    database = r.blocked ? 'blocked: account too privileged' : 'up';
    res.locals.dbDetails = { readOnly: r.readOnly, accountWarnings: r.privilegeProblems.length };
  } catch (e) {
    database = `down: ${e.code ?? e.message}`;
  }
  ok(res, { status: 'ok', database, ...(res.locals.dbDetails ?? {}), media: env.mediaBaseUrl ? 'configured' : 'not configured', time: new Date().toISOString() });
}
