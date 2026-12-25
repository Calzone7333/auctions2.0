/** Responses that must never be stored by a browser or proxy (auth, account, form endpoints). */
export const noStore = (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };

/** Per-user responses (e.g. full auction details): never stored, and varied on the token. */
export const privateNoStore = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.vary('Authorization');
  next();
};
