// 会社ごとの設定(見本)。配布するときは会社の値に書き換える。
// accounts: Gmail アドレス → その人が使える差出人キー。キーは contact-bridge の CONFIG.IDENTITIES と受け口の設定に揃える。
// domain:   差出人アドレスのドメイン(ボタンには「キー@domain から送る」と出る)
// cc:       送信前の確認画面に出す、自動で追加される Cc。実際に足すのは contact-bridge 側
const CB_CONFIG = {
  accounts: {
    'staff-a@example.test': ['contact', 'staff-a'],
    'staff-b@example.test': ['contact', 'staff-b'],
  },
  domain: 'example.test',
  cc: ['contact@example.test'],
};
