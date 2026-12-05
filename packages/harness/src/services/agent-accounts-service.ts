import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, lstat, realpath, rm, symlink } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { resolveDataDir, type EngineAccountMeta, type EngineId } from "@botmaestro/protocol";
import { defaultProcessHost, type EngineDriver, type ProcHandle } from "@botmaestro/driver-core";
import { AppError } from "../http/middleware/error-handler.js";

export interface AgentAccountsOptions {
  /** 测试注入；缺省从数据目录派生（生产即 ~/.botmaestro/agent-accounts） */
  baseDir?: string;
  /** 测试注入宿主；缺省进程内宿主 */
  host?: typeof defaultProcessHost;
}

export type EngineAccountDriver = Pick<EngineDriver, "capabilities" | "accountDescriptor" | "loginWith">;

/** 账号元数据存取（SettingsService 结构化满足）；便于测试替换。 */
export interface AccountsStore {
  getAccounts(): Promise<EngineAccountMeta[]>;
  saveAccounts(accounts: EngineAccountMeta[]): Promise<void>;
}

/**
 * 引擎多账号目录管理（TECH v0.7 §4.1，M2-A）。
 * 布局：~/.botmaestro/agent-accounts/<engine>/<accountId>/
 *   ├─ 共享软链 → 本机默认账号对应目录（sessions/history 等只留一份）
 *   └─ 各账号自有文件（auth.json / credentials）
 * 元数据在 settings.json accounts（不存凭据）；本机默认账号（id="default"）隐含，
 * 不注入任何变量、不可删。环境变量注入经 ProcSpec.env（M1-B）。
 */
export class AgentAccountsService {
  private readonly baseDir: string;
  private readonly host: typeof defaultProcessHost;

  constructor(
    private readonly settings: AccountsStore,
    private readonly getDriver: (engine: EngineId) => EngineAccountDriver | undefined,
    opts: AgentAccountsOptions = {},
  ) {
    this.baseDir = opts.baseDir ?? join(resolveDataDir(), "agent-accounts");
    this.host = opts.host ?? defaultProcessHost;
  }

  /** 账号清单（含引擎默认目录；default 账号隐含不返回）。 */
  async list(engine: EngineId): Promise<{ defaultDir: string | null; accounts: EngineAccountMeta[] }> {
    const descriptor = this.descriptorFor(engine);
    const accounts = (await this.settings.getAccounts()).filter((a) => a.engine === engine);
    return {
      defaultDir: descriptor ? this.expandHome(descriptor.defaultDir) : null,
      accounts,
    };
  }

  /** 新建账号目录 + 共享软链 + 元数据落盘。 */
  async create(engine: EngineId, label: string, id?: string): Promise<EngineAccountMeta> {
    const descriptor = this.requireDescriptor(engine);
    const accountId = id?.trim() || `acct-${randomBytes(4).toString("hex")}`;
    if (accountId === "default") {
      throw new AppError("VALIDATION", "default 是本机默认账号的保留 id", 400);
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(accountId)) {
      throw new AppError("VALIDATION", "账号 id 只允许字母数字与 - _", 400);
    }
    const accounts = await this.settings.getAccounts();
    if (accounts.some((a) => a.engine === engine && a.id === accountId)) {
      throw new AppError("CONFLICT", "同引擎下账号 id 已存在", 409);
    }

    const dir = join(this.baseDir, engine, accountId);
    await mkdir(dir, { recursive: true });
    // 共享软链：只链清单声明的相对路径，且默认目录里真实存在的；自有文件（auth.json 等）不链
    const defaultDir = this.expandHome(descriptor.defaultDir);
    for (const link of descriptor.sharedLinks) {
      const target = join(defaultDir, link);
      const linkPath = join(dir, link);
      if (!existsSync(target) || existsSync(linkPath)) continue;
      try {
        await symlink(target, linkPath, "dir");
      } catch {
        // 个别软链失败不阻塞建号（自有目录也可用）
      }
    }

    const meta: EngineAccountMeta = {
      id: accountId,
      engine,
      label: label.trim() || accountId,
      isDefault: false,
    };
    await this.settings.saveAccounts([...accounts, meta]);
    return meta;
  }

  /** 删除账号目录与元数据；default 账号不可删（它根本不在清单里）。 */
  async remove(engine: EngineId, accountId: string): Promise<void> {
    if (accountId === "default") {
      throw new AppError("VALIDATION", "本机默认账号不可删除", 400);
    }
    const accounts = await this.settings.getAccounts();
    const meta = accounts.find((a) => a.engine === engine && a.id === accountId);
    if (!meta) {
      throw new AppError("NOT_FOUND", "账号不存在", 404);
    }
    // rm recursive 不跟随目录软链（只 unlink 链接本身），自有文件随目录删除
    await rm(join(this.baseDir, engine, accountId), { recursive: true, force: true });
    await this.settings.saveAccounts(accounts.filter((a) => a !== meta));
  }

  /**
   * 账号进程环境注入（TECH §4.2）：default/未知账号返回 {}（不注入），
   * 其余返回 { [descriptor.envVar]: 账号配置目录 }。
   */
  async envFor(engine: EngineId, accountId: string | undefined): Promise<Record<string, string>> {
    if (!accountId || accountId === "default") return {};
    const descriptor = this.descriptorFor(engine);
    if (!descriptor) return {};
    const accounts = await this.settings.getAccounts();
    if (!accounts.some((a) => a.engine === engine && a.id === accountId)) return {};
    return { [descriptor.envVar]: join(this.baseDir, engine, accountId) };
  }

  /** 在账号 env 下发起登录（doctor 同款子进程方案）；不等待完成，登录状态经 probe 轮询。 */
  async login(engine: EngineId, accountId: string): Promise<ProcHandle> {
    const driver = this.getDriver(engine);
    if (!driver?.loginWith) {
      throw new AppError("VALIDATION", "该引擎不支持账号登录", 400);
    }
    const accountEnv = await this.envFor(engine, accountId);
    return driver.loginWith(accountEnv, this.host);
  }

  /** 软链健康检查：返回断链/缺失的共享链接清单（设备/目录被移动时 UI 提示）。 */
  async healthCheck(engine: EngineId, accountId: string): Promise<string[]> {
    const descriptor = this.descriptorFor(engine);
    if (!descriptor) return [];
    const dir = join(this.baseDir, engine, accountId);
    const broken: string[] = [];
    for (const link of descriptor.sharedLinks) {
      const linkPath = join(dir, link);
      try {
        const st = await lstat(linkPath);
        if (!st.isSymbolicLink()) {
          broken.push(link);
          continue;
        }
        await realpath(linkPath);
      } catch {
        broken.push(link);
      }
    }
    return broken;
  }

  // ── 内部 ───────────────────────────────────────────────────────

  private descriptorFor(engine: EngineId): EngineAccountDriver["accountDescriptor"] | undefined {
    const driver = this.getDriver(engine);
    if (!driver?.capabilities.accounts) return undefined;
    return driver.accountDescriptor;
  }

  private requireDescriptor(engine: EngineId): NonNullable<EngineAccountDriver["accountDescriptor"]> {
    const descriptor = this.descriptorFor(engine);
    if (!descriptor) {
      throw new AppError("VALIDATION", "该引擎不支持多配置目录账号", 400);
    }
    return descriptor;
  }

  private expandHome(path: string): string {
    if (path === "~") return homedir();
    if (path.startsWith("~/")) return join(homedir(), path.slice(2));
    return path;
  }
}
