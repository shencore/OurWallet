<div align="center">

# 💰 OurWallet · 家庭记账

**一款四平台、纯本地、无联网的家庭记账应用**

Windows · macOS · Linux · Android · 数据永远在你自己的设备上

[下载最新版本](https://github.com/shencore/OurWallet/releases) · [问题反馈](https://github.com/shencore/OurWallet/issues) · [License: MIT](LICENSE)

</div>

---

## ✨ 为什么是 OurWallet

市面上的记账软件要么要登录、要么要联网同步、要么塞满广告。OurWallet 反其道而行：

- **🔒 数据 100% 本地**：一本 SQLite 数据库躺在你的设备里，代码里没有任何一行联网逻辑，没有账号体系，没有埋点
- **📦 极小**：桌面安装包约 3MB（使用系统自带 WebView，不捆绑浏览器内核），Android APK 约 9.7MB，Windows 绿色单文件约 5.7MB
- **👴 老人友好**：手机端「编辑模式」防误触（默认关闭，浏览时无任何可误点的按钮）、16px 大字日期、金额按元显示
- **📚 多账本**：每个家庭成员（或每类资产）一个账本，独立颜色与排序，汇总视图一键切换
- **📊 统计分析**：按账本/年份/月份汇总，柱状图展示
- **📤 Excel 导入导出**：标准格式互通，既是备份也是跨设备搬运数据的通道
- **🖥 一套代码，四个平台**：Tauri 2 + 原生 HTML/CSS/JS，业务逻辑全部在前端，Rust 侧仅百行壳代码

> OurWallet 由一个 pywebview 单文件 Python 原型演化而来，2026 年用 Tauri 2 重写并开源。

## 📥 下载安装

到 [Releases](https://github.com/shencore/OurWallet/releases) 下载对应平台产物：

| 平台 | 文件 | 说明 |
|---|---|---|
| Windows 10/11 | `OurWallet.exe` | 绿色单文件，双击即用（CRT 静态链接，无需 VC++ 运行库；Win10 如提示缺少 WebView2 Runtime 按提示安装一次即可，Win11 自带） |
| Android | `OurWallet.apk` | arm64 通用版，允许「安装未知应用」后直接安装 |
| Ubuntu / Debian | `OurWallet_amd64.deb` | `sudo apt install ./OurWallet_amd64.deb`，自动补齐 WebKit 系统依赖 |
| macOS | `OurWallet.dmg` | Apple Silicon；首次打开如提示无法验证，右键 → 打开，或 `xattr -cr OurWallet.app` |

## 📁 数据存放在哪

| 平台 | 路径 |
|---|---|
| Windows | `%APPDATA%\com.shencore.ourwallet\accounting.db` |
| macOS | `~/Library/Application Support/com.shencore.ourwallet/accounting.db` |
| Linux | `~/.config/com.shencore.ourwallet/accounting.db` |
| Android | 应用私有目录（用应用内「导出 Excel / 备份数据库」取回） |

- 应用内「备份数据库」会把 `.db` 文件复制到你选择的位置；「导出 Excel」生成人类可读的表格
- 跨设备迁移：导出 → 拷贝到另一台设备 → 导入，全程不需要网络
- Android 的文件选择/保存自动映射为系统 SAF 对话框

## 📊 Excel 格式

每个账本一个工作表，表头固定为：

```
ID | 账本 | 金额 | 到期日 | 备注 | 分类 | 创建时间 | 更新时间
```

数据行之后是一个空行与「合计」行。导入时自动识别该表头；无表头的表格按
「正数=金额、日期=到期日、文本=备注」尽力识别。判重规则：只与库内已有数据判重，
文件内部的重复行全部导入（支持同一天存入两张相同存单的场景）。

## 🛠 从源码构建

前置（所有平台）：[Node.js](https://nodejs.org) ≥ 18、[Rust](https://rustup.rs)、以及 C 编译工具链。

```bash
git clone https://github.com/shencore/OurWallet.git
cd OurWallet
npm install
```

| 目标 | 命令 | 产物 |
|---|---|---|
| Linux | `./build-linux.sh` | `src-tauri/target/release/bundle/deb/*.deb` |
| Windows | `build-windows.bat`（在 Windows 上） | nsis/msi 安装器 + 单文件 exe |
| Windows（在 Linux 里交叉编译） | 见下方 | 单文件 exe |
| macOS | `./build-macos.sh`（在 Mac 上） | `bundle/dmg/*.dmg` |
| Android | `./build-android.sh` | `gen/android/.../app-universal-release.apk` |

Windows 交叉编译（Linux 主机，一次性 `sudo apt install clang llvm lld mingw-w64`
与 `cargo install cargo-xwin --locked`、`rustup target add x86_64-pc-windows-msvc`）：

```bash
cd src-tauri
WINDRES=x86_64-w64-mingw32-windres RUSTFLAGS="-C target-feature=+crt-static" \
  cargo xwin build --release --target x86_64-pc-windows-msvc
# 产物: target/x86_64-pc-windows-msvc/release/ourwallet.exe
```

Android 一次性环境（JDK 21 + SDK + NDK 27）：

```bash
sudo apt install -y openjdk-21-jdk-headless unzip
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

<details>
<summary>Android SDK 完整安装脚本（约 3GB 下载）</summary>

```bash
mkdir -p ~/android-sdk && cd ~/android-sdk
curl -sL -o cmdtools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q cmdtools.zip && mkdir -p cmdline-tools/latest
mv cmdline-tools/bin cmdline-tools/lib cmdline-tools/NOTICE.txt cmdline-tools/source.properties cmdline-tools/latest/
yes | ~/android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses
~/android-sdk/cmdline-tools/latest/bin/sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0" "ndk;27.0.12077973"
```

</details>

**Android 签名**：仓库不含签名密钥。生成你自己的：

```bash
keytool -genkey -v -keystore signing/ourwallet.keystore -alias ourwallet \
  -keyalg RSA -keysize 2048 -validity 10000
```

然后创建 `src-tauri/gen/android/keystore.properties`（四行：
`storeFile` / `storePassword` / `keyAlias` / `keyPassword`，路径相对 `gen/android/app/`），
gradle 会自动读取并签名 release APK。不配置也能构建，产物为 `-unsigned.apk`。

> `src-tauri/gen/android/` 是 `tauri android init` 的产物，但已包含两处手工定制，
> 若重新 init 需要重做：① `MainActivity.kt` 的系统栏/刘海/键盘 inset 内边距
> （修复安卓 15+ edge-to-edge 下状态栏遮挡）；② `app/build.gradle.kts` 的签名配置读取。

## 🧪 测试

```bash
uv run --with openpyxl --no-project python tests/make_fixtures.py  # 重新生成示例 Excel（已提交，可跳过）
node tests/test_js.cjs    # 业务逻辑：导入/查询/导出/判重（sql.js 后端）
node tests/test_ui.cjs    # jsdom UI 集成：初始化/增删改/窄屏卡片/排序/编辑模式
```

测试数据全部为 `tests/fixtures/` 下的合成示例，仓库不含任何真实数据。

## 🧱 项目结构

```
OurWallet/
├── src/                     # 前端 = 全部业务逻辑（无框架、无打包器）
│   ├── index.html / style.css / ui.js    # 界面与交互（自适应宽窄屏）
│   ├── core.js              # 业务逻辑：账本/记录 CRUD、统计、备份
│   ├── xlsxio.js            # Excel 导入导出（SheetJS，本地内置）
│   ├── bridge.js            # 平台桥接：Tauri 插件 / 浏览器 sql.js 双后端
│   └── vendor/              # 内置的 xlsx.js 与 sql.js（离线可用）
├── src-tauri/               # Tauri 2 壳
│   ├── src/lib.rs           # Rust：数据库迁移、打开数据目录（~100 行）
│   ├── capabilities/        # 插件权限（sql/fs/dialog）
│   └── gen/android/         # Android 工程（含 MainActivity 适配）
├── tests/                   # 测试与示例数据
└── build-*.sh / .bat        # 各平台一键构建脚本
```

**设计要点**：`core.js` 只依赖 `Bridge.select/execute` 这一层薄抽象——
Tauri 环境走 `tauri-plugin-sql`（真 SQLite），浏览器/测试环境走 sql.js（wasm），
同一套 SQL 与业务逻辑双端复用。也因此 `src/` 用任意静态服务器起起来
（`cd src && python3 -m http.server 8642`）就是一个功能完整的纯前端版本（数据存 IndexedDB）。

## 🗺 路线图

- [ ] iOS 版本（Tauri 2 已支持，待真机验证）
- [ ] 深色模式
- [ ] 多语言（当前界面为中文）
- [ ] 桌面端自动更新（tauri-plugin-updater）

欢迎 Issue 与 PR！

## License

[MIT](LICENSE) © 2026 shencore
