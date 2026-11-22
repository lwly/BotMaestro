import { resolve } from "node:path";
import {
  ApprovalRulesSchema,
  type ApprovalRules,
} from "@botmaestro/protocol";
import { dataPath, readJsonFile, writeJsonAtomic } from "./json-store.js";

export class ApprovalRulesStore {
  private rules: ApprovalRules = { pathPrefixes: [] };

  constructor(private readonly dataDir: string) {}

  async load(): Promise<void> {
    this.rules = ApprovalRulesSchema.parse(
      await readJsonFile(dataPath(this.dataDir, "approval-rules.json"), {
        pathPrefixes: [],
      }),
    );
  }

  getRules(): ApprovalRules {
    return this.rules;
  }

  matchesPath(candidate: string): boolean {
    const normalized = resolve(candidate);
    return this.rules.pathPrefixes.some((prefix) => {
      const p = resolve(prefix);
      return normalized === p || normalized.startsWith(`${p}/`);
    });
  }

  async addPrefix(prefix: string): Promise<void> {
    const p = resolve(prefix);
    if (this.rules.pathPrefixes.some((x) => resolve(x) === p)) return;
    this.rules = {
      pathPrefixes: [...this.rules.pathPrefixes, p],
    };
    await writeJsonAtomic(dataPath(this.dataDir, "approval-rules.json"), this.rules);
  }
}