import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const executable = process.argv[2];
if (!executable) throw new Error('Usage: node tests/chrome.mjs <Chrome for Testing executable> [extension path] [employee]');

const extensionPath = process.argv[3];
const employeeOnly = process.argv[4] === 'employee';
const generic = Boolean(extensionPath && !employeeOnly);
const source = extensionPath ? resolve(extensionPath) : fileURLToPath(new URL('../', import.meta.url));
const edition = generic ? '設定したアドレスから送る' : 'ANGEWORKのアドレスから送る';
const tempRoot = await realpath(tmpdir());
const scratch = await realpath(await mkdtemp(join(tempRoot, 'contact-bridge-test-')));
assert.equal(dirname(scratch), tempRoot);
const extension = join(scratch, 'extension');
await mkdir(extension);
for (const entry of await readdir(source, { withFileTypes: true })) {
  if (entry.isFile() || entry.name === 'icons') {
    await cp(join(source, entry.name), join(extension, entry.name), { recursive: true });
  }
}

const profileDir = join(scratch, 'profile');
const browser = spawn(resolve(executable), [
  '--headless', '--no-first-run', '--disable-background-networking', '--disable-crashpad-for-testing',
  '--proxy-server=http://127.0.0.1:9', '--remote-debugging-port=0',
  '--user-data-dir=' + profileDir, '--load-extension=' + extension, 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
const closed = new Promise(resolveExit => browser.once('close', resolveExit));
let diagnostics = '';
browser.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-2000); });

let messageId = 0;
let socket;
const responses = new Map();
const listeners = new Map();
async function connect() {
  let endpoint;
  for (let tries = 0; tries < 80 && browser.exitCode === null; tries++) {
    const portFile = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8').catch(() => '');
    const [port, path] = portFile.trim().split('\n');
    if (port && path) {
      endpoint = 'ws://127.0.0.1:' + port.trim() + path.trim();
      break;
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  if (!endpoint) throw new Error('Chrome failed to start:\n' + diagnostics);
  socket = new WebSocket(endpoint);
  await new Promise((opened, rejected) => {
    socket.addEventListener('open', opened, { once: true });
    socket.addEventListener('error', rejected, { once: true });
  });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id) responses.get(message.id)?.(message);
    else listeners.get(message.sessionId + ':' + message.method)?.(message.params);
  });
}

