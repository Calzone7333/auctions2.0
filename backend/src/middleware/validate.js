import { ApiError } from '../utils/ApiError.js';

/** Validates req[source] with a zod schema; parsed values go to req.valid[source]. */
export const validate = (schema, source = 'query') => (req, _res, next) => {
  const result = schema.safeParse(req[source] ?? {});
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ field: i.path.join('.') || '(request)', issue: i.message }));
    return next(ApiError.badRequest('Invalid request parameters', details));
  }
  req.valid = { ...(req.valid ?? {}), [source]: result.data };
  next();
};
