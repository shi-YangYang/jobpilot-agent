// Shared by the in-window detail reader and its status-only diagnostic.
export const runtimeDetailMetadata = String.raw`
  const readDetailMetadata = () => {
    const unique = values => {
      const distinct = [...new Set(values.map(v => v.trim()).filter(Boolean))];
      return distinct.length === 1 ? distinct[0] : '';
    };
    const fixtures = visibleAll(document, '[data-jobpilot="job-detail"]');
    const fixture = window.location.protocol === 'http:' &&
      ['127.0.0.1', 'localhost'].includes(window.location.hostname) &&
      fixtures.length === 1 ? fixtures[0] : null;
    const explicit = name => fixture
      ? unique(visibleAll(fixture, ':scope > [data-field="' + name + '"]').map(textOf))
      : '';
    const primary = visibleAll(document, '.job-primary');
    const main = primary.length === 1 ? primary[0] : null;
    const groups = main ? visibleAll(main, '.info-primary') : [];
    let location = '', experience = '', education = '';
    if (groups.length === 1) {
      const group = groups[0];
      location = unique(visibleAll(group, '.text-city').map(textOf));
      // Only classify complete labels in the heading metadata. Title, salary,
      // job body, and card text cannot supply requirements or job identity.
      const labels = [];
      const walker = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent || !visible(parent) || parent.closest('.name,h1,h2,.salary,.text-city,.job-sec-text,.job-tags,script,style')) continue;
        labels.push((node.textContent || '').trim());
      }
      experience = unique(labels.filter(v => /^(?:经验不限|不限经验|无经验|应届(?:生|毕业生)?|在校[／/]应届|实习|(?:经验)?[0-9]+(?:\s*[-–—至~～]\s*[0-9]+)?\s*年(?:及以上|以上|以下|以内)?(?:经验)?)$/u.test(v)));
      education = unique(labels.filter(v => /^(?:学历不限|不限学历|(?:初中|高中|中专|中技|大专|专科|本科|硕士|博士)(?:及以上|及以下|以上|以下)?(?:学历)?)$/u.test(v)));
    } else if (main && groups.length === 0) {
      // Compatibility with the older header, which had three separate slots.
      const slots = visibleAll(main, '.text-desc');
      if (slots.length === 3 && slots.every(e => !e.querySelector('.text-desc'))) {
        [location, experience, education] = slots.map(textOf);
      }
    }
    return {
      location: explicit('location') || location,
      experience: explicit('experience') || experience,
      education: explicit('education') || education,
    };
  };
`;

// The page may use a plain text node instead of an h2 for the job description.
// The company introduction and related jobs have separate owners, even when
// they use the same CSS class as the current job's body.
export const runtimeOwnedDescription = String.raw`
  const detailRoots = '[data-jobpilot="job-detail"],.job-detail,.job-detail-box';
  const otherOwners = '.job-detail-company,.company-info-box,.more-job-section,.look-job-list,.job-card-wrap';
  const owned = (e, root) => !!root && e.closest(detailRoots) === root && !e.closest(otherOwners);
  const renderedDescription = el => !el || !visible(el) ? '' :
    typeof el.innerText === 'string' ? el.innerText.trim() : textOf(el);
  const exactDescription = root => {
    const labels = [];
    const salaryLabels = [];
    for (const section of root ? visibleAll(root, '.job-detail-section') : []) {
      if (!owned(section, root)) continue;
      const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        const name = (n.textContent || '').trim();
        if ((name !== '职位描述' && name !== '薪资详情') || !el || !visible(el) || !owned(el, root) ||
          el.closest('.job-detail-section') !== section || el.closest('.job-sec-text,.job-keyword-list,script,style,a,button') ||
          (el !== section && textOf(el) !== name)) continue;
        (name === '职位描述' ? labels : salaryLabels).push({ section, label: n });
      }
    }
    if (labels.length !== 1) return { labelled: labels.length > 0, element: null };
    const { section, label } = labels[0];
    const headingSelector = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
    const anchor = label.parentElement.closest(headingSelector) || label.parentElement;
    const rank = el => /^H[1-6]$/u.test(el.tagName) ? el.tagName[1] :
      el.matches('[role="heading"]') ? (el.getAttribute('aria-level') || '2') : null;
    const after = (first, second) => !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const marker = el => visible(el) && owned(el, root) && el.closest('.job-detail-section') === section &&
      !el.closest('.job-sec-text,.job-keyword-list,.more-job-section,a,button');
    // Compare field headings in the owning section's document order: two fields
    // may be in parallel layout wrappers, not siblings of the anchor element.
    const level = rank(anchor);
    const boundary = [...section.querySelectorAll(headingSelector)].find(peer =>
      marker(peer) && after(label, peer) &&
      (level === null || Number(rank(peer)) <= Number(level))) || null;
    const salary = salaryLabels.find(peer => peer.section === section && after(label, peer.label));
    // A plain label can establish ownership inside its own wrapper, but cannot
    // attribute the body of a neighbouring field to this job description.
    const plainOwner = level === null && anchor !== section ? anchor.parentElement : section;
    const bodies = visibleAll(section, '.job-sec-text').filter(e =>
      owned(e, root) && e.closest('.job-detail-section') === section && plainOwner.contains(e) &&
      after(label, e) && (!boundary || after(e, boundary)) && (level !== null || !salary || after(e, salary.label)));
    const only = bodies.length === 1 ? bodies[0] : null;
    return { labelled: true, element: only && (!salary || after(only, salary.label)) ? only : null };
  };
`;
