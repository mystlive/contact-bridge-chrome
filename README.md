# contact-bridge Chrome 拡張(管理者向け)

[contact-bridge](https://github.com/mystlive/contact-bridge)(その場で送る版)と組み合わせて使う Chrome 拡張。
Gmail の作成画面の **送信ボタンの隣に「contact@ から送る」ボタン** を足す。押すと:

1. 件名の末尾に `#send` を足す
2. 作成画面の「保存して閉じる」(×)を押す

あとは、本人の Google アカウントで動いている contact-bridge の定期実行(1 分おき)が、`#send` の付いた下書きを
会社アドレス(contact@)から送り、「送信済み」に控えを入れ、下書きを消す。**社員の操作は 1 クリックで、作成画面も自動で閉じる。**

```
Gmail(PC の Chrome) ── 拡張のボタン「contact@ から送る」
                          │  件名に #send を足して、作成画面を閉じる(下書きとして保存される)
                          ▼
                       contact-bridge の run()(1 分おき、本人のアカウント内)
                          │  #send の付いた下書きを受け口へ HTTPS POST
                          ▼
                       さくら: bridge/send.php ── SMTP ──▶ contact@ から送信
```

## 前提

- 社員の Google アカウントに **contact-bridge(その場で送る版)** が入っていて、`install` 済み・受け口に登録済みであること
  (Gmail アドオンのボタンは入れても入れなくてもよい。この拡張は `#send` の経路だけを使う)
- PC の Chrome(Edge など Chromium 系でも動く見込み。未確認)。**スマホでは使えない**。スマホは件名に `#send` と書いて閉じる方法か、アドオンを使う

## この拡張がしないこと

- メールの中身を読まない。件名欄に `#send` を足し、閉じるボタンを押すだけ
- どこにも通信しない(`host_permissions` も `permissions` も無い。`mail.google.com` の画面にボタンを足す content script だけ)
- 合言葉や URL を持たない。送信はすべて本人の Apps Script が行う

## ファイル

| パス | 役割 |
|---|---|
| `manifest.json` | Manifest V3。`https://mail.google.com/*` にだけ content script を入れる |
| `config.js` | 表示するアドレスなど(会社ごとに 1 箇所) |
| `content.js` | ボタンの追加と、押したときの処理 |
| `content.css` | ボタンとお知らせの見た目 |
| `tools/make_zip.py` | アイコンを作り、配布用の zip を `dist/` に作る |
| `社員向け手順.md` | 入れ方と使い方 |

## 配布(まずは zip で試す)

```
python tools/make_zip.py contact@example.test
```

`dist/contact-bridge-chrome.zip` ができる。社員はこれを展開し、Chrome の `chrome://extensions` で
「デベロッパー モード」をオンにして「パッケージ化されていない拡張機能を読み込む」から展開したフォルダを選ぶ。

本格的に使うと決まったら、Chrome ウェブストアに「限定公開」で登録すると、デベロッパー モードなしで入れられ、更新も自動になる
(Google の開発者登録と登録料 5 ドルが必要)。

## 動作の細部

- 送信ボタンは `aria-label` が「送信 …」/「Send …」の `div[role=button]` で見つける。Gmail の画面が変わると見つからなくなる可能性がある。
  その場合ボタンが出ないだけで、誤って送ることはない
- 件名欄(`input[name=subjectbox]`)が無い作成画面(スレッド内のインライン返信)では、ポップアップにするよう案内する
- 宛先が 1 つも無ければ何もしない
- 件名にもう `#send` があれば付け直さない(二重に付けない)
- アドオンの印(`✅` や `⟦cb:…⟧`)がある下書きでは何もしない
- 閉じたあと 1〜2 分で送られる。送れなかった場合は contact-bridge の動作のとおり、下書きの件名に `[送信失敗]` が付き、受信トレイにお知らせが入る

## ライセンス

MIT ライセンスです([LICENSE](LICENSE))。無保証です。利用は自己責任でお願いします。
