import { runtimeVisibleFunction } from "./selectors";

export interface BossReadOnlyDiagnostic {
  schema_version: "boss-readonly-structure-v2";
  origin: string;
  path_pattern: string;
  page_hint:
    "search" | "detail" | "conversation" | "login" | "verification" | "unknown";
  visible_counts: Record<string, number>;
  class_tokens: Array<{ token: string; count: number }>;
  data_attribute_names: string[];
  adapter_probe: {
    kind: BossReadOnlyDiagnostic["page_hint"];
    root_count: number;
    record_count: number;
    complete_record_count: number;
    stable_id_count: number;
    candidate_link_record_count: number;
    valid_path_id_count: number;
    skipped_record_count: number;
    unresolved_link_path_patterns: string[];
    editor_count: number;
    send_control_count: number;
    write_actions_executed: 0;
    ready: boolean;
    reason: string;
  };
}

export function createBossReadOnlyDiagnosticScript(
  runtimeOrigin: string,
): string {
  return `(() => {
    const visible = ${runtimeVisibleFunction};
    const current = new URL(location.href);
    if (current.origin !== ${JSON.stringify(runtimeOrigin)}) throw new Error('readonly_origin_not_allowed');
    const pathPattern = current.pathname.split('/').map((segment) => {
      if (!segment) return segment;
      if (/^[0-9a-f-]{16,}$/iu.test(segment)) return ':id';
      if (/^[0-9A-Za-z_~-]{18,}\\.html$/u.test(segment)) return ':id.html';
      return segment;
    }).join('/');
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
    const nodes = [...document.querySelectorAll('body *')].filter(visible).slice(0, 5000);
    const visibleCount = (selector) => [...document.querySelectorAll(selector)].filter(visible).length;
    const uniqueVisible = (scope, selector) => [...new Set([...scope.querySelectorAll(selector)])].filter(visible);
    const adapterProbe = (() => {
      const empty = (reason) => ({
        kind: pageHint,
        root_count: 0,
        record_count: 0,
        complete_record_count: 0,
        stable_id_count: 0,
        candidate_link_record_count: 0,
        valid_path_id_count: 0,
        skipped_record_count: 0,
        unresolved_link_path_patterns: [],
        editor_count: 0,
        send_control_count: 0,
        write_actions_executed: 0,
        ready: false,
        reason,
      });
      if (pageHint === 'search') {
        const roots = uniqueVisible(document, '[data-jobpilot="search-results"],.job-list-box,.job-list-container,.search-job-result');
        const root = roots.length === 1 ? roots[0] : null;
        const records = root ? uniqueVisible(root, '[data-jobpilot="job-card"],.job-card-wrap') : [];
        const attributeStable = records.filter((record) => record.getAttribute('data-external-id')?.trim());
        const candidateLinkRecords = records.filter((record) => uniqueVisible(record, 'a[href*="/job_detail/"]').length > 0);
        const validPathRecords = records.filter((record) => uniqueVisible(record, 'a[href*="/job_detail/"]').some((link) => {
          try { return /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(new URL(link.href, location.href).pathname); }
          catch { return false; }
        }));
        const stable = records.filter((record) => attributeStable.includes(record) || validPathRecords.includes(record));
        const complete = records.filter((record) => {
          const fixture = record.querySelector('[data-field="title"]') && record.querySelector('[data-field="salary"]');
          const real = record.querySelector('.job-name') && record.querySelector('.job-salary') && record.querySelector('.company-location');
          return Boolean(fixture || real);
        });
        const ready = roots.length === 1 && records.length > 0 && stable.length === records.length && complete.length === records.length;
        const unresolvedLinkPathPatterns = [...new Set(records.filter((record) => !stable.includes(record)).flatMap((record) => uniqueVisible(record, 'a[href]').flatMap((link) => {
          try {
            const target = new URL(link.href, location.href);
            if (target.origin !== current.origin) return [];
            return [target.pathname.split('/').map((segment) => {
              if (/^[0-9a-f-]{16,}$/iu.test(segment)) return ':id';
              if (/^[0-9A-Za-z_~-]{18,}\\.html$/u.test(segment)) return ':id.html';
              return segment;
            }).join('/')];
          } catch { return []; }
        })))] .sort().slice(0, 20);
        return {
          ...empty(ready ? 'search_structure_ready' : 'search_structure_incomplete'),
          root_count: roots.length,
          record_count: records.length,
          complete_record_count: complete.length,
          stable_id_count: stable.length,
          candidate_link_record_count: candidateLinkRecords.length,
          valid_path_id_count: validPathRecords.length,
          skipped_record_count: records.length - stable.length,
          unresolved_link_path_patterns: unresolvedLinkPathPatterns,
          ready,
          reason: ready ? 'search_structure_ready' : 'search_structure_incomplete',
        };
      }
      if (pageHint === 'detail') {
        const roots = uniqueVisible(document, '[data-jobpilot="job-detail"],.job-detail-box,.job-detail');
        const fixtureDescriptions = uniqueVisible(document, '[data-jobpilot="job-description"]');
        const realDescriptions = uniqueVisible(document, '.job-detail-section .job-sec-text');
        const descriptions = fixtureDescriptions.length > 0 ? fixtureDescriptions : realDescriptions;
        const fixtureId = fixtureDescriptions[0]?.getAttribute('data-external-id')?.trim();
        const pathId = /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(current.pathname);
        const stableIdCount = fixtureId || pathId ? 1 : 0;
        const titleCount = visibleCount('[data-field="title"],.job-primary .name,.job-primary h1');
        const companyCount = visibleCount('[data-field="company"],.job-detail-company .company-name');
        const salaryCount = visibleCount('[data-field="salary"],.job-primary .salary');
        const completeRecordCount = titleCount > 0 && companyCount > 0 && salaryCount > 0 && descriptions.length > 0 ? 1 : 0;
        const ready = roots.length === 1 && stableIdCount === 1 && completeRecordCount === 1;
        return {
          ...empty(ready ? 'detail_structure_ready' : 'detail_structure_incomplete'),
          root_count: roots.length,
          record_count: descriptions.length,
          complete_record_count: completeRecordCount,
          stable_id_count: stableIdCount,
          ready,
          reason: ready ? 'detail_structure_ready' : 'detail_structure_incomplete',
        };
      }
      if (pageHint === 'conversation') {
        const roots = uniqueVisible(document, '[data-jobpilot="conversation"],.chat-container,.conversation-container');
        const root = roots.length === 1 ? roots[0] : null;
        const records = root ? uniqueVisible(root, '[data-jobpilot="message"],.message-item[data-mid]') : [];
        const stable = records.filter((record) => Boolean(record.getAttribute('data-external-id')?.trim() || record.getAttribute('data-mid')?.trim()));
        const complete = records.filter((record) => {
          const fixtureDirection = ['inbound', 'outbound'].includes(record.getAttribute('data-direction') || '');
          const realDirection = record.matches('.item-friend,.item-myself') || Boolean(record.closest('.item-friend,.item-myself'));
          const bodySignal = record.matches('[data-jobpilot="message"]') || Boolean(record.querySelector('.message-content'));
          return (fixtureDirection || realDirection) && bodySignal;
        });
        const editors = root ? uniqueVisible(root, '[data-jobpilot="composer"],.chat-input [contenteditable="true"],.chat-editor [contenteditable="true"]') : [];
        const sendControls = root ? uniqueVisible(root, '[data-jobpilot="send"],.btn-send') : [];
        const ready = roots.length === 1 && records.length > 0 && stable.length === records.length && complete.length === records.length && editors.length === 1 && sendControls.length === 1;
        return {
          ...empty(ready ? 'conversation_structure_ready' : 'conversation_structure_incomplete'),
          root_count: roots.length,
          record_count: records.length,
          complete_record_count: complete.length,
          stable_id_count: stable.length,
          editor_count: editors.length,
          send_control_count: sendControls.length,
          ready,
          reason: ready ? 'conversation_structure_ready' : 'conversation_structure_incomplete',
        };
      }
      return empty(pageHint === 'verification' ? 'manual_verification_required' : 'unsupported_page');
    })();
    const classCounts = new Map();
    const dataNames = new Set();
    for (const element of nodes) {
      for (const token of element.classList) {
        if (/^[A-Za-z_-][A-Za-z0-9_-]{0,79}$/u.test(token)) {
          classCounts.set(token, (classCounts.get(token) || 0) + 1);
        }
      }
      for (const name of element.getAttributeNames()) {
        if (/^data-[a-z0-9_-]{1,80}$/u.test(name)) dataNames.add(name);
      }
    }
    return {
      schema_version: 'boss-readonly-structure-v2',
      origin: current.origin,
      path_pattern: pathPattern,
      page_hint: pageHint,
      visible_counts: {
        total: nodes.length,
        main: visibleCount('main'),
        form: visibleCount('form'),
        link: visibleCount('a[href]'),
        button: visibleCount('button'),
        input: visibleCount('input'),
        textarea: visibleCount('textarea'),
        contenteditable: visibleCount('[contenteditable="true"]'),
        article: visibleCount('article'),
        list: visibleCount('ul,ol'),
        listitem: visibleCount('li'),
      },
      class_tokens: [...classCounts.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, 120)
        .map(([token, count]) => ({ token, count })),
      data_attribute_names: [...dataNames].sort().slice(0, 120),
      adapter_probe: adapterProbe,
    };
  })()`;
}
