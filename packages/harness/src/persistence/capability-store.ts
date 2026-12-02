import { randomBytes } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  McpServerListSchema,
  McpServerSchema,
  SkillListSchema,
  type McpServer,
  type SkillRecord,
} from "@botmaestro/protocol";
import { AppError } from "../http/middleware/error-handler.js";
import { parseSkillMarkdown } from "../domain/skill-text.js";
import { readFile } from "node:fs/promises";
import { dataPath, readJsonFile, writeJsonAtomic } from "./json-store.js";

export interface CapabilitySnapshot {
  skills: SkillRecord[];
  mcpServers: McpServer[];
}

/** 技能目录和 MCP 定义只留在本机数据目录，不进 relay。 */
export class CapabilityStore {
  constructor(private readonly dataDir: string) {}

  async snapshot(): Promise<CapabilitySnapshot> {
    const [skills, mcpServers] = await Promise.all([
      this.listSkills(),
      this.listMcpServers(),
    ]);
    return { skills, mcpServers };
  }

  async listSkills(): Promise<SkillRecord[]> {
    const raw = await readJsonFile(this.skillsPath(), { skills: [] });
    return SkillListSchema.parse(raw).skills;
  }

  async addSkill(inputPath: string): Promise<SkillRecord> {
    const dir = await resolveSkillDir(inputPath);
    const raw = await readFile(join(dir, "SKILL.md"), "utf8");
    const parsed = parseSkillMarkdown(raw);
    if (!parsed) {
      throw new AppError(
        "VALIDATION",
        "SKILL.md 需要以 --- 开头的 frontmatter，并且包含 name",
        400,
      );
    }
    const skills = await this.listSkills();
    const existing = skills.find((skill) => skill.path === dir);
    if (existing) {
      const next = { ...existing, name: parsed.name, description: parsed.description };
      await this.writeSkills(skills.map((skill) => (skill.id === existing.id ? next : skill)));
      return next;
    }
    const record: SkillRecord = {
      id: uniqueSkillId(parsed.name, basename(dir), new Set(skills.map((skill) => skill.id))),
      name: parsed.name,
      description: parsed.description,
      path: dir,
    };
    await this.writeSkills([...skills, record]);
    return record;
  }

  async deleteSkill(id: string): Promise<void> {
    const skills = await this.listSkills();
    if (!skills.some((skill) => skill.id === id)) {
      throw new AppError("NOT_FOUND", `技能 ${id} 不存在`, 404);
    }
    await this.writeSkills(skills.filter((skill) => skill.id !== id));
  }

  async listMcpServers(): Promise<McpServer[]> {
    const raw = await readJsonFile(this.mcpPath(), { servers: [] });
    return McpServerListSchema.parse(raw).servers;
  }

  async createMcpServer(body: unknown): Promise<McpServer> {
    const server = assertMcpServer(McpServerSchema.parse(body));
    const servers = await this.listMcpServers();
    if (servers.some((item) => item.id === server.id)) {
      throw new AppError("CONFLICT", `MCP 服务器 ${server.id} 已存在`, 409);
    }
    await this.writeMcp([...servers, server]);
    return server;
  }

  async patchMcpServer(id: string, body: unknown): Promise<McpServer> {
    const patch = McpServerSchema.partial().omit({ id: true }).parse(body);
    const servers = await this.listMcpServers();
    const current = servers.find((item) => item.id === id);
    if (!current) throw new AppError("NOT_FOUND", `MCP 服务器 ${id} 不存在`, 404);
    const next = assertMcpServer({ ...current, ...stripEmpty(patch), id });
    await this.writeMcp(servers.map((item) => (item.id === id ? next : item)));
    return next;
  }

  async deleteMcpServer(id: string): Promise<void> {
    const servers = await this.listMcpServers();
    if (!servers.some((item) => item.id === id)) {
      throw new AppError("NOT_FOUND", `MCP 服务器 ${id} 不存在`, 404);
    }
    await this.writeMcp(servers.filter((item) => item.id !== id));
  }

  private skillsPath(): string {
    return dataPath(this.dataDir, "skills.json");
  }

  private mcpPath(): string {
    return dataPath(this.dataDir, "mcp-servers.json");
  }

  private async writeSkills(skills: SkillRecord[]): Promise<void> {
    await writeJsonAtomic(this.skillsPath(), { skills });
  }

  private async writeMcp(servers: McpServer[]): Promise<void> {
    await writeJsonAtomic(this.mcpPath(), { servers });
  }
}

export function assertMcpServer(server: McpServer): McpServer {
  if (server.transport === "stdio" && !server.command?.trim()) {
    throw new AppError("VALIDATION", "stdio 服务器需要 command", 400);
  }
  if (server.transport === "http" && !server.url?.trim()) {
    throw new AppError("VALIDATION", "http 服务器需要 url", 400);
  }
  return server;
}

async function resolveSkillDir(inputPath: string): Promise<string> {
  const abs = resolve(inputPath);
  let info;
  try {
    info = await stat(abs);
  } catch {
    throw new AppError("VALIDATION", `找不到路径：${abs}`, 400);
  }
  const dir =
    info.isFile() && basename(abs) === "SKILL.md" ? dirname(abs) : abs;
  if (!info.isDirectory() && dir === abs) {
    throw new AppError("VALIDATION", "请填写含 SKILL.md 的目录", 400);
  }
  try {
    await stat(join(dir, "SKILL.md"));
  } catch {
    throw new AppError("VALIDATION", "目录里没有 SKILL.md", 400);
  }
  return realpath(dir);
}

function uniqueSkillId(name: string, dirName: string, taken: Set<string>): string {
  const base = slug(name) || slug(dirName) || `skill-${randomBytes(3).toString("hex")}`;
  if (!taken.has(base)) return base;
  for (let i = 2; i < 100; i += 1) {
    const next = `${base}-${i}`;
    if (!taken.has(next)) return next;
  }
  return `skill-${randomBytes(4).toString("hex")}`;
}

function slug(value: string): string {
  const out = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return /^[a-z][a-z0-9_-]*$/.test(out) ? out : "";
}

function stripEmpty<T extends Record<string, unknown>>(patch: T): T {
  const next = { ...patch };
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) delete next[key];
  }
  return next;
}
