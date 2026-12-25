// Helpers for the normalised errors thrown by services/api.js ({ status, code, details, network, message }).

/** Field-level messages from a 400 response, limited to the form's own fields (first message per field). */
export function fieldErrorsFrom(err, fields) {
  const out = {};
  for (const d of err?.details ?? []) {
    if (fields.includes(d.field) && !out[d.field]) out[d.field] = d.issue;
  }
  return out;
}

/** The "waiting for" list a 503 *_UNAVAILABLE response carries in details[] (field "prerequisite"). */
export const prerequisitesFrom = (err) =>
  (err?.details ?? []).filter((d) => d.field === 'prerequisite').map((d) => d.issue);
