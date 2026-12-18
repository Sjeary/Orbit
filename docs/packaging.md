# Orbit 便携包制作与验收

## 选包与启动

便携包自带 Node.js 24.24.0。Windows 使用官方 Chrome 或 Edge，macOS 另支持 Chromium。完整解压 ZIP 后，在解压出的目录中双击启动文件，浏览器会打开本机管理面板。请保留终端窗口。若面板没有自动打开，使用终端显示的本机链接，勿转发。结束后先关闭工作环境，再在终端按 Ctrl+C。

| 系统 | ZIP 文件名后缀 | 双击启动文件 |
|---|---|---|
| Windows x64 | windows-x64.zip | Start-Windows.cmd |
| Apple 芯片 Mac | macos-arm64.zip | Start-macOS.command |
| Intel Mac | macos-x64.zip | Start-macOS.command |

[Node 24 的平台基线](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list)为 Windows 10 或 macOS 13.5 起。请选仍获厂商支持且符合浏览器要求的系统版本。macOS 建议使用系统归档实用工具保留可执行权限。便携指解压运行，用户资料仍保存在主目录下。

Orbit 沿用浏览器作为图形界面，两种双击入口都会显示终端。未制作原生安装器，未给 Orbit 签名或办理 Apple 公证。上游 Node 二进制及其校验记录只覆盖运行时。Windows 或 macOS 可能阻止启动，遇到系统安全警告请停止并核实来源，保留现有保护设置。公开分发前应完成目标系统的签名和安装验收，参阅 [Apple 应用安全说明](https://support.apple.com/en-us/102445)。

## 构建与离线校验

在仓库根目录使用 Python 3.11 或更新版本，脚本只使用标准库。构建机可以是 Linux、macOS 或 Windows。首次构建会通过 HTTPS 从 Node.js 官方发布站下载三个归档，缓存于 `.cache/orbit-node/`。构建脚本不会运行目标平台程序。

```sh
python packaging/build.py
python packaging/verify.py
```

已缓存时可使用下列命令。离线模式缺少归档时会停止。指定自有缓存可追加 `--cache <目录>`，其中直接放置官方原名的 ZIP 或 tar.gz 文件。

```sh
python packaging/build.py --offline
python packaging/verify.py
```

输出位于 `dist/`。每个 `Orbit-<版本>-<平台>.zip` 解压至同名目录，版本读取自 `package.json`。将这三个 ZIP 和同批的 `SHA256SUMS.txt` 一起发布。建议每批使用独立输出目录，旧版本 ZIP 不会被移除。交付前从可信渠道取得摘要并核对整个 ZIP。

```powershell
Get-FileHash .\dist\*.zip -Algorithm SHA256
```

在 macOS 上可用下列命令核对全部包。

```sh
cd dist
shasum -a 256 -c SHA256SUMS.txt
```

### CI 单平台任务

在匹配目标系统的机器上运行 `python packaging/smoke.py --target windows-x64`（Mac 替换为对应目标），核对机器架构后解压到含中文和空格的目录。先直接运行包内 Node，再用随包脚本的 `--no-open` 参数启动第二个独立测试目录。两次均检查页面、回环接口、配置落盘和导出。日志记录包摘要，不记录访问密钥。此检查保留桌面双击、GUI 自动打开、下载隔离标记和原生系统提示的人工验收。

设置各自的 `--target` 和输出目录。例如 Windows 构建任务执行下列命令。其余任务替换为 `macos-arm64` 或 `macos-x64`。单目标命令只写该任务的摘要文件。合并发布时建议以一次完整三目标构建为准。

```sh
python packaging/build.py --target windows-x64 --output dist/windows-x64
python packaging/verify.py --target windows-x64 --output dist/windows-x64
```

验证脚本无需网络或下载缓存，它会重新打开真实 ZIP，核对整包摘要、路径全集、重复项、归档权限、各项 CRC 和 SHA-256、架构头、许可全文、版本清单以及与检出源码的一致性。源码更新后需重新打包。为便于复验，构建时固定路径顺序、时间戳、权限与文本换行。若需要重新生成逐字节相同的 ZIP，还应固定 Python 和 zlib 版本。

### 原生启动检查

在匹配平台的临时目录内解压，使用包含中文和空格的路径。先进入解压出的单一根目录。Windows PowerShell 可执行下列命令。

```powershell
$env:ORBIT_HOME = Join-Path $env:TEMP ("Orbit 验收 " + [guid]::NewGuid())
.\runtime\node.exe --version
.\runtime\node.exe .\app\server.mjs --no-open
```

macOS 终端可执行下列命令。

```sh
export ORBIT_HOME="$(mktemp -d)/Orbit 验收"
./runtime/node --version
./runtime/node ./app/server.mjs --no-open
```

打印版本应为 `v24.24.0`。检查本机链接、静态页面和 API，不把令牌写入 CI 日志。关闭服务后在独立系统测试账号下双击启动脚本，验证自动打开管理页、保存测试环境、退出和重启。交叉打包与文件校验均不能证明目标机双击、系统策略或真实浏览器流程通过。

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
