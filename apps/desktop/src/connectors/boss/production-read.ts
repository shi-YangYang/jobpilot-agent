import { runtimeDetailMetadata, runtimeOwnedDescription } from "./detail-metadata";
import type { DiscoveredJob, SearchReadCounts } from "../../contracts";
import type { ConversationContext } from "../connector";
import { runtimeDetailIdentity, runtimeVisibleEmployer, type VisibleEmployerCard } from "./detail-identity";
import type { BossReadOnlyJobCandidate, BossSearchCandidate } from "./read-only-job-index";
import { runtimeVisibleFunction, selectors } from "./selectors";

export interface BossProductionSearchRead extends SearchReadCounts {
  failure: string | null;
  jobs: DiscoveredJob[];
}

const runtimeValueHelpers = `
  const textOf = (element) => element && visible(element) ? (element.textContent || '').trim() : '';
  const firstText = (scope, candidates) => {
    for (const selector of candidates) {
      const value = textOf(scope.querySelector(selector));
      if (value) return value;
    }
    return '';
  };
  const firstVisible = (scope, candidates) => {
    for (const selector of candidates) {
      const element = scope.querySelector(selector);
      if (element && visible(element)) return element;
    }
    return null;
  };
  const visibleAll = (scope, selector) => [...scope.querySelectorAll(selector)].filter(visible);
  const normalizeIdentity = (value) => value.replace(/\\s+/gu, '').trim();
  const numericAttribute = (element, name) => {
    if (!element || !visible(element)) return null;
    const raw = element.getAttribute(name);
    if (raw === null || raw.trim() === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  const isPrivateUsePoint = (point) => (point >= 0xE000 && point <= 0xF8FF) || (point >= 0xF0000 && point <= 0xFFFFD) || (point >= 0x100000 && point <= 0x10FFFD);
  const decodeSalary = (value, element) => {
    const normalized = Array.from(value).map((character) => {
      const point = character.codePointAt(0) || 0;
      return point >= 0xFF10 && point <= 0xFF19 ? String(point - 0xFF10) : character;
    }).join('');
    const characters = Array.from(normalized);
    if (!characters.some((character) => isPrivateUsePoint(character.codePointAt(0) || 0))) return normalized;
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(96, 64) : document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('salary_canvas_unavailable');
    const font = (element ? getComputedStyle(element).font : '') || '32px sans-serif';
    const renderAlpha = (character) => {
      context.clearRect(0, 0, 96, 64);
      context.font = font;
      context.textBaseline = 'top';
      context.fillStyle = '#000';
      context.fillText(character, 4, 4);
      const pixels = context.getImageData(0, 0, 96, 64).data;
      const alpha = new Uint8ClampedArray(pixels.length / 4);
      for (let source = 3, target = 0; source < pixels.length; source += 4, target += 1) alpha[target] = pixels[source] || 0;
      return alpha;
    };
    const references = Array.from({ length: 10 }, (_, digit) => renderAlpha(String(digit)));
    return characters.map((character) => {
      const point = character.codePointAt(0) || 0;
      if (!isPrivateUsePoint(point)) return character;
      const sample = renderAlpha(character);
      const scores = references.map((reference, digit) => ({ digit, score: reference.reduce((total, alpha, index) => total + Math.abs(alpha - (sample[index] || 0)), 0) })).sort((left, right) => left.score - right.score);
      const best = scores[0];
      const runnerUp = scores[1];
      const distinct = Boolean(best && runnerUp && (best.score === 0 || (runnerUp.score > 0 && best.score / runnerUp.score <= 0.65)));
      if (!best || !distinct) throw new Error('salary_glyph_ambiguous');
      return String(best.digit);
    }).join('');
  };
  const salaryRange = (element) => {
    const attributeMin = numericAttribute(element, 'data-min');
    const attributeMax = numericAttribute(element, 'data-max');
    if (attributeMin !== null && attributeMax !== null && attributeMin <= attributeMax) return [attributeMin, attributeMax];
    const decoded = decodeSalary(textOf(element), element).replaceAll(',', '');
    const values = decoded.match(/[0-9]+(?:[.][0-9]+)?/gu) || [];
    const unitMatch = decoded.match(/K|千|万/iu);
    if (values.length < 2 || !unitMatch) return null;
    const multiplier = /万/u.test(unitMatch[0]) ? 10000 : 1000;
    const minimum = Math.round(Number(values[0]) * multiplier);
    const maximum = Math.round(Number(values[1]) * multiplier);
    return Number.isFinite(minimum) && Number.isFinite(maximum) && minimum >= 0 && minimum <= maximum ? [minimum, maximum] : null;
  };
`;

