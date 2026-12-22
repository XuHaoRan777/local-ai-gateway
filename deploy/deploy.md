# codexu-ai-gateway 部署说明

**当前只在本机使用。** 一个 `gateway` 服务同时提供 NestJS / Fastify API、实时 WebSocket 和编译后的 React 工作台。镜像为 `codexu-ai-gateway:latest`，容器叫 `codexu-ai-gateway`。服务在容器内监听 HTTP 8080。本机覆盖文件仅发布到 127.0.0.1。PostgreSQL 由外部提供，无需另起数据库、Redis、对象存储或本地模型。

## 本机运行

在 Windows PowerShell 进入本项目的 `deploy` 目录。使用 Windows 的 Docker Desktop Linux 容器模式。已经有本机镜像时，首次只需准备专用数据库和 `.env`，然后启动。

### 准备连接

1. 本机已发现普通 PostgreSQL 18 容器 `local-pg18`，宿主机端口为 5433。模板用 `host.docker.internal:5433`，容器里的 `localhost` 会指向网关自身。无需使用向量实例。网关不管理外部 PG 的生命周期。
2. 本机已创建专用库 `codexu_ai_gateway`。数据库名和登录账号可以不同。已有能连接该库并在 `public` 中建表、读写的普通账号时，直接使用该账号。若还没有合适的账号，可由管理员按以下示例为现有空库创建专用登录角色。

```powershell
docker exec -it local-pg18 psql -X -U <管理员角色名> -d postgres
```

仅当示例角色尚不存在时执行。`\password` 会交互式提示输入密码。请先确认连接的数据库是目标库，再授予模式权限。

```sql
\connect codexu_ai_gateway
CREATE ROLE gateway_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password gateway_app
GRANT CONNECT ON DATABASE codexu_ai_gateway TO gateway_app;
GRANT USAGE, CREATE ON SCHEMA public TO gateway_app;
```

