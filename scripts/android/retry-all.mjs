// Re-runs metadata extraction for every item of the user logged in on the phone.
// Usage: node scripts/android/retry-all.mjs
import { connect } from './cdp.mjs';

const tab = await connect();
const result = await tab.evaluate(`(async () => {
  const { items } = await (await fetch('/api/items?limit=100&archived=all')).json();
  for (const i of items) await fetch('/api/items/' + i.id + '/retry', { method: 'POST' });
  return items.length;
})()`);
console.log('retried items:', result);
tab.close();
