import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ImageAttachment } from "@botmaestro/protocol";

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/**
 * 把用户消息携带的图片附件写入 <dataDir>/uploads/<threadId>/，
 * 返回绝对路径列表（顺序与 images 一致），供驱动传给 CLI。
 */
export async function saveUploads(
  dataDir: string,
  threadId: string,
  images: ImageAttachment[],
): Promise<string[]> {
  if (images.length === 0) return [];
  const dir = join(dataDir, "uploads", threadId);
  await mkdir(dir, { recursive: true });
  const stamp = Date.now();
  const paths: string[] = [];
  for (let i = 0; i < images.length; i++) {
    const img = images[i]!;
    const ext = MIME_EXT[img.mime] ?? "png";
    const file = join(dir, `${stamp}-${i}.${ext}`);
    await writeFile(file, Buffer.from(img.base64, "base64"));
    paths.push(file);
  }
  return paths;
}
