import type {
  Capability,
  DiscoveredJob,
  JobDetail,
  SearchReadCounts,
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

export type PublishedDocumentReason = "identity" | "missing" | "ambiguous" | "empty" | "short" | "truncated" | "placeholder" | "oversize";
export type PublishedJobDocument =
  | { kind: "complete"; detail: JobDetail }
  | { kind: "incomplete"; reason: PublishedDocumentReason };

export interface RecruitingConnector {
  detectCapability(): Promise<Capability>;
  openSearch(
    task: SearchTaskContract,
    assertCurrent?: () => void,
    readPublishedDocuments?: boolean,
  ): Promise<void>;
  scanVisibleResults(
    limit: number,
    onRead?: (counts: SearchReadCounts) => void,
    assertCurrent?: () => void,
  ): Promise<DiscoveredJob[]>;
  readPublishedJobDocument(job: DiscoveredJob, assertCurrent?: () => void): Promise<PublishedJobDocument>;
  readJobDetail(
    assertCurrent?: () => void,
    card?: Pick<DiscoveredJob, "external_id" | "source_url" | "title" | "company">,
  ): Promise<JobDetail>;
  openJobDetail(target: string, assertCurrent?: () => void): Promise<void>;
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
