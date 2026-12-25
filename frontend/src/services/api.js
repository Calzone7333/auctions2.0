import axios from 'axios';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  timeout: 15000,
  withCredentials: true,
});

/**
 * Errors are normalised to an Error with:
 *  - status:  HTTP status (undefined when the server could not be reached)
 *  - code:    machine-readable code from the API envelope, e.g. VALIDATION_ERROR
 *  - details: [{ field, issue }] for field-level validation errors
 *  - network: true when no response arrived (server down, offline, timeout)
 */
api.interceptors.response.use(
  (res) => res.data,
  (err) => {
    const body = err.response?.data;
    const message = (body && typeof body === 'object' && body.message) || err.message || 'Something went wrong';
    return Promise.reject(Object.assign(new Error(message), {
      status: err.response?.status,
      code: body?.code,
      details: Array.isArray(body?.details) ? body.details : undefined,
      network: !err.response,
    }));
  },
);
