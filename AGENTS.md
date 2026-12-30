# 引き継ぎ資料 (AI・開発者向け)

ドラム練習アプリ「Drum Level Up」の引き継ぎです。まずこのファイル、次に `README.md` (機能の説明) を読んでください。
公開先: https://tatsuya0726.github.io/drum/ (`main` に push すると GitHub Actions がテスト・ビルドして公開)

## 進め方の約束 (持ち主の希望)

- 説明や画面の文言は日本語で、専門用語を避けて短く書く。
- **PR は作らず `main` に直接 push する** (PR のたびに通知メールが届くのを避けるため)。push すると数分で本番に反映されるので、先に `npm test` と `npm run build` を通す。
- 主な利用環境は **iPhone の Safari**。幅 390px の画面で確かめる。iOS ではファイル選択の `accept` を絞ると選べないことがあるので、曲やフレーズ集の入力には付けていない。
- このリポジトリは**公開**。教本の中身、そこから作ったフレーズ集、曲のファイル、個人情報は入れない。フレーズ集はファイル (zip / JSON) で本人に直接渡し、アプリの「フレーズ集を読み込む」で取り込んでもらう。

## 技術の概要

- Vite + 素の JavaScript (フレームワークなし)。GitHub Pages 公開版はブラウザ内で処理する。任意の PC 版だけ音声取得・分離用のローカルサーバーを使う。
- 音符の位置は tick で表し、1拍 = `PPQ` = 240 (`src/drums.js`)。16分 = 60、3連8分 = 80、5連 = 48。古い保存データ (1拍 = 48) は `src/library.js` で読み込み時に変換する。
- 譜面データ: `{ timeSig, bpm, measures: [{ grid, notes: [{ tick, inst, vel }] }] }`。`inst` は `src/drums.js` の一覧 (kick / snare / hhc / hho / ride / crash / tom1〜3 など)。
- 保存先: 譜面・設定・お気に入りは localStorage (`drum-practice:*`)、録音・録画と曲は IndexedDB。端末の外には送らない。

| 場所 | 役割 |
| --- | --- |
| `src/game/game.js` | 画面の中心 (一覧・練習・録音・ライブ採点・設定)。大きいので関数名で探す |
| `src/audio/sequencer.js`, `clicks.js` | テンポ・ループ・クリックの間引き・自動テンポアップ |
| `src/game/live.js`, `onsets.js`, `scoring.js`, `analysis.js` | 打音の検出、採点、ズレの分析 |
| `src/game/compare.js`, `mixdown.js` | 録画の比較、聞き返し用の音声 |
| `src/omr/` | PDF・写真からの譜面の読み取り |
| `src/transcribe/`, `src/export/gp5.js`, `src/game/song-import.js` | 曲から Guitar Pro 用ドラム譜を作る (下記) |
| `src/game/songs.js` | 原曲と一緒に鳴らす機能 |

`public/english-quest/`, `qa/`, `docs/` は同じリポジトリにある別アプリ (English Quest)。ドラムの作業では触らない。

## 「曲から作る」の仕組み (最新の変更)

1. `song-import.js`: 曲のファイルを 22.05kHz と 44.1kHz のモノラルにして、`worker.js` (別スレッド) に渡す。
2. `core.js`: テンポと拍を求める (`estimateTempo`, `trackBeats`)。
3. `adtof.js`: 公開 AI「ADTOF」(`public/models/adtof/adtof.onnx`) を onnxruntime-web で動かし、バスドラム・スネア・タム・ハイハット・シンバルの叩いた時刻を拾う。30秒ずつ処理する (iPhone のメモリ対策)。
4. `tempo.js` で連打が重なる場合の倍テンポと区間ごとのテンポ変更を判定。`ai-score.js` で小節の頭、16分/32分/3連、クラッシュ/ライドを決める。ギターは `guitar.js` で Spotify Basic Pitch (Apache 2.0) の出力をドラムと同じ小節に合わせる。
5. 画面でテンポ (自動・固定・倍・半分)・ギターの調弦・小節の頭・感度を直し、`gp5.js` で `.gp5` (v5.10) に保存する。

