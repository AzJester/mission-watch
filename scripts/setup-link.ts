// Prints a setup link for the built-in administrator.
//
// Run it with the same SESSION_KEY and ADMIN_PASSWORD the site runs with:
//   SITE_URL=https://example.test npm run setup-link
//
// The link is good for 72 hours and still asks for the administrator password,
// so on its own it does not let anyone in.
import { AuthService } from '../server/auth/service';
import { AccountStore } from '../server/auth/store';
import { loadConfig } from '../server/config';

const config = loadConfig({ ...process.env, NODE_ENV: 'production' });
const token = new AuthService(config, new AccountStore(null)).adminSetupToken();
if (!token) {
  console.error('ADMIN_PASSWORD is not set, so there is no built-in administrator to set up.');
  process.exit(1);
}
const site = (process.env.SITE_URL ?? `http://localhost:${config.port}`).replace(/\/+$/, '');
console.log(`${site}/setup#t=${token}`);
