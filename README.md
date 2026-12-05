# x402 自托管 Facilitator Express 服务端（Base 主网）

基于 `express`、`x402-express`、`@x402-sovereign/core` 与 `viem` 构建的自托管 x402 Facilitator 与 Express 业务集成服务，面向 Base 主网（Chain ID `8453`，USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`）支付业务，完整兼容韩国云主机 CentOS 8.5（GLIBC 2.28）与 Node.js 20。

## 目录结构

```text
.
├── .env.example                 # 共享基础配置模板
├── .env.development.example     # 本地开发专属配置模板
├── .env.production.example      # 云主机生产专属配置模板
├── .env.local.example           # 私钥/收款地址等敏感配置模板（永不入库）
├── .npmrc                       # ignore-scripts=true，规避 CentOS 8.5 原生编译问题
├── ecosystem.config.cjs         # PM2 部署配置（单实例 fork + 显式解释器支持）
├── package.json
├── src/
│   ├── loader/
│   │   ├── esm-loader.js        # Node 20 ESM Hook，修复 @x402-sovereign/core 相对导入缺 .js 后缀
│   │   └── register.js          # 幂等注册 ESM Hook
│   ├── config/
│   │   ├── loadEnv.js           # 分层环境配置加载（.env / .env.${NODE_ENV} / .env.local）
│   │   └── env.js               # 环境变量解析与格式强校验
│   ├── facilitator/
│   │   └── baseFacilitator.js   # 继承 @x402-sovereign/core Facilitator（自定义 RPC/Fallback、Nonce 串行队列、payTo 白名单、Gas 巡检）
│   ├── middleware/
│   │   └── facilitatorAuth.js   # /facilitator/* 鉴权中间件（Bearer Token + 本机回环限制）
│   ├── routes/
│   │   ├── healthRoutes.js      # /health 与 /health/facilitator
│   │   └── paidRoutes.js        # 示例 Base 主网 x402 付费业务接口
│   ├── app.js                   # Express 应用装配（支持 all / facilitator / seller）
│   └── server.js                # 服务启动入口、Node 版本守卫与优雅退出
└── scripts/
    ├── launch.mjs               # Node 版本自适应启动器（本地与云服务器通用）
    ├── check-compat.js          # CentOS 8.5 / Node.js 20 兼容性自检脚本
    └── test-e2e.js              # 端到端自动化验证脚本（不消耗主网资金）
```

## 本地与韩国服务器双环境方案

同一份代码在本地 macOS 与韩国 CentOS 8.5 上均可直接运行，两端差异仅通过环境配置文件表达，无需改动任何代码。

### 1. Node.js 版本自适应（`scripts/launch.mjs`）

- 本地默认 `node` 往往是 v18.x，不满足项目要求的 `>= 20.18.0`（且缺少 `module.register`）。
- 韩国云主机常见多版本 Node 并存，手动切换易引发 ABI 冲突。
- 因此所有 npm 脚本统一经由 `scripts/launch.mjs` 启动：
  1. 当前 `node` 已满足要求 → 直接使用；
  2. 否则自动扫描 `$NVM_DIR`、`~/.nvm`、`~/.volta`、`/usr/local/n`、Homebrew 等常见目录，挑选**满足条件的最低版本**（优先贴近生产的 Node 20 LTS，避免本地与线上行为漂移）；
  3. 均不可用 → 输出明确指引并退出（退出码 1）。
- 需要强制指定解释器时：`X402_NODE_BIN=/path/to/node/bin/node npm start`。

### 2. 分层环境配置（`src/config/loadEnv.js`）

加载优先级由高到低：

| 优先级 | 来源 | 用途 |
| --- | --- | --- |
| 1 | 真实进程环境变量（PM2 / shell） | 最高优先级，始终覆盖配置文件 |
| 2 | `.env.local` | 本机或服务器的私有覆盖项（私钥、收款地址、Token），**永不入库** |
| 3 | `.env.${NODE_ENV}` | 环境专属配置（`.env.development` / `.env.production`） |
| 4 | `.env` | 两端共享的默认值 |

两端的差异只需落在第 3 层：

| 配置项 | 本地 `.env.development` | 韩国 `.env.production` |
| --- | --- | --- |
| `BASE_RPC_URL` | 公共 RPC 即可（`https://mainnet.base.org`） | 必须换为自有 Key 的专属 RPC |
| `BASE_FALLBACK_RPC_URLS` | 可留空 | 建议配置备用节点自动降级 |
| `PUBLIC_BASE_URL` | 留空，402 的 `resource` 自动取请求地址 | 填 Nginx 后的对外域名 |
| `FACILITATOR_LOCAL_ONLY` | `true` | 一体部署保持 `true`；拆分为独立结算节点时改 `false` |