- AI を読み込めないときは `core.js` の `transcribe` (AI を使わない簡易版) に切り替え、画面にその旨を出す。
- 以前はここでアプリ内のフレーズを作っていたが、本人の希望で**書き出しだけ**にした。以前に作ったフレーズと原曲再生 (`doc.song`) は今も使えるので `songs.js` は消さない。
- `.gp5` の中の曲名は欧文だけ (日本語は文字化けするので除く)。ファイル名には日本語が入る。
- **ライセンス**: ADTOF のモデルは CC BY-NC-SA 4.0 で**非営利のみ**。アプリのクレジット表示と `public/models/adtof/README.md` を消さない。有料化や広告を入れるならモデルを外す。

### 精度 (F値。1.00 が満点)

正解つきの MDB Drums で、アプリと同じ処理を測った値。`scripts/eval-transcribe.mjs` で測り直せる (使い方はファイルの先頭)。

| | バスドラム | スネア | タム | ハイハット+シンバル |
| --- | --- | --- | --- | --- |
| ロック・ポップス 15曲 | 0.96 | 0.90 | 0.47 | 0.92 |
| ジャズ 8曲 | 0.61 | 0.57 | 0.44 | 0.83 |

- タムのしきい値 (0.45) とクラッシュ/ライドの分け方は、この曲集を見て決めた。別の曲では少し下がる可能性がある。
- 曲集はほとんどが 110 BPM 前後なので、テンポ検出の確認は不十分。220 BPM の2曲は半分に読み違えた。
- Demucs (ドラムだけを抜き出す AI) を先にかける案は、3種類の合計で 0.93 → 0.95 と差が小さく、CPU で曲の長さの約1.5〜2倍かかるので、公開ブラウザ版では見送った。

## 確認できていないこと・残っている課題

- iPhone の実機で「曲から作る」が動くか、かかる時間 (PC の Chromium では2分の曲で約9秒)、`.gp5` を保存できるか。
- `.gp5` を本物の Guitar Pro で開く確認 (PyGuitarPro での読み込みは確認済み)。
- 強弱 (ゴーストノート)、オープンハイハットは区別しない。タムの高低は映像解析時に音高と打面の動きから推定。画角ごとに手動で指定可能。4/4 拍子だけに対応。テンポ変更は小節単位で検出。短い変化や緩やかな変化は追えない。ギターの指使い・調弦は推定。
- YouTube のリンクからの直接取得は PC 版のみ。取得・利用が許可された公開動画に限る。手元の動画は video-audio.js で音声を抽出。PC の対応ブラウザでは tab-audio.js で共有したタブの音声だけを録音できる。

## 作業のしかた

```bash
npm ci
npm run dev
npm test          # 全部通ってから push する
python3 -B -m unittest discover -s tests
npm run build
```

コミットの説明は日本語。画面を変えたら Playwright などで実際に操作し、譜面の表示・再生・保存まで確かめる。

## YouTube 用 Chrome 拡張機能
`extension/` の3ファイルをビルド時に `scripts/extension.mjs` で dist/drum-youtube.zip にまとめる。公開先の URL は manifest.json と worker.js で指定。Chrome の tabCapture で取得した一時 ID を採譜タブだけに渡し、src/game/youtube.js と tab-audio.js で音声を扱う。変更後は展開した拡張機能の更新が必要。

通常の入口は拡張機能不要。youtube-link.js で共有 URL を埋め込み用に変換し、song-import.js でプレーヤーを表示する。PC 版 Chrome の「このタブ」の音声共有を使う。埋め込み不可の場合は別タブ、iPhone は動画ファイルを使う。

### YouTube の自動採譜・保存
- リンクからの録音は youtube-player.js で YouTube IFrame API を読み込み、共有許可後に再生し、終了を受けて録音を止める。録音は約15分まで。自動再生や埋め込みができない場合は手動操作に切り替える。
- 音声を先に songs.js の IndexedDB に保存し、採譜成功後に .gp5 を同じ項目に追加する。ID が yt: で始まる録音だけを capture-library.js で一覧にする。既存の練習用原曲には触らない。リンクからの録音は音声の自動ダウンロードも選べる。補正後の譜面の書き出しは手動。

