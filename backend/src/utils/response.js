/** The success envelope used by every endpoint: { success: true, data, meta? }. */
export const ok = (res, data, meta) => res.json({ success: true, data, ...(meta ? { meta } : {}) });

/** 201 with the same envelope. */
export const created = (res, data) => res.status(201).json({ success: true, data });

/** 204, no body. */
export const noContent = (res) => res.status(204).end();
