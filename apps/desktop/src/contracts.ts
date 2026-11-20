export type ConnectorState =
  | "disabled"
  | "ready"
  | "paused"
  | "login_required"
  | "challenge"
  | "incompatible"
  | "stopped";

export interface ActionCommand {
  id: string;
  trigger_source?: string;
  position_id?: string | null;
  kind: string;
  status: string;
  payload: {
    target_external_id: string;
    target_position_title?: string | null;
    target_company_name?: string | null;
    outreach?: { message: string };
    attachment?: {
      file_path: string;
      file_version: string;
      recipient_reference: string;
    };
    [key: string]: unknown;
  } | null;
}

export interface SafeNotification {
  id: string;
  type: string;
  safe_summary: string;
  target_url: string | null;
}

export interface PairingResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

export interface CompanionReadiness {
  enabled: boolean;
  emergency_stopped?: boolean;
  configured: boolean;
  missing: string[];
  connector_state: ConnectorState;
  local_compatibility_override: boolean;
}

export interface SearchTaskContract {
  keywords: string[];
  city: string | null;
  salary_min: number | null;
  salary_max: number | null;
  experience: string | null;
  education: string | null;
  excluded_companies: string[];
}

export interface SearchReadCounts {
  anonymous_skipped_count?: number;
  visible_job_count: number;
  protocol_job_count: number | null;
  indexed_job_count: number | null;
}

export interface DiscoveredJob {
  external_id: string;
  source_url: string;
  title: string | null;
  company: string | null;
  location: string | null;
  salary_min: number | null;
  salary_max: number | null;
  experience: string | null;
  education: string | null;
}

export interface JobDetail extends DiscoveredJob {
  jd_text: string;
}

export interface VisibleMessage {
  position_id: string;
  external_thread_id: string;
  recruiter_id: string;
  recruiter_metadata: Record<string, string>;
  external_message_id: string;
  direction: "inbound" | "outbound";
  sender: string;
  platform_time: string;
  body: string;
}

export type CapabilityKind =
  | "login_required"
  | "search"
  | "detail"
  | "conversation"
  | "captcha"
  | "risk_control"
  | "unknown";

export interface Capability {
  kind: CapabilityKind;
  connectorVersion: "boss-web-v2026.08";
  reason: string;
}