export function createBossProductionSearchReadScript(
  runtimeOrigin: string,
  capturedCandidates: BossSearchCandidate[] | null,
  limit: number,
): string {
  const safeLimit = Math.max(0, Math.min(Math.trunc(limit), 50));
  return `(() => {
    const visible = ${runtimeVisibleFunction};
    ${runtimeValueHelpers}
    const current = new URL(location.href);
    const captured = ${JSON.stringify(capturedCandidates)};
    if (current.origin !== ${JSON.stringify(runtimeOrigin)} || !current.pathname.includes('/web/geek/job')) throw new Error('search_origin_or_path_invalid');
    if (${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])}.some((selector) => visibleAll(document, selector).length > 0)) throw new Error('page_blocked');
    const roots = [...new Set(${JSON.stringify(selectors.searchRoot)}.flatMap((selector) => visibleAll(document, selector)))];
    if (roots.length !== 1) throw new Error('search_root_invalid');
    const fixtureCards = visibleAll(roots[0], '[data-jobpilot="job-card"]');
    const realCards = visibleAll(roots[0], '.job-card-wrap');
    const fixtureMode = fixtureCards.length > 0;
    const capturedIndexAvailable = !fixtureMode && captured !== null;
    const visibleCards = fixtureMode ? fixtureCards : realCards;
    const cards = visibleCards.slice(0, ${String(safeLimit)});
    let failure = cards.length ? null : 'search_records_missing';
    const accessIds = new Set();
    const parseCard = (card) => {
      const links = visibleAll(card, 'a[href*="/job_detail/"]');
      const link = links.find((candidate) => {
        try { return /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(new URL(candidate.href, current.href).pathname); }
        catch { return false; }
      });
      if (!link) throw new Error('job_link_invalid');
      const source = new URL(link.href, current.href);
      if (source.origin !== current.origin) throw new Error('job_origin_not_allowed');
      const pathId = source.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
      const fixtureId = card.getAttribute('data-external-id')?.trim() || '';
      const external_id = fixtureMode ? fixtureId : pathId;
      const title = firstText(card, ['[data-field="title"]', '.job-name']);
      const company = firstText(card, ['[data-field="company"]', '.company-name', '.boss-name']);
      const locationValue = firstText(card, ['[data-field="location"]', '.company-location']);
      const salaryElement = firstVisible(card, ['[data-field="salary"]', '.job-salary']);
      const salary = salaryRange(salaryElement);
      const metadata = visibleAll(card, '[data-field="experience"],[data-field="education"],.tag-list li,.tag-list span').map(textOf).filter(Boolean);
      const experience = firstText(card, ['[data-field="experience"]']) || metadata[0] || null;
      const education = firstText(card, ['[data-field="education"]']) || metadata[1] || null;
      const missingFields = [
        !external_id ? 'id' : '',
        !title ? 'title' : '',
        !company ? 'company' : '',
        !locationValue ? 'location' : '',
      ].filter(Boolean);
      if (capturedIndexAvailable) {
        const matches = captured.filter((candidate) => candidate.job_id === external_id && normalizeIdentity(candidate.title) === normalizeIdentity(title) && normalizeIdentity(candidate.company) === normalizeIdentity(company));
        if (matches.length !== 1 || (matches[0].list_only !== true && (typeof matches[0].security_id !== 'string' || matches[0].security_id.length < 16 || matches[0].security_id.length > 512))) throw new Error('search_identity_not_indexed');
        accessIds.add(external_id);
      }
      if (missingFields.length > 0) throw new Error('job_card_incomplete:' + missingFields.join('.'));
      return {
        external_id,
        source_url: current.origin + source.pathname,
        title,
        company,
        location: locationValue,
        salary_min: salary?.[0] ?? null,
        salary_max: salary?.[1] ?? null,
        experience,
        education,
      };
    };
    const jobs = [];
    let anonymousSkipped = 0;
    for (const card of cards) {
      // An explicitly undisclosed employer is not a detail candidate. Do not
      // inspect its link, infer the company, or navigate to its detail page.
      if (!fixtureMode && visibleAll(card, '.boss-info.is-anonymous').length > 0) {
        anonymousSkipped++;
        continue;
      }
      try {
        jobs.push(parseCard(card));
      } catch (error) {
        const reason = error instanceof Error ? error.message : '';
        failure ??= /^(job_link_invalid|job_origin_not_allowed|search_identity_not_indexed|job_card_incomplete:[a-z.]+)$/u.test(reason) ? reason : 'search_card_invalid';
      }
    }
    if (capturedIndexAvailable && accessIds.size !== cards.length - anonymousSkipped) failure ??= 'search_index_incomplete';
    return {
      failure,
      jobs: failure ? [] : jobs,
      visible_job_count: visibleCards.length,
      ...(anonymousSkipped ? { anonymous_skipped_count: anonymousSkipped } : {}),
      protocol_job_count: capturedIndexAvailable ? captured.length : null,
      indexed_job_count: capturedIndexAvailable ? accessIds.size : null,
    };
  })()`;
}

