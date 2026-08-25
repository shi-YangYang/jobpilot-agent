import type {
  Capability,
  DiscoveredJob,
  JobDetail,
  VisibleMessage,
} from "../../contracts";
import { BOSS_ORIGIN, CONNECTOR_VERSION, selectors } from "./selectors";

function visible(element: Element): boolean {
  for (
    let current: Element | null = element;
    current;
    current = current.parentElement
  ) {
    const html = current as HTMLElement;
    const computed = html.ownerDocument.defaultView?.getComputedStyle(html);
    const ariaHidden = html.getAttribute("aria-hidden")?.trim().toLowerCase();
    const inlineDisplay = html.style.display.trim().toLowerCase();
    const inlineVisibility = html.style.visibility.trim().toLowerCase();
    const computedDisplay = computed?.display.trim().toLowerCase();
    const computedVisibility = computed?.visibility.trim().toLowerCase();
    if (
      html.hasAttribute("hidden") ||
      ariaHidden === "true" ||
      inlineDisplay === "none" ||
      ["hidden", "collapse"].includes(inlineVisibility) ||
      computedDisplay === "none" ||
      ["hidden", "collapse"].includes(computedVisibility ?? "")
    ) {
      return false;
    }
  }
  return true;
}

function numericAttribute(
  element: Element | null,
  attribute: string,
): number | null {
  if (!element || !visible(element)) return null;
  const raw = element.getAttribute(attribute)?.trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function visibleText(scope: ParentNode, selector: string): string | null {
  const element = scope.querySelector(selector);
  return element && visible(element)
    ? element.textContent.trim() || null
    : null;
}

function matchesAny(
  document: Document,
  candidates: readonly string[],
): boolean {
  return candidates.some((selector) =>
    [...document.querySelectorAll(selector)].some(visible),
  );
}

function visibleMatches(
  document: Document,
  candidates: readonly string[],
): Element[] {
  return [
    ...new Set(
      candidates.flatMap((selector) => [
        ...document.querySelectorAll(selector),
      ]),
    ),
  ].filter(visible);
}

export function detectCapabilityInDocument(
  document: Document,
  locationHref: string,
): Capability {
  let url: URL;
  try {
    url = new URL(locationHref);
  } catch {
    return {
      kind: "unknown",
      connectorVersion: CONNECTOR_VERSION,
      reason: "invalid_url",
    };
  }
  if (
    url.origin !== BOSS_ORIGIN &&
    url.hostname !== "127.0.0.1" &&
    url.hostname !== "localhost"
  ) {
    return {
      kind: "unknown",
      connectorVersion: CONNECTOR_VERSION,
      reason: "origin_not_allowed",
    };
  }
  if (matchesAny(document, selectors.captcha)) {
    return {
      kind: "captcha",
      connectorVersion: CONNECTOR_VERSION,
      reason: "captcha_visible",
    };
  }
  if (matchesAny(document, selectors.riskControl)) {
    return {
      kind: "risk_control",
      connectorVersion: CONNECTOR_VERSION,
      reason: "risk_control_visible",
    };
  }
  if (matchesAny(document, selectors.login)) {
    return {
      kind: "login_required",
      connectorVersion: CONNECTOR_VERSION,
      reason: "manual_login_required",
    };
  }
  const roots = [
    ["conversation", visibleMatches(document, selectors.conversationRoot)],
    ["detail", visibleMatches(document, selectors.detailRoot)],
    ["search", visibleMatches(document, selectors.searchRoot)],
  ] as const;
  const nonEmptyRoots = roots.filter(([, matches]) => matches.length > 0);
  if (nonEmptyRoots.length === 1) {
    const firstRoot = nonEmptyRoots[0];
    if (firstRoot === undefined) {
      return {
        kind: "unknown",
        connectorVersion: CONNECTOR_VERSION,
        reason: "actionable_root_missing",
      };
    }
    const [kind, matches] = firstRoot;
    if (matches.length === 1) {
      return {
        kind,
        connectorVersion: CONNECTOR_VERSION,
        reason: `unique_${kind}_root`,
      };
    }
    return {
      kind: "unknown",
      connectorVersion: CONNECTOR_VERSION,
      reason: `${kind}_root_count:${String(matches.length)}`,
    };
  }
  if (nonEmptyRoots.length > 1) {
    return {
      kind: "unknown",
      connectorVersion: CONNECTOR_VERSION,
      reason: "actionable_root_ambiguous",
    };
  }
  return {
    kind: "unknown",
    connectorVersion: CONNECTOR_VERSION,
    reason: "unsupported_dom",
  };
}

function uniqueVisible(
  document: Document,
  selector: string,
  reason: string,
): Element {
  const matches = [...document.querySelectorAll(selector)].filter(visible);
  const match = matches[0];
  if (matches.length !== 1 || !match) {
    throw new Error(`${reason}:${String(matches.length)}`);
  }
  return match;
}

export function scanVisibleResultsInDocument(
  document: Document,
  limit: number,
): DiscoveredJob[] {
  if (
    detectCapabilityInDocument(document, document.location.href).kind !==
    "search"
  ) {
    throw new Error("capability_not_search");
  }
  return [...document.querySelectorAll(selectors.jobCard)]
    .filter(visible)
    .slice(0, Math.max(0, Math.min(limit, 50)))
    .map((element) => {
      const externalId = element.getAttribute("data-external-id")?.trim();
      const link = element.querySelector<HTMLAnchorElement>("a[href]");
      if (!externalId || !link || !visible(link)) {
        throw new Error("job_card_incomplete");
      }
      const sourceUrl = new URL(link.href, document.location.href);
      if (
        sourceUrl.origin !== BOSS_ORIGIN &&
        sourceUrl.hostname !== "localhost"
      ) {
        throw new Error("job_origin_not_allowed");
      }
      return {
        external_id: externalId,
        source_url: sourceUrl.href,
        title: visibleText(element, '[data-field="title"]'),
        company: visibleText(element, '[data-field="company"]'),
        location: visibleText(element, '[data-field="location"]'),
        salary_min: numericAttribute(
          element.querySelector('[data-field="salary"]'),
          "data-min",
        ),
        salary_max: numericAttribute(
          element.querySelector('[data-field="salary"]'),
          "data-max",
        ),
        experience: visibleText(element, '[data-field="experience"]'),
        education: visibleText(element, '[data-field="education"]'),
      };
    });
}

export function readJobDetailInDocument(document: Document): JobDetail {
  if (
    detectCapabilityInDocument(document, document.location.href).kind !==
    "detail"
  ) {
    throw new Error("capability_not_detail");
  }
  const root = uniqueVisible(
    document,
    selectors.detailDescription,
    "detail_description_count",
  );
  const jdText = root.textContent.trim();
  const externalId = root.getAttribute("data-external-id")?.trim() ?? "";
  if (
    jdText.length < 40 ||
    !externalId ||
    root.getAttribute("data-complete") !== "true"
  ) {
    throw new Error("job_detail_incomplete");
  }
  return {
    external_id: externalId,
    source_url: document.location.href,
    jd_text: jdText,
    title: visibleText(document, '[data-field="title"]'),
    company: visibleText(document, '[data-field="company"]'),
    location: visibleText(document, '[data-field="location"]'),
    salary_min: numericAttribute(
      document.querySelector('[data-field="salary"]'),
      "data-min",
    ),
    salary_max: numericAttribute(
      document.querySelector('[data-field="salary"]'),
      "data-max",
    ),
    experience: visibleText(document, '[data-field="experience"]'),
    education: visibleText(document, '[data-field="education"]'),
  };
}

export function prepareSendTextInDocument(
  document: Document,
  message: string,
): () => boolean {
  if (
    detectCapabilityInDocument(document, document.location.href).kind !==
    "conversation"
  ) {
    throw new Error("capability_not_conversation");
  }
  const composer = uniqueVisible(
    document,
    selectors.composer,
    "composer_count",
  ) as HTMLElement;
  const sendButton = uniqueVisible(
    document,
    selectors.sendButton,
    "send_button_count",
  ) as HTMLElement;
  if (
    sendButton.getAttribute("aria-disabled") === "true" ||
    (sendButton instanceof HTMLButtonElement && sendButton.disabled)
  ) {
    throw new Error("send_button_disabled");
  }
  const normalized = message.trim();
  if (!normalized) throw new Error("empty_message");
  if (
    composer instanceof HTMLInputElement ||
    composer instanceof HTMLTextAreaElement
  ) {
    composer.value = normalized;
  } else if (composer.isContentEditable) {
    composer.textContent = normalized;
  } else {
    throw new Error("composer_not_editable");
  }
  composer.dispatchEvent(
    new InputEvent("input", { bubbles: true, data: normalized }),
  );
  return () => {
    if (
      detectCapabilityInDocument(document, document.location.href).kind !==
      "conversation"
    ) {
      return false;
    }
    try {
      const currentComposer = uniqueVisible(
        document,
        selectors.composer,
        "composer_count",
      );
      const currentSendButton = uniqueVisible(
        document,
        selectors.sendButton,
        "send_button_count",
      );
      if (currentComposer !== composer || currentSendButton !== sendButton) {
        return false;
      }
    } catch {
      return false;
    }
    if (
      sendButton.getAttribute("aria-disabled") === "true" ||
      (sendButton instanceof HTMLButtonElement && sendButton.disabled)
    ) {
      return false;
    }
    const currentValue =
      composer instanceof HTMLInputElement ||
      composer instanceof HTMLTextAreaElement
        ? composer.value
        : composer.textContent;
    if (currentValue.trim() !== normalized) return false;
    sendButton.click();
    return true;
  };
}

export function confirmSentTextInDocument(
  document: Document,
  message: string,
): boolean {
  const normalized = message.trim();
  if (
    detectCapabilityInDocument(document, document.location.href).kind !==
    "conversation"
  ) {
    return false;
  }
  return [...document.querySelectorAll(selectors.message)].some(
    (element) =>
      visible(element) &&
      element.getAttribute("data-direction") === "outbound" &&
      element.textContent.trim() === normalized,
  );
}

export function syncVisibleMessagesInDocument(
  document: Document,
): VisibleMessage[] {
  if (
    detectCapabilityInDocument(document, document.location.href).kind !==
    "conversation"
  ) {
    throw new Error("capability_not_conversation");
  }
  const root = uniqueVisible(
    document,
    selectors.conversationRoot[0],
    "conversation_root_count",
  );
  const positionId = root.getAttribute("data-position-id")?.trim();
  const externalThreadId = root.getAttribute("data-thread-id")?.trim();
  const recruiterId = root.getAttribute("data-recruiter-id")?.trim();
  if (!positionId || !externalThreadId || !recruiterId) {
    throw new Error("conversation_context_incomplete");
  }
  return [...document.querySelectorAll(selectors.message)]
    .filter(visible)
    .map((element) => {
      const id = element.getAttribute("data-external-id")?.trim();
      const direction = element.getAttribute("data-direction");
      const platformTime = element.getAttribute("data-platform-time");
      const body = element.textContent.trim();
      if (
        !id ||
        !platformTime ||
        !body ||
        !["inbound", "outbound"].includes(direction ?? "")
      ) {
        throw new Error("message_incomplete");
      }
      return {
        position_id: positionId,
        external_thread_id: externalThreadId,
        recruiter_id: recruiterId,
        recruiter_metadata: {},
        external_message_id: id,
        direction: direction as "inbound" | "outbound",
        sender: element.getAttribute("data-sender")?.trim() || "unknown",
        platform_time: platformTime,
        body,
      };
    })
    .sort(
      (left, right) =>
        left.platform_time.localeCompare(right.platform_time) ||
        left.external_message_id.localeCompare(right.external_message_id),
    );
}
