import { runtimeVisibleFunction } from "./selectors";

export interface BossReadOnlyJobAccess {
  job_id: string;
  security_id: string;
}

export interface BossReadOnlyJobCandidate extends BossReadOnlyJobAccess {
  title: string;
  company: string;
}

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
  records: BossReadOnlyJobAccess[];
}

export function splitBossReadOnlyJobIndexProbe(
  probe: BossReadOnlyJobIndexProbe,
): {
  records: BossReadOnlyJobAccess[];
  summary: BossReadOnlyJobIndexSummary;
} {
  const { records, ...summary } = probe;
  return { records, summary };
}

export function createBossReadOnlyJobIndexProbeScript(
  runtimeOrigin: string,
  capturedJobCandidates: BossReadOnlyJobCandidate[] = [],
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
    const visibleRecords = cards.flatMap((card) => {
      const links = [...card.querySelectorAll('a[href*="/job_detail/"]')].filter(visible);
      const link = links.find((candidate) => {
        try { return /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(new URL(candidate.href, current.href).pathname); }
        catch { return false; }
      });
      if (!link) return [];
      const jobId = new URL(link.href, current.href).pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
      const title = firstText(card, ['.job-name']);
      const company = firstText(card, ['.company-name', '.boss-name']);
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
    summary.resource_candidate_count = resources.length;
    summary.allowed_resource_count = allowedResources.length;
    summary.visible_record_count = visibleRecords.length;
    summary.captured_record_count = capturedJobCandidates.length;
    summary.query_parameter_names = queryParameterNames;
    summary.unknown_query_parameter_names = unknownQueryParameterNames;
    if ((allowedResources.length === 0 && !hasCapturedEvidence) || visibleRecords.length === 0) return summary;
    if (capturedJobCandidates.length === 0 || capturedJobCandidates.length > 100) {
      summary.reason = 'search_api_capture_missing';
      return summary;
    }
    const jobs = capturedJobCandidates.filter((job) => job && typeof job === 'object' && typeof job.job_id === 'string' && /^[0-9A-Za-z_~-]{6,}$/u.test(job.job_id) && typeof job.security_id === 'string' && job.security_id.length >= 16 && job.security_id.length <= 512 && typeof job.title === 'string' && job.title.length > 0 && job.title.length <= 300 && typeof job.company === 'string' && job.company.length > 0 && job.company.length <= 300);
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
    const records = visibleRecords.flatMap((visibleRecord) => {
      const matches = jobs.filter((job) => job.job_id === visibleRecord.jobId);
      if (matches.length !== 1) return [];
      const job = matches[0];
      const identityMatches = normalizeIdentity(job.title) === normalizeIdentity(visibleRecord.title) && normalizeIdentity(job.company) === normalizeIdentity(visibleRecord.company);
      return identityMatches ? [{ job_id: visibleRecord.jobId, security_id: job.security_id }] : [];
    });
    summary.identity_match_count = records.length;
    if (records.length !== visibleRecords.length) {
      summary.reason = 'search_api_identity_incomplete';
      return { ...summary, records: [] };
    }
    return {
      ...summary,
      ready: true,
      reason: 'search_api_index_ready',
      records,
    };
  })()`;
}
