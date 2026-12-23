# Orbit 候选版打包与校验

当前基线为 `1.0.0-rc.4`。文件名中的 `<版本>` 取自 `package.json`，不带标签前缀 `v`。每批候选文件包含以下四个程序包和一份 `SHA256SUMS.txt`。请按[交付清单](delivery.md)验收，已测批次见[分批记录](verification.md)。

| 目标 | 文件名 | 启动方式 |
|---|---|---|
| Windows x64 安装版 | `Orbit-<版本>-windows-x64-Setup.exe` | 确认按用户安装，使用带版本号的快捷方式启动托盘 |
| Windows x64 便携版 | `Orbit-<版本>-windows-x64.zip` | 完整解压后双击 `Start-Windows.cmd` |
| Apple 芯片 Mac | `Orbit-<版本>-macos-arm64.zip` | 完整解压后双击 `Start-macOS.command` |
| Intel Mac | `Orbit-<版本>-macos-x64.zip` | 完整解压后双击 `Start-macOS.command` |

四个包均内置 Node.js 24.24.0。使用仍获支持且符合浏览器要求的系统，参考 [Node 24 平台基线](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list)。Windows 建议使用 Windows 11 和官方 Chrome 或 Edge，macOS 13.5 起另支持 Chromium。Linux 仅做回归测试。

