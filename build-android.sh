#!/usr/bin/env bash
# ============================================================
# Android 构建：产出已签名的通用 APK（arm64）
# 用法：./build-android.sh
#
# 一次性准备（与 WSL 中已完成的相同，见 README「Android」一节）：
#   sudo apt install -y openjdk-21-jdk-headless unzip
#   # Android SDK cmdline-tools + platform/build-tools/NDK 27
#   rustup target add aarch64-linux-android armv7-linux-androideabi \
#                    i686-linux-android x86_64-linux-android
#   # 签名：仓库不含密钥。用 keytool 生成自己的 keystore，
#   # 并创建 src-tauri/gen/android/keystore.properties（见 README「Android 签名」）
#
# 注意：WSL 终端后台任务有 10 分钟上限，gradle 首次构建可能超时，
#       需要用 setsid 脱离运行（见下）。
# ============================================================
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$HOME/android-sdk/cmdline-tools/latest/bin:$PATH"
# nvm 安装的 node/npm
[ -d "$HOME/.nvm/versions/node" ] && export PATH="$HOME/.nvm/versions/node/$(ls ~/.nvm/versions/node | head -1)/bin:$PATH"
export ANDROID_HOME="$HOME/android-sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.0.12077973"

npm install

# 正常机器直接：
#   npx tauri android build --apk
# WSL / 有超时限制的环境用（构建完成自动写入日志）：
if [ "${1:-}" = "--detached" ]; then
  setsid nohup npx tauri android build --apk --target aarch64 > /tmp/tauri_android.log 2>&1 < /dev/null &
  echo "已在后台构建，查看进度：tail -f /tmp/tauri_android.log"
  exit 0
fi
npx tauri android build --apk --target aarch64

echo
echo "构建完成，APK 产物："
find src-tauri/gen/android -name "*.apk" | xargs ls -la 2>/dev/null
