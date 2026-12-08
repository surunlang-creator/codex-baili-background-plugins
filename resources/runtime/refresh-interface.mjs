import {randomBytes} from 'node:crypto';
import {connectMediaRelay} from './media-relay.mjs';
import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildPayload} from './integration.mjs';
import {mainTarget,socketUrl,attach} from './cdp.mjs';
import {listener} from './platform-darwin.mjs';
let client;
try {
  const root=dirname(fileURLToPath(import.meta.url));
  const session=JSON.parse(await readFile(join(homedir(),'Library/Application Support/Codex-Background/session.json'),'utf8'));
  if(!Number.isInteger(session.port)||session.port<1024||session.port>65535)throw Error('Invalid local port');
  if(!(await listener(session.port,session.exe)).verified)throw Error('Unverified local listener');
  const targets=await(await fetch(`http://127.0.0.1:${session.port}/json/list`,{redirect:'error',signal:AbortSignal.timeout(5000)})).json();
  const target=targets.find(mainTarget);if(!target)throw Error('Main window unavailable');
  const nonce=randomBytes(16).toString('hex');
  const bridge={binding:'__codexMedia_'+nonce,callback:'__codexMediaReply_'+nonce,token:randomBytes(24).toString('hex')};
  const payload=await buildPayload(root,bridge);
  client=await attach(socketUrl(target.webSocketDebuggerUrl,session.port));
  await connectMediaRelay(client,bridge,Number(process.env.BAILI_UI_PORT),process.env.BAILI_UI_KEY);
  const result=await client.call('Runtime.evaluate',{expression:`(()=>{window.__bailiCodexSkin?.dispose();return ${payload};})()`,returnByValue:true},30000);
  if(result.exceptionDetails||!result.result?.value?.installed)throw Error('Refresh failed');
  console.log('Baili media interface refreshed.');
  await client.closed;
} catch(error){console.error(error.message);process.exitCode=1;}finally{client?.close();}
