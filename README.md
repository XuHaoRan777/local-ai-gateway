# Local AI Gateway

在本机工作台配置模型和密钥，使用图文对话、图像生成、语音合成、实时对话和录音转写。同一台电脑上的应用也可以通过 HTTP API 调用这些模型。

## 快速开始

1. 准备 Docker Desktop 和 PostgreSQL 18，按[部署说明](deploy/deploy.md#准备连接)创建专用数据库并配置 `deploy/.env`。
2. 在仓库根目录用 PowerShell 执行以下命令。示例通过宿主机连接数据库，使用[容器直连](deploy/deploy.md#本机数据库直连)时请加载第三份 Compose 文件。

```powershell
.\deploy\package.ps1 gateway
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml up -d --wait
```

打开[工作台](http://127.0.0.1:8787/)，在「设置」中添加模型，填写接口地址和 API Key，启用后设为默认。

请求会发送给所选模型厂商，可能产生费用。只在可信的本机使用，请勿对外开放端口。

[API 接入](docs/integration/README.md) · [TypeScript SDK](docs/integration/sdk.md) · [部署与备份](deploy/deploy.md) · [开发指南](docs/context/dev-environment.md)
