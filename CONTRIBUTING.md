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
4. CI 对 Linux、Windows x64、macOS arm64 与 macOS x64 分别执行测试。维护者在 Actions 查看 evidence 产物。仅目标操作系统任务还会对相应包进行字节、架构和原生启动检查。工作流的执行可能占用 GitHub Actions 配额。

## 发布

- 更新 `package.json`、锁文件、需求基线和变更记录。在干净检出上执行打包及独立校验。确认分发平台具备授权、签名、公证和许可条件。
- 对准备发布的提交建立与包版本精确一致的 `v<version>` 标签。推送标签会重新触发所有门槛。仅在全部通过后，流程才合并三个原生包，核对 SHA-256 和候选源码，并生成 GitHub Release **草稿**。公开发布保留人工决定。普通分支不会生成发布草稿。
- 遇到失败先保留报告和对应提交，在新版本修复，不覆盖已发布的同名产物。升级问题按 README 备份当前资料，恢复已验证的上一版本程序和配套配置。

本项目按 [MIT 许可证](LICENSE) 开源。请确保你有权按该许可提交变更，并保留第三方版权与许可声明。便携包内置的 Node.js 运行时另附许可文件。
