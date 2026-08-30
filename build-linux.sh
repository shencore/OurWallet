#!/usr/bin/env bash
# ============================================================
# Linux (Ubuntu/Debian) 构建：产出 .deb 安装包与裸二进制
# 用法：./build-linux.sh
# 依赖（一次性安装）：
#   sudo apt update
#   sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
#       libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
#   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
#   （Node.js 与 npm 也需要）
# ============================================================
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"

npm install
npx tauri build --bundles deb

echo
echo "构建完成，产物在："
ls -la src-tauri/target/release/bundle/deb/*.deb
echo "安装：sudo apt install ./src-tauri/target/release/bundle/deb/OurWallet_1.0.0_amd64.deb"
