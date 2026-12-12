// 会社ごとの設定。配布用の zip を作るときに tools/make_zip.py がここだけ差し替える。
// ここに書くのは表示用の文字列だけで、合言葉や URL は含まない(送信は本人の Apps Script が行う)。
const CB_CONFIG = {
  address: 'contact@example.test',   // ボタンや案内に表示する会社アドレス
  tag: '#send',                       // contact-bridge(Apps Script)が拾う件名の印。Code.gs の CONFIG.TAG と同じにする
  minutes: '1〜2 分',                 // 「〜以内に送信されます」の案内
};
