import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

function readHarnessToken(): string {
  const fromEnv = process.env.BOTMAESTRO_API_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const dataDir = process.env.BOTMAESTRO_DATA_DIR ?? join(homedir(), ".botmaestro");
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
    transformIndexHtml(html) {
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
        target: "http://127.0.0.1:8799",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});