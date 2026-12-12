/**
 * Local/mock Account service (M5-Account / G9).
 * Users + encrypted session live under dataDir/account/ — never settings.json.
 */
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  LoginRequestSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  SessionSchema,
  type LoginRequest,
  type RefreshRequest,
  type RegisterRequest,
  type Session,
  type SessionStatus,
} from "@botmaestro/protocol";
import { AppError } from "../http/middleware/error-handler.js";
import { normalizeRemoteBaseUrl } from "./remote-url.js";

const scryptAsync = promisify(scrypt);

const ACCESS_TTL_MS = 60 * 60 * 1000; // 1h
const USERS_FILE = "users.json";
const SESSION_FILE = "session.enc";
const VAULT_KEY_FILE = "vault.key";

interface StoredUser {
  userId: string;
  email: string;
  displayName?: string;
  /** `saltB64:hashB64` via scrypt */
  passwordHash: string;
  createdAt: string;
}

interface UsersFile {
  version: 1;
  users: StoredUser[];
}

export interface AccountServiceOptions {
  /**
   * Shared mock account directory (users.json) so two dataDirs can login
   * as the same userId — dual-device acceptance (G11). Session vault stays
   * per-dataDir under `dataDir/account/`.
   */
  sharedUsersDir?: string;
  /** remote 模式下注册/登录/刷新走 {remoteBaseUrl}/account/*。 */
  remote?: boolean;
  remoteBaseUrl?: string;
}

export class AccountService {
  private users: StoredUser[] = [];
  private session: Session | null = null;
  private vaultKey: Buffer | null = null;
  private readonly accountDir: string;
  private readonly usersDir: string;
  private readonly remote: boolean;
  private readonly remoteBaseUrl: string | null;

  private constructor(dataDir: string, opts: AccountServiceOptions = {}) {
    this.accountDir = join(dataDir, "account");
    this.usersDir = opts.sharedUsersDir ?? this.accountDir;
    this.remote = opts.remote === true;
    this.remoteBaseUrl = normalizeRemoteBaseUrl(opts.remoteBaseUrl);
  }

  static async create(
    dataDir: string,
    opts: AccountServiceOptions = {},
  ): Promise<AccountService> {
    const svc = new AccountService(dataDir, opts);
    await mkdir(svc.accountDir, { recursive: true });
    await mkdir(svc.usersDir, { recursive: true });
    await svc.loadUsers();
    await svc.loadVaultKey();
    await svc.loadSession();
    return svc;
  }

  /** Access token for future Sync Client injection; null when logged out. */
  getAccessToken(): string | null {
    if (!this.session) return null;
    if (Date.parse(this.session.expiresAt) <= Date.now()) return null;
    return this.session.accessToken;
  }

  getSessionStatus(): SessionStatus {
    if (!this.session) {
      return { authenticated: false, session: null };
    }
    if (Date.parse(this.session.expiresAt) <= Date.now()) {
      // Access expired — still report session shape if refresh is possible;
      // clients should call refresh. Keep authenticated true until logout/refresh fails.
      return { authenticated: true, session: this.session };
    }
    return { authenticated: true, session: this.session };
  }

  async register(body: unknown): Promise<Session> {
    let req: RegisterRequest;
    try {
      req = RegisterRequestSchema.parse(body);
    } catch {
      throw new AppError("VALIDATION", "邮箱或密码格式无效（密码至少 8 位）", 400);
    }
    if (this.remote) {
      return this.remoteAuth("register", req);
    }
    await this.loadUsers();
    const email = normalizeEmail(req.email);
    if (this.users.some((u) => u.email === email)) {
      throw new AppError("CONFLICT", "该邮箱已注册", 409);
    }
    const passwordHash = await hashPassword(req.password);
    const user: StoredUser = {
      userId: `usr_${randomBytes(8).toString("hex")}`,
      email,
      displayName: req.displayName?.trim() || undefined,
      passwordHash,
      createdAt: new Date().toISOString(),
    };
    this.users.push(user);
    await this.saveUsers();
    return this.issueSession(user);
  }

  async login(body: unknown): Promise<Session> {
    let req: LoginRequest;
    try {
      req = LoginRequestSchema.parse(body);
    } catch {
      throw new AppError("VALIDATION", "邮箱或密码格式无效（密码至少 8 位）", 400);
    }
    if (this.remote) {
      return this.remoteAuth("login", req);
    }
    await this.loadUsers();
    const email = normalizeEmail(req.email);
    const user = this.users.find((u) => u.email === email);
    if (!user || !(await verifyPassword(req.password, user.passwordHash))) {
      throw new AppError("UNAUTHORIZED", "邮箱或密码错误", 401);
    }
    return this.issueSession(user);
  }

