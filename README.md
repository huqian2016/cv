# AF 実験ラボ

オートフォーカス（AF）の挙動をブラウザで確かめる実験ページ集です。
各ページは単体の HTML ファイルで、外部ライブラリを読み込まずに動作します。

**公開サイト（目次）**: <https://huqian2016.github.io/cv/>

---

## ページ一覧

### 基本シミュレーション

| No | ページ | 内容 |
| :-: | --- | --- |
| 01 | [跟踪对焦实验台](https://huqian2016.github.io/cv/focus-test1.html) | シナリオ・レンズ・位相差 AF センサー・AI 認識をすべて模擬。パラメータを変えて AF 枠と距離曲線の変化を観察する中国語の実験台。（`AF-C · 60 Hz SIM`） |
| 02 | [主被写体選択ラボ](https://huqian2016.github.io/cv/focus-test2.html) | 鳥や人が複数いる画面で、9 つの手がかりの重みを変えながら「どの被写体を選ぶか」「ピントがどう移るか」を比べます。（`SUBJECT SELECT · 60 Hz SIM`） |

### 観客・競技シーンの対策

| No | ページ | 内容 |
| :-: | --- | --- |
| 03 | [観客AF対策ラボ](https://huqian2016.github.io/cv/focus-test3.html) | 観客席のくっきりした顔にピントが飛ぶ原因を再現し、距離ゲート・観客判定・見失い時の周辺探索という 3 つの対策の効果を確認します。（`CROWD GUARD · 60 Hz SIM`） |
| 04 | [相撲AFラボ](https://huqian2016.github.io/cv/focus-test4.html) | 直径 4.55 m の土俵。入れ替わる 2 人の力士、行司、砂かぶりの観客の中から、力士にピントを合わせ続ける方法を確かめます。（`DOHYO GUARD · 60 Hz SIM`） |
| 05 | [観客AF対策ラボ（主役追跡版）](https://huqian2016.github.io/cv/focus-test5.html) | 3 つの対策に加えて、選んだ主役を再識別して最後まで追い続ける「主役追跡」の効果を検証する版です。（`CROWD GUARD · RE-ID`） |
| 06 | [相撲AFラボ（クリック追跡版）](https://huqian2016.github.io/cv/focus-test6.html) | 画面クリックで追う人物を指定できる版。行司判定と相撲モード（組み追跡）の挙動を比較できます。（`DOHYO GUARD · CLICK START`） |
| 07 | [シーン判別AFラボ](https://huqian2016.github.io/cv/focus-test7.html) | 画面の色・線・人の動き方・姿勢から競技（100m 走・競泳・サッカー・相撲）を判別し、競技別ルールで追う相手を自動で決めます。（`SCENE-AWARE AF · 60 Hz SIM`） |
| 08 | [シーン判別AFラボ（クリック開始版）](https://huqian2016.github.io/cv/focus-test8.html) | クリックした選手から追跡を開始できる版。判別に使う手がかりを減らしたときの変化も比較できます。（`SCENE-AWARE AF · CLICK START`） |
| 09 | [シーン判別AFラボ（AFエリア検証版）](https://huqian2016.github.io/cv/focus-test9.html) | シーン判別に加えて「AF エリアの大きさと選手の選び方」の検証を追加した版です。（`SCENE-AWARE AF · AF AREA`） |

### 3D CG ラボ

| No | ページ | 内容 |
| :-: | --- | --- |
| 10 | [100m 走 CG ラボ](https://huqian2016.github.io/cv/focus-test10.html) | 太陽光・影・霧・薄レンズのボケを毎コマ計算する 3D CG で、AF が画面から選手を検出してピントを合わせる様子を確認します。（`3D RENDER · THIN-LENS BOKEH`） |
| 11 | [鉄棒 AF 部位ラボ](https://huqian2016.github.io/cv/focus-test11.html) | 大車輪・離れ技・シュタルダーなどで体が回転する中、頭 → 胴体の優先順位で部位ごとの AF 枠がどう出るかを確かめます。（`3D RENDER · HEAD → TORSO`） |
| 12 | [フィギュアペア AF ラボ](https://huqian2016.github.io/cv/focus-test12.html) | リフトやツイストで 2 人の体が重なる中、女性の顔 → 女性の胴体 → 男性の顔 → 男性の胴体という 4 段階優先の枠を確認します。（`3D RENDER · 4-LEVEL PRIORITY`） |
| 13 | [柔道 AF ラボ](https://huqian2016.github.io/cv/focus-test13.html) | 投げや寝技で体が重なる中、顔 → 頭 → 胴体の優先で AF 枠が出る様子と、相手や主審へ枠が移るかを比較します。（`3D RENDER · FACE → HEAD → TORSO`） |
| 14 | [バスケットボール AF ラボ](https://huqian2016.github.io/cv/focus-test14.html) | 13 人の選手と審判が入り乱れる攻撃 1 回分を再現し、密集や横切りで枠がほかの人の顔へ移るかを比較します。（`3D RENDER · 13 PLAYERS & REFS`） |
| 15 | [競馬 AF ラボ](https://huqian2016.github.io/cv/focus-test15.html) | 最後の直線で、騎手（人物）と馬（動物）のどちらを優先するかを切り替え、外から来た馬に隠れたときの AF の動きも確認します。（`3D RENDER · PERSON / ANIMAL`） |
| 16 | [フィギュアペア AF ラボ（更新版）](https://huqian2016.github.io/cv/focus-test16.html) | 4 段階優先のフィギュアペア AF ラボ最新版。リフト・ツイスト・デススパイラル・スピン・スロージャンプを収録しています。（`3D RENDER · LATEST`） |

---

## ファイル構成

- `index.html` — 目次ページ（GitHub Pages のトップ）
- `focus-test1.html` 〜 `focus-test16.html` — 各実験ページ

## 公開方法

`main` ブランチのルートを GitHub Pages の公開元にしています。
ファイルを追加・更新したら、プッシュするだけで自動的に再ビルドされます。

```powershell
git add .
git commit -m "Add focus-testNN.html"
git push origin main
```

公開 URL は `https://huqian2016.github.io/cv/<ファイル名>` です。
