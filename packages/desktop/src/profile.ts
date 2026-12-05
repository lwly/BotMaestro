/**
 * desktop 运行身份判定（dev 与打包版隔离）：
 * env BOTMAESTRO_PROFILE 显式指定 > Electron `app.isPackaged` 推断。
 * 打包版（DMG/Electron）→ production；仓库直跑（pnpm dev / electron .）→ dev。
 */
import { parseProfile, type BotmaestroProfile } from "@botmaestro/protocol";

export function resolveDesktopProfile(
  env: NodeJS.ProcessEnv = process.env,
  isPackaged: boolean = false,
): BotmaestroProfile {
  const explicit = parseProfile(env.BOTMAESTRO_PROFILE);
  if (explicit) return explicit;
  return isPackaged ? "production" : "dev";
}
