/**
 * HTTP remote Sync backend（OQ-12）。服务端契约：
 * - GET/PUT/DELETE {baseUrl}/sync/workspace
 * - Authorization: Bearer <accessToken>
 * - GET 404 表示云端尚无 workspace；PUT body 为 { entities }。
 */
import type { CloudWorkspace, SyncBackend, SyncEntity } from "./types.js";

export class RemoteSyncBackend implements SyncBackend {
  constructor(private readonly baseUrl: string | null) {}

  async pull(_userId: string, accessToken: string | null): Promise<CloudWorkspace | null> {
    const res = await this.request("GET", accessToken);
    if (res.status === 404) return null;
    return this.workspace(res);
  }

  async push(
    _userId: string,
    entities: SyncEntity[],
    accessToken: string | null,
  ): Promise<CloudWorkspace> {
    const res = await this.request("PUT", accessToken, { entities });
    return this.workspace(res);
  }

  async delete(_userId: string, accessToken: string | null): Promise<void> {
    const res = await this.request("DELETE", accessToken);
    if (!res.ok && res.status !== 404) throw await remoteError(res);
  }

  private request(
    method: "GET" | "PUT" | "DELETE",
    accessToken: string | null,
    body?: unknown,
  ): Promise<Response> {
    if (!this.baseUrl) {
      throw new Error("remote 同步未配置 BOTMAESTRO_SYNC_BASE_URL");
    }
    if (!accessToken) {
      throw new Error("remote 同步需要有效登录令牌，请刷新或重新登录");
    }
    return fetch(`${this.baseUrl}/sync/workspace`, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  private async workspace(res: Response): Promise<CloudWorkspace> {
    if (!res.ok) throw await remoteError(res);
    const parsed = (await res.json()) as CloudWorkspace;
    if (parsed?.version !== 1 || !Array.isArray(parsed.entities)) {
      throw new Error("remote 同步服务返回了非法 workspace");
    }
    return parsed;
  }
}

async function remoteError(res: Response): Promise<Error> {
  let message = `remote 同步失败（HTTP ${res.status}）`;
  try {
    const body = (await res.json()) as { error?: { message?: unknown }; message?: unknown };
    const detail = body.error?.message ?? body.message;
    if (typeof detail === "string" && detail.trim()) message = detail;
  } catch {
    /* 保留状态码错误 */
  }
  return new Error(message);
}