3. 首次使用时，将 [模板](.env.example) 复制为同目录下唯一的 `.env`，不要覆盖已有配置。本机只需填写 `PGUSER` 和 `PGPASSWORD`。若执行了上面的示例，用户名填 `gateway_app`。密码含 `$`、空格或 `#` 时可用单引号包裹。不要把实际配置放进版本库、镜像或聊天记录。厂商 API Key 和模型在工作台配置。升级前请检查[旧项目预算停用后的影响](../docs/howto/usage.md#升级说明)。
4. 同名进程环境变量会优先于 Compose 文件插值。若连接与填写不符，请先检查当前终端的 PG 变量。检查配置使用 `config --quiet`，避免在终端打印密码。首次启动在专用库的 public 模式创建表并写入密钥指纹。系统库、已有其他业务表的 public 模式和密钥不匹配的库会被拒绝。启动前确认连接目标，禁止将共享实例中其他项目的数据库作为本项目数据库。

### 本机数据库直连

本机现有网关从 2026-12-22 起使用第三份[直连覆盖](docker-compose.pg-direct.yml)。在原本机网络之外，网关和 `local-pg18` 通过独立内部网络直连容器端口 5432，绕开 Windows 宿主转发。保留网关原网络用于外呼，保留数据库原网络和宿主端口。覆盖文件只替换网关运行时的 PGHOST、PGPORT，不改库、卷和凭据。

网络由本机维护，Compose 不负责创建或移除。先检查，缺少网络时才创建，数据库容器重建后若缺少该连接才接入。新连接的网关优先级低于原连接，保留原默认路由。已有同名网络须确认它是内部桥接网络，成员只应有本项目网关和指定数据库。不要重启共享库。

```powershell
docker network inspect codexu-ai-gateway-db --format '{{.Driver}} {{.Internal}} {{range .Containers}}{{.Name}} {{end}}'
docker network create --driver bridge --internal codexu-ai-gateway-db
docker network connect --gw-priority -1 codexu-ai-gateway-db local-pg18
```

下文的本机命令采用直连。其他机器沿用宿主转发或需要回退时，先确认原连接可用，省略最后的 `-f docker-compose.pg-direct.yml`，队列空闲后只重建 gateway。切回后如要撤销专网，核实无其他使用者，再断开数据库的这条附加连接并移除空网络。不要断开数据库的原网络。

### 启动和检查

```powershell
Set-Location F:\project\codexu-ai-gateway\deploy
# 本机没有镜像但已有 tar 包时，先加载。已打包的机器可跳过这一行。
docker load -i .\codexu-ai-gateway.tar
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml up -d --wait
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml ps
curl.exe --noproxy "*" http://127.0.0.1:8787/health
```

健康检查应返回 `{"ok":true}`。浏览器访问 [工作台](http://127.0.0.1:8787/)，首次在「设置」下选择图像、文本、语音合成或实时语音，添加模型，填完整请求地址与密钥。端口变更后相应替换 URL。只有本机覆盖配置会启用工作台管理接口和 `/v1`。新装和从旧版本升级默认共享直连，本机进程均可调用已启用的默认模型并产生费用。不要转发本机端口给其他设备。

```powershell
# 排查启动、数据库连接、主密钥等错误
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml logs --tail 100 -f gateway
# 日常停止与启动
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml stop
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml start
# 修改 .env 或载入新镜像后，在队列空闲时重建应用容器
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml up -d --wait --force-recreate gateway
```

请勿在正式环境运行 `down -v`。主密钥、图片和数据库是一套数据。删除主密钥后，即使仍有数据库也无法读回原模型凭据。

### 项目隔离与工作台解锁

仅在本人信任的本机使用。控制 Docker、网关进程、存储或已解锁页面的人拥有相应访问能力。先改造[调用脚本](../docs/integration/README.md#项目隔离)，核实当前任务，再进入「设置 → 项目隔离」。在本机私密终端按当前操作取码，每次只执行对应的一行。

```powershell
docker exec codexu-ai-gateway node dist/studio-access.mjs enable
docker exec codexu-ai-gateway node dist/studio-access.mjs unlock
docker exec codexu-ai-gateway node dist/studio-access.mjs disable
```

- `enable` 在设置中确认启用，随后在「项目管理」创建项目并分别签发令牌。令牌只在当次窗口交付，妥善保存。丢失时撤销后重新签发。停用、撤销会断开实时连接，已受理任务含排队任务仍可外发并计费。
- `unlock` 供隔离模式下的工作台解锁。会话仅在当前页面内存，有效期最长 8 小时。退出、刷新或重启后再次取码。容器重建保留模式和项目状态。
- `disable` 须在已解锁的「项目管理 → 恢复共享直连」确认。所有项目停用，匿名调用和管理能力恢复，可能产生费用。再启用时逐个恢复所需项目。模式切换不转移历史和作品。
- 取码本身不改变模式。一次性码限定操作，5 分钟有效。切换模式或重启会作废未用码。不要记录或分享终端输出、会话、令牌或截图。

### 本机重部署

仅当改动影响本机网关实际运行时才重部署，例如改变 API 行为、工作台页面、运行依赖、数据库迁移或本机容器配置。纯文档、仅改测试等不影响运行的改动跳过打包、容器重建和镜像清理。

需要重部署时，按 [AGENTS.md 第 14 节](../AGENTS.md#14-项目专属) 的常设授权，Agent 在验证通过后、交付前主动完成以下步骤，无需询问。仅操作本机现有的 `codexu-ai-gateway` 项目，保留原配置、数据库、图片卷和主密钥卷。

1. 在 `deploy` 目录按上文运行 `config --quiet` 和 `ps -a`，核对本机实例和端口。用 `docker inspect --format '{{.Image}}' codexu-ai-gateway` 记录容器原镜像 ID，用 `docker image ls --no-trunc codexu-ai-gateway` 记录构建前的标签和 ID。
2. 执行 `.\package.ps1 gateway` 重新构建并替换本机镜像包。成功后等队列空闲，执行 `docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml up -d --wait --no-deps --force-recreate gateway`。即使构建复用同一镜像 ID，也要重建容器。
3. 确认新容器使用 `codexu-ai-gateway:latest` 对应的镜像 ID、状态为 `healthy`，且本机映射端口的 `/health` 返回 `{"ok":true}`。失败时先排障，恢复健康前不清理旧镜像。
4. 本机只留 `latest`。用 `docker image rm` 逐个删除本项目的旧标签和已确认归属、无容器引用的旧镜像 ID，跳过当前 ID。复查镜像列表和旧 ID，不保留 `previous` 等回退标签。禁止强删或全局清理。交付时报告部署、健康检查和清理结果，说明任何未清理项。

## 本机打包

[Dockerfile](../apps/api/Dockerfile) 放在唯一的服务目录。构建上下文为仓库根目录。项目代码在构建阶段编译，运行阶段只带生产依赖、服务端产物、数据库迁移及前端构建产物（含 OpenAPI 文件）。容器以 node 用户运行。打包不读取 `.env`，可以在拿到数据库连接前完成。

```powershell
Set-Location F:\project\codexu-ai-gateway\deploy
.\package.ps1
# 仅打指定服务，当前只有 gateway
.\package.ps1 gateway
# 跳过构建，重新导出本机已有镜像
.\package.ps1 -SkipBuild
# Docker Hub 拉取失败时脚本会换源重试一次，也可主动指定镜像源
.\package.ps1 gateway -Mirror
```

以上为各自独立的用法。产物 `deploy/codexu-ai-gateway.tar` 与部署文件平铺。新包先写入临时路径，成功后再替换原包。源码变更后重新打包并按前述命令重建本机 gateway。跨机器前核对 CPU 架构，脚本采用本机 Docker 的目标平台。

## 备份与恢复

| 内容 | 位置 | 归档 |
| --- | --- | --- |
| 业务数据、加密配置、账本、任务及索引 | 外部 PG 专用库 | database.dump |
| 原图、结果、缩略图 | codexu-ai-gateway_images，挂载 /images | images.tar |
| 主密钥 | codexu-ai-gateway_keys，挂载 /keys | keys.tar |

[backup.ps1](backup.ps1) 面向本机覆盖部署。它从本机网关容器提取运行时数据库连接参数，按容器网络选择原本机网络或数据库专网，在所选网络上临时使用 `postgres:18-alpine` 中的 pg_dump / pg_restore，数据库服务一直在线。归档只涵盖指定专用库和本项目两卷。运行备份时先停止新提交，等当前任务完成。脚本会短暂停止网关并在结束后按原状态启动。数据库密码不会打入归档。归档本身未加密，使用不同受保护的空目录，将主密钥单独保存。

```powershell
Set-Location F:\project\codexu-ai-gateway\deploy
.\backup.ps1 Backup 'D:\Backups\gateway-01' 'E:\Keys\gateway-01'
```

恢复仅适用于可信的同一批归档、全新本机部署、专用空库和空卷。先填好新的 `.env` 并准备镜像，只创建容器。恢复后核对旧实例已停止、未完成任务可安全继续，再启动。不要把其他项目或其他数据库版本的物理数据目录当成逻辑备份。

```powershell
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml create --no-build
.\backup.ps1 Restore 'D:\Backups\gateway-01' 'E:\Keys\gateway-01'
docker compose -f docker-compose.yml -f docker-compose.local.yml -f docker-compose.pg-direct.yml up -d --wait
curl.exe --noproxy "*" http://127.0.0.1:8787/health
```

## 服务器预留模板

**当前不上传、不部署、不启用域名。** 下列命令按工作流的默认布局预留。上线前确认服务器、目录、网络、数据库容器、域名、TLS、访问控制及处理外部 Host 的方式。当前 HTTP 和 WebSocket 仍限制为本机 Host。服务器主文件不会启用 `/studio` 或 `/v1`。本机接口没有远程访问控制，禁止转发。不得通过伪造 localhost 头或直接转发工作台绕过限制。

| 项目 | 预留值 |
| --- | --- |
| SSH 目标 | `<SSH_TARGET>` |
| 目录 | `/home/apps/codexu-ai-gateway` |
| 共享网络 | `uc-docker-net-shared` |
| 边缘 | `edge-caddy`，目录 `/home/apps/edge-caddy` |
| 域名 | `<API_DOMAIN>` |
| PG 连接 | `<PG_CONTAINER>`、`<PG_CONTAINER_PORT>`、专用库和账号，由部署者填写 |

服务器只加载镜像。主 Compose 不含 build 和宿主机端口映射，使用共享网络上的唯一容器名。网关不基于客户端 IP 做限流或审计，无额外可信代理网段。项目不签发证书。确认配置后在本机执行下列命令，替换占位符。远端 `.env` 由部署者在服务器上单独创建，不能沿用 Docker Desktop 的主机地址。

```powershell
Set-Location F:\project\codexu-ai-gateway\deploy
.\package.ps1 gateway
$target='<SSH_TARGET>'
ssh $target 'mkdir -p /home/apps/codexu-ai-gateway'
scp .\docker-compose.yml .\codexu-ai-gateway.tar .\.env.example "${target}:/home/apps/codexu-ai-gateway/"
ssh $target
```

首次在服务器上执行，服务器目录中各文件平铺。若已有配置请勿覆盖。

```bash
cd /home/apps/codexu-ai-gateway
umask 077
test -e .env || cp .env.example .env
chmod 600 .env
vi .env
docker network inspect uc-docker-net-shared
docker load -i codexu-ai-gateway.tar
docker compose config --quiet
docker compose up -d --wait
docker compose ps
docker compose logs --tail 100 gateway
docker exec codexu-ai-gateway node -e "fetch('http://127.0.0.1:8080/health').then(r=>r.text()).then(console.log)"
```

### 边缘站点与日志

将域名占位符替换后，预留站点文件为 `/home/apps/edge-caddy/conf/sites/codexu-ai-gateway.caddy`。确认服务端已支持对应域名及访问控制后再启用。仅转发届时已授权的接口，不记录请求头和实时会话票据。

```caddy
<API_DOMAIN> {
    log {
        output file /var/log/caddy/codexu-ai-gateway-access.log
        format filter {
            wrap json
            fields {
                request>headers delete
                resp_headers delete
            }
        }
    }
    reverse_proxy /v1/* codexu-ai-gateway:8080
}
```

```bash
cd /home/apps/edge-caddy
docker exec edge-caddy caddy validate --config /etc/caddy/Caddyfile
docker exec edge-caddy caddy reload --config /etc/caddy/Caddyfile
docker exec edge-caddy tail -f /var/log/caddy/codexu-ai-gateway-access.log
docker logs --tail 100 -f edge-caddy
cd /home/apps/codexu-ai-gateway
docker compose logs --tail 100 -f gateway
```

### 更新和回退单个服务

更新前先备份专用库和卷，确认无在途任务。记录当前 Compose、密钥和数据库迁移版本。在本机重新打包并只上传新镜像包。

```powershell
.\package.ps1 gateway
scp .\codexu-ai-gateway.tar "${target}:/home/apps/codexu-ai-gateway/next.tar"
```

在服务器保留上一个镜像标签，验证新版本后替换旧包。

```bash
cd /home/apps/codexu-ai-gateway
docker image tag codexu-ai-gateway:latest codexu-ai-gateway:previous
docker load -i next.tar
docker compose up -d --wait --no-deps --force-recreate gateway
docker compose logs --tail 100 gateway
mv next.tar codexu-ai-gateway.tar
```

回退前确认旧镜像兼容当前数据库和配置。若发生不兼容的迁移，应先隔离恢复相应的同批数据与配置，直接回退镜像不会撤销迁移。

```bash
cd /home/apps/codexu-ai-gateway
docker image tag codexu-ai-gateway:previous codexu-ai-gateway:latest
docker compose up -d --wait --no-deps --force-recreate gateway
docker compose ps
```

本机验收步骤见 [隔离测试](../docs/howto/verification.md#复验)。生产服务器的网络、域名、证书、代理转发、远端数据库授权、日志和在线回退需要实际部署后验证。
