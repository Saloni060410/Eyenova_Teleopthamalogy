/* Entry point of the backend on Vercel. */
import { handle } from '../server/app.js';

export default { fetch: handle };
