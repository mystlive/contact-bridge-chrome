// Gmailの下書きに差出人のキーを付け、Apps Scriptの送信に渡す。
(() => {
  'use strict';

  const { storageKey, identityKey, emailKey, missingCc } = CB_PROFILES;
  const DRAFT_TAG = '#send'; // Apps ScriptのCONFIG.TAGと同じ値を使う。
  const DELIVERY_WINDOW = '1〜2 分';
  const SEND_RE = /^(送信|Send)(\s|$|‪|\()/;
  const MORE_RE = /(その他の送信オプション|More send options)/;
  const SENT_RE = /✅|⟦cb:/;
  const POPOUT_RE = /全画面|Full screen|ポップアウト|Pop-?out/i; // スレッド内の返信欄にある、ポップアップ化のボタン
  const EXIT_RE = /終了|Exit/;
  const SUBJECT = 'input[name="subjectbox"]';
  const ADDRESS_CHIP = '[data-hovercard-id*="@"], [email*="@"], [data-email*="@"]';
  const RECIPIENT_INPUT = 'input[role="combobox"], input[name="to"], input[name="cc"], input[name="bcc"], input[aria-label="To"], input[aria-label="Cc"]';
  const tagPattern = new RegExp('\\s*' + DRAFT_TAG.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&') + '(?::[\\w-]+)?(?=\\s|$)', 'gi');
  const groups = new WeakMap();
  const busy = new WeakSet();
  let savedProfiles = [];
  let toastEl = null;
  let toastTimer = 0;

  function toast(message, isError = false) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'cb-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.toggle('cb-error', isError);
    toastEl.classList.add('cb-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('cb-show'), isError ? 7000 : 4500);
  }

  function currentGmailAccount() {
    const accountLink = document.querySelector('a[href*="accounts.google.com/SignOutOptions"][aria-label], [data-ogsr-up][aria-label]');
    const label = accountLink?.getAttribute('aria-label') || '';
    const address = label.match(/[^\s()<>:]+@[^\s()<>:]+/)?.[0];
    return address ? emailKey(address) : null;
  }

  function availableProfiles() {
    const gmail = currentGmailAccount();
    if (CB_CONFIG.accounts) {
      const senders = Object.hasOwn(CB_CONFIG.accounts, gmail) ? CB_CONFIG.accounts[gmail] : [];
      return senders.map(key => ({
        id: key, revision: key, from: key + '@' + CB_CONFIG.domain, identityKey: key,
        cc: [], confirmedCc: CB_CONFIG.cc,
      }));
    }
    return (savedProfiles || []).filter(profile => profile.gmail === gmail && identityKey.test(profile.identityKey));
  }

  function composeRoot(sendButton) {
    const dialog = sendButton.closest('[role="dialog"]');
    if (dialog) return dialog.querySelector(SUBJECT) ? dialog : null;
    let element = sendButton.parentElement;
    while (element && element !== document.body) {
      if (element.querySelector('[role="dialog"]')) return null;
      if (element.querySelector(SUBJECT)) return element;
      element = element.parentElement;
    }
    return null;
  }

  function isSendButton(element) {
    const label = element.getAttribute('aria-label') || '';
    return SEND_RE.test(label) && !MORE_RE.test(label) && element.offsetParent !== null;
  }

  function sendButtons(scope) {
    return [...scope.querySelectorAll('div[role="button"][aria-label]')].filter(isSendButton);
  }

  // 送信ボタンを含む編集欄(本文の入力欄がある範囲)。スレッド内の返信欄の範囲を見つけるのに使う
  function editorScope(sendButton) {
    let element = sendButton.parentElement;
    while (element && element !== document.body) {
      if (element.querySelector('[contenteditable="true"]')) return element;
      element = element.parentElement;
    }
    return null;
  }

  // スレッド内の返信欄には件名欄が無い。Gmail 自身の「全画面表示」ボタンを押してポップアップにし、
  // 件名欄のある作成画面とその送信ボタンを返す。見つからなければ null
  async function popOut(nativeSend) {
    const scope = editorScope(nativeSend);
    if (!scope) return null;
    const control = [...scope.querySelectorAll('[aria-label], [data-tooltip]')].find(element => {
      const label = (element.getAttribute('aria-label') || '') + ' ' + (element.getAttribute('data-tooltip') || '');
      return element.offsetParent !== null && POPOUT_RE.test(label) && !EXIT_RE.test(label);
    });
    if (!control) return null;
    const known = new Set([...document.querySelectorAll('[role="dialog"]')].filter(dialog => dialog.getClientRects().length));   // いま見えている作成画面
    control.click();
    const deadline = performance.now() + 3000;
    do {
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find(candidate =>
        candidate.querySelector(SUBJECT) && sendButtons(candidate).length
        && (!known.has(candidate) || candidate.contains(scope) || candidate.contains(nativeSend)));
      if (dialog) return { root: dialog, send: sendButtons(dialog)[0] };
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (performance.now() < deadline);
    return null;
  }

  function closeButton(root) {
    const scope = root.closest('[role="dialog"]') || root.parentElement || root;
    return scope.querySelector('[aria-label="保存して閉じる"], [aria-label="Save & close"], [data-tooltip="保存して閉じる"], [data-tooltip="Save & close"]');
  }

  function setValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function chipAddresses(element) {
    return [...element.querySelectorAll(ADDRESS_CHIP)].map(chip =>
      chip.getAttribute('email') || chip.getAttribute('data-email') || chip.getAttribute('data-hovercard-id'));
  }

  function recipientField(root, name) {
    const labels = name === 'to' ? ['To', '宛先'] : ['Cc', 'CC', 'Ｃｃ'];
    return [...root.querySelectorAll(RECIPIENT_INPUT)].find(input =>
      input.offsetParent !== null && (input.name === name || labels.includes(input.getAttribute('aria-label'))));
  }

  function fieldAddresses(input, root) {
    let field = input.parentElement;
    let addresses = [];
    while (field && field !== root && !field.querySelector(SUBJECT)) {
      if ([...field.querySelectorAll(RECIPIENT_INPUT)].some(other => other !== input)) break;
      addresses = chipAddresses(field);
      field = field.parentElement;
    }
    return addresses;
  }

  async function waitFor(getValue) {
    const deadline = performance.now() + 1000;
    do {
      const value = getValue();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (performance.now() < deadline);
    return getValue();
  }

  async function addRequiredCc(root, required) {
    let cc = recipientField(root, 'cc');
    if (!cc) {
      const reveal = [...root.querySelectorAll('[role="button"], button, [role="link"]')].find(element =>
        element.offsetParent !== null && [element.textContent.trim(), element.getAttribute('aria-label')].includes('Cc'));
      reveal?.click();
      cc = await waitFor(() => recipientField(root, 'cc'));
    }
    const to = recipientField(root, 'to');
    if (!cc || !to) throw new Error('宛先欄とCc欄を開き、もう一度送信ボタンを押してください。');
    const pending = missingCc(required, [...fieldAddresses(to, root), ...fieldAddresses(cc, root)]);
    if (!pending.length) return;
    if (cc.value.trim()) throw new Error('入力中のCcを確定してから、もう一度お試しください。');
    for (const address of pending) {
      const input = recipientField(root, 'cc');
      if (!input) throw new Error('Cc欄が見つかりません。');
      input.focus();
      setValue(input, address);
      for (const type of ['keydown', 'keyup']) {
        input.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
        }));
      }
      const inserted = await waitFor(() => {
        const current = recipientField(root, 'cc');
        return current && fieldAddresses(current, root).some(existing => emailKey(existing) === emailKey(address));
      });
      if (!inserted) throw new Error('Ccを追加できませんでした。Cc欄を確認してください。');
    }
  }

  // 送る前の確認。present には作成画面にすでに入っている宛先(To / Cc / Bcc)を渡す。
  // すでに入っている Cc は「追加」ではなく、その旨を表示する(二重には入らない)
  function confirmCc(profile, addresses, present = []) {
    const existing = new Set(present.map(emailKey));
    const modal = document.createElement('dialog');
    modal.className = 'cb-confirm';
    modal.setAttribute('aria-label', profile.from + ' から送る');
    const form = document.createElement('form');
    const heading = document.createElement('h2');
    heading.textContent = profile.from + ' から送る';
    const paragraph = document.createElement('p');
    paragraph.textContent = 'Cc';
    const list = document.createElement('ul');
    for (const address of addresses) {
      const item = document.createElement('li');
      item.textContent = address + (existing.has(emailKey(address)) ? '（入力済み。そのまま使います）' : '（自動で追加）');
      list.append(item);
    }
    const cancel = document.createElement('button');
    cancel.value = 'cancel';
    cancel.textContent = 'キャンセル';
    cancel.autofocus = true;
    const send = document.createElement('button');
    send.value = 'send';
    send.textContent = '送信';
    form.append(heading, paragraph, list, cancel, send);
    modal.append(form);
    document.body.append(modal);
    return new Promise(resolve => {
      function finish(confirmed) {
        modal.close();
        modal.remove();
        resolve(confirmed);
      }
      form.addEventListener('submit', event => {
        event.preventDefault();
        finish(event.submitter === send);
      });
      modal.addEventListener('cancel', event => {
        event.preventDefault();
        finish(false);
      });
      modal.showModal();
    });
  }

  async function sendFrom(button, nativeSend, profile) {
    let root = nativeSend.isConnected ? composeRoot(nativeSend) : null;
    if (!root && nativeSend.isConnected) {
      // スレッド内の返信欄。Gmail のボタンでポップアップにしてから続ける
      button.disabled = true;
      const popped = await popOut(nativeSend).catch(() => null);
      button.disabled = false;
      if (popped) root = popped.root;
    }
    if (!root) {
      toast('この返信欄では使えません。右上の「全画面表示」(↗)でポップアップにしてから押してください。', true);
      return;
    }
    if (busy.has(root)) return;
    busy.add(root);
    button.disabled = true;
    let queued = false;
    try {
      const subject = root.querySelector(SUBJECT);
      const present = chipAddresses(root);
      if (!present.length) throw new Error('宛先を入力して確定してください。');
      if (SENT_RE.test(subject.value)) throw new Error('このメールは別の方法で送信の準備がされています。');
      const addresses = profile.confirmedCc || profile.cc;
      if (addresses.length && !await confirmCc(profile, addresses, present)) return;
      if (!availableProfiles().some(current => current.revision === profile.revision)) {
        throw new Error('差出人の設定が変わりました。送信ボタンを選び直してください。');
      }
      if (profile.cc.length) await addRequiredCc(root, profile.cc);
      if (!availableProfiles().some(current => current.revision === profile.revision)) {
        throw new Error('差出人の設定が変わりました。送信ボタンを選び直してください。');
      }
      const close = closeButton(root);
      if (!root.isConnected || !close || !subject.isConnected) {
        throw new Error('作成画面の「保存して閉じる」が見つかりません。');
      }
      const tag = profile.identityKey ? DRAFT_TAG + ':' + profile.identityKey : DRAFT_TAG;
      const clean = subject.value.replace(tagPattern, ' ').trim();
      setValue(subject, [clean, tag].filter(Boolean).join(' '));
      queued = true;
      await new Promise(resolve => setTimeout(resolve, 400));
      const closeNow = close.isConnected ? close : (root.isConnected ? closeButton(root) : null);   // Gmail が描き直していたら探し直す
      if (!closeNow) {
        toast('送信の印を付けました。作成画面が開いたままなら「保存して閉じる」(×)を押してください。' + profile.from + ' から ' + DELIVERY_WINDOW + '以内に送信されます。');
        return;
      }
      closeNow.click();
      toast(profile.from + ' から ' + DELIVERY_WINDOW + '以内に送信されます。');
    } catch (error) {
      toast(error.message, true);
    } finally {
      if (!queued) {
        busy.delete(root);
        button.disabled = false;
      }
    }
  }

  function updateButtons() {
    const profiles = availableProfiles();
    const version = profiles.map(profile => profile.revision).join(',');
    for (const send of sendButtons(document)) {
      let group = groups.get(send);
      if (!group?.isConnected) {
        if (!profiles.length) continue;
        group = document.createElement('span');
        group.className = 'cb-send-group';
        const nativeGroup = send.parentElement;
        nativeGroup.insertAdjacentElement('afterend', group);
        groups.set(send, group);
      }
      if (group.dataset.version === version) continue;
      group.dataset.version = version;
      group.replaceChildren(...profiles.map(profile => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cb-send-btn';
        button.textContent = profile.from + ' から送る';
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          void sendFrom(button, send, profile);
        });
        return button;
      }));
    }
  }

  let pendingUpdate = 0;
  function scheduleUpdate() {
    if (pendingUpdate) return;
    pendingUpdate = setTimeout(() => { pendingUpdate = 0; updateButtons(); }, 100);
  }

  new MutationObserver(scheduleUpdate).observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'],
  });

  let storageChanged = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[storageKey]) return;
    storageChanged = true;
    savedProfiles = changes[storageKey].newValue;
    scheduleUpdate();
  });
  void chrome.storage.local.get(storageKey).then(values => {
    if (storageChanged) return;
    savedProfiles = values[storageKey];
    scheduleUpdate();
  }).catch(() => toast('差出人の設定を読み込めませんでした。', true));
})();
