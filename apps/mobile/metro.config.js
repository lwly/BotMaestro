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

module.exports = config;
