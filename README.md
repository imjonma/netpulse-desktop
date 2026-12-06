# NetPulse Desktop

轻量级 **macOS 原生桌面端实时网络监测与平台风控评估工具**（基于 Swift `WKWebView` + 零外部依赖 Node.js 后端）。

参考 [ping0.cc](https://ping0.cc/)、[ipleak.net](https://ipleak.net/)、[browserleaks.com/dns](https://browserleaks.com/dns)、[ipcheck.ing](https://ipcheck.ing/) 与 [cleanip.io/who-am-i](https://cleanip.io/who-am-i) 的核心检测维度，聚焦「一屏一眼看清出口 IP 质量与主流平台使用风险」。

---

## 核心特性

- **5 维开箱即用交叉仲裁引擎**（消除单一风控源误杀）：
  - **`ipleak.net`**：比对注册国与使用国，识别 **原生 IP / 广播 IP**
  - **`ip-api.com`**：识别住宅 ISP、机房 IDC 与代理标记
  - **`proxycheck.io`**：商业风控指数参考（0–100）
  - **DNSBL 实时黑名单**：标准 DNS 反向查询 `Spamhaus`、`SpamCop`、`Barracuda`
  - **PTR / ASN 语义分析**：识别家宽与公有云域名特征
- **商业级风控 Key 扩展（可选，自动打码保护）**：
  - 内置常见免费风控平台入口：**AbuseIPDB**（1000 次/天）、**IPQualityScore**（5000 次/月）、**ProxyCheck.io**
  - 支持在「其他」中自由添加任意第三方风控 API（支持 `{ip}` / `{key}` 占位符与 URL/Header/Bearer 认证）
- **重点平台使用风险初判**：
  - 默认评估 **Google、GitHub、ChatGPT、Claude、X (Twitter)** 的实时连通延迟与风控等级
  - 支持 **+ 自定义平台**，自由添加任意站点并设置风控严格度
- **macOS 顶部菜单栏 + 下拉 Popover 小窗**：
  - 顶部栏极简实时显示：`🇺🇸 ↓128K/s ↑24K/s 🟢`（IP 国旗 + 每秒实时下行/上行网速 + 共享评级小图标）
  - **IP 变更红色警告**：出口 IP 变化时网速区域立即标红提醒
  - 点击图标弹出紧凑卡片式 `NSPopover` 小窗，支持直接查看概况、切换开机自启或进入完整主窗口
- **代理端口对齐 & 指定 IP 查询**：
  - 自动读取 macOS 系统代理，也可手动指定本地代理端口（如 `7890` / `7897`）以对齐浏览器出口
  - 支持输入任意指定 IPv4/IPv6 地址进行独立风控检测

---

## 目录结构

```text
netpulse-desktop/
├── server.mjs                 # 零依赖 Node.js 诊断与 API 后端
├── public/
│   ├── index.html             # 单屏极简风控主界面
│   ├── popover.html           # 顶部栏下拉卡片小窗
│   ├── styles.css
│   └── app.js
├── macos/
│   ├── NetPulseApp.swift      # macOS 原生 WKWebView + 状态栏 + Popover 宿主
│   ├── gen_icon.swift         # 矢量应用图标生成器
│   └── Info.plist
├── build_app.sh               # 一键生成图标、编译打包与签名脚本
├── package.json
├── LICENSE
└── .github/workflows/ci.yml   # macOS GitHub Actions CI
```

---

## 快速开始

### 环境要求
- macOS 13+（内置 `swiftc`、`sips`、`iconutil`、`codesign`）
- Node.js >= 20

### 1. 一键打包 macOS 桌面应用
```bash
git clone https://github.com/imjonma/netpulse-desktop.git
cd netpulse-desktop
npm run build:mac
open NetPulse.app
```
如需放到桌面使用：
```bash
cp -R NetPulse.app ~/Desktop/NetPulse.app
```

### 2. 仅运行本地 Web 服务（开发调试）
```bash
npm start
# 访问 http://127.0.0.1:18472
```

---

## 隐私与安全说明
- 所有配置（代理端口、风控 API Key、自定义平台）均保存在用户本地 `~/.netpulse-config.json`，不会上传至任何第三方中转服务器。
- 前端 Key 输入框全程采用密码掩码（`type="password"`）与脱敏占位符，接口不返回明文密钥。

## License
[MIT](LICENSE)
