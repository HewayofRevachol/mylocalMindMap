# MindMap Local Android（阅读与记背伴侣）

纯原生 Android 离线阅读与记背应用（Kotlin + Jetpack Compose + Material 3 + Room），面向竖屏单手阅读、主动遮罩通读、短期速背（Cram）与 FSRS 碎片化复习，通过局域网 Wi-Fi 与 PC 端无损双向同步。

## 构建与安装（Xiaomi HyperOS 3 / Android 8.0+）

1. **Android Studio 直接打开**：在 Android Studio 中打开本目录 `android/`，连接小米手机（开启 USB 调试）点击 Run 即可安装。
2. **命令行构建 R8 优化版 Release APK（推荐装机，120Hz 最流畅）**：
   ```powershell
   $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
   $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
   cd android
   .\gradlew.bat testDebugUnitTest assembleRelease
   ```
   产物位置：`android\app\build\outputs\apk\release\app-release.apk`（复用 debug 签名，可直接覆盖安装保留本地数据）

## 与 PC 端双向同步方式（支持 USB / Wi-Fi / 离线包）

### 方式 A：USB 数据线一键直连（免 Wi-Fi、免防火墙，推荐）
1. 手机开启「USB 调试」并通过数据线连接电脑（首次请在手机上点击「允许 USB 调试」）。
2. PC 端启动 `start.bat`，点顶栏 **「📱 手机同步」 → 「一键建立 USB 通道」**（自动通过 `adb reverse` 打通 `127.0.0.1:18428` 并显示 6 位配对码）。
3. 手机端打开 **MindMap Local → 同步**：首次点 **「🔌 检测 USB 直连」** 并填入 6 位配对码即可完成绑定；后续插线后直接点 **「立即双向同步」**（App 会自动优先走 USB 通道，未插线时自动回退局域网 Wi-Fi）。

### 方式 B：局域网 Wi-Fi 无线同步
1. PC 端点击 **「📱 手机同步 → 开启同步」**，允许 Windows 防火墙放行 `18428` / UDP `18429`。
2. 手机与 PC 同 Wi-Fi 下点 **「🔍 发现 Wi-Fi PC」** 并输入 6 位配对码即可绑定与一键同步。

### 方式 C：USB 离线文件同步包（免开 USB 调试）
* PC 端在同步弹窗点 **「导出同步包」** 得到 `mindmap-sync-bundle.json`，数据线拷贝至手机后在同步面板点 **「导入同步包」**；手机刷题后点 **「导出复习进度」** 拷回 PC 点 **「导入手机进度」** 即可无损合并。