**先核对来源和摘要。** CI 的 Orbit 安装器和托盘程序默认未签名，便携包未签名，Mac 包未公证。上游 Node 的签名只覆盖上游运行时。遇到系统拦截请停止并核实来源，保留系统防护，参见 [Apple 应用安全说明](https://support.apple.com/en-us/102445)。

## 启动、升级与恢复

- **便携包**　完整保留 `app/`、`runtime/` 和启动脚本。Mac 使用系统归档实用工具保留可执行位。保留终端窗口，若面板未自动打开，在本机浏览器使用终端显示的完整链接，勿转发。关闭工作环境后按 Ctrl+C 停止管理端。
- **Windows 安装版**　Setup 将文件校验后安装到 `%LOCALAPPDATA%\Programs\Orbit\<版本>`，创建桌面和开始菜单快捷方式。同版本目录已存在时拒绝覆盖。双击托盘图标重新打开面板，右键查看版本或退出。有工作环境运行或请求未结束时，先处理再退出。移除某版本时退出程序，仅移除对应程序目录和快捷方式。
- **离线升级**　便携版和安装版默认共用主目录下的 `.orbit-workspaces`，可用 `ORBIT_HOME` 指向独立测试目录。关闭全部工作环境和管理端，完整备份资料目录，再并排安装或解压新版本。保留旧程序。新版首次改写旧版配置前会保留 `orbit.json.before-<新版本>`，同名快照存在时不覆盖。再次升级前仍须单独备份。
- **回退**　退出新版本并另存现有资料，选取与旧版匹配的升级前备份或已核对的版本快照，复制为 `orbit.json`，再启动旧程序。核对环境、代理、浏览器和启动保护。配置回退会丢失之后的设置变更，不回滚浏览器资料。旧版可能无法执行新代理规则。
- **配置损坏**　`orbit.json.prev` 保存上次写入前的配置。先退出所有环境并备份。Windows 托盘版在副本有效且未检测到占用时才提示恢复，取消应保持原件不变，确认后保留 `orbit.json.damaged-<随机编号>`。没有有效副本时保留原目录，在空白测试目录核对已有备份。配置导出不含登录态。

## 构建便携包

在干净检出的仓库根目录使用 Python 3.11+，CI 使用 3.12。打包脚本只依赖标准库。首次通过 HTTPS 获取锁定的官方归档，缓存到 `.cache/orbit-node/`。缓存齐全时可给构建命令加 `--offline`，缺少归档会失败。用 `--cache <目录>` 指向存放官方原名归档的目录。

任意构建机可交叉生成全部 ZIP 并离线校验，以下命令不会运行目标程序或生成安装器。

```sh
python packaging/build.py
python packaging/verify.py
```

单平台 CI 使用独立的根目录 `dist/`。以 Windows 为例，两种 Mac 分别替换为 `macos-arm64` 和 `macos-x64`。

```sh
python packaging/build.py --target windows-x64
python packaging/verify.py --target windows-x64
python packaging/smoke.py --target windows-x64
```

每次构建只为本次选择的 ZIP 写入清单，旧文件不会自动删除。使用新目录，避免在同一目录依次构建三次。仅 `build.py`、`verify.py` 支持自选便携包输出目录，`smoke.py` 和 `windows.py` 读取仓库根目录的 `dist/`。

`verify.py` 核对 ZIP 摘要、路径全集、重复项、权限、CRC、逐文件 SHA-256、架构头、许可、清单及检出源码。固定文件顺序、时间戳与换行后，重现相同字节仍需考虑 Python 与 zlib 版本。原生 `smoke.py` 先核对系统和架构，再解压至含中文及空格的路径。分别使用内置 Node 和启动脚本以 `--no-open` 启动，检查回环页面、创建、落盘、导出、代理预览、撤销和重做。两次使用独立资料目录。

## Windows 安装器

Windows x64 完成上述三个步骤后运行以下命令。构建机需要 .NET Framework 64 位 C# 编译器 `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 和 Windows 窗体、快捷方式支持。

```powershell
python packaging/windows.py
```

脚本复核 Windows ZIP，编译托盘程序并将其和该 ZIP 嵌入 Setup。临时目录测试覆盖安装文件摘要、保留旧目录、拒绝同版覆盖、临时菜单快捷方式、托盘与管理端通信、正常退出、损坏配置恢复和篡改拒绝。成功后将 Setup 摘要写入原清单。启动器作为 `Orbit.exe` 随 Setup 安装，不再额外输出 `*-Desktop.exe`。真实桌面、开始菜单、系统提示及跨版本数据回退另行验收。

签名仅在有授权证书的受控 Windows 主机上执行。以下命令替换上面的默认构建，环境变量只提供当前用户 `Cert:\CurrentUser\My` 中证书的 40 位十六进制 SHA-1 指纹。脚本使用 SHA-256 分别签署并验证启动器和 Setup，未配置时间戳服务。私钥、证书文件和密码不要放进仓库、普通 Actions 或日志。

```powershell
python packaging/windows.py --certificate "$env:ORBIT_CERT_THUMBPRINT"
```

签名改变文件字节。必须重新核对最终摘要、签名身份和安装结果，不能复用未签名构建的结论。Mac 当前仅生成 ZIP，正式分发所需的签名、公证和干净机器验证见 [REL-14](delivery.md)。

## 候选文件复核

从**同一次运行**下载并分别解开三份 `candidate-<平台>` 制品，在仓库旁的 `../incoming/` 下保留这三个同名目录。每个目录包含对应 ZIP 和原始 `SHA256SUMS.txt`，Windows 还包含 Setup。不要混入外层下载归档、测试报告或启动器副本。使用同一提交的源码和全新输出目录。把下载文件和汇总目录放在仓库外，避免误提交。

```sh
python packaging/test_candidate.py
python packaging/candidate.py --incoming ../incoming --output ../checked
python packaging/candidate.py --output ../checked
```

第一条使用离线样本测试拒绝条件。第二条按平台核对文件名和原始摘要，重新验证每个 ZIP，检查 Setup 的 x64 PE 头和内嵌 ZIP 字节，合并四行摘要。第三条复查已经汇总的五个文件。缺项、多项、摘要重复、版本错误或载荷不一致均应停止。此处只核对文件字节，不解析 .NET 资源表。发行身份与实际安装结果需另行验证。

单独下载某个文件时，使用可信渠道的同批清单逐字比对文件名和 SHA-256。Windows 可用以下命令。

```powershell
Get-FileHash -Path ..\checked\*.zip, ..\checked\*-Setup.exe -Algorithm SHA256
```

macOS 上可在包含全套文件的目录中执行 `shasum -a 256 -c SHA256SUMS.txt`。工作流触发条件与维护者复核步骤见[发布流程](../CONTRIBUTING.md#发布)。

## 来源与完整性

使用 [Node.js 官方 v24.24.0 发布目录](https://nodejs.org/dist/v24.24.0/) 下的 Windows x64 ZIP、macOS arm64 和 x64 tar.gz。构建仅取原版可执行文件与完整 LICENSE，保留 Node 及随附组件的许可声明。运行时及许可在 `runtime/`，应用源码和三个静态文件在 `app/`，`manifest.json` 列出来源、平台、版本和各文件的 SHA-256。源码只选取根目录非测试的公开运行模块、三个界面文件、package.json、README 及存在的 LICENSE 或 NOTICE。请勿把私有脚本放入根目录的 .mjs 文件。

锁定版本时已用 [Node.js 发布密钥](https://github.com/nodejs/release-keys) 校验官方 [SHA-256 清单](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt) 的[分离签名](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt.sig)，指纹为 `5BE8A3F6C8A5C01D106C0AD820B1A390B168D356`。`packaging/node.lock.json` 固定了版本、清单摘要、签名指纹、三个归档和包内运行时与许可的 SHA-256。每次构建先校验归档，再校验提取的两个文件。更新运行时要重新验证新清单的签名与签名者、重新计算并审核锁文件，不能用未经核查的下载结果自动改写散列。

可在独立临时目录按下列方式复核当前清单。请把公钥指纹与上方发布密钥项目公布的维护者名单独立对照。

```sh
base=https://nodejs.org/dist/v24.24.0
curl -fsSLO "$base/SHASUMS256.txt"
curl -fsSLO "$base/SHASUMS256.txt.sig"
curl -fsSL https://raw.githubusercontent.com/nodejs/release-keys/HEAD/gpg/pubring.kbx -o pubring.kbx
gpg --homedir "$(mktemp -d)" --no-default-keyring --keyring "$PWD/pubring.kbx" --status-fd 1 --verify SHASUMS256.txt.sig SHASUMS256.txt
```
