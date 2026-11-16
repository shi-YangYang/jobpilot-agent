import { isTrustedFrontendDocumentUrl } from "./desktop-navigation";

export interface DesktopSenderIdentity {
  senderId: number;
  mainWindowId: number;
  isMainFrame: boolean;
  senderUrl: string;
  bootstrapUrl: string;
  legacyControlUrl: string;
  frontendOrigin: string;
  legacyControlAllowed: boolean;
}

export function isTrustedDesktopSender(
  identity: DesktopSenderIdentity,
): boolean {
  if (identity.senderId !== identity.mainWindowId || !identity.isMainFrame)
    return false;
  if (identity.senderUrl === identity.bootstrapUrl) return true;
  if (
    identity.legacyControlAllowed &&
    identity.senderUrl === identity.legacyControlUrl
  )
    return true;
  return isTrustedFrontendDocumentUrl(
    identity.senderUrl,
    identity.frontendOrigin,
  );
}
