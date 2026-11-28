// Minimal page-level CDP client for Chrome on Android (via adb forward tcp:9222 localabstract:chrome_devtools_remote).
export async function listPages() {
  const r = await fetch('http://localhost:9222/json/list');
  return (await r.json()).filter((t) => t.type === 'page');
}

export async function connect(match = 'localhost:3000') {
  const page = (await listPages()).find((p) => p.url.includes(match));
  if (!page) throw new Error(`No tab matching ${match}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval error');
    return r.result.value;
  };
  const navigate = async (url) => {
    await send('Page.navigate', { url });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        if ((await evaluate('document.readyState')) === 'complete') return;
      } catch {
        /* navigating */
      }
    }
  };
  return { send, evaluate, navigate, close: () => ws.close(), url: page.url };
}
