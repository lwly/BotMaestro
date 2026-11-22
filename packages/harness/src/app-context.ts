import type { HarnessConfig } from "./config.js";
import { Registry } from "./domain/registry.js";
import { EventHub } from "./events/event-hub.js";
import { TranscriptStore } from "./persistence/transcript-store.js";
import { DriverHost } from "./runtime/driver-host.js";
import { PermissionBroker } from "./runtime/permission-broker.js";
import { TurnManager } from "./runtime/turn-manager.js";
import { ChatService } from "./services/chat-service.js";

export class AppContext {
  readonly registry: Registry;
  readonly transcripts: TranscriptStore;
  readonly hub: EventHub;
  readonly driverHost: DriverHost;
  readonly broker: PermissionBroker;
  readonly turns: TurnManager;
  readonly chat: ChatService;

  private constructor(
    readonly config: HarnessConfig,
    registry: Registry,
    transcripts: TranscriptStore,
    hub: EventHub,
    driverHost: DriverHost,
    broker: PermissionBroker,
    turns: TurnManager,
    chat: ChatService,
  ) {
    this.registry = registry;
    this.transcripts = transcripts;
    this.hub = hub;
    this.driverHost = driverHost;
    this.broker = broker;
    this.turns = turns;
    this.chat = chat;
  }

  static async create(config: HarnessConfig): Promise<AppContext> {
    const registry = await Registry.load(config.dataDir);
    const transcripts = new TranscriptStore(config.dataDir);
    const hub = new EventHub(transcripts);
    const driverHost = new DriverHost();
    const broker = new PermissionBroker(
      hub,
      config.dataDir,
      config.approvalTimeoutMs,
    );
    const turns = new TurnManager(driverHost, hub, broker);
    const chat = new ChatService(registry, transcripts, turns);
    return new AppContext(
      config,
      registry,
      transcripts,
      hub,
      driverHost,
      broker,
      turns,
      chat,
    );
  }
}