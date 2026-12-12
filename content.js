// contact-bridge Chrome 拡張: Gmail の作成画面の送信ボタンの隣に「contact@ から送る」を足す。
//
// 押したときにすること(それだけ):
//   1. 件名の末尾に #send を足す(contact-bridge の Apps Script が拾う印)
//   2. 作成画面の「保存して閉じる」(×)を押す
// 送信そのものは、本人の Google アカウントで動いている contact-bridge の run()(1 分おき)が行う。
// この拡張はメールの中身を読まず、どこにも通信しない。
(() => {
  'use strict';
  const CFG = (typeof CB_CONFIG === 'object' && CB_CONFIG) || { address: 'contact@', tag: '#send', minutes: '1〜2 分' };
  const BTN_CLASS = 'cb-send-btn';
  const MARK = 'data-cb-done';
  const SEND_RE = /^(送信|Send)(\s|$|‪|\()/;   // aria-label は「送信 ‪(Ctrl-Enter)‬」の形
  const MORE_RE = /(その他の送信オプション|More send options)/;
  const SENT_RE = /✅|⟦cb:/;   // 他の版(アドオン)の印

  let toastEl = null, toastTimer = 0;
  function toast(msg, isError) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'cb-toast'; document.body.appendChild(toastEl); }
    toastEl.textContent = msg;
    toastEl.classList.toggle('cb-error', !!isError);
    toastEl.classList.add('cb-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('cb-show'), isError ? 7000 : 4500);
  }

  /** 送信ボタン(本体)を列挙する。ドロップダウンの矢印は除く */
  function sendButtons() {
    return [...document.querySelectorAll('div[role="button"][aria-label]')].filter(b => {
      const l = b.getAttribute('aria-label') || '';
      return SEND_RE.test(l) && !MORE_RE.test(l) && !b.hasAttribute(MARK) && b.offsetParent !== null;
    });
  }

  /** 送信ボタンから、その作成画面の入れ物(件名欄が見つかる範囲)を探す */
  function composeRoot(sendBtn) {
    let el = sendBtn.parentElement;
    while (el && el !== document.body) {
      if (el.querySelector('input[name="subjectbox"]')) return el;
      el = el.parentElement;
    }
    return null;
  }

  function closeButton(root) {
    return root.querySelector('[aria-label="保存して閉じる"], [aria-label="Save & close"], [data-tooltip="保存して閉じる"], [data-tooltip="Save & close"]');
  }

  function setValue(input, value) {
    // Gmail は React 風に値の変化を監視しているので、ネイティブの setter を使ってから input を飛ばす
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function onClick(ev) {
    ev.preventDefault(); ev.stopPropagation();
    const btn = ev.currentTarget;
    if (btn.getAttribute('aria-disabled') === 'true') return;
    const sendBtn = btn.previousElementSibling && btn.previousElementSibling.hasAttribute(MARK) ? btn.previousElementSibling : null;
    const root = sendBtn && composeRoot(sendBtn);
    if (!root) {
      toast('この返信欄では使えません。右上の「全画面表示」(↗)でポップアップにしてから押してください。', true);
      return;
    }
    const subject = root.querySelector('input[name="subjectbox"]');
    // 宛先が 1 つも無ければ止める(宛先のチップには data-hovercard-id が付く)
    if (!root.querySelector('[data-hovercard-id*="@"]')) { toast('宛先がありません。', true); return; }
    const cur = subject.value || '';
    if (SENT_RE.test(cur)) { toast('このメールは別の方法で送信の準備がされています。', true); return; }
    const tagRe = new RegExp('\\s*' + CFG.tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?::[\\w-]+)?(?=\\s|$)', 'i');
    const next = (cur.replace(tagRe, '').trim() + ' ' + CFG.tag).trim();
    btn.setAttribute('aria-disabled', 'true');
    setValue(subject, next);
    setTimeout(() => {
      const x = closeButton(root);
      if (x) {
        x.click();
        toast(CFG.address + ' から ' + CFG.minutes + '以内に送信されます(自分の「送信済み」に控えが入ります)');
      } else {
        toast('件名に ' + CFG.tag + ' を付けました。作成画面を × で閉じると ' + CFG.minutes + '以内に送信されます。');
        btn.removeAttribute('aria-disabled');
      }
    }, 400);   // 件名の変更が下書きの保存に乗るまで少し待つ
  }

  function addButtons() {
    sendButtons().forEach(sendBtn => {
      sendBtn.setAttribute(MARK, '1');
      const b = document.createElement('div');
      b.className = BTN_CLASS;
      b.setAttribute('role', 'button');
      b.setAttribute('tabindex', '0');
      b.setAttribute('aria-label', CFG.address + ' から送る');
      b.setAttribute('data-tooltip', CFG.address + ' から送る(' + CFG.minutes + '以内に送信)');
      b.textContent = CFG.address.split('@')[0] + '@ から送る';
      b.addEventListener('click', onClick, true);
      b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') onClick(Object.assign(e, { currentTarget: b })); });
      // 送信ボタンは「送信」と「▾」の 2 つ組。その組の右隣に置く
      const group = sendBtn.parentElement;
      if (group && group.parentElement) group.parentElement.insertBefore(b, group.nextSibling);
      else sendBtn.insertAdjacentElement('afterend', b);
    });
  }

  let pending = 0;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => { pending = 0; addButtons(); }, 300);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  addButtons();
})();
