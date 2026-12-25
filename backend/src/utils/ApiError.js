/** An error that is safe to send to the client: status, message, optional machine code and field details. */
export class ApiError extends Error {
  constructor(status, message, details, code) {
    super(message);
    this.status = status;
    this.details = details;
    this.code = code;
  }

  static badRequest(msg = 'Bad request', details) { return new ApiError(400, msg, details, 'VALIDATION_ERROR'); }
  static unauthorized(msg = 'Please sign in to continue.', code = 'UNAUTHORIZED') { return new ApiError(401, msg, undefined, code); }
  static forbidden(msg = "You don't have permission to do that.", code = 'FORBIDDEN') { return new ApiError(403, msg, undefined, code); }
  static notFound(msg = 'Not found', code = 'NOT_FOUND') { return new ApiError(404, msg, undefined, code); }
  static conflict(msg, code = 'CONFLICT') { return new ApiError(409, msg, undefined, code); }
  static tooMany(msg = 'Too many requests. Please try again later.', code = 'RATE_LIMITED') { return new ApiError(429, msg, undefined, code); }
  static unavailable(msg, code = 'SERVICE_UNAVAILABLE', details) { return new ApiError(503, msg, details, code); }
}
