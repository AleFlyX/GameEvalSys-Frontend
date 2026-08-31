# Runner 权限与 `.env` 部署建议

下面这份建议基于当前 self-hosted GitHub Actions runner 的 Linux/systemd 部署场景，目标是把 runner 从 `root` 迁移到专用用户 `deployer`，并把部署用 `.env` 放到宿主机固定目录，避免被 workflow 工作区覆盖。

## 建议目标

- runner 进程以 `deployer` 用户运行
- runner 目录归 `deployer` 管理
- 如果需要执行 Docker，`deployer` 额外加入 `docker` 组
- 部署配置 `.env` 放到宿主机固定目录，例如 `/opt/gameevaluate-cd/.env`

## 1. 创建专用用户

如果还没有这个用户：

```bash
sudo useradd -m -s /bin/bash deployer
```

如果已经存在，就不用重复创建。

## 2. 确认 runner 目录归属

当前 runner 目录看起来是：

```bash
/home/deployer/actions-runner
```

把目录属主改成 `deployer`：

```bash
sudo chown -R deployer:deployer /home/deployer/actions-runner
```

## 3. 给 deployer 访问 Docker 的权限

如果 CD 需要执行 `docker compose`，通常要把这个用户加进 `docker` 组：

```bash
sudo usermod -aG docker deployer
```

让组权限生效：

```bash
newgrp docker
```

或者直接重新登录该用户会话。

注意：

- 加入 `docker` 组后，`deployer` 依然接近宿主机高权限
- 这比 `root` 更好一些，但不等于完全低权限
- 如果后续想进一步降权，可以考虑 rootless Docker

## 4. 重新安装 runner 服务为 deployer

先停掉现有服务：

```bash
sudo systemctl stop actions.runner.AleFlyX-GameEvalSys-Frontend.pve_ct_151.service
```

切到 runner 安装目录：

```bash
cd /home/deployer/actions-runner
```

先查看 helper 支持的参数：

```bash
./svc.sh --help
```

通常可以按下面方式重新安装：

```bash
sudo ./svc.sh uninstall
sudo ./svc.sh install deployer
sudo ./svc.sh start
```

如果 runner 版本对这种写法不兼容，就以 `./svc.sh --help` 的输出为准，但核心原则不变：

- 服务安装目标用户必须是 `deployer`
- 不要再让 runner 以 `root` 运行

## 5. 确认 systemd 服务用户已经变了

检查服务身份：

```bash
systemctl show -p User -p Group actions.runner.AleFlyX-GameEvalSys-Frontend.pve_ct_151.service
```

理想结果应该是：

```bash
User=deployer
Group=deployer
```

再看进程属主：

```bash
ps -ef | grep -i 'Runner.Listener\|runsvc'
```

理想状态下，进程属主应该是 `deployer`。

## 6. 给 `.env` 放一个固定目录

建议创建一个宿主机固定目录：

```bash
sudo mkdir -p /opt/gameevaluate-cd
sudo chown -R deployer:deployer /opt/gameevaluate-cd
chmod 700 /opt/gameevaluate-cd
```

然后创建环境文件：

```bash
nano /opt/gameevaluate-cd/.env
```

推荐权限：

```bash
chmod 600 /opt/gameevaluate-cd/.env
chown deployer:deployer /opt/gameevaluate-cd/.env
```

这样只有 `deployer` 能读取。

## 7. 在 compose 里引用固定路径

把 `deploy/cd/docker-compose.yml` 里的：

```yaml
env_file:
  - .env
```

改成：

```yaml
env_file:
  - /opt/gameevaluate-cd/.env
```

这样 workflow 每次 checkout 或清理工作区，都不会影响这个配置文件。

## 8. 验证

先确认 `deployer` 能读：

```bash
sudo -u deployer cat /opt/gameevaluate-cd/.env
```

再确认 Docker 可用：

```bash
sudo -u deployer docker ps
```

最后重新跑一次 workflow，检查 CD 是否正常起容器。

## 我的建议

- 如果你的目标是“先稳定上线”，可以先做 `deployer` 用户 + 固定 `.env` 目录
- 如果你的目标是“尽量降低宿主机风险”，下一步再考虑 rootless Docker 或更隔离的环境
