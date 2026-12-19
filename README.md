# Orbit

<p align="center">
  <strong>本机优先的浏览器工作环境管理器</strong><br>
  为不同项目保存独立浏览器资料、启动页和网络线路，不需要账号、不需要云端订阅。
</p>

<p align="center">
  <a href="https://github.com/Sjeary/Orbit/actions/workflows/quality.yml"><img src="https://github.com/Sjeary/Orbit/actions/workflows/quality.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2f6feb.svg" alt="MIT License"></a>
  <a href="https://github.com/Sjeary/Orbit/issues"><img src="https://img.shields.io/github/issues/Sjeary/Orbit" alt="Issues"></a>
  <a href="https://github.com/Sjeary/Orbit/stargazers"><img src="https://img.shields.io/github/stars/Sjeary/Orbit" alt="Stars"></a>
</p>

<p align="center">
  <img src="docs/images/orbit-overview.svg" alt="Orbit 工作环境列表界面示意图" width="920">
</p>

> 当前版本是 `1.0.0-rc.4` 候选版。Orbit 适合个人本机使用和源码协作，**不伪造设备指纹、不提供操作系统级隔离，也不是云端团队浏览器**。

## 为什么做 Orbit

当你需要为不同项目分别保存登录状态、启动页和网络设置时，日常浏览器窗口很快会变得难以管理。Orbit 把它们整理成可以启动、复制、归档、备份和恢复的本机工作环境。

它追求的是可解释、可回退的本机工具，而不是把浏览器资料上传到某个账号体系里。

## 功能概览

| 能力 | 说明 |
| --- | --- |
| 独立环境 | 每个环境使用独立 Chromium 资料目录，复制环境不会复制登录状态 |
| 浏览器保护 | Windows 默认核验官方 Chrome / Edge 的签名、产品和发布者；独立 Chromium 可锁定 SHA-256 |
| 代理库 | 支持 HTTP、HTTPS、SOCKS5，导入预览、重复识别、到期、停用、基础检查和显式出口验证 |
| 批量管理 | 搜索、分组、标签、分页、跨页选择、批量启动、关闭、换线、归档和窗口排列 |
| 保护与恢复 | 启动前出口保护、配置快照、导入预览、多步撤销/重做、损坏配置的保守恢复 |
| 桌面交付 | Windows 托盘和按用户安装器；Windows x64、macOS Apple 芯片和 Intel 包构建流程 |

## 安全边界

Orbit 是本机工具，管理端只绑定回环地址。它不会替你解决所有浏览器隐私问题，也不会改变操作系统、硬件、字体、扩展或网站行为带来的识别特征。

- 浏览器资料、Cookie、密码和登录状态留在本机，不进入配置备份。
- 代理地址、启动页、标签和分组以明文保存在本机配置中。
- 代理线路必须来自你有权使用的服务。Orbit 不提供代理，也不绕过网站验证、访问控制或风控。
- 便携包目前未签名。下载或自行构建后请核对来源、SHA-256 和包内许可。

完整边界见 [安全说明](SECURITY.md)，网络功能见 [代理设计](docs/proxy.md)。

## 快速开始

### 从源码运行

要求：Node.js `22.12+`，以及来自可信渠道的 Chrome 或 Edge。

```sh
git clone https://github.com/Sjeary/Orbit.git
cd Orbit
npm ci --ignore-scripts
npm start
```

启动后管理端只在本机打开。需要使用独立 Chromium 时，请先阅读 [浏览器信任和验证说明](SECURITY.md)。

### 构建便携包

构建脚本会使用锁定的 Node.js 运行时归档，并在离线模式下拒绝隐式下载：

```sh
python packaging/build.py --target windows-x64 --offline
python packaging/verify.py --target windows-x64
```

三平台构建、原生启动和测试由 [GitHub Actions](https://github.com/Sjeary/Orbit/actions) 负责。源码压缩包不是已经构建好的安装程序；正式下载请以 [Releases](https://github.com/Sjeary/Orbit/releases) 为准。

## 质量门槛

每次提交至少应通过：

```sh
npm run check
npm test
npm run perf
python e2e/run.py
```

当前本机验收包含 Chrome / Edge UI 流程、资料隔离、代理失败关闭、批量启动、窗口操作、配置恢复和管理端压力测试。自动化结果不代表每种网站、代理服务或操作系统环境都已验证。

## 开源协作

Orbit 使用 [MIT License](LICENSE)。欢迎提交可复现的错误报告、文档改进和小范围功能改动：

1. 先搜索[已有议题](https://github.com/Sjeary/Orbit/issues)。
2. 新问题请提供版本、操作系统、浏览器、最短复现步骤和脱敏日志。
3. 网络问题不要上传真实代理地址、认证信息、Cookie、启动链接或浏览器资料。
4. 功能改动请附测试或说明为什么无法自动化验证。

- [贡献指南](CONTRIBUTING.md)
- [安全报告说明](SECURITY.md)
- [变更记录](CHANGELOG.md)
- [需求与验收基线](docs/requirements.md)
- [技术设计](docs/architecture.md)
- [发布与打包](docs/packaging.md)

## 项目状态

Orbit 目前仍是候选版。优先级是稳定性、可恢复性和本机数据边界，而不是快速堆叠网站自动化功能。后续会先完善：

- 更完整的 Windows / macOS 桌面手工验收记录
- 安装包签名、公证和可复核的 Release 流程
- 更多代理类型的兼容性测试，而不是默认假设所有服务都相同
- 更清楚的错误恢复指引和可导出的脱敏诊断信息

如果这个方向对你有用，欢迎给项目点 Star、提交实际复现问题，或带着测试加入改进。

## 许可证

MIT © Sjeary and Orbit contributors。便携包内置的 Node.js 及其组件适用各自的许可，详见包内 `runtime/LICENSE.txt`。
