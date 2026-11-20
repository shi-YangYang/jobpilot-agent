import type { PageListMethodCounts } from "./read-only-network-capture";
import { runtimeDetailMetadata, runtimeOwnedDescription } from "./detail-metadata";
import {
  type BossIdentityMatch,
  runtimeDetailIdentity,
  runtimeVisibleEmployer,
  type VisibleEmployerCard,
} from "./detail-identity";
import { runtimeVisibleFunction, selectors } from "./selectors";

export interface BossReadOnlyValueProbe {
  schema_version: "boss-readonly-values-v1";
  kind:
    "search" | "detail" | "conversation" | "login" | "verification" | "unknown";
  ready: boolean;
  reason: string;
  write_actions_executed: 0;
  search: {
    record_count: number;
    stable_id_count: number;
    title_count: number;
    salary_nonempty_count: number;
    salary_parseable_count: number;
    salary_ascii_range_count: number;
    salary_fullwidth_digit_count: number;
    salary_private_use_count: number;
    salary_unit_signal_count: number;
    salary_accessible_label_count: number;
    salary_canvas_attempt_count: number;
    salary_canvas_confident_count: number;
    location_count: number;
    company_signal_count: number;
    first_disclosed_company_source?: "field" | "company_name" | "boss_name" | "none";
    first_disclosed_company_matches_link?: "matched" | "mismatch" | "missing";
    metadata_signal_count: number;
    api_resource_candidate_count: number;
    api_allowed_resource_count: number;
    api_request_count: number;
    api_http_ok_count: number;
    api_schema_valid_count: number;
    api_record_count: number;
    api_captured_record_count: number;
    api_job_id_match_count: number;
    api_title_match_count: number;
    api_company_match_count: number;
    api_identity_match_count: number;
    api_query_parameter_names: string[];
    api_unknown_query_parameter_names: string[];
    api_network_page_method_counts: PageListMethodCounts | null;
    api_network_listed_description_count: number | null;
    api_page_detail_resource_count: number | null;
    api_network_allowed_request_count: number;
    api_network_accepted_response_count: number;
    api_network_body_read_count: number;
    api_network_parsed_response_count: number;
    api_network_reason: string;
    api_reason: string;
  } | null;
  detail: {
    stable_id_count: number;
    title_count: number;
    company_count: number;
    salary_parseable_count: number;
    location_count: number;
    experience_count: number;
    education_count: number;
    description_candidate_count: number;
    labelled_description_count: number;
    semantic_item_description_count: number;
    preceding_heading_description_count: number;
    keyword_linked_description_count: number;
    selected_description_count: number;
    selected_description_length: number;
    description_heading_category_counts: {
      description: number;
      requirements: number;
      detail: number;
      benefits: number;
      company: number;
      skills: number;
      unknown: number;
    };
    preceding_heading_category_counts: {
      description: number;
      requirements: number;
      detail: number;
      benefits: number;
      company: number;
      skills: number;
      unknown: number;
    };
    value_source: "fixture" | "dom" | "same_origin_api" | "none";
    visible_employer_reason: string;
    visible_employer_source: "visible_card_no_fetch" | "indexed_card" | "page_only";
    api_id_match: BossIdentityMatch;
    api_title_match: BossIdentityMatch;
    api_company_match: BossIdentityMatch;
    api_description_match: BossIdentityMatch;
    api_resource_candidate_count: number;
    api_allowed_resource_count: number;
    api_request_count: number;
    api_http_ok_count: number;
    api_schema_valid_count: number;
    api_identity_match_count: number;
    api_search_index_match_count: number;
    api_query_parameter_names: string[];
    api_reason: string;
  } | null;
  conversation: {
    record_count: number;
    stable_id_count: number;
    direction_count: number;
    body_count: number;
    direct_platform_time_count: number;
    inherited_platform_time_count: number;
    platform_time_marker_count: number;
    platform_time_count: number;
    max_body_length: number;
    query_parameter_names: string[];
  } | null;
}

