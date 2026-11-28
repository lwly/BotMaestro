const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const projectRoot = __dirname;
// monorepo 根目录：解析 @botmaestro/protocol（workspace 依赖）
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

// 1) 监听整个 workspace，protocol 源码变更可触发刷新
config.watchFolders = [workspaceRoot];
// 2) 依赖解析同时查 project 与 workspace 的 node_modules
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

// 3) 支持 TS NodeNext 风格的 ".js" 后缀导入：./store.js -> ./store.ts
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    moduleName.startsWith(".") &&
    moduleName.endsWith(".js")
  ) {
    const tsName = moduleName.slice(0, -3);
    for (const ext of [".ts", ".tsx"]) {
      try {
        return context.resolveRequest(context, tsName + ext, platform);
      } catch (_) {
        // 继续尝试下一个扩展名
      }
    }
  }
  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
