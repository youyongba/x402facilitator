import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

/**
 * 分层环境配置加载（本地 macOS 与韩国 CentOS 8.5 共用同一份代码）
 *
 * 优先级（由高到低）：
 *   1. 真实进程环境变量（PM2 / systemd / shell export）—— 拥有最终决定权
 *   2. .env.local                本机或服务器的私有覆盖项，绝不提交版本库
 *   3. .env.${NODE_ENV}          环境专属配置（.env.development / .env.production）
 *   4. .env                      共享默认值
 *
 * 说明：读取顺序按优先级由低到高叠加，最后只把"进程中尚不存在的键"写入 process.env，
 *       从而保证真实环境变量永远高于配置文件。
 *
 * 未设置 NODE_ENV 时按 production 处理（避免在服务器上误加载开发配置）；
 * 本地开发请使用 npm run dev，脚本会显式设置 NODE_ENV=development。
 */
export function loadEnvFiles({
  cwd = process.cwd(),
  nodeEnv = process.env.NODE_ENV || "production",
} = {}) {
  const fileNames = [".env", `.env.${nodeEnv}`, ".env.local"];

  const merged = {};
  const loadedFiles = [];

  for (const fileName of fileNames) {
    const fullPath = path.join(cwd, fileName);
    if (!fs.existsSync(fullPath)) {
      continue;
    }
    try {
      Object.assign(merged, dotenv.parse(fs.readFileSync(fullPath)));
      loadedFiles.push(fileName);
    } catch (error) {
      throw new Error(
        `Failed to parse env file ${fullPath}: ${error instanceof Error ? error.message : error}`
      );
    }
  }

  let appliedCount = 0;
  for (const [key, value] of Object.entries(merged)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
      appliedCount += 1;
    }
  }

  if (process.env.NODE_ENV === undefined) {
    process.env.NODE_ENV = nodeEnv;
  }

  return { loadedFiles, appliedCount, nodeEnv };
}