### 3. 两端初始化与启动对照

| 步骤 | 本地 macOS | 韩国 CentOS 8.5 |
| --- | --- | --- |
| 依赖安装 | `npm ci` | `npm ci` |
| 配置初始化 | 复制 4 个 `.env*.example` | 复制 4 个 `.env*.example` |
| 自检 | `npm run check:compat` | `npm run check:compat` |
| 验证 | `npm test` | `npm test` |
| 启动 | `npm run dev`（热重载） | `pm2 start ecosystem.config.cjs` |
| 日志 | 终端直接输出 | `pm2 logs x402-base-facilitator` |

## CentOS 8.5 + Node.js 20 兼容性说明

1. **Node.js 版本要求**：需 `Node.js >= 20.18.0`（`x402` 传递依赖要求 `>=20.18.0`）。Node.js 20 官方 Linux x64 二进制基于 GLIBC 2.28 构建，可直接运行在 CentOS 8.5 上，无需升级系统 GLIBC/GCC。
2. **规避老旧 GCC 原生编译**：`x402` 间接引入的 `keccak` 在安装时会尝试调用 `node-gyp`。项目内置 `.npmrc` 配置 `ignore-scripts=true`，后端链路仅使用 `viem` / `@noble/*` 纯 JS 加密实现，安装过程零 C++ 编译。
3. **修复 `@x402-sovereign/core` 严格 ESM 报错**：`@x402-sovereign/core@0.4.0` 发布产物中的内部相对导入缺少 `.js` 扩展名，在 Node.js 20 下直接导入会触发 `ERR_MODULE_NOT_FOUND`。项目通过 Node.js 20 原生 `module.register`（`src/loader/esm-loader.js`）定向兼容，无需修改 `node_modules`，`npm ci` 后依然稳定生效。
4. **IPv4 绑定与回环地址**：默认监听 `0.0.0.0`，内部 Facilitator 默认地址使用 `http://127.0.0.1:${PORT}/facilitator`，避免 Node 18+/20+ 将 `localhost` 解析为 IPv6 `::1` 导致调用失败。
5. **热钱包 Nonce 防冲突**：`BaseSovereignFacilitator` 内置结算串行队列，PM2 配置固定 `instances: 1`（`exec_mode: "fork"`），防止并发调用 `transferWithAuthorization` 时发生 EVM Nonce 冲突。

## 快速开始

### 1. 安装依赖与环境自检

```bash
npm ci
npm run check:compat
```

### 2. 初始化环境配置（本地与服务器各执行一次）

```bash
cp .env.example             .env              # 共享默认值
cp .env.development.example .env.development # 本地开发（服务器上可跳过）
cp .env.production.example  .env.production  # 韩国云主机（本地可跳过）
cp .env.local.example       .env.local       # 真实私钥/收款地址，永不入库
```

随后编辑 `.env.local`（两端各自维护），重点核对：

- `FACILITATOR_PRIVATE_KEY`：Facilitator 热钱包私钥（仅用于代付 Base 主网 ETH Gas，建议只存放少量 ETH，与收款地址物理隔离）
- `SELLER_PAY_TO`：Base 主网 USDC 收款钱包地址（可使用多签或冷钱包）
- `FACILITATOR_AUTH_TOKEN`：保护 `/facilitator/verify` 与 `/facilitator/settle` 的随机密钥（建议 `openssl rand -hex 32`）

并按环境编辑 `.env.development` / `.env.production`：

- `X402_NETWORK=base`（联调测试网可临时设为 `base-sepolia`）
- `BASE_RPC_URL`：生产环境务必配置专属 Base 主网 RPC（如 Alchemy / QuickNode / Infura），可搭配 `BASE_FALLBACK_RPC_URLS` 逗号分隔配置备用节点
- `PUBLIC_BASE_URL`：生产环境填 Nginx 反向代理后的对外域名

