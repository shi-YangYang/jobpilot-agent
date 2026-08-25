import type {
  ConversationContext,
  RecruitingConnector,
} from "./connectors/connector";

export interface MessageEventPort {
  event<T extends Record<string, unknown> = Record<string, unknown>>(
    eventId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<T>;
}

export class MessageSyncCursor {
  private readonly messageKeys = new Set<string>();

  has(threadId: string, messageId: string): boolean {
    return this.messageKeys.has(this.key(threadId, messageId));
  }

  add(threadId: string, messageId: string): void {
    this.messageKeys.add(this.key(threadId, messageId));
    if (this.messageKeys.size > 500) {
      const oldest = this.messageKeys.values().next().value;
      if (typeof oldest === "string") this.messageKeys.delete(oldest);
    }
  }

  clear(): void {
    this.messageKeys.clear();
  }

  private key(threadId: string, messageId: string): string {
    return `${String(threadId.length)}:${threadId}${messageId}`;
  }
}

export async function syncVisibleConversation(
  connector: RecruitingConnector,
  backend: MessageEventPort,
  cursor: MessageSyncCursor,
  eventId: () => string,
  expected?: ConversationContext,
): Promise<number> {
  const capability = await connector.detectCapability();
  if (capability.kind !== "conversation") return 0;
  const messages = await connector.syncVisibleMessages(expected);
  let synced = 0;
  for (const message of messages) {
    if (
      expected &&
      (message.position_id !== expected.position_id ||
        message.external_thread_id !== expected.external_thread_id)
    ) {
      throw new Error("conversation_sync_target_changed");
    }
    if (cursor.has(message.external_thread_id, message.external_message_id))
      continue;
    await backend.event(eventId(), "message_synced", { ...message });
    cursor.add(message.external_thread_id, message.external_message_id);
    synced += 1;
  }
  return synced;
}