export function createBossProductionDetailReadScript(
  runtimeOrigin: string,
  detailAccess: Pick<
    BossReadOnlyJobCandidate,
    "job_id" | "security_id" | "title" | "company"
  > | null,
  visibleCard: VisibleEmployerCard | null = null,
): string {
  return `(async () => {
    const visible = ${runtimeVisibleFunction};
    ${runtimeValueHelpers}
    const current = new URL(location.href);
    const detailAccess = ${JSON.stringify(detailAccess)};
    if (current.origin !== ${JSON.stringify(runtimeOrigin)}) throw new Error('detail_origin_invalid');
    if (${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])}.some((selector) => visibleAll(document, selector).length > 0)) throw new Error('page_blocked');
    const roots = [...new Set(${JSON.stringify(selectors.detailRoot)}.flatMap((selector) => visibleAll(document, selector)))];
    if (roots.length !== 1) throw new Error('detail_root_invalid');
    const pageJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
    const fixtureDescriptions = visibleAll(document, '[data-jobpilot="job-description"]');
    const fixtureId = fixtureDescriptions[0]?.getAttribute('data-external-id')?.trim() || '';
    const external_id = fixtureId || pageJobId;
    if (!external_id || (detailAccess && detailAccess.job_id !== external_id)) throw new Error('detail_identity_invalid');
    const title = firstText(document, ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name']);
    ${runtimeVisibleEmployer}
    const sidebar = findDetailCompany();
    const displayedCompany = sidebar.brand;
    const salaryElement = firstVisible(document, ['[data-field="salary"]', '.job-primary .salary']);
    const salary = salaryRange(salaryElement);
    ${runtimeDetailMetadata}
    const { location: locationValue, experience, education } = readDetailMetadata();
    const card = ${JSON.stringify(visibleCard)};
    const employerProof = resolveVisibleEmployer(card, pageJobId, title, displayedCompany);
    const company = employerProof.company;
    // An already identified search card can carry unknown optional requirements. A
    // standalone detail read stays strict; missing requirements never enable a GET.
    const cardVerified = !!(card && company && external_id === pageJobId);
    const missing = Object.entries({ title, company, city: locationValue, ...(cardVerified ? {} : { exp: experience, edu: education }) }).filter(([,value]) => !value).map(([name]) => name);
    if (missing.length === 1 && missing[0] === 'company') throw new Error('detail_missing:company:' + employerProof.reason);
    if (missing.length) throw new Error('detail_missing:' + missing.join('.'));
    ${runtimeOwnedDescription}
    const detailOwner = roots.length === 1 ? roots[0] : null;
    const exact = exactDescription(detailOwner);
    const realDescriptions = visibleAll(document, '.job-detail-section .job-sec-text').filter(e => owned(e, detailOwner));
    const sections = visibleAll(document, '.job-detail-section').filter(e => owned(e, detailOwner));
    const categoryForHeading = (heading) => {
      if (/职位描述|岗位描述|工作内容|工作职责|岗位职责/u.test(heading)) return 'description';
      if (/职位要求|任职要求|岗位要求/u.test(heading)) return 'requirements';
      if (/职位详情/u.test(heading)) return 'detail';
      return 'other';
    };
    const headings = visibleAll(document, '.title-item,h2,h3,h4');
    const semantic = realDescriptions.filter((description) => {
      const scope = description.closest('.detail-section-item') || description.closest('.job-detail-section');
      return scope && ['description', 'requirements', 'detail'].includes(categoryForHeading(firstText(scope, ['.title-item', 'h2', 'h3', 'h4'])));
    });
    const preceding = realDescriptions.filter((description) => {
      const prior = headings.filter((heading) => Boolean(heading.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1);
      return ['description', 'requirements', 'detail'].includes(categoryForHeading(textOf(prior || null)));
    });
    const labelled = sections.flatMap((section) => /职位描述|职位要求/u.test(textOf(section)) ? realDescriptions.filter(e => e.closest('.job-detail-section') === section) : []);
    const keywordLinked = sections.flatMap((section) => visibleAll(section, '.job-keyword-list').length === 1 ? realDescriptions.filter(e => e.closest('.job-detail-section') === section) : []);
    const selected = fixtureDescriptions.length === 1 ? fixtureDescriptions[0]
      : exact.labelled ? exact.element
      : semantic.length === 1 ? semantic[0]
        : preceding.length === 1 ? preceding[0]
          : labelled.length === 1 ? labelled[0]
            : keywordLinked.length === 1 ? keywordLinked[0]
              : realDescriptions.length === 1 ? realDescriptions[0] : null;
    let jd_text = renderedDescription(selected);
    const fromRegistration = !!(sidebar.registration && employerProof.reason === 'public_title' && detailAccess &&
      detailAccess.company === company && detailAccess.title === title && detailAccess.job_id === pageJobId);
    if (experience && education && detailAccess && (displayedCompany || fromRegistration)) {
      if (!pageJobId || pageJobId !== detailAccess.job_id || normalizeIdentity(detailAccess.title) !== normalizeIdentity(title) || detailAccess.security_id.length < 16 || detailAccess.security_id.length > 512) throw new Error('detail_identity_invalid');
      const apiUrl = new URL('/wapi/zpgeek/job/detail.json', current.origin);
      apiUrl.searchParams.set('securityId', detailAccess.security_id);
      const response = await fetch(apiUrl.href, { method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { accept: 'application/json' }, signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(10000) : undefined });
      if (!response.ok || !/application\\/json/iu.test(response.headers.get('content-type') || '')) throw new Error('detail_api_response_invalid');
      const payload = await response.json();
      const info = payload && typeof payload === 'object' && payload.zpData && typeof payload.zpData === 'object' ? payload.zpData.jobInfo : null;
      const apiTitle = info && typeof info.jobName === 'string' ? info.jobName.trim() : '';
      const apiJobId = info && typeof info.encryptJobId === 'string' ? info.encryptJobId.trim() : '';
      const apiDescription = info && typeof info.postDescription === 'string' ? info.postDescription.trim() : '';
      if (payload.code !== 0) throw new Error('detail_api_status_invalid');
      const identity = (${runtimeDetailIdentity})(
        { id: pageJobId, title, company, description: selected === exact.element ? jd_text : '' },
        { id: apiJobId, title: apiTitle, company: payload.zpData?.brandComInfo?.brandName, description: apiDescription },
        true, fromRegistration);
      if (identity.title !== 'matched') throw new Error('detail_api_title_mismatch');
      if (!identity.accepted) throw new Error('detail_api_job_id_mismatch');
      if (apiDescription.length < 1 || apiDescription.length > 20000) throw new Error('detail_api_description_invalid:' + apiDescription.length);
      jd_text = apiDescription;
    }
    if (jd_text.length < 1 || jd_text.length > 20000) throw new Error('detail_description_incomplete:' + jd_text.length);
    return {
      external_id,
      source_url: current.origin + current.pathname,
      jd_text,
      title,
      company,
      location: locationValue,
      salary_min: salary?.[0] ?? null,
      salary_max: salary?.[1] ?? null,
      experience: experience || null,
      education: education || null,
    };
  })()`;
}

