# 开发、验收与发布

项目以本机多工作环境为目标。把一次变更限制为一个可验收的行为，使用需求编号匹配测试。研发、验收、个人使用分别设置独立的 ORBIT_HOME。提交前检查暂存区，不提交浏览器资料、代理凭据、URL 令牌、个人截图和构建产物。

## 获取源码

在 GitHub 上 Fork [Sjeary/Orbit](https://github.com/Sjeary/Orbit)，将下面的 `YOUR-ACCOUNT` 替换为自己的账号。开发环境要求见 [README](README.md)。

```sh
git clone https://github.com/YOUR-ACCOUNT/Orbit.git
cd Orbit
git remote add upstream https://github.com/Sjeary/Orbit.git
npm ci --ignore-scripts
```

完成下方检查后，将开发分支推送到自己的 Fork，向 `Sjeary/Orbit` 的 `main` 分支提交 Pull Request。提交前请检查 Git 作者邮箱是否适合公开。

## 分支和评审

1. 在 `main` 对应的干净提交上创建 `feat/<topic>` 或 `fix/<topic>`。新功能用功能需求模板，回归用故障模板。注明复现环境和预期结果。
2. 修改数据模型时兼顾 0.1 的配置样例、损坏数据保护、旧版本回退和不含身份信息的交换格式。涉及网络时覆盖断线、证书错误、代理撤销和不自动切换的负面测试。
3. 本地运行 `npm run check`、`npm test`、`npm run perf`，再执行 README 中的浏览器验收。用 GitHub PR 填写实测系统、样本量、失败场景、恢复办法。未测平台标明待验收。
4. 按[验收清单](docs/delivery.md)记录平台和证据。打包改动还要运行 `python packaging/test_candidate.py`。CI 会占用 Actions 配额。公开仓库的日志和制品可能被他人读取，只允许使用隔离测试资料和脱敏证据。

## 发布

1. 在干净提交上核对 `package.json`、锁文件、[需求基线](docs/requirements.md)和[变更记录](CHANGELOG.md)。确认要交付的范围。记录版本、完整提交 SHA、运行和制品摘要，区分[不同批次的测试结果](docs/verification.md)。
2. PR、推送到 `main` 和手动运行均执行[质量工作流](.github/workflows/quality.yml)，仅检查和归集。Linux 只做回归，Windows x64 和两种 Mac 另做便携包原生测试，Windows 还编译并临时安装未签名的 Setup。核对四组任务、三份平台制品和归集日志。测试证据保留 10 天，候选文件保留 14 天，及时留存所需的脱敏记录。
3. 维护者决定准备草稿时，为选定提交推送与版本精确一致的 `v<version>` 标签。标签推送重新执行以上任务。仅草稿任务有仓库写权限。它复查同次运行的 `checked-candidate`，标签与源码版本精确匹配且变更记录包含该版本正文时，才使用已有标签创建 **Release 草稿**。候选标签还标记为预发布。分支、PR 和手动运行均不会创建草稿。
4. 对照[文件清单](docs/packaging.md)逐个核对三份 ZIP、Windows Setup 和 `SHA256SUMS.txt` 的四条记录。不附独立启动器、日志或 Actions 下载的外层压缩包。核对发行说明只描述待发版本，清楚注明签名与已知限制。补齐桌面、授权线路、签名、公证、许可和回退证据。重新签名或更换文件后重新验收并更新摘要。由维护者人工决定是否正式发布。
5. 失败时停止交付，保留对应提交和报告。修复后重新构建，已发布的同名文件不得覆盖。升级问题按[备份与回退步骤](docs/packaging.md#启动升级与恢复)恢复上一版程序及配套配置。

本项目按 [MIT 许可证](LICENSE) 开源。请确保你有权按该许可提交变更，并保留第三方版权与许可声明。便携包内置的 Node.js 运行时另附许可文件。