function command(method, params = {}, sessionId) {
  const id = ++messageId;
  return new Promise((resolveCommand, reject) => {
    const timeout = setTimeout(() => {
      responses.delete(id);
      reject(new Error('Timed out: ' + method));
    }, 10_000);
    responses.set(id, message => {
      responses.delete(id);
      clearTimeout(timeout);
      if (message.error) reject(new Error(method + ': ' + message.error.message));
      else resolveCommand(message.result);
    });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

async function tab() {
  const { targetId } = await command('Target.createTarget', { url: 'about:blank', background: true });
  const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => command(method, params, sessionId);
  return {
    send,
    async js(expression) {
      const output = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
      if (output.exceptionDetails) throw new Error(output.exceptionDetails.exception?.description || output.exceptionDetails.text);
      return output.result.value;
    },
    on(method, handler) {
      listeners.set(sessionId + ':' + method, handler);
    },
  };
}

async function until(page, expression) {
  for (let tries = 0; tries < 80; tries++) {
    if (await page.js(expression)) return;
    await new Promise(resolveWait => setTimeout(resolveWait, 70));
  }
  throw new Error('Timed out waiting for: ' + expression + ' (' + await page.js('document.body?.innerText') + ')');
}

const fixture = `<!doctype html><meta charset="utf-8">
  <a href="https://accounts.google.com/SignOutOptions" aria-label="Google Account: Test (tester@example.test)">Account</a>
  <div role="dialog">
    <button aria-label="Save &amp; close" onclick="this.parentElement.dataset.closed = 'yes'">Close</button>
    <div class="recipients">
      <div><span data-hovercard-id="ALREADY@example.test"></span><input role="combobox" aria-label="To"></div>
      <button onclick="this.nextElementSibling.hidden = false; this.hidden = true">Cc</button>
      <div hidden><span data-hovercard-id="cc-present@example.test"></span><input id="cc" role="combobox" aria-label="Cc"></div>
    </div>
    <input name="subjectbox" value="Example subject">
    <div><div role="button" aria-label="Send">Send</div><div role="button" aria-label="More send options"></div></div>
  </div>
  <!-- スレッド内の返信欄: 件名欄が無く、右上の「全画面表示」でポップアップ(下の #popped)になる -->
  <div id="inline" hidden>
    <div role="button" aria-label="全画面表示（Shift キーでポップアウト）" onclick="document.querySelector('#popped').hidden = false; document.querySelector('#inline').remove()">↗</div>
    <div role="textbox" contenteditable="true">reply body</div>
    <div><div role="button" aria-label="送信 ‪(Ctrl-Enter)‬">送信</div></div>
  </div>
  <div id="popped" role="dialog" hidden>
    <button aria-label="保存して閉じる" onclick="this.parentElement.dataset.closed = 'yes'">Close</button>
    <div><span data-hovercard-id="customer@example.test"></span><span data-hovercard-id="cc-present@example.test"></span><input role="combobox" aria-label="To"></div>
    <input name="subjectbox" value="Re: Example reply">
    <div><div role="button" aria-label="送信 ‪(Ctrl-Enter)‬">送信</div></div>
  </div>
  <script>
    document.querySelector('#cc').addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (document.body.dataset.rejectCc) return;
      const chip = document.createElement('span');
      chip.setAttribute('data-hovercard-id', event.target.value);
      event.target.before(chip);
      event.target.value = '';
    });
  </script>`;

async function intercept(page, urlPattern, respond) {
  await page.send('Fetch.enable', { patterns: [{ urlPattern }] });
  page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const { body, code, type } = respond(request);
    await page.send('Fetch.fulfillRequest', {
      requestId, responseCode: code,
      responseHeaders: [
        { name: 'Content-Type', value: type },
        { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
        { name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type' },
      ],
      body: Buffer.from(body).toString('base64'),
    });
  });
}

try {
  await connect();
  const manager = await tab();
  await manager.send('Page.navigate', { url: 'chrome://extensions/' });
  await until(manager, 'Boolean(globalThis.chrome?.developerPrivate?.getExtensionsInfo)');
  const extensions = await manager.js('new Promise(resolve => chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true }, resolve))');
  const id = extensions.find(item => item.name === edition)?.id;
  assert.ok(id, 'The unpacked extension loaded');
  const settings = await tab();
  const gmail = await tab();
  const relayRequests = [];
  await intercept(settings, 'https://relay.example.test/*', request => {
    if (request.method === 'OPTIONS') return { code: 200, body: '', type: 'text/plain' };
    const submitted = JSON.parse(request.postData);
    relayRequests.push(submitted);
    const name = submitted.from.split('@')[0];
    const result = name === 'rejected' ? { ok: false } : { ok: true, identityKey: 'test_' + name };
    return { code: 200, body: JSON.stringify(result), type: 'application/json' };
  });
  await intercept(gmail, 'https://mail.google.com/*', () => ({ code: 200, body: fixture, type: 'text/html' }));
  await settings.send('Page.navigate', { url: 'chrome-extension://' + id + '/options.html' });
  await gmail.send('Page.navigate', { url: 'https://mail.google.com/mail/u/0/' });
  await until(settings, 'typeof CB_CONFIG === "object"');
  await until(gmail, '!!document.querySelector("[name=subjectbox]")');
  if (generic) await testGeneric(settings, gmail, relayRequests);
  else await testManaged(settings, gmail);
} finally {
  if (socket?.readyState === WebSocket.OPEN) await command('Browser.close').catch(() => browser.kill());
  else if (browser.exitCode === null) browser.kill();
  socket?.close();
  await closed;
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

async function testGeneric(settings, gmail, relayRequests) {
  assert.equal(await settings.js('CB_CONFIG.accounts'), undefined);
  // The permission prompt is browser chrome. Simulate the user's decision while
  // exercising the extension page, fetch, storage and injected content script.
  await settings.js(`chrome.permissions.request = async details => {
    window.requestedOrigins = details.origins;
    return !window.denyRelay;
  }`);
  async function register(from, cc = '') {
    const values = {
      gmail: 'tester@example.test', from, verifyUrl: 'https://relay.example.test/verify',
      relayToken: 'fake-relay-token', host: 'smtp.example.test', port: '587',
      security: 'starttls', username: from, password: 'fake-smtp-password',
      cc, testTo: 'inbox@example.test',
    };
    await settings.js(`(() => {
      const form = document.getElementById('sender-form');
      for (const [name, value] of Object.entries(${JSON.stringify(values)})) form.elements.namedItem(name).value = value;
      assertFormValid(form);
      form.requestSubmit();
      function assertFormValid(form) {
        if (!form.checkValidity()) throw new Error('Fixture form is invalid');
      }
    })()`);
    await until(settings, 'document.getElementById("status").textContent !== "テスト送信と差出人の登録を確認しています。"');
    return settings.js('document.getElementById("status").textContent');
  }

  await settings.js('window.denyRelay = true');
  assert.match(await register('first@example.test'), /アクセスが許可されませんでした/);
  assert.equal(relayRequests.length, 0);
  await settings.js('window.denyRelay = false');
  assert.match(await register('rejected@example.test'), /確認できませんでした/);
  assert.equal(await settings.js('document.querySelectorAll("#senders li").length'), 0);
  assert.equal(await gmail.js('document.querySelectorAll(".cb-send-btn").length'), 0);
  assert.match(await register('first@example.test', 'already@example.test, cc-present@example.test\nteam@example.test, TEAM@example.test'), /登録しました/);
  assert.match(await register('second@example.test'), /登録しました/);
  assert.deepEqual(await settings.js('window.requestedOrigins'), ['https://relay.example.test/*']);
  assert.equal(relayRequests[1].smtp.host, 'smtp.example.test');
  assert.equal(relayRequests[1].smtp.password, 'fake-smtp-password');
  assert.equal(relayRequests[1].testTo, 'inbox@example.test');
  assert.doesNotMatch(JSON.stringify(await settings.js('chrome.storage.local.get(null)')), /fake-(relay-token|smtp-password)/);
  await until(gmail, 'document.querySelectorAll(".cb-send-btn").length === 2');

  await gmail.js(`document.querySelector('a').setAttribute('aria-label', 'Google Account: Other (other@example.test)')`);
  await until(gmail, 'document.querySelectorAll(".cb-send-btn").length === 0');
  await gmail.js(`document.querySelector('a').setAttribute('aria-label', 'Google Account: Test (tester@example.test)')`);
  await until(gmail, 'document.querySelectorAll(".cb-send-btn").length === 2');

  const press = `[...document.querySelectorAll('.cb-send-btn')].find(button => button.textContent.startsWith('first@')).click()`;
  await gmail.js(press);
  await until(gmail, 'document.querySelector("dialog[open]")');
  await gmail.js(`document.querySelector('dialog button[value="cancel"]').click()`);
  await until(gmail, '!document.querySelector("dialog")');
  assert.equal(await gmail.js('document.querySelector("[name=subjectbox]").value'), 'Example subject');

  await gmail.js(`document.body.dataset.rejectCc = 'true'; ${press}`);
  await until(gmail, 'document.querySelector("dialog[open]")');
  assert.deepEqual(await gmail.js('[...document.querySelectorAll("dialog li")].map(item => item.textContent)'), [
    'already@example.test（入力済み。そのまま使います）', 'cc-present@example.test（入力済み。そのまま使います）', 'team@example.test（自動で追加）',
  ]);
  await gmail.js(`document.querySelector('dialog button[value="send"]').click()`);
  await until(gmail, 'document.querySelector(".cb-toast")?.textContent.includes("Ccを追加できませんでした")');
  assert.equal(await gmail.js('document.querySelector("[name=subjectbox]").value'), 'Example subject');
  await gmail.js(`delete document.body.dataset.rejectCc; document.querySelector('#cc').value = ''; ${press}`);
  await gmail.js(`document.querySelector('dialog button[value="send"]').click()`);
  await until(gmail, 'document.querySelector("[role=dialog]").dataset.closed === "yes"');
  assert.equal(await gmail.js('document.querySelector("[name=subjectbox]").value'), 'Example subject #send:test_first');
  assert.deepEqual(await gmail.js('[...document.querySelector("#cc").parentElement.querySelectorAll("span")].map(chip => chip.dataset.hovercardId)'), ['cc-present@example.test', 'team@example.test']);

  await settings.js(`document.querySelector('#senders li button:last-child').click()`);
  await until(gmail, 'document.querySelectorAll(".cb-send-btn").length === 1');
  console.log('PASS: ' + edition + ', relay failure/success, private credentials, multiple senders, account binding, Cc cancel/dedup/failure, draft marker and removal');
}

async function testManaged(settings, gmail) {
  await until(settings, 'document.getElementById("sender-form").hidden');
  const selectors = '.cb-send-btn';
  const currentButtons = '[...document.querySelectorAll(' + JSON.stringify(selectors) + ')].map(button => button.textContent)';
  // 会社の値は config.js から読む(会社専用版でも社員配布版でも、見本の設定でも同じテストが通る)
  const config = await settings.js('CB_CONFIG');
  const accounts = Object.entries(config.accounts);
  assert.ok(accounts.length >= 1 && config.cc.length >= 1, 'config.js has accounts and an automatic Cc');
  if (employeeOnly) assert.equal(accounts.length, 1, 'The employee build names a single Gmail account');
  const unassigned = 'other@example.test';
  assert.ok(!config.accounts[unassigned]);
  const expectedCc = config.cc[0] + '（自動で追加）';
  for (const [account, keys] of accounts) {
    const sender = keys[keys.length - 1];
    await gmail.send('Page.navigate', { url: 'https://mail.google.com/mail/u/0/' });
    await until(gmail, '!!document.querySelector("[name=subjectbox]")');
    await gmail.js(`document.querySelector('a').setAttribute('aria-label', 'Google Account: Test (${account})')`);
    await until(gmail, currentButtons + '.length === ' + keys.length);
    assert.deepEqual(await gmail.js(currentButtons), keys.map(key => key + '@' + config.domain + ' から送る'));
    await gmail.js(`document.querySelectorAll(".cb-send-btn")[${keys.length - 1}].click()`);
    await until(gmail, 'document.querySelector("dialog li")?.textContent === ' + JSON.stringify(expectedCc));
    await gmail.js('document.querySelector("dialog button[value=send]").click()');
    await until(gmail, 'document.querySelector("[role=dialog]").dataset.closed === "yes"');
    assert.equal(await gmail.js('document.querySelector("[name=subjectbox]").value'), 'Example subject #send:' + sender);
    await gmail.js(`document.querySelector('a').setAttribute('aria-label', 'Google Account: Unassigned (${unassigned})')`);
    await until(gmail, currentButtons + '.length === 0');
  }

  // スレッド内の返信欄: 件名欄が無いので、Gmail の「全画面表示」を押してポップアップにしてから送る
  const [account, keys] = accounts[0];
  const sender = keys[keys.length - 1];
  await gmail.send('Page.navigate', { url: 'https://mail.google.com/mail/u/0/' });
  await until(gmail, '!!document.querySelector("[name=subjectbox]")');
  await gmail.js(`document.querySelector('a').setAttribute('aria-label', 'Google Account: Test (${account})'); document.querySelector('#inline').hidden = false`);
  await until(gmail, 'document.querySelectorAll("#inline .cb-send-btn").length === ' + keys.length);
  await gmail.js(`document.querySelectorAll("#inline .cb-send-btn")[${keys.length - 1}].click()`);
  await until(gmail, 'document.querySelector("dialog[open]") && !document.querySelector("#inline")');
  assert.equal(await gmail.js('document.querySelector("dialog li")?.textContent'), expectedCc);
  await gmail.js('document.querySelector("dialog button[value=send]").click()');
  await until(gmail, 'document.querySelector("#popped").dataset.closed === "yes"');
  assert.equal(await gmail.js('document.querySelector("#popped [name=subjectbox]").value'), 'Re: Example reply #send:' + sender);
  assert.equal(await gmail.js('document.querySelector("[role=dialog] [name=subjectbox]").value'), 'Example subject', 'The other compose window is untouched');
  console.log('PASS: ' + edition + ', per-account permissions, unassigned Gmail, From marker, required Cc preview, inline reply pop-out');
}
