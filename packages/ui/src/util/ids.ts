/** 生成短实体 id，避免与种子 id 冲突。 */
export function newEntityId(kind: string): string {
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
