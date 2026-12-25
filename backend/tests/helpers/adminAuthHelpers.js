// Small shared pieces for tests/adminAuth.test.js.
import cookieParser from 'cookie-parser';
export { errorHandler } from '../../src/middleware/errorHandler.js';
export const cookieParserForTests = () => cookieParser();