### 3. 本地验证与启动

```bash
# 运行端到端自动化验证（覆盖健康检查、鉴权、白名单、Base 主网 EIP-712 签名核验，不消耗主网资金）
npm test

# 开发模式启动（自动加载 .env.development，文件变更热重载）
npm run dev

# 生产模式前台启动（自动加载 .env.production）
npm start
```

> `npm run dev` / `npm start` 均经由 `scripts/launch.mjs`，会自动切换到满足要求的 Node 版本。

### 4. CentOS 8.5 生产环境 PM2 部署

```bash
mkdir -p logs
nvm install 20 && nvm use 20   # 首次部署；已有 Node 20 可跳过
# 显式指定 Node.js 20 解释器路径，避免多版本 Node 并存引发异常
PM2_NODE_INTERPRETER=$(which node) pm2 start ecosystem.config.cjs
pm2 save
```

> 若通过 Nginx 反向代理暴露 HTTPS，保持 `TRUST_PROXY=true`，并按需填写 `PUBLIC_BASE_URL=https://你的域名` 以固定 402 响应中的 `resource` URL。同时建议在 Nginx 层禁止公网直接访问 `/facilitator/*`（`SERVICE_MODE=all` 时本服务默认启用 `FACILITATOR_LOCAL_ONLY=true` 双重兜底）。

## 部署模式（`SERVICE_MODE`）

- `all`（默认）：单进程同时托管自托管 Facilitator（`/facilitator/*`）与受 `x402-express` 保护的付费业务接口（`/api/v1/paid/*`）。
- `facilitator`：仅启动独立自托管 Facilitator 节点，供多台内网业务服务器共享结算能力（需关闭 `FACILITATOR_LOCAL_ONLY` 并强制配置 `FACILITATOR_AUTH_TOKEN` 与 `FACILITATOR_ALLOWED_PAY_TO`）。
- `seller`：仅启动业务 Express 服务，通过 `FACILITATOR_URL` + `FACILITATOR_AUTH_TOKEN` 调用外部自托管 Facilitator。

## 接口说明

### 1. 健康检查

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/health` | 进程存活探针（无链上 RPC 调用），返回网络、Chain ID、USDC 合约地址与运行时间 |
| `GET` | `/health/facilitator` | 链上可用性探针，实时读取 Base 主网区块高度及 Facilitator 热钱包 ETH 余额，余额低于 `FACILITATOR_MIN_ETH_WARN` 时返回 `status: "degraded"` 与 `lowGasWarning: true` |

### 2. 自托管 Facilitator 接口（默认前缀 `/facilitator`）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/facilitator/supported` | 无需 Token | 返回当前支持的 x402 协议版本与网络列表（`x402Version: 1, scheme: "exact", network: "base"`） |
| `POST` | `/facilitator/verify` | `Authorization: Bearer <FACILITATOR_AUTH_TOKEN>` | 核验买方 EIP-712 `TransferWithAuthorization` 签名、时间窗、`payTo` 白名单及 Base 主网 USDC 余额，返回 `{ isValid, invalidReason?, payer? }` |
| `POST` | `/facilitator/settle` | `Authorization: Bearer <FACILITATOR_AUTH_TOKEN>` | 复验后由 Facilitator 热钱包串行广播 Base 主网 USDC `transferWithAuthorization` 交易并等待上链回执，返回 `{ success, transaction, network, payer, errorReason? }` |

### 3. 示例受保护业务接口（Base 主网 USDC）

| 方法 | 路径 | 默认定价 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/v1/paid/ping` | `$0.001` | Base 主网微支付连通性探针 |
| `GET` | `/api/v1/paid/data` | `$0.01` | 示例付费数据接口 |
| `POST` | `/api/v1/paid/order` | `$0.05` | 示例付费业务下单接口 |

未携带 `X-PAYMENT` 请求头访问上述接口时，服务端返回 HTTP `402 Payment Required` 与 Base 主网 USDC 支付挑战；买方钱包完成 EIP-3009 签名并通过 `X-PAYMENT` 请求头重试后，服务端经自托管 Facilitator 完成核验与链上结算，并在响应头 `X-PAYMENT-RESPONSE` 中返回 Base64 编码的链上交易哈希与结算回执。
