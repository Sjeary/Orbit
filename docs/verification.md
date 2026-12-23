# Orbit 分批验收记录

每一批结果只适用于所列提交和文件摘要。新候选版请按[交付清单与验收记录表](delivery.md)逐项留证。仅版本号相同的包不能沿用旧结果。

## 1.0.0-rc.4 · 2026-12-22 太平洋时间 · PR #4 安装器首次纳入 CI

[提交 a793d43](https://github.com/Sjeary/Orbit/commit/a793d4306cad781350da7c6aec3accb7de064356) 在 [PR #4](https://github.com/Sjeary/Orbit/pull/4) 的[运行 51272938339](https://github.com/Sjeary/Orbit/actions/runs/51272938339)（第 1 次尝试）完成四组自动验收和[候选文件汇总](https://github.com/Sjeary/Orbit/actions/runs/51272938339/job/158383977696)。检出的是与 `ccbe0f3` 的临时合并提交 `e0523c3`，文件树与 `a793d43` 相同。各组均通过 12 项打包测试、源码启动、性能、隔离和模拟断线检查。

| 任务与日志 | Node 通过 / 跳过 / 失败 | 界面通过数 | 交付相关实测 |
|---|---|---|---|
| [windows-x64](https://github.com/Sjeary/Orbit/actions/runs/51272938339/job/158381861156) | 90 / 3 / 0 | 25 | ZIP 两种启动、未签名 Setup 临时安装和托盘通信 |
| [macos-arm64](https://github.com/Sjeary/Orbit/actions/runs/51272938339/job/158381861391) | 90 / 3 / 0 | 24 | ZIP 校验、内置 Node 和启动脚本 |
| [macos-x64](https://github.com/Sjeary/Orbit/actions/runs/51272938339/job/158381861251) | 90 / 3 / 0 | 24 | ZIP 校验、内置 Node 和启动脚本 |
| [linux-ci](https://github.com/Sjeary/Orbit/actions/runs/51272938339/job/158381860901) | 90 / 2 / 0 | 24 | 源码回归，无发行包 |

跳过项均有平台限制。Windows 跳过两项 POSIX 子进程测试及一项 Linux 窗口测试。两种 Mac 跳过 Linux 窗口测试及两项 Windows 浏览器信任测试。Linux 只跳过两项 Windows 测试。

Windows 在临时目录中保留了模拟旧目录、拒绝同版本覆盖，验证了安装文件和启动器、测试菜单快捷方式、托盘退出、损坏配置恢复及篡改拒绝。汇总任务核对了以下四个文件，下载后再次核对了原始清单、ZIP 内容和 Setup 内的 Windows ZIP。

```text
1a2d212865cd331e46a3c519a187cc852ecc4de8c51d6eb129aa12181b1cb886  Orbit-1.0.0-rc.4-macos-arm64.zip
7f32e32755a965e2f1f3b866d61ac1e2f1b01a8670492d7fe04323632fe170e9  Orbit-1.0.0-rc.4-macos-x64.zip
c13b7b92548faeef2944b3fbb3ac740ff5a87cbfe0c010f968d7281c9294d78b  Orbit-1.0.0-rc.4-windows-x64.zip
c185d89a56e45e099e8d3b6fccde057e760aa25068d70b2f2167b98b403d63ca  Orbit-1.0.0-rc.4-windows-x64-Setup.exe
```

这批文件来自 PR，未推送版本标签，[草稿任务](https://github.com/Sjeary/Orbit/actions/runs/51272938339/job/158384161579)跳过。真实桌面和开始菜单、授权线路、签名、公证、干净机器安装及最终文件的升级回退仍需按[清单](delivery.md)验收。后续重建请使用对应运行的新摘要。

## 1.0.0-rc.4 · 2026-12-19 UTC · 安装器接入 CI 前

[提交 ccbe0f3](https://github.com/Sjeary/Orbit/commit/ccbe0f3249892e2458fae39d22b85897021396c0) 的 [main 推送运行 50427796346](https://github.com/Sjeary/Orbit/actions/runs/50427796346) 完成了四组源码检查、测试、回环启动、[界面流程](e2e.md)、隔离与断线测试及性能基准。三个目标平台还分别解压 ZIP，直接运行内置 Node，并通过随包脚本以 `--no-open` 启动。

| 任务与原始日志 | Node 通过 / 跳过 / 失败 | 界面通过数 | 平台包 |
|---|---:|---:|---|
| [windows-x64](https://github.com/Sjeary/Orbit/actions/runs/50427796346/job/155593547026) | 90 / 3 / 0 | 25 | 构建、校验及两种启动均通过 |
| [macos-arm64](https://github.com/Sjeary/Orbit/actions/runs/50427796346/job/155593547323) | 90 / 3 / 0 | 24 | 构建、校验及两种启动均通过 |
| [macos-x64](https://github.com/Sjeary/Orbit/actions/runs/50427796346/job/155593547304) | 90 / 3 / 0 | 24 | 构建、校验及两种启动均通过 |
| [linux-ci](https://github.com/Sjeary/Orbit/actions/runs/50427796346/job/155593547368) | 90 / 2 / 0 | 24 | 仅源码，无发行包 |

下列 SHA-256 摘自各任务的 `PASS launcher` 日志，对应实际启动的 ZIP 文件。Actions 下载时外层归档有独立摘要。

```text
3b0a988fb1e3f0147445a01157bdb4cc356f521ce50905f53e8bfb51116b9787  Orbit-1.0.0-rc.4-windows-x64.zip
c4dc5528096b591a767f32cf777135ff7fbf4a8aa1d84ba1b94478554ddfafd0  Orbit-1.0.0-rc.4-macos-arm64.zip
b5d6a971c46bd7689c4f321e6636601ffc2dc0c7074f5f5938c4a408f98ed942  Orbit-1.0.0-rc.4-macos-x64.zip
```

本轮保存了四份测试证据和三个便携包。[当时的工作流](https://github.com/Sjeary/Orbit/blob/ccbe0f3249892e2458fae39d22b85897021396c0/.github/workflows/quality.yml) 未运行 `packaging/windows.py`，[草稿任务](https://github.com/Sjeary/Orbit/actions/runs/50427796346/job/155594614693) 跳过。该批结果只覆盖当时的便携包。桌面双击、授权线路、签名和公证也需独立验收。

## 1.0.0-rc.4 · 2026-12-18 · Windows 本地构建

[当日 Windows 报告](windows-rc4.md)记录了临时目录安装、版本并存、拒绝覆盖、托盘通信、损坏恢复、防篡改、Chrome 和 Edge 实窗测试，以及从 rc.3 升级和回退的演练。该报告未注明提交 SHA，使用本地测试线路，安装器和桌面启动器均未签名。该批 ZIP 与次日 CI 构建的摘要不同。

| 本地文件 | SHA-256 |
|---|---|
| Windows 安装器 | `44f46b68843709fedd576d1fa4fdaf2c5b5982a961114552d42af12d4b8af9a2` |
| Windows 便携包 | `6537c923fc0828edf4a794fc7523cb3532ca43ee2ee4756f3db5afc202fa511d` |

## 早期版本

Windows 历史报告见 [rc.3](windows-rc3.md) 和 [rc.2](windows-rc2.md)。[Issue #3](https://github.com/Sjeary/Orbit/issues/3) 中的 [第二轮运行 49368625630](https://github.com/Sjeary/Orbit/actions/runs/49368625630) 对应 [rc.1 提交 9db6e75](https://github.com/Sjeary/Orbit/commit/9db6e753d14f64d9902ac25b4f0cfb34eb990bc1)，下文保留同版本首轮报告和本地基准。

## Orbit 1.0.0-rc.1 验收报告

**结论**　[首轮 GitHub Actions](https://github.com/Sjeary/Orbit/actions/runs/49367634078) 的四个原生任务全部通过。三个目标系统均完成便携包的构建、解压及包内运行时启动，验证本机页面、配置写入和导出。桌面双击、系统安全提示、真实窗口控制和外部授权代理仍需验收。该批为未签名、未公证的个人候选版。

### 四个平台的自动化验收

基线为 [c69e557](https://github.com/Sjeary/Orbit/commit/c69e5571ddc4ba9623835f0c905f922184615c2d)，与首个源码交付包的本地提交 `7f466c5` 具有同一个 Git 文件树。下表是这次运行的固定记录。后续提交在 [Actions](https://github.com/Sjeary/Orbit/actions) 中另行查看。

| 平台和原始日志 | 程序通过 / 平台跳过 | 管理面板 | 1,000 环境读取 P95 | 编辑 P95 | 导入预览 P95 | 包内启动 |
|---|---:|---:|---:|---:|---:|---|
| [Windows x64](https://github.com/Sjeary/Orbit/actions/runs/49367634078/job/151931555526) | 59 / 4 | 12 / 12 | 12.41 ms | 37.81 ms | 26.48 ms | 通过 |
| [Apple 芯片 Mac](https://github.com/Sjeary/Orbit/actions/runs/49367634078/job/151931554702) | 62 / 1 | 12 / 12 | 6.96 ms | 17.79 ms | 27.81 ms | 通过 |
| [Intel Mac](https://github.com/Sjeary/Orbit/actions/runs/49367634078/job/151931555155) | 62 / 1 | 12 / 12 | 16.29 ms | 41.51 ms | 70.88 ms | 通过 |
| [Linux x64](https://github.com/Sjeary/Orbit/actions/runs/49367634078/job/151931555383) | 63 / 0 | 12 / 12 | 6.60 ms | 13.48 ms | 16.46 ms | 源码启动 |

各任务都通过本机 HTTP 模拟代理、双环境隔离、换线、重启和并发 2、5、10 个无头浏览器各一轮测试。虚拟机资源不同，单轮只用于检查功能与性能退化，不能据此评价系统优劣。Windows 首轮跳过三项 POSIX 测试和一个 X11 桌面测试，两款 Mac 跳过 X11。每项均有独立运行日志，无失败。标签专用的草稿发布任务未执行。

首轮只直接运行包内 Node.js。后续验收增加随包脚本的 `--no-open` 启动、Windows 目录联接检查和平台窗口脚本编译，仍不模拟用户授予桌面权限。

### 本地 Linux 复测

| 范围 | 结果 | 方法与边界 |
|---|---|---|
| 主程序 | 63 项通过，0 失败，0 跳过 | Node.js 24.24.0，包含真实子进程、临时文件、回环 API、免认证代理握手、模拟 TLS 成功与失败 |
| 管理面板 | 12 组通过 | Chromium 133，真实管理页面与持久化。系统窗口、进程和公网核验由可控适配器代替，见[当时的场景](https://github.com/Sjeary/Orbit/blob/c69e5571ddc4ba9623835f0c905f922184615c2d/docs/e2e.md) |
| 双环境 | 通过 | 同站 Cookie 与 localStorage 分离，重启后保留，改绑后资料不变。断开 A 的本地 HTTP 模拟代理，A 请求失败，B 继续工作，直连对照为零 |
| 真实并发浏览器 | 85 个全新启动、17 个重启 | 2、5、10 环境各 5 轮，三档断路均只影响目标环境。另测实际管理端调度 |
| 本地源码启动 | 通过 | 中文和空格临时目录、真实回环启动、管理页、创建两环境、落盘和导出 |
| 便携包 | 交叉构建与静态核验 | 校验 Runtime 与程序内容、原生架构、可执行位、清单、许可文件、ZIP CRC 和 SHA-256 |

### 管理端实际启动时间

Linux x86_64，无头 Chromium 133.0.6943.0。每种方式、每档各建 3 个新批次，合计 108 个新环境。环境均指向受控本机 HTTP 代理和静态测试页面。比较自发出第一条启动请求到整批管理端收到所有成功响应的耗时中位数。每个进程保留 750 毫秒存活观察。页面可能在观察结束前回传，也可能仍在加载。

| 环境数 | 原逐个启动 | 当前每批最多 3 个 | 当前最后一个页面脚本回传 |
|---:|---:|---:|---:|
| 1 | 757 ms | 760 ms | 91 ms |
| 2 | 1,522 ms | 761 ms | 123 ms |
| 5 | 3,822 ms | 1,517 ms | 888 ms |
| 10 | 7,563 ms | 3,034 ms | 2,383 ms |

10 环境整批响应中位耗时下降约 **59.9%**。每一批只提交成功启动的进程，错误单独返回，其他环境继续。单独启动基本没有变化。[原始记录、脚本和口径](managed-bench.md)

### 浏览器层并行基准

另用 Playwright 同时启动独立 Chromium 实例，在轻量静态页记录首次内容绘制（FCP），排除管理端排队和预检。RSS 之和重复统计共享页，PSS 按比例分摊。两项不能相加。10 环境的内存数据无法预测实际在线 AI 网页的占用。

| 同时存在的浏览器 | 单环境启动至 FCP 中位数 / P95 | PSS 中位数 | 整批退出中位数 |
|---:|---:|---:|---:|
| 2 | 118 / 164 ms | 201 MiB | 20 ms |
| 5 | 170 / 243 ms | 342 MiB | 53 ms |
| 10 | 292 / 409 ms | 571 MiB | 67 ms |

[浏览器层基准](browser-bench.md)只用于观察渲染和并发资源，实际管理端等待时间见上表。两种测试的计时起点和调度方式不同。

### 配置规模

每档使用同一回环 API，预热 5 次，正式 40 次。检索只统计内存中名称、分组和 URL 的字符串匹配。其余计时包含本机 HTTP 往返、JSON 编解码与对应操作。写入同时保存上一快照。各项按从小到大第 38 个样本取 P95。阈值作为本项目的回归报警线，不能视作跨设备保证。

| 操作 | 100 个环境 P95 | 1,000 个环境 P95 | CI 阈值 |
|---|---:|---:|---:|
| 获取全部状态 | 1.81 ms | 8.27 ms | 120 ms |
| 数组检索 | 0.27 ms | 0.78 ms | 30 ms |
| 编辑并持久化 | 2.79 ms | 11.39 ms | 250 ms |
| 配置导入预览 | 4.83 ms | 28.27 ms | 400 ms |

[逐次管理端样本](../perf/results/linux-manager.json)由 `node perf/manager.mjs` 生成。测试配置只含两个启动页，无历史网站数据。完整验收步骤见[发布清单](delivery.md)。
