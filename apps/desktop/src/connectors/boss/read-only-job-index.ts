import type { VisibleEmployerCard } from "./detail-identity";
import { runtimeVisibleFunction } from "./selectors";

export interface BossReadOnlyJobAccess {
  job_id: string;
  security_id: string;
}

export interface BossReadOnlyJobCandidate extends BossReadOnlyJobAccess {
  title: string;
  company: string;
}

// A keyword POST discloses a list, never a capability to request a detail.
export type BossSearchCandidate = BossReadOnlyJobCandidate | (
  Pick<BossReadOnlyJobCandidate, "job_id" | "title" | "company"> & {
    list_only: true;
    security_id?: never;
  }
);

export interface BossReadOnlyJobIndexSummary {
  schema_version: "boss-readonly-job-index-v1";
  ready: boolean;
  reason: string;
  write_actions_executed: 0;
  resource_candidate_count: number;
  allowed_resource_count: number;
  request_count: number;
  http_ok_count: number;
  schema_valid_count: number;
  visible_record_count: number;
  first_disclosed_company_source: "field" | "company_name" | "boss_name" | "none";
  first_disclosed_company_matches_link: "matched" | "mismatch" | "missing";
  api_record_count: number;
  captured_record_count: number;
  job_id_match_count: number;
  title_match_count: number;
  company_match_count: number;
  identity_match_count: number;
  query_parameter_names: string[];
  unknown_query_parameter_names: string[];
}

export interface BossReadOnlyJobIndexProbe extends BossReadOnlyJobIndexSummary {
  visible_cards?: VisibleEmployerCard[];
  records: BossReadOnlyJobAccess[];
}

export function splitBossReadOnlyJobIndexProbe(
  probe: BossReadOnlyJobIndexProbe,
): {
  records: BossReadOnlyJobAccess[];
  summary: BossReadOnlyJobIndexSummary;
  visibleCards: VisibleEmployerCard[];
} {
  const { records, visible_cards: visibleCards = [], ...summary } = probe;
  return { records, visibleCards, summary };
}

