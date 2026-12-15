const CB_PROFILES = (() => {
  'use strict';

  const storageKey = 'senderProfiles';
  const identityKey = /^[A-Za-z0-9_-]{1,64}$/;
  const emailPattern = /^[^\s<>,;@]+@[^\s<>,;@]+$/;
  const emailKey = address => address.trim().toLowerCase();

  function readCc(value) {
    const addresses = new Map();
    for (const address of value.split(/[\s,;]+/).filter(Boolean)) {
      if (!emailPattern.test(address)) throw new Error('Ccにはメールアドレスを入力してください。');
      const key = emailKey(address);
      if (!addresses.has(key)) addresses.set(key, address);
    }
    return [...addresses.values()];
  }

  function missingCc(configured, recipients) {
    const existing = new Set(recipients.map(emailKey));
    return configured.filter(address => !existing.has(emailKey(address)));
  }

  return { storageKey, identityKey, emailKey, readCc, missingCc };
})();
