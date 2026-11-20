export type BossIdentityMatch =
  "matched" | "mismatch" | "missing" | "not_checked";

// Embedded in both renderer scripts, so diagnostics apply the production identity rule.
export const runtimeDetailIdentity = `(page, response, indexed, requireBrand) => {
  const compare = (left, right, removeSpaces) => {
    if (typeof left !== 'string' || typeof right !== 'string') return 'missing';
    const normalize = (value) => removeSpaces ? value.replace(/\\s+/gu, '') : value.trim();
    const expected = normalize(left);
    const actual = normalize(right);
    if (!expected || !actual) return 'missing';
    return expected === actual ? 'matched' : 'mismatch';
  };
  const id = compare(page.id, response.id, false);
  const title = compare(page.title, response.title, true);
  const company = compare(page.company, response.company, true);
  let description = 'not_checked';
  if (id === 'missing') {
    const fullText = value => {
      if (typeof value !== 'string' || value.length > 20000) return '';
      const normalized = value.trim().replace(/\\s+/gu, ' ');
      return normalized.length >= 40 ? normalized : '';
    };
    const local = fullText(page.description), remote = fullText(response.description);
    description = !local || !remote ? 'missing' : local === remote ? 'matched' : 'mismatch';
  }
  const accepted = title === 'matched' && (
    (id === 'matched' && (company === 'matched' || (indexed && !requireBrand))) ||
    (id === 'missing' && company === 'matched' && description === 'matched'));
  return { id, title, company, description, accepted };
}`;

// Per-read evidence, handed directly from the active search; never persisted.
export interface VisibleEmployerCard {
  id: string;
  path: string;
  title: string;
  company: string;
}

// A published page title is not sufficient by itself. Require the current
// canonical detail, its unique visible heading and the current search card.
export const runtimeVisibleEmployer = String.raw`
  // A labelled registration name and a public recruiting brand have different meanings.
  // Classify by the rendered section and field labels, never by the name or its suffix.
  const visibleTextLeaves = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const leaves = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement, text = (n.textContent || '').trim();
      if (el && text && visible(el) && !el.closest('script,style,.more-job-section')) leaves.push([el, text]);
    }
    return leaves;
  };
  const isRegistrationName = row => {
    const section = row.closest('.job-detail-company'), list = row.closest('.level-list');
    if (!section || !list || list.closest('.job-detail-company') !== section) return false;
    const parts = visibleTextLeaves(row);
    if (parts.length !== 2 || !/^公司名称[：:]?$/u.test(parts[0][1])) return false;
    const headers = visibleTextLeaves(section).filter(([el,text]) =>
      text === '工商信息' && el.closest('.job-detail-company') === section && !el.closest('.level-list') &&
      (el.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      (el === section || textOf(el) === text)
    );
    return headers.length === 1;
  };
  const findDetailCompany = () => {
    const fixtures = visibleAll(document, '[data-jobpilot="job-detail"]');
    const synthetic = current.protocol === 'http:' && ['localhost','127.0.0.1'].includes(current.hostname) && fixtures.length === 1;
    const nodes = synthetic ? visibleAll(fixtures[0], ':scope > [data-field="company"]') : visibleAll(document,'.job-detail-company .company-name').filter(e => !e.closest('.more-job-section'));
    const registrations = synthetic ? [] : nodes.filter(isRegistrationName);
    const names = [...new Set(nodes.filter(n => !registrations.includes(n)).map(textOf).filter(Boolean))];
    return {
      brand: names.length > 1 || registrations.length > 1 ? null : names[0] || '',
      registration: registrations.length === 1,
    };
  };
  const resolveVisibleEmployer = (card, pageId, title, existing) => {
    const no = reason => ({ company: '', reason });
    const yes = (company, reason) => ({ company, reason });
    if (existing === null) return no('sidebar_ambiguous');
    if (!card) return existing ? yes(existing, 'sidebar') : no('card_missing');
    const clean = s => typeof s === 'string' ? s.trim().replace(/\s+/gu, ' ') : '';
    const representedTitle = clean(card.title), representedCompany = clean(card.company);
    if (!representedTitle || !representedCompany) return no('card_incomplete');
    if (!pageId || card.id !== pageId) return no('card_id');
    if (card.path !== current.pathname) return no('card_path');
    if (clean(title) !== representedTitle) return no('card_title');
    if (existing && clean(existing) !== representedCompany) return no('sidebar_conflict');
    if (existing) return yes(existing, 'sidebar');
    const headings = visibleAll(document, '.job-primary h1');
    if (!headings.length) return no('h1_missing');
    if (headings.length !== 1) return no('h1_ambiguous');
    if (clean(textOf(headings[0])) !== representedTitle) return no('h1_title');
    const expected = '「' + representedTitle + '招聘」_' + representedCompany + '招聘-BOSS直聘';
    const published = clean(document.title);
    if (published === expected) return yes(card.company.trim(), 'public_title');
    // Diagnose a rejection; the accepted value above still requires the full exact title.
    if (!published || published === 'BOSS直聘') return no('title_not_ready');
    const parts = /^「(.+)招聘」_(.+)招聘-BOSS直聘$/u.exec(published);
    if (!parts) return no('title_format');
    if (parts[1] !== representedTitle) return no('titled_job');
    return no('titled_employer');
  };
`;

// Developer-only visible evidence. It cannot carry a credential or enable a request.
export class DiagnosticVisibleCards {
  private cards = new Map<string, VisibleEmployerCard>();
  private origin = "";
  private detailPath: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.cards.clear();
    this.detailPath = null;
    this.origin = "";
  }

  store(source: URL, cards: VisibleEmployerCard[]): void {
    this.clear();
    if (!/^\/web\/geek\/jobs?\/?$/u.test(source.pathname) || !cards.length || cards.length > 50) return;
    if (new Set(cards.map(card => card.path)).size !== cards.length) return;
    this.origin = source.origin;
    for (const card of cards) this.cards.set(card.path, card);
    this.timer = setTimeout(() => this.clear(), 120_000);
    this.timer.unref();
  }

  navigate(target: string): void {
    if (!this.cards.size) return;
    const url = URL.canParse(target) ? new URL(target) : null;
    const card = url && this.cards.get(url.pathname);
    if (!url || !card || url.origin !== this.origin || (this.detailPath && this.detailPath !== card.path)) {
      this.clear();
      return;
    }
    // The first navigation away from the inspected list permanently selects one card.
    this.detailPath = card.path;
    this.cards.clear();
    this.cards.set(card.path, card);
  }

  get(url: URL): VisibleEmployerCard | null {
    return url.origin === this.origin && url.pathname === this.detailPath ? this.cards.get(url.pathname) ?? null : null;
  }
}