export function createBossReadOnlyJobIndexProbeScript(
  runtimeOrigin: string,
  capturedJobCandidates: BossSearchCandidate[] = [],
): string {
  return `(async () => {
    const visible = ${runtimeVisibleFunction};
    const current = new URL(location.href);
    const capturedJobCandidates = ${JSON.stringify(capturedJobCandidates)};
    if (current.origin !== ${JSON.stringify(runtimeOrigin)}) throw new Error('readonly_origin_not_allowed');
    const empty = (reason) => ({
      schema_version: 'boss-readonly-job-index-v1',
      ready: false,
      reason,
      write_actions_executed: 0,
      resource_candidate_count: 0,
      allowed_resource_count: 0,
      request_count: 0,
      http_ok_count: 0,
      schema_valid_count: 0,
      visible_record_count: 0,
      first_disclosed_company_source: "none", first_disclosed_company_matches_link: "missing",
      api_record_count: 0,
      captured_record_count: 0,
      job_id_match_count: 0,
      title_match_count: 0,
      company_match_count: 0,
      identity_match_count: 0,
      query_parameter_names: [],
      unknown_query_parameter_names: [],
      records: [],
    });
    if (!current.pathname.includes('/web/geek/job')) return empty('search_page_required');
    const normalizeIdentity = (text) => text.replace(/\\s+/gu, '').trim();
    const textOf = (element) => element && visible(element) ? (element.textContent || '').trim() : '';
    const firstText = (scope, selectors) => {
      for (const selector of selectors) {
        const text = textOf(scope.querySelector(selector));
        if (text) return text;
      }
      return '';
    };
    const roots = [...document.querySelectorAll('.job-list-container,.job-list-box,.search-job-result')].filter(visible);
    const cards = roots.length === 1 ? [...roots[0].querySelectorAll('.job-card-wrap')].filter(visible) : [];
    const disclosedCards = cards.filter(card => ![...card.querySelectorAll('.boss-info.is-anonymous')].some(visible));
    const visibleRecords = disclosedCards.flatMap((card) => {
      const links = [...card.querySelectorAll('a[href*="/job_detail/"]')].filter(visible);
      const link = links.find((candidate) => {
        try { return /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(new URL(candidate.href, current.href).pathname); }
        catch { return false; }
      });
      if (!link) return [];
      const cardUrl = new URL(link.href, current.href);
      if (cardUrl.origin !== current.origin || cardUrl.username || cardUrl.password) return [];
      const jobId = cardUrl.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
      const title = firstText(card, ['[data-field="title"]','.job-name']);
      const company = firstText(card, ['[data-field="company"]','.company-name', '.boss-name']);
      return jobId && title && company ? [{ jobId, title, company }] : [];
    });
    const allowedPaths = new Set([
      '/wapi/zpgeek/pc/recommend/job/list.json',
      '/wapi/zpgeek/search/joblist.json',
    ]);
    const allowedQueryNames = new Set([
      'scene', 'query', 'city', 'experience', 'degree', 'industry', 'scale', 'stage',
      'position', 'salary', 'multiBusinessDistrict', 'page', 'pageSize', 'jobType',
      'encryptExpectId', 'mixExpectType', 'expectInfo', '_',
    ]);
    const entries = typeof performance.getEntriesByType === 'function' ? performance.getEntriesByType('resource') : [];
    const resources = entries.flatMap((entry) => {
      try {
        const resource = new URL(entry.name, current.href);
        return resource.origin === current.origin && allowedPaths.has(resource.pathname) ? [resource] : [];
      } catch { return []; }
    });
    const queryParameterNames = [...new Set(resources.flatMap((resource) => [...resource.searchParams.keys()]))].sort().slice(0, 30);
    const unknownQueryParameterNames = queryParameterNames.filter((name) => !allowedQueryNames.has(name));
    const allowedResources = resources.filter((resource) => {
      const names = [...new Set([...resource.searchParams.keys()])];
      const cacheBusters = resource.searchParams.getAll('_');
      const cacheBusterValid = cacheBusters.length === 0 || (cacheBusters.length === 1 && /^[0-9]{10,20}$/u.test(cacheBusters[0]));
      return resource.href.length <= 4096 && names.length <= 30 && names.every((name) => allowedQueryNames.has(name)) && cacheBusterValid && !resource.username && !resource.password && !resource.hash;
    }).filter((resource, index, candidates) => candidates.findIndex((candidate) => candidate.href === resource.href) === index);
    const hasCapturedEvidence = capturedJobCandidates.length > 0;
    const summary = empty(unknownQueryParameterNames.length > 0 ? 'search_api_query_not_allowed' : allowedResources.length === 0 && !hasCapturedEvidence ? resources.length === 0 ? 'search_api_resource_missing' : 'search_api_resource_disallowed' : 'search_api_not_requested');
    if (cards.length <= 50 && disclosedCards.length === visibleRecords.length &&
        visibleRecords.every(r => r.title.length <= 300 && r.company.length <= 300) &&
        new Set(visibleRecords.map(r=>r.jobId)).size === visibleRecords.length) {
      summary.visible_cards = visibleRecords.map(r => ({id:r.jobId, path:'/job_detail/'+r.jobId+'.html', title:r.title, company:r.company}));
    }
    summary.resource_candidate_count = resources.length;
    summary.allowed_resource_count = allowedResources.length;
    summary.visible_record_count = cards.length;
    const firstCard = disclosedCards[0];
    if (firstCard) {
      const source = [['[data-field="company"]','field'],['.company-name','company_name'],['.boss-name','boss_name']].find(([sel]) => textOf(firstCard.querySelector(sel)));
      const links = [...firstCard.querySelectorAll('.boss-info')].filter(visible);
      if (source) {
        summary.first_disclosed_company_source = source[1];
        if (links.length === 1 && typeof links[0].innerText === 'string' && links[0].innerText.trim()) {
          const clean = value => value.trim().replace(/\\s+/gu, ' ');
          summary.first_disclosed_company_matches_link = clean(links[0].innerText) === clean(textOf(firstCard.querySelector(source[0]))) ? 'matched' : 'mismatch';
        }
      }
    }
    summary.captured_record_count = capturedJobCandidates.length;
    summary.query_parameter_names = queryParameterNames;
    summary.unknown_query_parameter_names = unknownQueryParameterNames;
    if (visibleRecords.length !== disclosedCards.length) {
      summary.reason = 'search_api_identity_incomplete';
      return summary;
    }
    if ((allowedResources.length === 0 && !hasCapturedEvidence) || visibleRecords.length === 0) return summary;
    if (capturedJobCandidates.length === 0 || capturedJobCandidates.length > 100) {
      summary.reason = 'search_api_capture_missing';
      return summary;
    }
    const jobs = capturedJobCandidates.filter((job) => job && typeof job === 'object' && typeof job.job_id === 'string' && /^[0-9A-Za-z_~-]{6,}$/u.test(job.job_id) && ((job.list_only === true && job.security_id === undefined) || (typeof job.security_id === 'string' && job.security_id.length >= 16 && job.security_id.length <= 512)) && typeof job.title === 'string' && job.title.length > 0 && job.title.length <= 300 && typeof job.company === 'string' && job.company.length > 0 && job.company.length <= 300);
    if (jobs.length !== capturedJobCandidates.length) {
      summary.reason = 'search_api_schema_invalid';
      return summary;
    }
    summary.http_ok_count = 1;
    summary.schema_valid_count = 1;
    summary.api_record_count = jobs.length;
    summary.job_id_match_count = visibleRecords.filter((visibleRecord) => jobs.filter((job) => job.job_id === visibleRecord.jobId).length === 1).length;
    summary.title_match_count = visibleRecords.filter((visibleRecord) => jobs.some((job) => job.job_id === visibleRecord.jobId && normalizeIdentity(job.title) === normalizeIdentity(visibleRecord.title))).length;
    summary.company_match_count = visibleRecords.filter((visibleRecord) => jobs.some((job) => job.job_id === visibleRecord.jobId && normalizeIdentity(job.company) === normalizeIdentity(visibleRecord.company))).length;
    const matched = visibleRecords.flatMap((visibleRecord) => {
      const matches = jobs.filter((job) => job.job_id === visibleRecord.jobId);
      if (matches.length !== 1) return [];
      const job = matches[0];
      const identityMatches = normalizeIdentity(job.title) === normalizeIdentity(visibleRecord.title) && normalizeIdentity(job.company) === normalizeIdentity(visibleRecord.company);
      return identityMatches ? [job] : [];
    });
    summary.identity_match_count = matched.length;
    if (matched.length !== visibleRecords.length) {
      summary.reason = 'search_api_identity_incomplete';
      return { ...summary, records: [] };
    }
    return {
      ...summary,
      ready: true,
      reason: 'search_api_index_ready',
      records: matched.filter(job => job.list_only !== true).map(({job_id, security_id}) => ({job_id, security_id})),
    };
  })()`;
}
