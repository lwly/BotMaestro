/**
 * relay-server 沙盒部署入口（WorkBuddy 发布为应用）。
 * 与 src/main.ts 的差别：把沙盒注入的 PORT 映射为 RELAY_PORT，并固定绑定 0.0.0.0。
 * 通过 esbuild 打成自包含单文件 server.mjs，见 .workbuddy/deploy-relay/。
 */
import { createRelayServer } from "../packages/relay-server/src/main";

process.env.RELAY_PORT = process.env.PORT ?? "8790";
process.env.RELAY_HOST = process.env.RELAY_HOST ?? "0.0.0.0";

const handle = createRelayServer();
handle.server.listen(
  Number(process.env.RELAY_PORT),
  process.env.RELAY_HOST,
  () => {
    console.info(
      `BotMaestro relay-server ${process.env.RELAY_HOST}:${process.env.RELAY_PORT}（ws: /ws，health: /health）`,
    );
  },
);

const shutdown = (): void => {
  void handle.close().then(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
