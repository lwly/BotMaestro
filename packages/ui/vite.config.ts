import { readFileSync } from "node:fs";
import { join } from "node:path";
import { profileDefaults, resolveDataDir, resolveProfile } from "@botmaestro/protocol";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

function readHarnessToken(): string {
  const fromEnv = process.env.BOTMAESTRO_API_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  // 与 harness 数据目录口径一致（BOTMAESTRO_DATA_DIR > profile 默认）：
  // dev profile 读 ~/.botmaestro-dev/api-token
  const dataDir = resolveDataDir();
  try {
    return readFileSync(join(dataDir, "api-token"), "utf8").trim();
  } catch {
    return "";
  }
}

/** 开发态页面不经过 Harness，令牌从本机文件注入，恶意源读不到这份 HTML。 */
function harnessTokenPlugin(): Plugin {
  return {
    name: "botmaestro-token",
    transformIndexHtml(html, ctx) {
      // 仅开发服务器注入。build 时若也烙入令牌，桌面版（Electron 每次启动
      // 生成新的随机令牌）会因 meta 里是构建时刻的旧令牌而永远 401 ——
      // 打包产物由 Harness 在运行时注入真令牌（static-ui.ts sendIndex）。
      if (!ctx?.server) return html;
      const token = readHarnessToken();
      if (!/^[a-f0-9]+$/i.test(token)) return html;
      const meta = `<meta name="botmaestro-token" content="${token}">`;
      return html.includes("</head>")
        ? html.replace("</head>", `${meta}</head>`)
        : `${meta}${html}`;
    },
  };
}

export default defineConfig({
  plugins: [react(), harnessTokenPlugin()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.BOTMAESTRO_PORT?.trim() || profileDefaults(resolveProfile()).port}`,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});