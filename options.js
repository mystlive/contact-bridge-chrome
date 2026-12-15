(() => {
  'use strict';

  const { storageKey, identityKey, emailKey, readCc } = CB_PROFILES;
  const form = document.getElementById('sender-form');
  const fields = form.elements;
  const list = document.getElementById('senders');
  const status = document.getElementById('status');
  const cancel = document.getElementById('cancel');
  if (CB_CONFIG.accounts) {
    form.hidden = true;
    list.closest('section').hidden = true;
    status.textContent = '利用権限のある差出人はGmailの作成画面に表示されます。送信元の設定はANGEWORK管理者が行います。';
    return;
  }
  let editing = null;
  let pending = false;

  async function readProfiles() {
    return (await chrome.storage.local.get(storageKey))[storageKey];
  }

  async function updateProfiles(update) {
    return navigator.locks.request(storageKey, async () => {
      const current = (await readProfiles()) || [];
      await chrome.storage.local.set({ [storageKey]: update(current) });
    });
  }

  function edit(profile = null) {
    editing = profile;
    form.reset();
    document.getElementById('form-title').textContent = profile ? '差出人を編集' : '差出人を追加';
    cancel.hidden = !profile;
    if (!profile) return;
    for (const name of ['gmail', 'from', 'verifyUrl', 'host', 'port', 'security', 'username', 'testTo']) {
      fields.namedItem(name).value = profile[name];
    }
    fields.cc.value = profile.cc.join('\n');
    fields.from.focus();
  }

  function action(label, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', handler);
    return button;
  }

  async function render() {
    const profiles = (await readProfiles()) || [];
    const empty = document.getElementById('empty');
    empty.hidden = profiles.length > 0;
    list.replaceChildren(...profiles.map(profile => {
      const row = document.createElement('li');
      row.className = 'sender';
      const info = document.createElement('div');
      info.className = 'sender-info';
      const name = document.createElement('strong');
      name.textContent = profile.from;
      const gmail = document.createElement('small');
      gmail.textContent = profile.gmail;
      info.append(name, gmail);
      row.append(info, action('編集', () => { if (!pending) edit(profile); }), action('表示から削除', async () => {
        if (pending) return;
        try {
          await updateProfiles(current => current.filter(item => item.id !== profile.id));
          if (editing?.id === profile.id) edit();
          status.textContent = profile.from + ' を送信ボタンの一覧から削除しました。';
        } catch {
          status.textContent = '一覧から削除できませんでした。';
        }
      }));
      return row;
    }));
  }

  async function verify(profile, url, token, password) {
    // 登録 API は SMTP のテスト送信と、同じ Gmail の Apps Script への差出人登録が
    // 成功した場合に、その差出人に固有の { ok: true, identityKey } を返す。
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          gmail: profile.gmail,
          from: profile.from,
          testTo: profile.testTo,
          smtp: { host: profile.host, port: profile.port, security: profile.security, username: profile.username, password },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Error('中継サービスに接続できませんでした。登録URLを確認してください。');
    }
    if (!response.ok) throw new Error('中継サービスで登録を確認できませんでした（HTTP ' + response.status + '）。');
    const result = await response.json().catch(() => null);
    if (result?.ok !== true || typeof result.identityKey !== 'string' || !identityKey.test(result.identityKey)) {
      throw new Error('テスト送信とApps Scriptの差出人登録が確認できませんでした。');
    }
    return result.identityKey;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(form);
    const value = name => String(data.get(name)).trim();
    const previous = editing;
    let locked = [];
    try {
      const url = new URL(value('verifyUrl'));
      if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
        throw new Error('中継サービスの登録URLには、HTTPSのURLを入力してください。');
      }
      const profile = {
        id: previous?.id || crypto.randomUUID(),
        revision: crypto.randomUUID(),
        gmail: emailKey(value('gmail')),
        from: value('from'),
        verifyUrl: url.href,
        host: value('host'),
        port: Number(value('port')),
        security: value('security'),
        username: value('username'),
        cc: readCc(value('cc')),
        testTo: value('testTo'),
      };
      if (!/^[A-Za-z0-9.-]+$/.test(profile.host) || !profile.username) {
        throw new Error('SMTPのホスト名とユーザー名を確認してください。');
      }
      const token = value('relayToken');
      const password = String(data.get('password'));
      if (!/^[\x21-\x7e]+$/.test(token)) throw new Error('中継サービスの登録トークンを確認してください。');
      pending = true;
      locked = Array.from(fields).filter(field => !field.disabled);
      locked.forEach(field => { field.disabled = true; });
      status.textContent = 'テスト送信と差出人の登録を確認しています。';
      const granted = await chrome.permissions.request({ origins: [url.origin + '/*'] });
      if (!granted) throw new Error('中継サービスへのアクセスが許可されませんでした。');
      await navigator.locks.request(storageKey, async () => {
        const current = (await readProfiles()) || [];
        if (previous && !current.some(item => item.id === previous.id && item.revision === previous.revision)) {
          throw new Error('差出人の設定が別の設定画面で変更されました。一覧から選び直してください。');
        }
        const otherProfiles = current.filter(item => item.id !== profile.id);
        const sameAccount = otherProfiles.filter(item => item.gmail === profile.gmail);
        if (sameAccount.some(item => emailKey(item.from) === emailKey(profile.from))) {
          throw new Error('この差出人は登録済みです。一覧から編集してください。');
        }
        profile.identityKey = await verify(profile, url, token, password);
        if (sameAccount.some(item => item.identityKey === profile.identityKey)) {
          throw new Error('中継サービスが別の差出人と同じ識別子を返しました。');
        }
        await chrome.storage.local.set({ [storageKey]: [...otherProfiles, profile] });
      });
      edit();
      status.textContent = profile.from + ' を登録しました。Gmailに送信ボタンが表示されます。';
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : '設定を登録できませんでした。';
    } finally {
      if (pending) {
        fields.password.value = '';
        fields.relayToken.value = '';
      }
      locked.forEach(field => { field.disabled = false; });
      pending = false;
    }
  });

  cancel.addEventListener('click', () => edit());
  chrome.storage.onChanged.addListener(changes => {
    if (changes[storageKey]) void render().catch(() => { status.textContent = '登録一覧を読み込めませんでした。'; });
  });
  void render().catch(() => { status.textContent = '登録一覧を読み込めませんでした。'; });
})();
