// Phone test: share while logged out → /login?next=/share... → login → item saved.
// Requires: adb reverse tcp:3000, adb forward tcp:9222 localabstract:chrome_devtools_remote, installed WebAPK.
// Usage: node scripts/android/logged-out-share.mjs <webapk-package> <email> <password>
import { execFileSync } from 'node:child_process';
import { connect, listPages } from './cdp.mjs';

const [pkg, email, password] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shareUrl = 'https://example.com/?from=phone-logged-out';

let tab = await connect();
console.log('logout:', await tab.evaluate("fetch('/api/auth/logout',{method:'POST'}).then(r=>r.status)"));
tab.close();

const act = `${pkg}/org.chromium.webapk.shell_apk.ShareActivity.${pkg}`;
execFileSync('adb', ['shell', `am start -n ${act} -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${shareUrl}'`]);
await sleep(4000);

const pages = await listPages();
const loginPage = pages.find((p) => p.url.includes('localhost:3000/login'));
console.log('redirected to:', loginPage?.url ?? pages.map((p) => p.url).join(' | '));
if (!loginPage) process.exit(1);

tab = await connect('localhost:3000/login');
const next = await tab.evaluate("new URLSearchParams(location.search).get('next')");
console.log('next param:', next);
// Same request and redirect AuthForm performs after a successful login.
const status = await tab.evaluate(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify(${JSON.stringify({ email, password })})}).then(r=>r.status)`);
console.log('login:', status);
await tab.navigate(`http://localhost:3000${next}`);
await sleep(500);
console.log('share page says:', await tab.evaluate("document.querySelector('[role=status] strong')?.textContent"));
tab.close();
