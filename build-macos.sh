#!/usr/bin/env bash
# ============================================================
# macOS 构建：产出 .app / .dmg
# 用法：./build-macos.sh
# 一次性准备：
#   1. 安装 Xcode Command Line Tools:  xcode-select --install
#   2. 安装 Homebrew https://brew.sh 后：
#        brew install node
#   3. 安装 Rust:  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# ============================================================
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

npm install
npx tauri build

echo
echo "构建完成，产物在："
ls -la src-tauri/target/release/bundle/dmg/*.dmg
echo "裸 .app：src-tauri/target/release/bundle/macos/OurWallet.app"
