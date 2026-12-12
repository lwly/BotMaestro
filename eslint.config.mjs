// 仓库统一 lint（flat config）基线：
// - error 级：一定为 bug 的规则（rules-of-hooks、no-fallthrough、valid-typeof 等零存量规则）
// - warn 级：存量噪音大的规则（any/unused-vars/empty 等），不阻断 CI，增量代码照妖镜
// - react-hooks compiler-era 严规（set-state-in-effect/refs 等）存量为刻意模式，先行关闭
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-bundle/**",
      "**/release/**",
      "**/build/**",
      "**/.vite/**",
      "**/unpackage/**",
      "prototype/**",
      "generated-images/**",
      ".workbuddy/**",
      "**/*.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts,cts,js,mjs,cjs}"],
    languageOptions: {
      globals: { ...globals.node },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      // ── 存量噪音降级 warn（不阻断 CI），逐步清零后可收紧 ──
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-empty-object-type": "warn",
      "@typescript-eslint/no-require-imports": "warn",
      "@typescript-eslint/no-this-alias": "warn",
      "@typescript-eslint/no-unused-expressions": "warn",
      "no-empty": "warn",
      "no-useless-escape": "warn",
      "no-useless-assignment": "warn",
      "prefer-const": "warn",
      "no-prototype-builtins": "warn",
      "no-cond-assign": "warn",
      "no-fallthrough": "warn",
      "no-constant-condition": "warn",
      // ANSI 控制字符解析是 CLI 驱动层的刻意行为
      "no-control-regex": "warn",
      "react-hooks/exhaustive-deps": "warn",
      // ── compiler-era 严规：存量为刻意模式（ref 渲染期同步、effect 内重置 state），先关闭 ──
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/preserve-manual-memoization": "off",
    },
  },
  {
    // 测试文件与脚本：放宽 any
    files: ["**/test/**", "**/*.test.ts", "scripts/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
];
