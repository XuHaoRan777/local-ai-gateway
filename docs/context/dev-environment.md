# codexu-ai-gateway 开发环境

工作协议见 [AGENTS.md](../../AGENTS.md)，操作示例见[验收说明](../acceptance.md#复验)。以下命令从仓库根目录执行。

## 环境

- 开发机使用 Windows、Git for Windows、Python 3.12、Node.js 24 和 pnpm 12.11.2。工作流脚本只用 Python 标准库。完整回归还需要 Docker Desktop 的 Linux 容器、Compose、Windows PowerShell 和 Chrome。
- 单一 `package.json` 管理 API、Web、核心和契约。API 和 Web 的构建结果分别落在各自的 `dist/`。Dockerfile 从仓库根构建，容器内的 API 同源提供工作台和公开客户端。
- 首次检出后为当前仓库启用钩子。其他工作树共享这项 Git 配置，各自安装依赖。无需复制个人配置就能运行自动化验证。

```powershell
git config --local core.hooksPath scripts/hooks
pnpm install --frozen-lockfile
python scripts/validate_docs.py
git status --short
```

## 配置

| 场景 | 配置来源与加载位置 | 数据归属 |
| --- | --- | --- |
| 个人工作台 | 用户按 [部署模板](../../deploy/.env.example) 建立唯一的 `deploy/.env`，由部署目录内的 Compose 加载 | 用户已有 PostgreSQL 18 专用库 `codexu_ai_gateway`，独立图片卷和主密钥卷 |
| QA | [测试栈](../../tests/compose.yaml) 与 [测试脚本](../../scripts/qa.ps1) 在子进程内提供测试配置，禁用 Compose 自动加载环境文件 | 固定使用模拟厂商，按次隔离的测试容器和卷 |
| 服务器与 CI | 服务器配置保留占位，当前无远程部署或 CI 注入要求 | 无 |

新增或调整部署配置时，在模板中逐键维护凭据属性和缺失行为，同步检查 Compose、后端及对应 AC。厂商密钥只在工作台设置。本机部署前可用 `python scripts/validate_docs.py --env-keys` 查看缺少的键名。它不校验值或连通性，独立 QA 无需此文件。

## 起停与归属

个人实例使用项目自带的两个 [Compose 文件](../../deploy/deploy.md#本机运行) 管理。默认仅监听 `127.0.0.1:8787`，映射到服务的 8080 端口。先查 `ps` 与实例归属。按 [AGENTS.md 第 14 节](../../AGENTS.md#14-项目专属) 的常设授权，仅在改动影响实际运行时执行[本机重部署](../../deploy/deploy.md#本机重部署)并清理旧镜像，无需再次询问。纯文档改动跳过此流程。PID 与服务日志由 Docker 管理。日常停止保留数据卷，不停止共享 PostgreSQL。

```powershell
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml ps
```

QA 由 `python scripts/gate.py qa` 在前台管理整个生命周期。脚本从当前源码构建独立标签，使用 `codexu-ai-gateway-qa-<随机后缀>` 启动测试项目。只重启本轮的测试应用，退出时清理该项目的容器、网络、卷和镜像标签。一个测试槽位，API 占用 18787，模拟厂商占用 19090。多工作树应串行跑 QA，端口已占用时先确认归属。异常断电后通过门日志核对项目名，不批量清理 Docker 资源。

## 验证命令

| 入口 | 用途 |
| --- | --- |
| `python scripts/validate_docs.py` | 工作流文档、链接、配置契约与钩子。更新单元状态时用 `--sync-backlog` |
| `python scripts/gate.py workflow` | 校验文档，运行模板附带的 Python 测试，含提交钩子、配置、归档及门记录 |
| `python scripts/gate.py types lint unit build` | TypeScript、ESLint、核心与 Token 统计单测、前后端构建 |
| `python scripts/gate.py qa` | 空实例、HTTP 与 WebSocket、任务恢复、用量、Chrome、TypeScript 和 PowerShell 客户端 |
| `python scripts/gate.py` | 按登记顺序跑全量检查 |
| `python scripts/gate.py --status` | 只读检查已登记的结果和输入变化 |
| `python scripts/validate_docs.py --archive-gate` | 提交后检查已跟踪文件是否干净、机器门和文档是否满足归档条件 |

门命令、输入与硬线路径见 [workflow.conf](../../scripts/workflow.conf)。日志和运行记录在当前工作树 Git 目录的 `workflow/` 中，使用 `git rev-parse --git-path workflow` 定位。浏览器截图及下载样图放在 `.local/reports/`。这些文件不入库。

## 验证边界

自动化用例覆盖模拟上游。真实密钥、实际扣费、厂商区域限制、物理麦克风和个人历史数据不在自动化范围内。部署镜像的导出及个人库的备份、恢复均按[部署说明](../../deploy/deploy.md)独立执行。
