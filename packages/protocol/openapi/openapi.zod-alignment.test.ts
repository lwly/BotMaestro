import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type ZodTypeAny, z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import {
  ApprovalRequestSchema,
  BotMetaSchema,
  HealthResponseSchema,
  McpServerListSchema,
  McpServerSchema,
  MigrationSummarySchema,
  ProbeResultSchema,
  ProjectSchema,
  SkillListSchema,
  SkillRecordSchema,
  SendMessageRequestSchema,
  SendMessageResponseSchema,
  SessionMetaSchema,
  TeamMetaSchema,
  TranscriptMessageLineSchema,
  TranscriptRuntimeLineSchema,
} from "../src/api.js";
import { ApiErrorBodySchema, AppErrorCodeSchema } from "../src/errors.js";
import {
  AgentUsageSchema,
  MobileDeviceSchema,
  UsageSnapshotSchema,
  UsageUpdatedEventSchema,
} from "../src/api.js";
import {
  BotPatchSchema,
  McpServerPatchSchema,
  ProjectPatchSchema,
  SkillCreateSchema,
  SessionPatchSchema,
  SessionSummarySchema,
  TargetImpactSchema,
  TeamPatchSchema,
} from "../src/resources.js";
import {
  DeleteCloudDataRequestSchema,
  DeleteCloudDataResponseSchema,
  LoginRequestSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  SessionSchema,
  SessionStatusSchema,
  SyncPolicyPatchSchema,
  SyncPolicySchema,
  SyncRunRequestSchema,
  SyncRunResponseSchema,
  SyncStatusSchema,
} from "../src/account-sync.js";
import { EngineAccountMetaSchema } from "../src/settings-store.js";
import {
  ApprovalRulesSchema,
  UserSettingsPatchSchema,
  UserSettingsSchema,
} from "../src/settings-store.js";

type JsonSchemaObject = {
  required?: string[];
  properties?: Record<string, unknown>;
  enum?: unknown[];
};

type OpenApiSpec = {
  components: {
    schemas: Record<string, JsonSchemaObject>;
  };
};

