import { query } from '../config/db.js';

/**
 * Which files under /uploads are sale notices. A notice can be a picture, and its name looks like any photo's, so the
 * database decides: a file linked as a notice anywhere is a notice (also when an auction uses it as a photo); a picture
 * linked as an auction or blog image is a photo; a picture nothing links to is unknown, and is not served.
 * Names are compared without regard to case, so another spelling can't get around the check.
 */
const TTL_MS = 60_000;
/** An unknown name reloads the index (a photo may have just been added), at most this often. */
const RETRY_MS = 5_000;

/** '/uploads/A%20b.JPG' or 'https://host/uploads/a.jpg?x' → 'a.jpg'. Not an /uploads link → null. */
export function uploadName(link) {
  const m = /(?:^|\/)uploads\/([^/?#]+)(?:[?#].*)?$/i.exec(String(link ?? '').trim());
  if (!m) return null;
  try { return decodeURIComponent(m[1]).toLowerCase(); } catch { return m[1].toLowerCase(); }
}

const SQL = `SELECT notice_url AS u, 1 AS notice FROM auctions WHERE notice_url LIKE '%uploads/%'
  UNION SELECT notice_url, 1 FROM auction_notices WHERE notice_url LIKE '%uploads/%'
  UNION SELECT image_url, 0 FROM auctions WHERE image_url LIKE '%uploads/%'
  UNION SELECT image_url, 0 FROM auction_images WHERE image_url LIKE '%uploads/%'`;
const BLOG_SQL = "SELECT image_url AS u, 0 AS notice FROM blogs WHERE image_url LIKE '%uploads/%'";

export function createNoticeIndex({ run = query, now = Date.now } = {}) {
  let index = null; let loadedAt = 0; let loading = null;
  const load = () => (loading ??= (async () => {
    try {
      const next = { notices: new Set(), photos: new Set() };
      // Without the blog list only blog pictures are missing (unknown, so not served); nothing extra is opened.
      const [rows, blogs] = await Promise.all([run(SQL), run(BLOG_SQL).catch(() => [])]);
      for (const r of [...rows, ...blogs]) {
        const name = uploadName(r.u);
        if (name) (Number(r.notice) ? next.notices : next.photos).add(name);
      }
      index = next; loadedAt = now();
    } finally { loading = null; }
  })());
  async function current(maxAge = TTL_MS) {
    // With no index yet a database error is passed on (nothing is served); later the last good one is kept.
    if (!index || now() - loadedAt >= maxAge) await load().catch((e) => { if (!index) throw e; });
    return index;
  }
  return {
    /** → 'notice' | 'photo' | 'unknown' for a file name */
    async classify(name) {
      const n = String(name).toLowerCase();
      const of = (i) => (i.notices.has(n) ? 'notice' : i.photos.has(n) ? 'photo' : 'unknown');
      const first = of(await current());
      return first === 'unknown' ? of(await current(RETRY_MS)) : first;
    },
    /** → (link) => boolean, for the mappers: a notice is never shown as a listing photo */
    async noticeTest() {
      const { notices } = await current();
      return (link) => notices.has(uploadName(link));
    },
    /** After an admin save. */
    invalidate() { loadedAt = 0; },
  };
}

export const noticeIndex = createNoticeIndex();
