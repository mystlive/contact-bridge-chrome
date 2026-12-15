# contact-bridge Chrome 拡張(管理者向け)

[contact-bridge](https://github.com/mystlive/contact-bridge) と組み合わせて使う Chrome 拡張。
Gmail の作成画面の **送信ボタンの隣に「〜 から送る」ボタン** を足す。押すと:

1. 送る前の確認(差出人と、自動で追加される Cc)を出す
2. 件名の末尾に `#send:差出人キー` を足す
3. 作成画面の「保存して閉じる」(×)を押す

あとは、本人の Google アカウントで動いている contact-bridge の定期実行(1 分おき)が、`#send` の付いた下書きを
会社アドレスから送り、「送信済み」に控えを入れ、下書きを消す。**社員の操作は 1 クリックで、作成画面も自動で閉じる。**

```
Gmail(PC の Chrome) ── 拡張のボタン「contact@ から送る」
                          │  件名に #send:contact を足して、作成画面を閉じる(下書きとして保存される)
                          ▼
                       contact-bridge の run()(1 分おき、本人のアカウント内)
                          │  #send の付いた下書きを受け口へ HTTPS POST(差出人ごとの Cc はここで足す)
                          ▼
                       さくら: bridge/send.php ── SMTP ──▶ contact@ から送信
```

## 2 つの版

同じコードから 2 つの版を作る。違いは `config.js` と `manifest.json` の名前だけ。

| 版 | `config.js` | 差出人の決め方 | 設定画面 |
|---|---|---|---|
| **会社専用版**(この README の対象) | `accounts` に「Gmail アドレス → 使える差出人キー」を書く | 管理者が決める。Gmail にログインしているアカウントに許可された差出人のボタンだけ出る | 説明だけ。社員が入力する項目は無い |
| **汎用版**(`tools/build-generic.mjs` で生成) | `{}` | 利用者が設定画面で差出人・SMTP・Cc を登録する | あり。ただし登録には「中継サービスの登録 API」が必要で、**contact-bridge にはまだ無い** |

汎用版は Chrome 拡張側だけ先に作ってある状態。受け口側の登録 API ができるまでは会社専用版を使う。

## 前提

- 社員の Google アカウントに **contact-bridge** が入っていて、`install` 済み・受け口に登録済みであること。
  差出人キー(`contact` など)は contact-bridge の `CONFIG.IDENTITIES` と受け口の設定に揃える
- PC の Chrome(Edge など Chromium 系でも動く見込み。未確認)。**スマホでは使えない**。スマホは件名に `#send` と書いて閉じる

## この拡張がしないこと

- メールの中身を読まない。宛先のチップと件名欄だけを見る
- 会社専用版はどこにも通信しない(`host_permissions` 無し。`mail.google.com` の画面にボタンを足す content script と `storage` だけ)
- 合言葉や URL を持たない。送信はすべて本人の Apps Script が行う
- Cc を足さない。差出人ごとの Cc(contact@ など)は contact-bridge 側で足す(To/Cc にすでに入っていれば足さない)。
  拡張はその結果を確認画面で「（自動で追加）」「（入力済み。そのまま使います）」と見せるだけ

## ファイル

| パス | 役割 |
|---|---|
| `manifest.json` | Manifest V3。`https://mail.google.com/*` にだけ content script を入れる |
| `config.js` | 会社ごとの設定(Gmail アドレスごとの差出人キー、ドメイン、自動 Cc)。**この repo には見本を置く。本物は配布フォルダ側で持つ** |
| `profiles.js` | 設定の読み書きの共通部分(差出人キーの形式、Cc の重複除去) |
| `content.js` | ボタンの追加と、押したときの処理 |
| `content.css` | ボタン・確認画面・お知らせの見た目 |
| `options.html` / `options.js` / `options.css` | 設定画面(会社専用版では説明だけ) |
| `tools/build-generic.mjs` | 隣のフォルダ `contact-bridge-chrome-generic` に汎用版を書き出す |
| `tests/chrome.mjs` | Chrome for Testing を使った自動テスト(下記) |
| `社員向け手順.md` | 入れ方と使い方 |

## 配布

社員には `manifest.json` / `config.js` / `profiles.js` / `content.*` / `options.*` / `icons/` を zip にして渡す
(`config.js` には会社の値を入れる)。社員は zip を展開し、Chrome の `chrome://extensions` で
「デベロッパー モード」をオンにして「パッケージ化されていない拡張機能を読み込む」から展開したフォルダを選ぶ。

本格的に使うと決まったら、Chrome ウェブストアに「限定公開」で登録すると、デベロッパー モードなしで入れられ、更新も自動になる
(Google の開発者登録と登録料 5 ドルが必要)。

## テスト

Gmail の作成画面を真似た固定ページを Chrome for Testing(ヘッドレス)に読み込み、拡張を実際に動かして確かめる。

```
node tests/chrome.mjs <Chrome for Testing の chrome.exe>                                   # 会社専用版
node tools/build-generic.mjs && node tests/chrome.mjs <chrome.exe> ../contact-bridge-chrome-generic   # 汎用版
node tests/chrome.mjs <chrome.exe> <社員配布の Chrome フォルダ> employee                      # 社員に渡す zip の中身
```

確かめること: アカウントごとの差出人ボタン、未許可アカウントではボタンが出ない、確認画面の Cc 表示、件名への印、
作成画面が閉じる、**スレッド内の返信欄(件名欄が無い)からでも送れる**、汎用版の登録失敗/成功と Cc の重複防止。

## 動作の細部

- 送信ボタンは `aria-label` が「送信 …」/「Send …」の `div[role=button]` で見つける。Gmail の画面が変わると見つからなくなる可能性がある。
  その場合ボタンが出ないだけで、誤って送ることはない
- スレッドの下に開く返信欄には件名欄(`input[name=subjectbox]`)が無い。そこで押されたときは、返信欄にある Gmail 自身の
  「全画面表示」ボタンを拡張が押してポップアップにし、件名欄が現れてから続ける(0.2.3 から。それまではエラーで止まっていた)。
  ポップアップにできなかったときだけ「右上の『全画面表示』(↗)でポップアップにしてから押してください」と案内する
- 宛先(To/Cc/Bcc のチップ)が 1 つも無ければ何もしない
- 件名にもう `#send` があれば付け直さない(二重に付けない)
- アドオンの印(`✅` や `⟦cb:…⟧`)がある下書きでは何もしない
- 閉じたあと 1〜2 分で送られる。送れなかった場合は contact-bridge の動作のとおり、下書きの件名に `[送信失敗]` が付き、受信トレイにお知らせが入る

## ライセンス

MIT ライセンスです([LICENSE](LICENSE))。無保証です。利用は自己責任でお願いします。