const ZOD_TO_OPENAPI: Array<{ schema: ZodTypeAny; openApiName: string }> = [
  { schema: ProbeResultSchema, openApiName: "ProbeResult" },
  { schema: UsageSnapshotSchema, openApiName: "UsageSnapshot" },
  { schema: UsageUpdatedEventSchema, openApiName: "UsageUpdatedEvent" },
  { schema: MobileDeviceSchema, openApiName: "MobileDevice" },
  { schema: HealthResponseSchema, openApiName: "HealthResponse" },
  { schema: MigrationSummarySchema, openApiName: "MigrationSummary" },
  { schema: SendMessageRequestSchema, openApiName: "SendMessageRequest" },
  { schema: SendMessageResponseSchema, openApiName: "MessageAccepted" },
  { schema: ApprovalRequestSchema, openApiName: "ApprovalRequest" },
  { schema: ProjectSchema, openApiName: "Project" },
  { schema: ProjectPatchSchema, openApiName: "ProjectPatch" },
  { schema: SessionMetaSchema, openApiName: "SessionMeta" },
  { schema: SessionSummarySchema, openApiName: "SessionSummary" },
  { schema: SessionPatchSchema, openApiName: "SessionPatch" },
  { schema: TargetImpactSchema, openApiName: "TargetImpact" },
  { schema: BotMetaSchema, openApiName: "BotMeta" },
  { schema: BotPatchSchema, openApiName: "BotPatch" },
  { schema: SkillRecordSchema, openApiName: "SkillRecord" },
  { schema: SkillCreateSchema, openApiName: "SkillCreate" },
  { schema: SkillListSchema, openApiName: "SkillList" },
  { schema: McpServerSchema, openApiName: "McpServer" },
  { schema: McpServerPatchSchema, openApiName: "McpServerPatch" },
  { schema: McpServerListSchema, openApiName: "McpServerList" },
  { schema: TeamMetaSchema, openApiName: "TeamMeta" },
  { schema: TeamPatchSchema, openApiName: "TeamPatch" },
  { schema: TranscriptRuntimeLineSchema, openApiName: "TranscriptRuntimeLine" },
  { schema: TranscriptMessageLineSchema, openApiName: "TranscriptMessageLine" },
  { schema: UserSettingsSchema, openApiName: "UserSettings" },
  { schema: EngineAccountMetaSchema, openApiName: "EngineAccountMeta" },
  { schema: UserSettingsPatchSchema, openApiName: "UserSettingsPatch" },
  { schema: ApprovalRulesSchema, openApiName: "ApprovalRules" },
  { schema: ApiErrorBodySchema, openApiName: "ApiError" },
  // M5 Account / Sync (Harness mock routes mounted)
  { schema: LoginRequestSchema, openApiName: "LoginRequest" },
  { schema: RegisterRequestSchema, openApiName: "RegisterRequest" },
  { schema: SessionSchema, openApiName: "Session" },
  { schema: SessionStatusSchema, openApiName: "SessionStatus" },
  { schema: RefreshRequestSchema, openApiName: "RefreshRequest" },
  { schema: SyncPolicySchema, openApiName: "SyncPolicy" },
  { schema: SyncPolicyPatchSchema, openApiName: "SyncPolicyPatch" },
  { schema: SyncStatusSchema, openApiName: "SyncStatus" },
  { schema: SyncRunRequestSchema, openApiName: "SyncRunRequest" },
  { schema: SyncRunResponseSchema, openApiName: "SyncRunResponse" },
  { schema: DeleteCloudDataRequestSchema, openApiName: "DeleteCloudDataRequest" },
  {
    schema: DeleteCloudDataResponseSchema,
    openApiName: "DeleteCloudDataResponse",
  },
];

function sorted(arr: string[] | undefined): string[] {
  return [...(arr ?? [])].sort();
}

function zodJsonSchema(schema: ZodTypeAny): JsonSchemaObject {
  const out = zodToJsonSchema(schema, {
    $refStrategy: "none",
    target: "openApi3",
  });
  return out as JsonSchemaObject;
}

describe("openapi.json vs Zod DTOs", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const spec = JSON.parse(
    readFileSync(join(dir, "openapi.json"), "utf8"),
  ) as OpenApiSpec;

  for (const { schema, openApiName } of ZOD_TO_OPENAPI) {
    it(`${openApiName} matches required fields and property keys`, () => {
      const fromZod = zodJsonSchema(schema);
      const manual = spec.components.schemas[openApiName];
      expect(manual, `missing schema ${openApiName}`).toBeDefined();

      for (const key of fromZod.required ?? []) {
        expect(manual.required ?? [], `${openApiName}.required`).toContain(key);
      }

      const zodKeys = Object.keys(fromZod.properties ?? {}).sort();
      const manualKeys = Object.keys(manual.properties ?? {}).sort();
      for (const key of zodKeys) {
        expect(manualKeys, `${openApiName}.${key}`).toContain(key);
      }
    });
  }

  it("AppErrorCode enum matches Zod", () => {
    const fromZod = zodJsonSchema(AppErrorCodeSchema);
    const manual = spec.components.schemas.AppErrorCode;
    expect(sorted(manual.enum as string[] | undefined)).toEqual(
      sorted((fromZod.enum as string[] | undefined) ?? []),
    );
  });

  it("ApprovalRequest decision enum matches Zod", () => {
    const decision = ApprovalRequestSchema.shape.decision;
    expect(decision).toBeInstanceOf(z.ZodEnum);
    const fromZod = zodJsonSchema(decision);
    const manual =
      spec.components.schemas.ApprovalRequest.properties?.decision as JsonSchemaObject;
    expect(manual.enum).toEqual(fromZod.enum);
  });
});