### 家庭内 PC 版
- `npm run build` の最後に scripts/pc-package.mjs で dist/drum-pc.zip を作る。公開版にサーバーはない。PC 版は pc/start.py が専用の仮想環境を用意し、pc/server.py が同じビルドを配信する。自宅 Wi-Fi の接続は任意。接続キーは起動時に生成する。接続 URL・QR・音源は公開しない。
- 取得は pc/audio.py（yt-dlp と FFmpeg）。任意の Demucs (htdemucs_6s) でドラム、ギター、ドラム抜き伴奏に分離。src/game/pc-import.js から同一オリジンの API だけを呼ぶ。基本テンポは原曲、分離成功時はドラムを ADTOF に、ギターを Basic Pitch に渡す。PC 版も .gp5 はブラウザで作成する。
- 開発時はビルド後に `python3 pc/start.py`。配布前に ZIP に英語アプリや仮想環境・ユーザーのファイルが入っていないことを確認する。

### 保存先とスマホでの楽譜練習
- `src/game/score-folder.js` が対応 PC の保存先ハンドルを IndexedDB に記憶。PC 版 Google ドライブの同期フォルダを本人が選択する。Drive API へのアップロードではない。URL のフラグメント `#drive=フォルダID` は「楽譜で練習」にフォルダを開くリンクを出すためだけに使い、公開コードには個人の ID を含めない。
- `src/game/read-gp5.js` は `src/export/gp5.js` が出力する 4/4 の GP5.10 専用。変更時は読み書きの往復テストも行う。`practice-score.js` は同一テンポの最大4小節を1つの練習データにする。ID が gp5- の譜面は教本とは分け、同名の教本の再取り込みや削除に巻き込まない。

### 外出先からの採譜
- PC 版「5」はサーバーを起動せず、pc/watch.py が本人の選んだ非公開の同期フォルダ直下だけを確認する。src/game/remote-request.js が作る drum- と16桁の16進数で始まる .txt に限定。動画 ID・開始秒・任意の映像解析指定（&visual=1）だけを検証して audio.prepare に渡し、外部指定のコマンド・パス・URL は使わない。「採譜状況」の同じ受付番号のファイルを排他的に作成して重複を防ぐ。
- pc/transcribe.mjs は ZIP に同梱した JS とブラウザ版と同じ WASM / ONNX を使う。モデルの推論は src/transcribe/inference.js、譜面生成は score.js を共用。モジュールの追加時は scripts/pc-package.mjs の同梱一覧も確認。設定先は PC ホームの .drum-level-up/watch-folder.txt。設定・依頼・曲・譜面は公開しない。

### 演奏動画での採譜補正
- 手元の動画は video-audio.js、任意のタブ映像は video-motion.js、PC 版は pc/audio.py の FFmpeg で 30 fps・32×20 の輝度差を用意。src/transcribe/motion.js が ADTOF と照合し、score.js 経由で通常版と外出先の両方に適用。打音の候補がない時刻には追加しない。kit-view.js で位置指定・試聴。動画・見本画像・位置は永続保存しない。
- src/transcribe/cameras.js が構図を 5 fps で比較し、再登場した画角をまとめる（最大24種類）。PC 版の pc/cameras.mjs も同じ処理。tom-pitch.js で繰り返し鳴るタムの音高を調べ、motion.js で画角別に動きと照合。score.js は音声だけの譜面と音符の位置・種類を比較して変更小節を返す。
- 合成テスト動画での結果を実演動画の精度として扱わない。上の曲集の数値は音声単独のもの。

## ゲーム作りの前に読む

新しい遊びの企画や、遊びの内容を変える改修を始める前に、次のガイドの最新版を取得して全文を読む。不具合の修正や文言の直しだけなら不要。

https://raw.githubusercontent.com/tatsuya0726/game-dev-guide/main/README.md

- 使う仕掛け1〜3個と理由を短く伝えてから作り始める。
- 取得できないときは、読めたことにせず所有者に伝える。
- 参考資料であり、所有者のその回の指示と、このリポジトリの仕様・引継ぎ・既存の決まりを優先する。
