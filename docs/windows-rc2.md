# Orbit 1.0.0-rc.2 Windows 实测

## 使用建议

这台电脑上首选官方 Chrome。已验证其启动、单独关闭、换线重开和批量关闭。Edge 新建窗口时遇到需要用户处理的弹窗，这会阻止自动关闭。Orbit 提示先处理弹窗。用户可以手动操作，或确认只向识别出的弹窗发送关闭请求，再重试。敏感账号先用独立测试环境验证，不要向代理服务提供浏览器密码或备份文件。

Orbit 桌面包本身尚未发行签名，Windows 可能提示未知发布者。打包使用的 Node 可执行文件经 Windows 验签，发布者为 OpenJS Foundation。软件的启动检查核对浏览器可执行文件。网站仍可能要求重新登录或二次验证。

最终 Windows 包的 SHA-256 为 `433411bb4e015fd6678521639abddf30405430497e420e1582a397ae1d3f3dc1`。已从这个压缩包解压应用代码和 Node 24.24.0，在两款浏览器上复测下表中的真实窗口流程。Edge 测试明确请求关闭临时测试环境中的附属弹窗，正常使用时由用户单独确认。

## 已完成的测试

| 范围 | 实测结果 |
|---|---|
| 源码 | Windows x64，Node 24.14.0，Python 3.12.4。77 项中通过 74 项，3 个非 Windows 用例跳过，无失败 |
| Chrome 159.0.8154.60 | Windows 报告签名有效，发布者 Google LLC。18 条界面流程通过 |
| Edge 158.0.4370.45 | Windows 报告签名有效，发布者 Microsoft Corporation。18 条界面流程通过 |
| 真实 Chrome 窗口 | 通过管理端 API 创建两个独立环境并分配回环代理，收到同源网页回执。单独关闭 A 后 B 仍运行。把 A 换到 B 的线路再开，收到 A 原有 Cookie 和 localStorage。批量正常关闭通过 |
| 真实 Edge 窗口 | 两个环境均启动并通过回执验证。Edge 的附属弹窗使主窗口不可操作。显式请求关闭已识别的弹窗后，单窗关闭、换线保留 Cookie 和 localStorage、批量退出均通过 |
| 断线与重开 | 两款浏览器分别完成同源双环境回归。换线保留本环境的持久化测试数据。断开 A 的监听和已接收的连接后，A 返回 ERR_PROXY_CONNECTION_FAILED，B 正常，直连对照服务未收到页面请求 |
| 并发 | 两款浏览器分别以无头模式运行 2、5、10 个环境，各一轮。全部重开并校验持久化数据。10 环境各有 9 个不受单条故障影响，直连对照均为 0 |
| 网络 | 系统发现 1 个回环 HTTP 端点，TCP 连接成功。单独通过该端点向 AdsPower 官网发送 HTTPS HEAD，代理 CONNECT 和目标站均返回 200，证书校验成功。未使用私人账号，未通过真实回显服务查询公网 IP |
| 线路验证 | 本地 TLS 测试覆盖 HTTP、HTTPS、SOCKS5 隧道，错误证书、非预期响应、超时、拒绝和断线。启动保护验证采用受控结果，未测试第三方服务可用率 |
| 管理端 | 1,000 个保存的环境，40 个样本。读取状态、编辑落盘、预览导入的 P95 分别为 3.932、13.177、13.854 毫秒 |
| 便携包 | 包内文件、清单、许可证、Node 摘要和平台校验通过。在中文和空格路径解压后，内置运行时和命令脚本分别通过回环服务、创建、持久化与导出测试 |

界面测试运行真实管理端、前端和落盘代码，窗口操作和外网接口由测试替身执行。无头并发测试运行实际浏览器与 Orbit 生成的参数。它们与人工桌面使用的负载不同。单轮测试不能证明长期无故障或任意网站下的性能。断线测试只覆盖测试网页，不覆盖所有系统流量。

## 复测命令

按 [README](../README.md) 准备依赖。将 `ORBIT_TEST_CHROME` 指向待测的官方浏览器程序运行 Python 测试。原生桌面测试要求系统标准安装路径，运行时打开临时窗口，使用本地合成网页，不会接管日常浏览器。`--interactive` 可在继续测试之前留出时间，由测试者处理浏览器自身的对话框。在其他桌面环境下的前台窗口切换、macOS 和签名发行均需独立验收。

```powershell
npm.cmd run check
npm.cmd test
npm.cmd run perf
python e2e/run.py
python optional/isolation.py
python perf/browser.py --rounds 1 --output artifacts/browser.json
node e2e/desktop.mjs chrome
node e2e/desktop.mjs edge --interactive
python packaging/build.py --target windows-x64
python packaging/verify.py --target windows-x64
python packaging/smoke.py --target windows-x64
```

## 功能覆盖与待办

与 [AdsPower 产品说明](https://www.adspower.com/) 对照，本版重点覆盖本机环境、启动模板、独立网页存储、代理绑定与批量管理。可用线路依赖用户拥有的代理或本机客户端，当前没有随包赠送的公网 IP。上游口令由已有客户端管理。环境之间仍共享操作系统和硬件。

后续工作包括原生认证代理凭据管理、多设备加密同步、团队权限和审计、扩展管理、窗口同步、自动化任务和对外开发接口。当前没有定制指纹浏览器内核，也没有测试网站对账号的风险判断。已有版本导出的配置按定义恢复，不迁移登录会话。含标签的第 2 版备份应使用 rc.2 或更新版本恢复。
