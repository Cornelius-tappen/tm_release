# CPU Kaomoji

CPU 使用率に応じて表情（顔文字）とカラーが変化する、**Tauri v2 + TypeScript** 製のデスクトップ常駐ウィジェットです。

---

## 主な機能

- **半透明フローティングウィジェット**
  - 枠なし・コンパクトサイズ（`224 × 96`）で、起動時は画面右下に配置されます。
  - ウィジェットのどこを掴んでもドラッグで好きな位置へ移動できます。
- **CPU 使用率に応じた 5 段階の顔文字変化**
  - 約 1.2 秒ごとに CPU 使用率を取得し、表情・バッジ・テーマカラー・アニメーションが切り替わります。
- **システムトレイ常駐**
  - ウィンドウを閉じても（✕）終了せず、システムトレイに格納されます。
  - トレイアイコンにマウスを乗せると、現在の顔文字と CPU 使用率（%）がツールチップで表示されます。

### 顔文字の変化テーブル

| CPU 使用率 | 状態 | 顔文字 |
| --- | --- | --- |
| 0% – 19% | のんびり | `( ˘ω˘ )` / `( ｡-ω-)` |
| 20% – 44% | ごきげん | `(・ω・)ﾉ` / `( ´ ▽ ` )` |
| 45% – 69% | がんばり中 | `(｀・ω・´)` / `(ง •̀_•́)ง` |
| 70% – 89% | あわわ… | `( ;´･ω･`)` / `(；´Д｀)` |
| 90% – 100% | あついよ〜！ | `(×_×;)` / `(ヽ´ω`)` |

---

## 使い方

- **移動する**: ウィジェット本体をドラッグ
- **常に手前に表示を切り替える**: ウィジェットにマウスを乗せて右上の **📌** をクリック（トレイメニューからも切り替え可能）
- **トレイに隠す**: ウィジェットにマウスを乗せて右上の **✕** をクリック
- **再表示 / 非表示**: システムトレイのアイコンを **左クリック**
- **メニューを開く**: システムトレイのアイコンを **右クリック**
  - `表示 / 非表示`
  - `常に手前に表示`
  - `終了`（アプリを完全に終了するときはこちらから実行します）

---

## 開発環境のセットアップ（Windows）

### 必要なツール
- **Node.js (LTS)**
- **Rust**（`rustup` / `stable-x86_64-pc-windows-msvc`）
- **Microsoft Visual Studio C++ Build Tools**（「C++ によるデスクトップ開発」ワークロード）
- **Microsoft Edge WebView2 Runtime**（Windows 11 / 最新の Windows 10 には標準搭載）

### セットアップ & 起動手順

```powershell
# 1. 依存パッケージのインストール
npm install

# 2. 開発モードで起動（ホットリロード対応）
npm run tauri dev
```

### ビルド

```powershell
# インストーラー（NSIS / MSI）と実行ファイルをビルド
npm run tauri build

# 実行ファイル（.exe）のみをビルド
npm run tauri -- build --no-bundle
```

ビルドされた実行ファイルは `src-tauri/target/release/cpu-kaomoji.exe` に出力されます。

---

## テスト・チェック

```powershell
# TypeScript ユニットテスト（Vitest）
npm run test

# TypeScript 型チェック & フロントエンドビルド
npm run build

# Rust ユニットテスト
cargo test --manifest-path src-tauri/Cargo.toml

# Rust Lint（Clippy）
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

---

## プロジェクト構成

```text
cpu_kaomoji/
├── .vscode/                # VS Code 推奨拡張機能・rust-analyzer 設定
├── src/
│   ├── kaomoji.ts          # CPU 使用率 → 5段階顔文字マッピング
│   ├── kaomoji.test.ts     # Vitest ユニットテスト
│   ├── main.ts             # Tauri イベント受信・UI 更新
│   └── style.css           # 半透明ウィジェットのスタイル・アニメーション
├── src-tauri/
│   ├── capabilities/       # Tauri v2 ウィンドウ操作権限
│   ├── icons/              # アプリアイコン一式
│   ├── src/
│   │   ├── lib.rs          # CPU 監視・システムトレイ・Tauri コマンド
│   │   └── main.rs         # エントリーポイント
│   ├── Cargo.toml
│   └── tauri.conf.json
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```
