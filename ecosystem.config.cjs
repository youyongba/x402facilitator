/**
 * PM2 生产部署配置（适配韩国云主机 CentOS 8.5 + Node.js 20）
 *
 * 环境配置：PM2 注入 NODE_ENV=production，进程内按
 *   真实环境变量 > .env.local > .env.production > .env
 * 的顺序加载（详见 src/config/loadEnv.js）。
 *
 * 显式指定 Node 20 解释器示例（避免多版本 Node 并存冲突）：
 *   PM2_NODE_INTERPRETER=/root/.nvm/versions/node/v20.19.0/bin/node pm2 start ecosystem.config.cjs
 * 若解释器低于 v20.18.0，服务会在启动时输出明确提示并以退出码 1 结束。
 *
 * 注意：Facilitator 使用热钱包向 Base 主网广播交易，必须保持 instances: 1 (fork 模式)
 * 以配合进程内串行队列，避免并发结算引发 EVM Nonce 冲突。
 */
module.exports = {
  apps: [
    {
      name: "x402-base-facilitator",
      script: "./src/server.js",
      cwd: __dirname,
      interpreter: process.env.PM2_NODE_INTERPRETER || "node",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "512M",
      kill_timeout: 12000,
      env: {
        NODE_ENV: "production",
      },
      out_file: "./logs/out.log",
      error_file: "./logs/error.log",
      merge_logs: true,
      log_date_format: "YYYY-MM-DD HH:mm:ss.SSS Z",
    },
  ],
};