export function createBossProductionConversationReadScript(
  runtimeOrigin: string,
  expected: ConversationContext | null,
): string {
  return `(() => {
    const visible = ${runtimeVisibleFunction};
    ${runtimeValueHelpers}
    const current = new URL(location.href);
    const expected = ${JSON.stringify(expected)};
    const detailJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
    const conversationPage = current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat');
    const detailOverlay = Boolean(detailJobId);
    if (current.origin !== ${JSON.stringify(runtimeOrigin)} || (!conversationPage && !detailOverlay)) throw new Error('conversation_origin_or_path_invalid');
    if (${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])}.some((selector) => visibleAll(document, selector).length > 0)) throw new Error('page_blocked');
    const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => visibleAll(document, selector)))];
    if (roots.length !== 1) throw new Error('conversation_root_invalid');
    const root = roots[0];
    const fixturePosition = root.getAttribute('data-position-id')?.trim() || '';
    const fixtureThread = root.getAttribute('data-thread-id')?.trim() || '';
    const fixtureRecruiter = root.getAttribute('data-recruiter-id')?.trim() || '';
    const fixtureMode = Boolean(fixturePosition && fixtureThread && fixtureRecruiter);
    if (!fixtureMode && (!expected || !expected.position_id || !expected.external_thread_id || !expected.position_title)) throw new Error('conversation_mapping_required');
    const position_id = fixtureMode ? fixturePosition : expected.position_id;
    const external_thread_id = fixtureMode ? fixtureThread : expected.external_thread_id;
    if (expected && (position_id !== expected.position_id || external_thread_id !== expected.external_thread_id)) throw new Error('conversation_target_changed');
    if (!fixtureMode && detailOverlay && detailJobId !== expected.external_thread_id) throw new Error('conversation_detail_identity_mismatch');
    if (!fixtureMode) {
      const visiblePosition = firstText(root, ['.position-name', '.position-content .name']);
      if ((!detailOverlay && !visiblePosition) || (visiblePosition && normalizeIdentity(visiblePosition) !== normalizeIdentity(expected.position_title))) throw new Error('conversation_position_identity_mismatch');
    }
    const recruiterNames = ['.chat-user .name-text', '.name-content .name-text', '.friend-content .name-text'].map((selector) => visibleAll(root, selector).map(textOf).filter(Boolean)).find((matches) => matches.length > 0) || [];
    const recruiterName = new Set(recruiterNames.map(normalizeIdentity)).size === 1 ? recruiterNames[0] : '';
    const recruiter_id = fixtureMode ? fixtureRecruiter : external_thread_id;
    const markers = visibleAll(root, '.item-time').filter((element) => textOf(element));
    const parsePlatformTime = (raw) => {
      const value = raw.replace(/\\s+/gu, ' ').trim();
      if (!value) return null;
      if (/^\\d{4}-\\d{2}-\\d{2}T/u.test(value)) {
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
      }
      const now = new Date();
      const local = (year, month, day, hour, minute) => {
        const parsed = new Date(year, month - 1, day, hour, minute, 0, 0);
        return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day && parsed.getHours() === hour && parsed.getMinutes() === minute ? parsed : null;
      };
      let match = value.match(/^(\\d{4})[-/.年](\\d{1,2})[-/.月](\\d{1,2})日?[ T](\\d{1,2}):(\\d{2})$/u);
      if (match) return local(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]))?.toISOString() || null;
      match = value.match(/^(今天|昨天)[ ]?(\\d{1,2}):(\\d{2})$/u);
      if (match) {
        const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (match[1] === '昨天' ? 1 : 0), Number(match[2]), Number(match[3]), 0, 0);
        return base.toISOString();
      }
      match = value.match(/^(\\d{1,2})月(\\d{1,2})日?[ ]?(\\d{1,2}):(\\d{2})$/u);
      if (match) {
        let parsed = local(now.getFullYear(), Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]));
        if (parsed && parsed.getTime() > now.getTime() + 24 * 60 * 60 * 1000) parsed = local(now.getFullYear() - 1, Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]));
        return parsed?.toISOString() || null;
      }
      match = value.match(/^(\\d{1,2}):(\\d{2})$/u);
      if (match) {
        let parsed = local(now.getFullYear(), now.getMonth() + 1, now.getDate(), Number(match[1]), Number(match[2]));
        if (parsed && parsed.getTime() > now.getTime() + 5 * 60 * 1000) parsed = new Date(parsed.getTime() - 24 * 60 * 60 * 1000);
        return parsed?.toISOString() || null;
      }
      return null;
    };
    const rawRecords = visibleAll(root, '[data-jobpilot="message"],.message-item');
    const records = root.matches('.startchat-dialog') ? rawRecords.filter((record) => {
      const identity = record.getAttribute('data-external-id')?.trim() || record.getAttribute('data-mid')?.trim() || '';
      const directTime = record.getAttribute('data-platform-time')?.trim() || firstText(record, ['.time']);
      const hasPrecedingMarker = markers.some((marker) => Boolean(marker.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING));
      return Boolean(identity || directTime || hasPrecedingMarker);
    }) : rawRecords;
    if (records.length > 200) throw new Error('conversation_message_count_invalid');
    const messages = records.map((record) => {
      const external_message_id = record.getAttribute('data-external-id')?.trim() || record.getAttribute('data-mid')?.trim() || '';
      const fixtureDirection = record.getAttribute('data-direction') || '';
      const direction = ['inbound', 'outbound'].includes(fixtureDirection) ? fixtureDirection : record.matches('.item-friend,.left') || record.closest('.item-friend,.left') ? 'inbound' : record.matches('.item-myself,.right') || record.closest('.item-myself,.right') ? 'outbound' : '';
      const body = record.matches('[data-jobpilot="message"]') ? textOf(record) : firstText(record, ${JSON.stringify(selectors.messageBody)});
      const directTime = record.getAttribute('data-platform-time')?.trim() || firstText(record, ['.time']);
      const precedingMarker = markers.filter((marker) => Boolean(marker.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1) || null;
      const platform_time = parsePlatformTime(directTime) || parsePlatformTime(textOf(precedingMarker));
      if (!external_message_id || !['inbound', 'outbound'].includes(direction) || !body || body.length > 10000 || !platform_time) throw new Error('message_incomplete:id' + (external_message_id ? '1' : '0') + ':direction' + (direction || 'missing') + ':body_length' + body.length + ':time' + (platform_time ? '1' : '0'));
      return {
        position_id,
        external_thread_id,
        recruiter_id,
        recruiter_metadata: recruiterName ? { name: recruiterName } : {},
        external_message_id,
        direction,
        sender: record.getAttribute('data-sender')?.trim() || (direction === 'inbound' ? 'recruiter' : 'user'),
        platform_time,
        body,
      };
    });
    if (new Set(messages.map((message) => message.external_message_id)).size !== messages.length) throw new Error('message_identity_duplicate');
    return messages.sort((left, right) => left.platform_time.localeCompare(right.platform_time) || left.external_message_id.localeCompare(right.external_message_id));
  })()`;
}
