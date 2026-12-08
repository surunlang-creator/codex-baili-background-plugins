const commands = new Set([
  'listIntros', 'selectIntro', 'importIntros', 'trashIntro',
  'beginIntroUpload', 'finishIntroUpload', 'cancelIntroUpload',
]);

// The renderer uses its existing, consented DevTools session. Only the local
// helper opens the loopback media socket. No page security settings are changed.
export async function connectMediaRelay(client, bridge, port, key) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !key) {
    throw new Error('Invalid local media configuration');
  }
  let contextId, active, stopped = false;
  let deliveries = Promise.resolve();
  function deliver(link, type, data) {
    deliveries = deliveries.then(async () => {
      if (stopped || !contextId || (link !== active && type !== 'close')) return;
      const args = JSON.stringify([link.id, type, data]);
      const expression = 'globalThis[' + JSON.stringify(bridge.callback) + ']?.(...' + args + ')';
      const result = await client.call('Runtime.evaluate', {expression, contextId, returnByValue:true});
      if (result.exceptionDetails && link === active) link.socket.close();
    }).catch(() => { if (link === active) link.socket.close(); });
  }

  function open(id) {
    active?.socket.close();
    const socket = new WebSocket('ws://127.0.0.1:' + port + '/');
    const link = {id, socket};
    active = link;
    socket.addEventListener('open', () => {
      if (link !== active) return;
      socket.send(key);
      deliver(link, 'open');
    });
    socket.addEventListener('message', event => {
      if (link === active && typeof event.data === 'string') deliver(link, 'message', event.data);
    });
    socket.addEventListener('close', () => {
      if (link === active) { active = undefined; deliver(link, 'close'); }
    });
  }

  const unsubscribe = client.on('Runtime.bindingCalled', event => {
    if (stopped || event.name !== bridge.binding || event.payload.length > 83_000 ||
        (contextId && contextId !== event.executionContextId)) return;
    let message;
    try { message = JSON.parse(event.payload); } catch { return; }
    if (!message || message.token !== bridge.token || !/^[a-f0-9]{24}$/.test(message.id)) return;
    if (message.kind === 'open') {
      contextId = event.executionContextId;
      open(message.id);
      return;
    }
    const link = active;
    if (!link || link.id !== message.id) return;
    if (message.kind === 'close') { client.close(); return; }
    if (link.socket.readyState !== WebSocket.OPEN || typeof message.body !== 'string') return;
    try {
      if (message.kind === 'text' && Buffer.byteLength(message.body) <= 2048) {
        if (!commands.has(JSON.parse(message.body)?.action)) return;
        link.socket.send(message.body);
      } else if (message.kind === 'bytes' && /^[A-Za-z0-9+/]+={0,2}$/.test(message.body)) {
        const bytes = Buffer.from(message.body, 'base64');
        if (!bytes.length || bytes.length > 60 * 1024) return;
        link.socket.send(bytes);
      } else return;
      deliver(link, 'ack', message.body.length);
    } catch { link.socket.close(); }
  });

  function stop() {
    if (stopped) return;
    stopped = true;
    unsubscribe();
    active?.socket.close();
    active = undefined;
  }
  try {
    await client.call('Runtime.enable');
    await client.call('Runtime.addBinding', {name:bridge.binding});
  }
  catch(error) { stop(); throw error; }
  client.closed.then(stop);
  return stop;
}