  async logout(): Promise<{ ok: true }> {
    if (this.remote && this.remoteBaseUrl && this.session?.refreshToken) {
      await fetch(`${this.remoteBaseUrl}/account/logout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refreshToken: this.session.refreshToken }),
      }).catch(() => undefined);
    }
    this.session = null;
    await this.clearSessionFile();
    return { ok: true };
  }

  async refresh(body: unknown): Promise<Session> {
    let req: RefreshRequest;
    try {
      req = RefreshRequestSchema.parse(body);
    } catch {
      throw new AppError("VALIDATION", "refreshToken 无效", 400);
    }
    if (!this.session || this.session.refreshToken !== req.refreshToken) {
      throw new AppError("UNAUTHORIZED", "登录已失效，请重新登录", 401);
    }
    if (this.remote) {
      return this.remoteAuth("refresh", req);
    }
    await this.loadUsers();
    const user = this.users.find((u) => u.userId === this.session!.userId);
    if (!user) {
      await this.logout();
      throw new AppError("UNAUTHORIZED", "登录已失效，请重新登录", 401);
    }
    return this.issueSession(user);
  }

  private async remoteAuth(
    action: "register" | "login" | "refresh",
    body: unknown,
  ): Promise<Session> {
    if (!this.remoteBaseUrl) {
      throw new AppError("INTERNAL", "remote 账号服务未配置 BOTMAESTRO_SYNC_BASE_URL", 500);
    }
    let res: Response;
    try {
      res = await fetch(`${this.remoteBaseUrl}/account/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new AppError("INTERNAL", "无法连接 remote 账号服务", 502);
    }
    const payload = await res.json().catch(() => null) as {
      error?: { message?: unknown };
      message?: unknown;
    } | null;
    if (!res.ok) {
      const detail = payload?.error?.message ?? payload?.message;
      const message =
        typeof detail === "string" && detail.trim()
          ? detail
          : `remote 账号服务失败（HTTP ${res.status}）`;
      if (res.status === 400) throw new AppError("VALIDATION", message, 400);
      if (res.status === 401) throw new AppError("UNAUTHORIZED", message, 401);
      if (res.status === 409) throw new AppError("CONFLICT", message, 409);
      throw new AppError("INTERNAL", message, 502);
    }
    try {
      const session = SessionSchema.parse(payload);
      this.session = session;
      await this.saveSession();
      return session;
    } catch {
      throw new AppError("INTERNAL", "remote 账号服务返回了非法 Session", 502);
    }
  }

  private async issueSession(user: StoredUser): Promise<Session> {
    const session = SessionSchema.parse({
      userId: user.userId,
      email: user.email,
      displayName: user.displayName,
      accessToken: randomBytes(32).toString("base64url"),
      refreshToken: randomBytes(32).toString("base64url"),
      expiresAt: new Date(Date.now() + ACCESS_TTL_MS).toISOString(),
    });
    this.session = session;
    await this.saveSession();
    return session;
  }

  private async loadUsers(): Promise<void> {
    try {
      const raw = await readFile(join(this.usersDir, USERS_FILE), "utf8");
      const parsed = JSON.parse(raw) as UsersFile;
      if (parsed?.version === 1 && Array.isArray(parsed.users)) {
        this.users = parsed.users;
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
    }
  }

  private async saveUsers(): Promise<void> {
    const file: UsersFile = { version: 1, users: this.users };
    const path = join(this.usersDir, USERS_FILE);
    await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  private async loadVaultKey(): Promise<void> {
    const path = join(this.accountDir, VAULT_KEY_FILE);
    try {
      this.vaultKey = await readFile(path);
      if (this.vaultKey.length !== 32) {
        this.vaultKey = randomBytes(32);
        await writeFile(path, this.vaultKey, { mode: 0o600 });
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
      this.vaultKey = randomBytes(32);
      await writeFile(path, this.vaultKey, { mode: 0o600 });
    }
  }

  private async loadSession(): Promise<void> {
    if (!this.vaultKey) return;
    try {
      const blob = await readFile(join(this.accountDir, SESSION_FILE));
      const plain = decrypt(blob, this.vaultKey);
      const parsed = SessionSchema.parse(JSON.parse(plain));
      this.session = parsed;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return;
      // Corrupt / wrong key — start logged out.
      this.session = null;
    }
  }

  private async saveSession(): Promise<void> {
    if (!this.session || !this.vaultKey) return;
    const plain = JSON.stringify(this.session);
    const blob = encrypt(plain, this.vaultKey);
    await writeFile(join(this.accountDir, SESSION_FILE), blob, { mode: 0o600 });
  }

  private async clearSessionFile(): Promise<void> {
    try {
      await unlink(join(this.accountDir, SESSION_FILE));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
    }
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt.toString("base64")}:${hash.toString("base64")}`;
}

async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [saltB64, hashB64] = stored.split(":");
  if (!saltB64 || !hashB64) return false;
  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(hashB64, "base64");
  const actual = (await scryptAsync(password, salt, 64)) as Buffer;
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/** AES-256-GCM: iv(12) | tag(16) | ciphertext */
function encrypt(plain: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]);
}

function decrypt(blob: Buffer, key: Buffer): string {
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const data = blob.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    "utf8",
  );
}
