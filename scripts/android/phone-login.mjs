// Logs in (or signs up) inside the phone's Chrome tab and reports PWA installability.
// Usage: node scripts/android/phone-login.mjs <email> <password>
import { connect } from './cdp.mjs';

const [email, password] = process.argv.slice(2);
if (!email || !password) throw new Error('usage: phone-login.mjs <email> <password>');

const tab = await connect();
const auth = async (path) =>
  tab.evaluate(`fetch('/api/auth/${path}', {method:'POST', headers:{'content-type':'application/json'},
    body: JSON.stringify(${JSON.stringify({ email, password })})}).then(r => r.status)`);

let status = await auth('login');
if (status === 401) status = await auth('signup');
console.log('auth status:', status);

await tab.navigate('http://localhost:3000/inbox');
console.log('page:', await tab.evaluate('location.href'), '|', await tab.evaluate('document.querySelector("h2")?.textContent'));

const inst = await tab.send('Page.getInstallabilityErrors');
console.log('installability errors:', JSON.stringify(inst.installabilityErrors));
const m = await tab.send('Page.getAppManifest');
console.log('manifest url:', m.url, 'errors:', JSON.stringify(m.errors));
console.log('service workers:', await tab.evaluate('navigator.serviceWorker.getRegistrations().then(r => r.length)'));
tab.close();
