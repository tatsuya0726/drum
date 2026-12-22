# ADTOF (ドラムの自動採譜モデル)

`adtof.onnx` は次のモデルをブラウザで動く ONNX 形式に変換したものです (重みの値は変えていません)。

- 原作: [ADTOF](https://github.com/MZehren/ADTOF) — M. Zehren, M. Alunno, P. Bientinesi
  - "ADTOF: A large dataset of non-synthetic music for automatic drum transcription", ISMIR 2021
  - "High-Quality and Reproducible Automatic Drum Transcription from Crowdsourced Data", Signals 2023, 4, 768-787
- PyTorch 移植: [xavriley/ADTOF-pytorch](https://github.com/xavriley/ADTOF-pytorch)
- ライセンス: [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) (**非営利のみ**)

このフォルダのファイルも同じ CC BY-NC-SA 4.0 です。販売や広告など、営利目的では使えません。

入力 `x`: [1, フレーム数, 84, 1] (44.1kHz・100fps の対数スペクトル。前処理は `src/transcribe/adtof.js`)
出力 `y`: [1, フレーム数, 5] = バスドラム / スネア / タム / ハイハット / シンバル
