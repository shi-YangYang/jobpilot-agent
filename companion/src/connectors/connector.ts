import type {
  Capability,
  DiscoveredJob,
  JobDetail,
  SearchTaskContract,
  VisibleMessage,
} from "../contracts";

export interface SendTextResult {
  status: "succeeded" | "failed" | "unknown";
  resultCode: string;
}

export interface ConversationContext {
  position_id: string;
  external_thread_id: string;
  position_title?: string;
  company_name?: string;
}

export interface RecruitingConnector {
  detectCapability(): Promise<Capability>;
  openSearch(task: SearchTaskContract): Promise<void>;
  scanVisibleResults(limit: number): Promise<DiscoveredJob[]>;
  readJobDetail(): Promise<JobDetail>;
  openJobDetail(target: string): Promise<void>;
  openConversation(
    target: string,
    expected?: ConversationContext,
  ): Promise<ConversationContext>;
  openExistingConversation(
    expected: ConversationContext,
  ): Promise<ConversationContext>;
  sendText(
    message: string,
    expected: ConversationContext,
  ): Promise<SendTextResult>;
  sendFile(
    filePath: string,
    expected: ConversationContext,
  ): Promise<SendTextResult>;
  syncVisibleMessages(
    expected?: ConversationContext,
  ): Promise<VisibleMessage[]>;
  takeOver(): void;
  clearSession(): Promise<void>;
  stop(): void;
}
