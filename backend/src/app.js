import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import routes from './routes/index.js';
import { uploadsRouter } from './media/uploads.js';
import { payments } from './payments/payments.routes.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';

const app = express();

app.disable('x-powered-by');
if (env.trustProxy) app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: env.corsOrigin, credentials: true }));
// Razorpay webhook: needs the raw body, so it must stay above express.json(). 503 while payments are off.
app.post('/api/payments/webhook', ...payments().webhook);
app.use(express.json({ limit: '10kb' }));

app.use('/api', routes);

// /uploads: read-only, only when UPLOADS_DIR is an existing folder. Never written by this app.
if (env.uploadsDir) {
  let isDir = false;
  try { isDir = existsSync(env.uploadsDir) && statSync(env.uploadsDir).isDirectory(); } catch { isDir = false; }
  if (isDir) app.use('/uploads', uploadsRouter(env.uploadsDir));
  else console.warn('[uploads] UPLOADS_DIR is set but is not a folder this process can read; /uploads stays off.');
}
// Files uploaded through the admin panel: their own folder (ADMIN_UPLOADS_DIR, admin/admin.upload.js), served at the same
// /uploads/<name> with the same read-only rules. Names are random UUIDs, so they never clash with the files above.
{
  const own = (process.env.ADMIN_UPLOADS_DIR ?? '').trim();
  let isDir = false;
  try { isDir = Boolean(own) && existsSync(own) && statSync(own).isDirectory(); } catch { isDir = false; }
  if (isDir && path.resolve(own) !== path.resolve(env.uploadsDir || '.')) app.use('/uploads', uploadsRouter(own));
}

app.use(notFound);
app.use(errorHandler);

export default app;