export function createBossReadOnlyValueProbeScript(
  runtimeOrigin: string,
  detailAccess: { job_id: string; security_id: string } | null = null,
  visibleCard: VisibleEmployerCard | null = null,
  disableUnindexedRequest = false,
): string {
  return `(async () => {
    const visible = ${runtimeVisibleFunction};
    const current = new URL(location.href);
    const detailAccess = ${JSON.stringify(detailAccess)};
    if (current.origin !== ${JSON.stringify(runtimeOrigin)}) throw new Error('readonly_origin_not_allowed');
    const textOf = (element) => element && visible(element) ? (element.textContent || '').trim() : '';
    const firstText = (scope, selectors) => {
      for (const selector of selectors) {
        const value = textOf(scope.querySelector(selector));
        if (value) return value;
      }
      return '';
    };
    const firstVisibleElement = (scope, selectors) => {
      for (const selector of selectors) {
        const element = scope.querySelector(selector);
        if (element && visible(element)) return element;
      }
      return null;
    };
    const visibleAll = (scope, selector) => [...scope.querySelectorAll(selector)].filter(visible);
    const salaryGlyphCache = new Map();
    const isPrivateUsePoint = (point) => (point >= 0xE000 && point <= 0xF8FF) || (point >= 0xF0000 && point <= 0xFFFFD) || (point >= 0x100000 && point <= 0x10FFFD);
    const decodeSalary = (value, element) => {
      const characters = Array.from(value);
      if (!characters.some((character) => isPrivateUsePoint(character.codePointAt(0) || 0))) {
        return { text: value, attempted: false, confident: true };
      }
      const canvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(96, 64)
        : document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 64;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return { text: value, attempted: true, confident: false };
      const computedFont = element ? getComputedStyle(element).font : '';
      const font = computedFont || '32px sans-serif';
      const renderAlpha = (character) => {
        context.clearRect(0, 0, 96, 64);
        context.font = font;
        context.textBaseline = 'top';
        context.fillStyle = '#000';
        context.fillText(character, 4, 4);
        const pixels = context.getImageData(0, 0, 96, 64).data;
        const alpha = new Uint8ClampedArray(pixels.length / 4);
        for (let source = 3, target = 0; source < pixels.length; source += 4, target += 1) {
          alpha[target] = pixels[source] || 0;
        }
        return alpha;
      };
      const references = Array.from({ length: 10 }, (_, digit) => renderAlpha(String(digit)));
      let confident = true;
      const decoded = characters.map((character) => {
        const point = character.codePointAt(0) || 0;
        if (!isPrivateUsePoint(point)) return character;
        const cacheKey = font + ':' + String(point);
        if (salaryGlyphCache.has(cacheKey)) return salaryGlyphCache.get(cacheKey);
        const sample = renderAlpha(character);
        const scores = references.map((reference, digit) => ({
          digit,
          score: reference.reduce((total, alpha, index) => total + Math.abs(alpha - (sample[index] || 0)), 0),
        })).sort((left, right) => left.score - right.score);
        const best = scores[0];
        const runnerUp = scores[1];
        const distinct = Boolean(best && runnerUp && (best.score === 0 || (runnerUp.score > 0 && best.score / runnerUp.score <= 0.65)));
        if (!best || !distinct) {
          confident = false;
          return character;
        }
        const digit = String(best.digit);
        salaryGlyphCache.set(cacheKey, digit);
        return digit;
      }).join('');
      return { text: decoded, attempted: true, confident };
    };
    const salarySignals = (value, element = null) => {
      const decoded = decodeSalary(value, element);
      const rawNumbers = value.replaceAll(',', '').match(/[0-9]+(?:[.][0-9]+)?/gu) || [];
      const numbers = decoded.text.replaceAll(',', '').match(/[0-9]+(?:[.][0-9]+)?/gu) || [];
      const codePoints = Array.from(value).map((character) => character.codePointAt(0) || 0);
      const unit = /K|千|万/iu.test(decoded.text);
      return {
        parseable: numbers.length >= 2 && unit,
        asciiRange: rawNumbers.length >= 2,
        fullwidthDigit: codePoints.some((point) => point >= 0xFF10 && point <= 0xFF19),
        privateUse: codePoints.some(isPrivateUsePoint),
        unit,
        canvasAttempt: decoded.attempted,
        canvasConfident: decoded.attempted && decoded.confident,
      };
    };
    const salaryParseable = (value, element = null) => salarySignals(value, element).parseable;
    const pageHint = current.pathname.includes('/web/passport/') || current.pathname.includes('/verify')
      ? 'verification'
      : current.pathname.includes('/web/geek/job')
        ? 'search'
        : current.pathname.includes('/job_detail/')
          ? 'detail'
          : current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat')
            ? 'conversation'
            : current.pathname.includes('/web/user') || current.pathname.includes('/login')
              ? 'login'
              : 'unknown';
    const empty = (reason) => ({
      schema_version: 'boss-readonly-values-v1',
      kind: pageHint,
      ready: false,
      reason,
      write_actions_executed: 0,
      search: null,
      detail: null,
      conversation: null,
    });
    if (pageHint === 'search') {
      const roots = visibleAll(document, '[data-jobpilot="search-results"],.job-list-box,.job-list-container,.search-job-result');
      const root = roots.length === 1 ? roots[0] : null;
      const records = root ? visibleAll(root, '[data-jobpilot="job-card"],.job-card-wrap') : [];
      const parsed = records.map((record) => {
        const fixtureId = record.getAttribute('data-external-id')?.trim() || '';
        const link = visibleAll(record, 'a[href*="/job_detail/"]').find((candidate) => {
          try { return /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(new URL(candidate.href, location.href).pathname); }
          catch { return false; }
        });
        const title = firstText(record, ['[data-field="title"]', '.job-name']);
        const salaryElement = firstVisibleElement(record, ['[data-field="salary"]', '.job-salary']);
        const salary = textOf(salaryElement);
        const salarySignal = salarySignals(salary, salaryElement);
        const salaryAccessibleLabel = salaryElement
          ? ['aria-label', 'title', 'data-original-title'].some((name) => Boolean(salaryElement.getAttribute(name)?.trim()))
          : false;
        const locationValue = firstText(record, ['[data-field="location"]', '.company-location']);
        const company = firstText(record, ['[data-field="company"]', '.company-name', '.boss-name']);
        const metadata = visibleAll(record, '[data-field="experience"],[data-field="education"],.tag-list li,.tag-list span').filter((element) => textOf(element)).length;
        return {
          stable: Boolean(fixtureId || link),
          title: Boolean(title),
          salaryNonempty: Boolean(salary),
          salary: salarySignal.parseable,
          salaryAsciiRange: salarySignal.asciiRange,
          salaryFullwidthDigit: salarySignal.fullwidthDigit,
          salaryPrivateUse: salarySignal.privateUse,
          salaryUnit: salarySignal.unit,
          salaryAccessibleLabel,
          salaryCanvasAttempt: salarySignal.canvasAttempt,
          salaryCanvasConfident: salarySignal.canvasConfident,
          location: Boolean(locationValue),
          company: Boolean(company),
          metadata: metadata > 0,
        };
      });
      const summary = {
        record_count: parsed.length,
        stable_id_count: parsed.filter((item) => item.stable).length,
        title_count: parsed.filter((item) => item.title).length,
        salary_nonempty_count: parsed.filter((item) => item.salaryNonempty).length,
        salary_parseable_count: parsed.filter((item) => item.salary).length,
        salary_ascii_range_count: parsed.filter((item) => item.salaryAsciiRange).length,
        salary_fullwidth_digit_count: parsed.filter((item) => item.salaryFullwidthDigit).length,
        salary_private_use_count: parsed.filter((item) => item.salaryPrivateUse).length,
        salary_unit_signal_count: parsed.filter((item) => item.salaryUnit).length,
        salary_accessible_label_count: parsed.filter((item) => item.salaryAccessibleLabel).length,
        salary_canvas_attempt_count: parsed.filter((item) => item.salaryCanvasAttempt).length,
        salary_canvas_confident_count: parsed.filter((item) => item.salaryCanvasConfident).length,
        location_count: parsed.filter((item) => item.location).length,
        company_signal_count: parsed.filter((item) => item.company).length,
        metadata_signal_count: parsed.filter((item) => item.metadata).length,
        api_resource_candidate_count: 0,
        api_allowed_resource_count: 0,
        api_request_count: 0,
        api_http_ok_count: 0,
        api_schema_valid_count: 0,
        api_record_count: 0,
        api_captured_record_count: 0,
        api_job_id_match_count: 0,
        api_title_match_count: 0,
        api_company_match_count: 0,
        api_identity_match_count: 0,
        api_query_parameter_names: [],
        api_unknown_query_parameter_names: [],
        api_network_page_method_counts: null,
        api_network_listed_description_count: null,
        // Resource timing is document-wide (including same-document navigations).
        // A loaded resource is not proof of method, identity, or a complete JD.
        api_page_detail_resource_count: typeof performance.getEntriesByType === 'function'
          ? performance.getEntriesByType('resource').filter(entry => {
            try {
              const url = new URL(entry.name);
              return url.origin === current.origin && url.pathname === '/wapi/zpgeek/job/detail.json';
            } catch { return false; }
          }).length : null,
        api_network_allowed_request_count: 0,
        api_network_accepted_response_count: 0,
        api_network_body_read_count: 0,
        api_network_parsed_response_count: 0,
        api_network_reason: 'network_capture_not_available',
        api_reason: 'search_api_not_probed',
      };
      const ready = roots.length === 1 && summary.record_count > 0 && summary.stable_id_count === summary.record_count && summary.title_count === summary.record_count && summary.salary_parseable_count === summary.record_count && summary.location_count === summary.record_count;
      return {
        ...empty(ready ? 'search_values_ready' : 'search_values_incomplete'),
        ready,
        reason: ready ? 'search_values_ready' : 'search_values_incomplete',
        search: summary,
      };
    }
    if (pageHint === 'detail') {
      if (${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])}.some((selector) => visibleAll(document, selector).length > 0)) return empty('page_blocked');
      const roots = visibleAll(document, '[data-jobpilot="job-detail"],.job-detail-box,.job-detail');
      const fixtureDescriptions = visibleAll(document, '[data-jobpilot="job-description"]');
      ${runtimeOwnedDescription}
    const detailOwner = roots.length === 1 ? roots[0] : null;
    const exact = exactDescription(detailOwner);
    const realDescriptions = visibleAll(document, '.job-detail-section .job-sec-text').filter(e => owned(e, detailOwner));
      const sections = visibleAll(document, '.job-detail-section').filter(e => owned(e, detailOwner));
      const categoryForHeading = (heading) => {
        if (/职位描述|岗位描述|工作内容|工作职责|岗位职责/u.test(heading)) return 'description';
        if (/职位要求|任职要求|岗位要求/u.test(heading)) return 'requirements';
        if (/职位详情/u.test(heading)) return 'detail';
        if (/福利|薪资福利/u.test(heading)) return 'benefits';
        if (/公司|企业/u.test(heading)) return 'company';
        if (/技能|关键词/u.test(heading)) return 'skills';
        return 'unknown';
      };
      const headings = visibleAll(document, '.title-item,h2,h3,h4');
      const headingCategory = (description) => {
        const scope = description.closest('.detail-section-item') || description.closest('.job-detail-section');
        const heading = scope ? firstText(scope, ['.title-item', 'h2', 'h3', 'h4']) : '';
        return categoryForHeading(heading);
      };
      const precedingHeadingCategory = (description) => {
        const preceding = headings.filter((heading) => Boolean(heading.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING));
        return categoryForHeading(textOf(preceding.at(-1) || null));
      };
      const descriptionSignals = realDescriptions.map((description) => ({
        description,
        category: headingCategory(description),
        precedingCategory: precedingHeadingCategory(description),
      }));
      const semanticItemDescriptions = descriptionSignals
        .filter((item) => ['description', 'requirements', 'detail'].includes(item.category))
        .map((item) => item.description);
      const precedingHeadingDescriptions = descriptionSignals
        .filter((item) => ['description', 'requirements', 'detail'].includes(item.precedingCategory))
        .map((item) => item.description);
      const labelled = sections.flatMap((section) => {
        if (!/职位描述|职位要求/u.test(textOf(section))) return [];
        return realDescriptions.filter(e => e.closest('.job-detail-section') === section);
      });
      const keywordLinked = sections.flatMap((section) => {
        if (visibleAll(section, '.job-keyword-list').length !== 1) return [];
        return realDescriptions.filter(e => e.closest('.job-detail-section') === section);
      });
      const selected = fixtureDescriptions.length === 1
        ? fixtureDescriptions[0]
        : exact.labelled ? exact.element
        : semanticItemDescriptions.length === 1
          ? semanticItemDescriptions[0]
          : precedingHeadingDescriptions.length === 1
            ? precedingHeadingDescriptions[0]
            : labelled.length === 1
              ? labelled[0]
              : keywordLinked.length === 1
                ? keywordLinked[0]
          : realDescriptions.length === 1
            ? realDescriptions[0]
            : null;
      ${runtimeDetailMetadata}
    const { location: locationValue, experience, education } = readDetailMetadata();
      const title = firstText(document, ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name']);
      ${runtimeVisibleEmployer}
    const sidebar = findDetailCompany();
      const displayedCompany = sidebar.brand;
      const salaryElement = firstVisibleElement(document, ['[data-field="salary"]', '.job-primary .salary']);
      const salary = textOf(salaryElement);
      const fixtureId = fixtureDescriptions[0]?.getAttribute('data-external-id')?.trim() || '';
      const pageJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
      const employerProof = resolveVisibleEmployer(${JSON.stringify(visibleCard)}, pageJobId, title, displayedCompany);
      const company = employerProof.company;
      const pathId = Boolean(pageJobId);
      const visibleDescription = renderedDescription(selected);
      let selectedLength = visibleDescription.length;
      let selectedCount = selected ? 1 : 0;
      let valueSource = fixtureDescriptions.length === 1 ? 'fixture' : selected ? 'dom' : 'none';
      const detailApiPath = '/wapi/zpgeek/job/detail.json';
      const resourceEntries = typeof performance.getEntriesByType === 'function' ? performance.getEntriesByType('resource') : [];
      const apiResources = resourceEntries.flatMap((entry) => {
        try {
          const resource = new URL(entry.name, current.href);
          return resource.origin === current.origin && resource.pathname === detailApiPath ? [resource] : [];
        } catch { return []; }
      });
      const searchIndexApiResources = detailAccess && detailAccess.job_id === pageJobId && typeof detailAccess.security_id === 'string' && detailAccess.security_id.length >= 16 && detailAccess.security_id.length <= 512
        ? [new URL(detailApiPath + '?securityId=' + encodeURIComponent(detailAccess.security_id), current.origin)]
        : [];
      const candidateApiResources = [...apiResources, ...searchIndexApiResources];
      const apiQueryParameterNames = [...new Set(candidateApiResources.flatMap((resource) => [...resource.searchParams.keys()]))].sort().slice(0, 20);
      const allowedApiResources = candidateApiResources.filter((resource) => {
        const names = [...new Set([...resource.searchParams.keys()])].sort();
        const securityId = resource.searchParams.get('securityId') || '';
        return names.length === 1 && names[0] === 'securityId' && securityId.length >= 16 && securityId.length <= 512 && !resource.username && !resource.password && !resource.hash;
      }).filter((resource, index, resources) => resources.findIndex((candidate) => candidate.href === resource.href) === index);
      const apiProbe = {
        resourceCandidateCount: apiResources.length,
        allowedResourceCount: allowedApiResources.length,
        requestCount: 0,
        httpOkCount: 0,
        schemaValidCount: 0,
        identityMatchCount: 0,
        identity: { id: 'not_checked', title: 'not_checked', company: 'not_checked', description: 'not_checked' },
        searchIndexMatchCount: searchIndexApiResources.length,
        reason: selected ? 'dom_value_ready' : candidateApiResources.length === 0 ? 'detail_api_search_index_missing' : allowedApiResources.length !== 1 ? 'detail_api_resource_ambiguous_or_disallowed' : 'detail_api_not_requested',
      };
      const visibleOnlyCard = ${Boolean(visibleCard && !detailAccess)};
      const fromRegistration = !!(sidebar.registration && employerProof.reason === 'public_title' && searchIndexApiResources.length === 1);
      if (${!disableUnindexedRequest || Boolean(detailAccess)} && !visibleOnlyCard && roots.length === 1 && pageJobId && title && company && (displayedCompany || fromRegistration) && allowedApiResources.length === 1 && (!selected || searchIndexApiResources.length === 1)) {
        selectedLength = 0;
        selectedCount = 0;
        valueSource = 'none';
        apiProbe.requestCount = 1;
        apiProbe.reason = 'detail_api_request_failed';
        try {
          const timeoutSignal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(10000)
            : undefined;
          const response = await fetch(allowedApiResources[0].href, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            redirect: 'error',
            headers: { accept: 'application/json' },
            signal: timeoutSignal,
          });
          const contentType = response.headers.get('content-type') || '';
          if (response.ok && /application\\/json/iu.test(contentType)) {
            apiProbe.httpOkCount = 1;
            const payload = await response.json();
            const jobInfo = payload && typeof payload === 'object' && payload.zpData && typeof payload.zpData === 'object'
              ? payload.zpData.jobInfo
              : null;
            const brandInfo = payload && typeof payload === 'object' && payload.zpData && typeof payload.zpData === 'object'
              ? payload.zpData.brandComInfo
              : null;
            const apiTitle = jobInfo && typeof jobInfo.jobName === 'string' ? jobInfo.jobName.trim() : '';
            const apiCompany = brandInfo && typeof brandInfo.brandName === 'string' ? brandInfo.brandName.trim() : '';
            const apiDescription = jobInfo && typeof jobInfo.postDescription === 'string' ? jobInfo.postDescription.trim() : '';
            const apiJobId = jobInfo && typeof jobInfo.encryptJobId === 'string' ? jobInfo.encryptJobId.trim() : '';
            if (payload?.code === 0 && jobInfo && typeof jobInfo === 'object') {
              apiProbe.identity = (${runtimeDetailIdentity})(
                { id: pageJobId, title, company, description: selected === exact.element ? visibleDescription : '' },
                { id: apiJobId, title: apiTitle, company: apiCompany, description: apiDescription },
                searchIndexApiResources.length === 1, fromRegistration);
            }
            const schemaValid = payload.code === 0 && apiTitle.length > 0 && apiTitle.length <= 300 && apiCompany.length > 0 && apiCompany.length <= 300 && apiDescription.length >= 40 && apiDescription.length <= 20000;
            if (schemaValid) {
              apiProbe.schemaValidCount = 1;
              if (apiProbe.identity.accepted) {
                apiProbe.identityMatchCount = 1;
                apiProbe.reason = 'detail_api_value_ready';
                selectedLength = apiDescription.length;
                selectedCount = 1;
                valueSource = 'same_origin_api';
              } else {
                apiProbe.reason = 'detail_api_identity_mismatch';
              }
            } else {
              apiProbe.reason = 'detail_api_schema_invalid';
            }
          } else {
            apiProbe.reason = 'detail_api_http_or_content_type_invalid';
          }
        } catch {
          apiProbe.reason = 'detail_api_request_failed';
        }
      }
      const summary = {
        stable_id_count: fixtureId || pathId ? 1 : 0,
        title_count: title ? 1 : 0,
        company_count: company ? 1 : 0,
        salary_parseable_count: salaryParseable(salary, salaryElement) ? 1 : 0,
        location_count: locationValue ? 1 : 0,
        experience_count: experience ? 1 : 0,
        education_count: education ? 1 : 0,
        description_candidate_count: fixtureDescriptions.length > 0 ? fixtureDescriptions.length : realDescriptions.length,
        labelled_description_count: fixtureDescriptions.length === 1 ? 1 : labelled.length,
        semantic_item_description_count: fixtureDescriptions.length === 1 ? 1 : semanticItemDescriptions.length,
        preceding_heading_description_count: fixtureDescriptions.length === 1 ? 1 : precedingHeadingDescriptions.length,
        keyword_linked_description_count: fixtureDescriptions.length === 1 ? 0 : keywordLinked.length,
        selected_description_count: selectedCount,
        selected_description_length: selectedLength,
        description_heading_category_counts: {
          description: descriptionSignals.filter((item) => item.category === 'description').length,
          requirements: descriptionSignals.filter((item) => item.category === 'requirements').length,
          detail: descriptionSignals.filter((item) => item.category === 'detail').length,
          benefits: descriptionSignals.filter((item) => item.category === 'benefits').length,
          company: descriptionSignals.filter((item) => item.category === 'company').length,
          skills: descriptionSignals.filter((item) => item.category === 'skills').length,
          unknown: descriptionSignals.filter((item) => item.category === 'unknown').length,
        },
        preceding_heading_category_counts: {
          description: descriptionSignals.filter((item) => item.precedingCategory === 'description').length,
          requirements: descriptionSignals.filter((item) => item.precedingCategory === 'requirements').length,
          detail: descriptionSignals.filter((item) => item.precedingCategory === 'detail').length,
          benefits: descriptionSignals.filter((item) => item.precedingCategory === 'benefits').length,
          company: descriptionSignals.filter((item) => item.precedingCategory === 'company').length,
          skills: descriptionSignals.filter((item) => item.precedingCategory === 'skills').length,
          unknown: descriptionSignals.filter((item) => item.precedingCategory === 'unknown').length,
        },
        value_source: valueSource,
        visible_employer_reason: sidebar.registration && employerProof.reason === 'public_title' ? 'registration_not_brand' : employerProof.reason,
        visible_employer_source: visibleOnlyCard ? 'visible_card_no_fetch' : detailAccess ? 'indexed_card' : 'page_only',
        api_id_match: apiProbe.identity.id,
        api_title_match: apiProbe.identity.title,
        api_company_match: apiProbe.identity.company,
        api_description_match: apiProbe.identity.description,
        api_resource_candidate_count: apiProbe.resourceCandidateCount,
        api_allowed_resource_count: apiProbe.allowedResourceCount,
        api_request_count: apiProbe.requestCount,
        api_http_ok_count: apiProbe.httpOkCount,
        api_schema_valid_count: apiProbe.schemaValidCount,
        api_identity_match_count: apiProbe.identityMatchCount,
        api_search_index_match_count: apiProbe.searchIndexMatchCount,
        api_query_parameter_names: apiQueryParameterNames,
        api_reason: apiProbe.reason,
      };
      const ready = roots.length === 1 && summary.stable_id_count === 1 && summary.title_count === 1 && summary.company_count === 1 && summary.salary_parseable_count === 1 && summary.location_count === 1 && summary.experience_count === 1 && summary.education_count === 1 && summary.selected_description_count === 1 && selectedLength >= 40;
      return {
        ...empty(ready ? 'detail_values_ready' : 'detail_values_incomplete'),
        ready,
        reason: ready ? 'detail_values_ready' : 'detail_values_incomplete',
        detail: summary,
      };
    }
    if (pageHint === 'conversation') {
      const roots = visibleAll(document, '[data-jobpilot="conversation"],.chat-container,.conversation-container');
      const root = roots.length === 1 ? roots[0] : null;
      const records = root ? visibleAll(root, '[data-jobpilot="message"],.message-item[data-mid]') : [];
      const platformTimeMarkers = root ? visibleAll(root, '.item-time').filter((element) => textOf(element)) : [];
      const parsed = records.map((record) => {
        const fixtureDirection = record.getAttribute('data-direction') || '';
        const direction = ['inbound', 'outbound'].includes(fixtureDirection)
          ? fixtureDirection
          : record.matches('.item-friend') || record.closest('.item-friend')
            ? 'inbound'
            : record.matches('.item-myself') || record.closest('.item-myself')
              ? 'outbound'
              : '';
        const body = record.matches('[data-jobpilot="message"]') ? textOf(record) : firstText(record, ${JSON.stringify(selectors.messageBody)});
        const directPlatformTime = record.getAttribute('data-platform-time')?.trim() || firstText(record, ['.time']);
        const inheritedPlatformTime = directPlatformTime ? '' : textOf(platformTimeMarkers.filter((marker) => Boolean(marker.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1) || null);
        const platformTime = directPlatformTime || inheritedPlatformTime;
        return {
          stable: Boolean(record.getAttribute('data-external-id')?.trim() || record.getAttribute('data-mid')?.trim()),
          direction: Boolean(direction),
          body: Boolean(body),
          bodyLength: body.length,
          directPlatformTime: Boolean(directPlatformTime),
          inheritedPlatformTime: Boolean(inheritedPlatformTime),
          platformTime: Boolean(platformTime),
        };
      });
      const summary = {
        record_count: parsed.length,
        stable_id_count: parsed.filter((item) => item.stable).length,
        direction_count: parsed.filter((item) => item.direction).length,
        body_count: parsed.filter((item) => item.body).length,
        direct_platform_time_count: parsed.filter((item) => item.directPlatformTime).length,
        inherited_platform_time_count: parsed.filter((item) => item.inheritedPlatformTime).length,
        platform_time_marker_count: platformTimeMarkers.length,
        platform_time_count: parsed.filter((item) => item.platformTime).length,
        max_body_length: Math.max(0, ...parsed.map((item) => item.bodyLength)),
        query_parameter_names: [...new Set([...current.searchParams.keys()])].sort().slice(0, 30),
      };
      const ready = roots.length === 1 && summary.record_count > 0 && summary.stable_id_count === summary.record_count && summary.direction_count === summary.record_count && summary.body_count === summary.record_count && summary.platform_time_count === summary.record_count;
      return {
        ...empty(ready ? 'conversation_values_ready' : 'conversation_values_incomplete'),
        ready,
        reason: ready ? 'conversation_values_ready' : 'conversation_values_incomplete',
        conversation: summary,
      };
    }
    return empty(pageHint === 'verification' ? 'manual_verification_required' : 'unsupported_page');
  })()`;
}
