# Orbit

**Windows 与 macOS 的本机多工作环境管理器 · 1.0.0-rc.1**

把一组常用网页、浏览器资料和网络选择保存为一个工作环境。可以并排打开「个人科研」与「课题组」并分别登录同一网站。更换代理保留资料，复制配置则创建全新的资料目录。管理端仅在本机运行，无需注册、付费订阅或 ShareGPT 服务端。

## 选择下载包

| 电脑 | ZIP 文件名后缀 | 完整解压后双击 |
|---|---|---|
| Windows x64 | windows-x64.zip | Start-Windows.cmd |
| Apple 芯片 Mac | macos-arm64.zip | Start-macOS.command |
| Intel Mac | macos-x64.zip | Start-macOS.command |

建议使用 Windows 11 或 macOS 13.5 以上的受支持版本，以及最新稳定版 Chrome、Edge 或 Chromium。Mac 可在「关于本机」查看芯片类型。便携包已经包含 Node.js，无需另装开发环境。此版本没有签名或公证，系统可能会阻止运行。请核对来源和 SHA-256，不要关闭系统安全保护。

1. 先将整个 ZIP 解压到本机可读目录。打开对应启动脚本并保留终端窗口。Orbit 会在日常浏览器中打开本机控制面板。没有自动打开时，复制终端显示的完整本机地址到浏览器，勿将带密钥的链接发给他人。
2. 点击「设置两个空白环境」创建一对测试环境，或从「启动模板」选取 AI 工作台、论文阅读。每个环境可以自定义网址、分组和网络。
3. 打开两个测试环境。可在同一网站分别设置偏好，关窗后重开，确认资料相互独立。站点本身能够设置登录过期时间。
4. 结束时在浏览器退出工作环境，再在管理终端按 Ctrl+C。退出管理端不会强杀浏览器。系统后台驻留会使进程继续显示运行中。

## 管理自己的代理

在「代理库」粘贴授权端点，每行一个。名称和地址之间用空格隔开，名称可省略。示例端口只用于展示格式，需替换为你实际运行的代理。

```text
实验室线路 http://127.0.0.1:7890
备用线路 socks5://127.0.0.1:1080
```

- 支持免认证 HTTP、HTTPS 和 SOCKS5。若上游需要账号或订阅，可用已授权的本机代理客户端管理认证，再登记它提供的本地端口。Orbit 不提供线路和账号，也不接收代理密码。
- 基础检查只验证 HTTP 的 TCP 连接、HTTPS 的 TLS 或 SOCKS5 的免认证握手。手动确认「验证出口」后，管理端通过指定线路访问 api.ipify.org 获取它观察到的公网 IP。该服务会看到出口地址。结果不写入配置。两个端口可能共用同一出口。
- 「跟随系统」允许按操作系统设置直连。指定线路预检失败时阻止本次启动。浏览器固定代理不覆盖所有协议、系统连接或浏览器内部例外。需要强制出站策略的场景应由操作系统或网关另行保证。
- 换线、编辑已使用的代理和切换浏览器前，请先关闭相应工作环境。相同线路可以分配给多个环境，移除前必须先换绑，包括归档环境。

## 环境与资料

- 支持搜索、状态和分组筛选、跨页选择、创建与批量启动、聚焦和请求关闭、归档与恢复。每次最多创建 30 个、启动 10 个、导入 100 条代理。并发上限取决于内存和浏览器负载。保存的环境数量不按套餐计费。
- 每个环境使用独立的 Chromium 用户数据目录。操作系统用户、硬件和网络仍可能共享。应用不伪造设备身份。可保存自定义启动模板，模板不继承登录态和代理。
- 运行状态按进程号估算。窗口操作只处理本次启动且能确认归属的窗口。出现多窗、权限不足、浏览器转交实例或管理端已重启时需手动处理。macOS 关闭窗口可能需要辅助功能权限，用户可以不授予权限。
- Chrome、Edge 与 Chromium 的资料格式可能不兼容。切换浏览器后请新建环境，避免多个浏览器交替写入同一目录。
- 资料默认位于用户主目录的 `.orbit-workspaces`。`orbit.json` 是当前配置，`orbit.json.prev` 是上一次成功保存的快照，`profiles/<UUID>` 是浏览器数据。归档保留资料。请保护系统账户和整个数据目录。
- 「备份与恢复」只导出环境定义、分组、模板、网址和代理地址。**不会导出网页登录状态、Cookie、浏览器密码、使用记录或进程号。** 文件为明文，切勿将带令牌的网址存作启动页或公开分享配置。仅从可信文件恢复，导入前先看预览，导入后先检查网址与网络。导入创建新副本，同地址线路复用本机记录。
- 启动时若提示主配置损坏，先退出管理端，把整个资料目录复制到可信位置。保留原文件，将有效的 `orbit.json.prev` 复制为 `orbit.json` 后重开。没有有效副本时，保留原目录，用新的空目录作为 `ORBIT_HOME` 并导入之前导出的配置。
- 从 0.1 升级会沿用已有独立环境数据。不要把 `ORBIT_HOME` 指向 ShareGPT、日常 Chrome 资料或团队共享目录。

## 运行源码与质量检查

使用本地 Node.js 22.12 及以上版本。程序没有第三方 npm 运行依赖，测试 TLS 需要 OpenSSL。为开发和验收设置独立的 `ORBIT_HOME`，自定义浏览器可通过 `ORBIT_BROWSER` 指向可信可执行文件的绝对路径。

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run perf
npm start
```

`node server.mjs --no-open` 只启动管理端。浏览器集成验收和打包另需 Python 3.11 或更高版本，推荐 3.12。以下命令从仓库根目录运行。

```sh
python -m pip install -r perf/requirements.txt
python -m playwright install chromium
python e2e/run.py
python optional/isolation.py
python perf/browser.py --rounds 5 --output artifacts/browser.json
python packaging/build.py
python packaging/verify.py
```

## 工程索引

下列文件位于源码仓库。便携包只包含使用所需文件。当前为候选版，目标系统验收和发布状态见测试报告。

| 阅读顺序 | 文件 |
|---|---|
| 产品范围和验收编号 | [需求规格](docs/requirements.md) · [技术设计](docs/architecture.md) · [历史调研](docs/research-0.1.md) |
| 使用与安全 | [代理](docs/proxy.md) · [窗口控制](docs/lifecycle.md) · [数据边界](SECURITY.md) |
| 工程协作 | [开发流程](CONTRIBUTING.md) · [实施与待验收事项](docs/delivery.md) · [版本变更](CHANGELOG.md) |
| 测试与发布 | [验收报告](docs/verification.md) · [界面测试](docs/e2e.md) · [并发基准](docs/browser-bench.md) · [打包](docs/packaging.md) |
