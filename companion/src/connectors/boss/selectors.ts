export const CONNECTOR_VERSION = "boss-web-v2026.08" as const;
export const BOSS_ORIGIN = "https://www.zhipin.com";

export function resolveConnectorOrigin(
  acceptanceMode: boolean,
  fixtureOrigin?: string,
): string {
  if (!fixtureOrigin) return BOSS_ORIGIN;
  if (!acceptanceMode)
    throw new Error("fixture_origin_requires_acceptance_mode");
  const parsed = new URL(fixtureOrigin);
  if (
    parsed.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error("fixture_origin_must_be_loopback_http_origin");
  }
  return parsed.origin;
}

export const selectors = {
  login: ['[data-jobpilot="login"]', ".login-wrap", 'form[action*="login"]'],
  captcha: ['[data-jobpilot="captcha"]', ".captcha", '[class*="geetest"]'],
  riskControl: [
    '[data-jobpilot="risk-control"]',
    ".security-check",
    '[class*="risk"]',
  ],
  searchRoot: [
    '[data-jobpilot="search-results"]',
    ".job-list-box",
    ".job-list-container",
    ".search-job-result",
  ],
  jobCard: '[data-jobpilot="job-card"]',
  detailRoot: [
    '[data-jobpilot="job-detail"]',
    ".job-detail-box",
    ".job-detail",
  ],
  detailDescription: '[data-jobpilot="job-description"]',
  conversationRoot: [
    '[data-jobpilot="conversation"]',
    ".chat-container",
    ".conversation-container",
    ".startchat-dialog",
  ],
  message: '[data-jobpilot="message"],.message-item',
  messageBody: [
    ".text-content",
    ".message-content > p",
    ".message-content",
    ".text",
  ],
  composer:
    '[data-jobpilot="composer"],.edit-area[contenteditable="true"],.edit-area textarea,.chat-input[contenteditable="true"],.chat-input [contenteditable="true"],.chat-input textarea',
  sendButton: '[data-jobpilot="send"],.send-message,.btn-send',
} as const;

export const runtimeVisibleFunction = `(e) => {
  for (let current = e; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    const ariaHidden = current.getAttribute('aria-hidden')?.trim().toLowerCase();
    const inlineDisplay = current.style.display.trim().toLowerCase();
    const inlineVisibility = current.style.visibility.trim().toLowerCase();
    const computedDisplay = style.display.trim().toLowerCase();
    const computedVisibility = style.visibility.trim().toLowerCase();
    if (
      current.hasAttribute('hidden') ||
      ariaHidden === 'true' ||
      inlineDisplay === 'none' ||
      inlineVisibility === 'hidden' ||
      inlineVisibility === 'collapse' ||
      computedDisplay === 'none' ||
      computedVisibility === 'hidden' ||
      computedVisibility === 'collapse'
    ) return false;
  }
  return true;
}`;
