# CentOS 8.5 韩国云主机部署指南（Node.js 20 / Base 主网 x402 自托管 Facilitator）

本文档用于将 `x402-base-facilitator-express` 部署到韩国云主机（CentOS 8.5，GLIBC 2.28）的 Node.js 20 环境，面向 Base 主网（Chain ID `8453`，USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`）提供自托管 Facilitator 与付费业务接口服务。

---

## 1. 部署前环境核验

登录韩国云主机后，先确认系统版本、GLIBC 版本与现有 Node.js 版本：

```bash
cat /etc/redhat-release
ldd --version | head -n 1
which -a node
node -v 2>/dev/null || true
```

**兼容要求与隔离原则**

- **Node.js 版本**：必须 `>= 20.18.0`（建议使用 Node.js 20 LTS，如 `v20.19.x`；若主机已安装 Node.js 22/24 LTS 如 `v24.16.0`，其官方 Linux x64 预编译包同样兼容 GLIBC 2.28，也可直接运行）。
- **严禁升级系统全局 GLIBC / GCC**：本项目的 `.npmrc` 已内置 `ignore-scripts=true`（对 `npm` 与 `pnpm` 均生效），会跳过 `keccak` 等传递依赖的 `node-gyp` C++ 编译；后端加解密全程使用 `viem` / `@noble/*` 纯 JS 实现，无需任何原生模块编译，也不会影响宿主机上其他 Node 应用。
- **单实例约束**：Facilitator 热钱包广播 Base 主网交易需要严格按序消耗 EVM Nonce，PM2 必须保持 `exec_mode: "fork"` 且 `instances: 1`。

---

## 2. 隔离安装 Node.js 20（不影响主机其他 Node 应用）

如果主机已有满足 `>= 20.18.0` 的 Node 20，记录其绝对路径（例如 `/root/.nvm/versions/node/v20.19.0/bin/node`）后可直接跳到第 3 节。

若尚未安装 Node 20，推荐使用 `nvm` 独立安装（不覆盖系统默认 `node`）：

```bash
# 如未安装 nvm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc

# 安装 Node.js 20 LTS（不强制修改系统全局默认版本，避免影响主机上旧项目）
nvm install 20
nvm use 20

# 记录 Node 20 绝对路径（后续 PM2 启动会显式使用该路径）
NODE20_BIN=$(nvm which 20)
echo "NODE20_BIN=${NODE20_BIN}"
"${NODE20_BIN}" -v
```

如果主机尚未安装 PM2，可在当前 Node 20 环境下安装（若主机已有全局 PM2，直接复用即可）：

```bash
which pm2 || npm install -g pm2
```

---

## 3. 部署代码与安装依赖

假设部署目录为 `/opt/x402facilitator`（可按实际目录调整）。

### 方式 A：通过 Git 拉取

```bash
mkdir -p /opt/x402facilitator
cd /opt/x402facilitator
git clone <你的仓库地址> .
```

### 方式 B：从本地 macOS 同步（排除本地配置、依赖与日志）

在**本地 macOS** 终端执行：

```bash
rsync -avz --delete \
  --exclude 'node_modules' \
  --exclude '.env' \
  --exclude '.env.local' \
  --exclude '.env.development' \
  --exclude '.env.production' \
  --exclude 'logs' \
  --exclude '.DS_Store' \
  /Users/qihong/demo/standalone/x402facilitator/ \
  root@<韩国主机IP>:/opt/x402facilitator/
```

### 在韩国主机安装依赖

```bash
cd /opt/x402facilitator
nvm use 20
npm ci --omit=dev
```

说明：

- 仓库根目录的 `.npmrc` 已包含 `ignore-scripts=true`，`npm ci` 不会触发 `node-gyp` 编译，几秒内即可完成。
- `node_modules` 中无需手动打补丁；`@x402-sovereign/core@0.4.0` 的 ESM 扩展名兼容由 `src/loader/esm-loader.js` 在运行时自动处理。

---

## 4. 初始化分层环境配置

服务按以下优先级（由高到低）加载配置：

`真实进程环境变量（PM2 / shell） > .env.local > .env.production > .env`

> 严禁在 `.env*` 文件中写入 `http_proxy` / `https_proxy` / `all_proxy`；韩国云主机通常可直连 Base RPC，若临时需要代理仅在当前命令行中临时注入。

### 4.1 复制配置模板

```bash
cd /opt/x402facilitator
cp .env.example            .env
cp .env.production.example .env.production
cp .env.local.example      .env.local
chmod 600 .env.local
```

### 4.2 编辑 `.env.production`（主机与链上节点配置）

```bash
vi .env.production
```

核对并修改为生产值：

```dotenv
# Base 主网专属 RPC（强烈建议配置 Alchemy / QuickNode / Infura 付费或免费专属 Key，公共节点容易限流）
BASE_RPC_URL=https://base-mainnet.g.alchemy.com/v2/<你的AlchemyKey>

# 备用 RPC（主节点超时或报错时由 viem fallback 自动切换，逗号分隔）
BASE_FALLBACK_RPC_URLS=https://mainnet.base.org,https://base-rpc.publicnode.com

# Nginx 反向代理后的外部 HTTPS 域名，用于固定 402 响应中的 resource 字段
PUBLIC_BASE_URL=https://api.your-domain.com

# 单机一体部署（SERVICE_MODE=all）保持 true，仅允许 127.0.0.1 回环调用 /facilitator/*
FACILITATOR_LOCAL_ONLY=true
FACILITATOR_ALLOWED_PAY_TO=
```

### 4.3 编辑 `.env.local`（敏感密钥与收款地址，权限 600，绝不入库）

先生成高强度随机访问令牌：

```bash
openssl rand -hex 32
```

然后写入 `.env.local`：

```bash
vi .env.local
```

```dotenv
# Facilitator 专用热钱包私钥（仅用于代付 Base 主网 ETH Gas，请只存放少量 ETH，与收款地址物理隔离）
FACILITATOR_PRIVATE_KEY=0x<你的64位十六进制热钱包私钥>

# Base 主网 USDC 收款钱包地址（买方 USDC 直接转入此地址，不经热钱包中转）
SELLER_PAY_TO=0x5c8E2fd639AaBa1DdB76504fC33A608528c6f975

# 保护 POST /facilitator/verify 与 /facilitator/settle 的内部鉴权令牌
FACILITATOR_AUTH_TOKEN=<上面 openssl rand -hex 32 生成的字符串>

# 留空即可；.env 中 FACILITATOR_STRICT_PAY_TO=true 会自动锁定白名单为 SELLER_PAY_TO
FACILITATOR_ALLOWED_PAY_TO=
```

### 4.4 检查 `.env` 中的默认参数（按需调整）

如业务定价或端口需要调整，修改 `.env`：

- `HOST=0.0.0.0`（或仅本机 Nginx 反代时改为 `127.0.0.1`）
- `PORT=4020`
- `TRUST_PROXY=true`（Nginx 反代时保持 `true`）
- `FACILITATOR_MIN_ETH_WARN=0.005`（热钱包 ETH 余额低于该值时 `/health/facilitator` 标记 `lowGasWarning: true`）
- `PAID_ROUTE_PING_PRICE` / `PAID_ROUTE_DATA_PRICE` / `PAID_ROUTE_ORDER_PRICE`

---

## 5. 启动前兼容性自检与端到端测试

在正式交给 PM2 前，先在韩国主机本地跑一遍自检与端到端测试（不会消耗真实主网资金）：

```bash
cd /opt/x402facilitator
nvm use 20

# 1. 环境与依赖加载自检
npm run check:compat

# 2. 端到端 10 项断言（含 Base 主网 RPC 连通、402 挑战、EIP-712 签名校验、鉴权、白名单）
npm test
```

预期输出：

- `check:compat` 返回 `"ok": true`、`"baseMainnetChainId": 8453`、`"baseUsdcAddress": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"`。
- `npm test` 输出 `ALL 10 E2E CHECKS PASSED.`。

---

## 6. 使用 PM2 启动与开机自启

以下提供两种 PM2 启动方式，任选其一即可。**无论采用哪种方式，都必须保持单实例（`fork` 模式、1 个进程）**，防止同一热钱包并发广播引发 EVM Nonce 冲突。

### 方式 A：使用 `ecosystem.config.cjs` 启动（推荐）

`ecosystem.config.cjs` 已针对多版本 Node 共存场景支持 `PM2_NODE_INTERPRETER`，并固定 `exec_mode: "fork"`、`instances: 1`。

```bash
cd /opt/x402facilitator
mkdir -p logs

# 显式指定 Node 20 解释器绝对路径启动（防止 PM2 误用主机上其他 Node 版本）
NODE20_BIN=$(nvm which 20)
PM2_NODE_INTERPRETER="${NODE20_BIN}" pm2 start ecosystem.config.cjs

# 查看进程状态与启动日志
pm2 list
pm2 logs x402-base-facilitator --lines 30
```

### 方式 B：PM2 单行命令直启（适合复用主机现有 PM2，如 v24.16.0）

若韩国主机上已经由某个版本的 PM2（例如 `/root/.nvm/versions/node/v24.16.0/bin/pm2`）统一托管其他服务，**直接复用该 PM2 二进制即可**（避免起两套 PM2 daemon），通过 `--interpreter` 显式锁定本服务使用的 `node` 路径并直接启动 `src/server.js`：

```bash
# 复用主机上现有的 v24.16.0 PM2，显式用 Node 20 运行本服务
# （若希望直接用 Node 24 运行，将 --interpreter 改为 /root/.nvm/versions/node/v24.16.0/bin/node 即可）
NODE_ENV=production NODE_OPTIONS="--max-old-space-size=256" \
/root/.nvm/versions/node/v24.16.0/bin/pm2 start /opt/x402facilitator/src/server.js \
  --name facilitator \
  --cwd /opt/x402facilitator \
  --interpreter /root/.nvm/versions/node/v20.19.0/bin/node \
  --max-memory-restart 512M \
  --kill-timeout 12000 \
  --time

# 查看状态与日志
/root/.nvm/versions/node/v24.16.0/bin/pm2 list
/root/.nvm/versions/node/v24.16.0/bin/pm2 logs facilitator --lines 30
```

**为什么不要写成 `pm2 start "$(which pnpm)" -- start`？**

- **三层进程套娃导致监控与重启失真**：`pnpm start` 会调用 `scripts/launch.mjs` 再拉起 `src/server.js`（`PM2 -> pnpm -> launch.mjs -> server.js`）。PM2 实际监控的是外层 `pnpm` 进程，`--max-memory-restart` 统计不到 `server.js` 的真实内存；执行 `pm2 restart/stop` 时还可能留下孤儿 `server.js` 占住 4020 端口或并发消耗热钱包 Nonce。
- **避免解释器版本漂移**：`$(which pnpm)` 受当前 shell `PATH` 影响，`pnpm` 自身以 `#!/usr/bin/env node` 执行，PM2 后台可能落回旧版 Node 或触发 `launch.mjs` 自动切换，不如直接 `--interpreter` 锁定准确。
- **内存阈值建议**：实测本服务在 `--max-old-space-size=256` 下 V8 `heapUsed` 仅约 `39 MB`，但冷启动 `RSS` 已有约 `258 MB`（`x402` 静态依赖较重且包含 ESM Loader 线程）。`--max-memory-restart` 建议设为 `512M`（主机内存紧张时可先设 `400M` 观察，避免在 `/settle` 等回执期间误重启）。
- **更新配置或内存参数时**：执行 `/root/.nvm/versions/node/v24.16.0/bin/pm2 restart facilitator --update-env` 使其生效。

### 核对启动日志

确认日志中出现 `server_started` 且关键字段符合预期：

- `"nodeEnv":"production"`
- `"envFiles":[".env",".env.production",".env.local"]`
- `"network":"base"`、`"chainId":8453`
- `"sellerPayTo":"0x5c8E2fd639AaBa1DdB76504fC33A608528c6f975"`
- `"facilitatorAuthProtected":true`、`"facilitatorLocalOnly":true`、`"allowedPayToCount":1`
- `"nodeVersion":"v20.x.x"`（或你显式指定的 `v24.16.0`）

### 配置开机自启与日志轮转

```bash
# 保存当前进程列表
pm2 save

# 生成 systemd 自启服务（按命令回显提示复制执行即可）
pm2 startup systemd

# 可选：安装 pm2-logrotate 防止 logs/*.log 长期增长占满磁盘
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 50M
pm2 set pm2-logrotate:retain 14
pm2 set pm2-logrotate:compress true
```

---

## 7. Nginx HTTPS 反向代理与安全加固

建议由 Nginx 终止 HTTPS 并将业务请求反代至 `127.0.0.1:4020`（显式 IPv4，避免 Node 20 / Nginx 的 IPv6 `::1` 解析问题）。

### 7.1 Nginx 站点配置示例

新建 `/etc/nginx/conf.d/x402-base.conf`：

```nginx
server {
    listen 80;
    server_name api.your-domain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name api.your-domain.com;

    ssl_certificate     /etc/letsencrypt/live/api.your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.your-domain.com/privkey.pem;

    # 1. 禁止公网直接访问自托管 Facilitator 端点（与服务内 FACILITATOR_LOCAL_ONLY=true 形成双保险）
    location ^~ /facilitator {
        return 403;
    }

    # 2. 健康探针仅允许本机或内网监控访问（如无需公网监控建议保留限制）
    location ^~ /health/facilitator {
        allow 127.0.0.1;
        deny all;
        proxy_pass http://127.0.0.1:4020;
    }

    # 3. x402 业务付费接口反代
    location / {
        proxy_pass http://127.0.0.1:4020;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 链上结算 (/settle) 需等待 Base 主网交易回执，适当放宽超时避免 504
        proxy_connect_timeout 10s;
        proxy_send_timeout    60s;
        proxy_read_timeout    90s;
    }
}
```

校验并重载 Nginx：

```bash
nginx -t && systemctl reload nginx
```

### 7.2 防火墙与 SELinux（CentOS 8.5 常见拦路项）

```bash
# firewalld：只开放 80/443，不要对外暴露 4020 端口
firewall-cmd --permanent --add-service=http
firewall-cmd --permanent --add-service=https
firewall-cmd --reload

# 若 CentOS 8.5 开启了 SELinux（getenforce 返回 Enforcing），需允许 Nginx 连接本地后端端口
if [ "$(getenforce 2>/dev/null)" = "Enforcing" ]; then
  setsebool -P httpd_can_network_connect 1
fi
```

---

## 8. 上线验收检查清单

在韩国主机上执行以下验收命令：

```bash
# 1. 进程存活探针（期望 HTTP 200，status: ok）
curl -s http://127.0.0.1:4020/health && echo ""

# 2. 链上可用性与热钱包 Gas 检查（期望 ok: true, status: ok, lowGasWarning: false）
curl -s http://127.0.0.1:4020/health/facilitator && echo ""

# 3. 确认 402 挑战返回 Base 主网 USDC、正确收款地址及 HTTPS resource
curl -s -w "\nHTTP=%{http_code}\n" https://api.your-domain.com/api/v1/paid/ping

# 4. 确认公网无法直接访问 /facilitator（期望 HTTP 403）
curl -s -o /dev/null -w "PUBLIC_FACILITATOR_HTTP=%{http_code}\n" https://api.your-domain.com/facilitator/supported
```

全部核对项：

- [ ] `/health/facilitator` 返回 `status: "ok"`、`blockNumber` 持续增长、`ethBalance >= 0.005`
- [ ] `/api/v1/paid/ping` 返回 HTTP `402`，`accepts[0].network` 为 `"base"`，`accepts[0].payTo` 为 `0x5c8E2fd639AaBa1DdB76504fC33A608528c6f975`
- [ ] `accepts[0].resource` 为 `https://api.your-domain.com/api/v1/paid/ping`
- [ ] 公网访问 `https://api.your-domain.com/facilitator/supported` 返回 `403`
- [ ] 发起一笔 `$0.001` 的真实买方签名请求到 `/api/v1/paid/ping`，确认返回 `200`、响应头包含 `X-PAYMENT-RESPONSE`，并在 BaseScan 上查到 USDC 进入 `0x5c8E2fd639AaBa1DdB76504fC33A608528c6f975`

---

## 9. 拆分部署说明（可选）

如果后续有多台业务服务器需要共用同一个 Facilitator 结算热钱包，可拆分为两个独立进程/主机部署：

1. **Facilitator 结算节点**（单实例，仅内网可达）：
   - `.env.production` 中设置 `SERVICE_MODE=facilitator`、`FACILITATOR_LOCAL_ONLY=false`
   - 必填 `FACILITATOR_AUTH_TOKEN` 与 `FACILITATOR_ALLOWED_PAY_TO=0x5c8E2fd639AaBa1DdB76504fC33A608528c6f975`
   - 仅在内网安全组放通业务机 IP 访问 4020 端口
2. **业务节点**（可多实例水平扩展）：
   - 设置 `SERVICE_MODE=seller`、`FACILITATOR_URL=http://<内网FacilitatorIP>:4020/facilitator`
   - 填入与结算节点一致的 `FACILITATOR_AUTH_TOKEN` 与 `SELLER_PAY_TO`（业务节点无需持有 `FACILITATOR_PRIVATE_KEY`）

---

## 10. 日常运维与故障排查

### 代码更新与重启

```bash
cd /opt/x402facilitator
nvm use 20
git pull
npm ci --omit=dev
npm run check:compat
pm2 restart x402-base-facilitator --update-env
```

> 修改 `.env` / `.env.production` / `.env.local` 后，执行 `pm2 restart x402-base-facilitator --update-env` 即可生效。

### 常见故障速查

| 现象 | 常见原因 | 处理方式 |
| --- | --- | --- |
| 启动直接退出并提示 `Node.js v18.x 不满足本项目要求` | PM2 默认使用了宿主机旧版 `node` | 执行 `pm2 delete x402-base-facilitator`，重新用 `PM2_NODE_INTERPRETER=$(nvm which 20) pm2 start ecosystem.config.cjs` 启动并 `pm2 save` |
| `npm install` 报 `node-gyp` / `GCC` / `GLIBC` 错误 | 未启用 `.npmrc` 或手动加了覆盖参数 | 确认项目根目录存在 `.npmrc` 且包含 `ignore-scripts=true`，执行 `npm ci --omit=dev` |
| `/health/facilitator` 显示 `status: "degraded"` | 热钱包 ETH 余额低于 `FACILITATOR_MIN_ETH_WARN` | 在 Base 主网向 `facilitatorAddress` 补充少量 ETH（如 `0.01` ETH） |
| 支付结算偶发超时或报 `429` | 使用了公共 RPC `mainnet.base.org` 被限流 | 在 `.env.production` 中将 `BASE_RPC_URL` 换为专属 RPC，并配置 `BASE_FALLBACK_RPC_URLS` |
| 402 响应中的 `resource` 显示 `http://` 而非 `https://` | Nginx 未转发 `X-Forwarded-Proto` 或未配置 `PUBLIC_BASE_URL` | 确认 `.env` 中 `TRUST_PROXY=true`，并在 `.env.production` 显式填写 `PUBLIC_BASE_URL=https://你的域名` |
| Nginx 反代返回 `502 Bad Gateway` | CentOS 8.5 SELinux 拦截或后端端口未监听 | 执行 `setsebool -P httpd_can_network_connect 1` 并核对 `ss -tlnp \| grep 4020` |
| 并发支付出现 `nonce too low` / `replacement transaction underpriced` | PM2 启动了多实例或同一热钱包私钥被其他进程复用 | 确保 `ecosystem.config.cjs` 为 `instances: 1`（`fork`），且该私钥仅供本服务独占使用 |
