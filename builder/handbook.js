'use strict';

(() => {
  const data = window.__HANDBOOK__;
  if (!data) return;

  const { defaultPage, repoUrl, order, modules, legacyAnchors, pages } = data;
  const moduleMap = Object.fromEntries(modules.map(m => [m.id, m]));

  const contentEl = document.getElementById('hb-content');
  const crumbEl = document.getElementById('hb-crumb');
  const pagerEl = document.getElementById('hb-pager');
  const sourceEl = document.getElementById('hb-source-link');
  const tocEl = document.getElementById('hb-toc');
  const tocWrap = document.getElementById('hb-toc-wrap');
  const navEl = document.getElementById('hb-nav');
  const mobileToggle = document.getElementById('hb-mobile-toggle');
  const mobileLabel = document.getElementById('hb-mobile-label');
  const headerEl = document.querySelector('header');
  const footerEl = document.querySelector('footer[id]');
  const teamNavLink = document.querySelector('.nav-tools a[href="#team"]');
  const lightbox = document.getElementById('hb-lightbox');
  const lightboxImg = document.getElementById('hb-lightbox-img');
  const lightboxClose = document.getElementById('hb-lightbox-close');
  const mobileMQ = matchMedia('(max-width: 840px)');

  const PASSTHROUGH_HASHES = new Set(['team', 'main']);
  let currentPageId = null;
  let headingNodes = [];

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseRoute(rawHash) {
    const clean = decodeURIComponent((rawHash || '').replace(/^#/, '').trim());
    if (!clean) return { pageId: defaultPage, anchor: null, passthrough: false };
    if (PASSTHROUGH_HASHES.has(clean)) return { pageId: null, anchor: clean, passthrough: true };

    const mapped = Object.prototype.hasOwnProperty.call(legacyAnchors, clean)
      ? legacyAnchors[clean]
      : clean;

    const colonIdx = mapped.indexOf(':');
    const pagePart = colonIdx === -1 ? mapped : mapped.slice(0, colonIdx);
    const anchorPart = colonIdx === -1 ? null : mapped.slice(colonIdx + 1);

    if (Object.prototype.hasOwnProperty.call(pages, pagePart)) {
      return { pageId: pagePart, anchor: anchorPart || null, passthrough: false };
    }
    return { pageId: defaultPage, anchor: null, passthrough: false };
  }

  function setModuleExpanded(moduleId, expanded, collapseOthers = false) {
    navEl.querySelectorAll('.hb-group').forEach(group => {
      const id = group.dataset.module;
      const btn = group.querySelector('.hb-group-toggle');
      const list = group.querySelector('.hb-group-list');
      if (id === moduleId) {
        btn.setAttribute('aria-expanded', String(expanded));
        list.hidden = !expanded;
      } else if (collapseOthers) {
        btn.setAttribute('aria-expanded', 'false');
        list.hidden = true;
      }
    });
  }

  function syncSidebar(page, collapseOthers = false) {
    setModuleExpanded(page.module, true, collapseOthers);
    navEl.querySelectorAll('.hb-group').forEach(group => {
      group.classList.toggle('is-active-module', group.dataset.module === page.module);
    });
    navEl.querySelectorAll('.hb-page-link').forEach(link => {
      if (link.dataset.page === page.id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    // Populate nested H2 links beneath the active page for compact/mobile progressive navigation.
    const h2Items = page.toc.filter(item => item.level === 2);
    navEl.querySelectorAll('.hb-subtoc').forEach(sub => {
      if (sub.dataset.subtoc === page.id && h2Items.length > 0) {
        sub.innerHTML = h2Items
          .map(
            item =>
              `<li><a href="#${page.id}:${encodeURIComponent(item.id)}" data-anchor="${escapeHtml(item.id)}">${escapeHtml(item.text)}</a></li>`
          )
          .join('');
        sub.hidden = false;
      } else {
        sub.hidden = true;
        sub.innerHTML = '';
      }
    });

    mobileLabel.textContent = `${page.moduleTitle} · ${page.title}`;
  }

  function renderToc(page) {
    if (!page.toc || page.toc.length === 0) {
      tocWrap.hidden = true;
      tocEl.innerHTML = '';
      return;
    }
    tocWrap.hidden = false;
    tocEl.innerHTML = page.toc
      .map(item => {
        const cls = item.level === 3 ? 'hb-toc-link is-sub' : 'hb-toc-link';
        return `<li><a class="${cls}" href="#${page.id}:${encodeURIComponent(item.id)}" data-anchor="${escapeHtml(item.id)}">${escapeHtml(item.text)}</a></li>`;
      })
      .join('');
  }

  function renderPager(pageId) {
    const idx = order.indexOf(pageId);
    const prev = idx > 0 ? pages[order[idx - 1]] : null;
    const next = idx >= 0 && idx < order.length - 1 ? pages[order[idx + 1]] : null;
    const curMod = pages[pageId].module;

    const prevHtml = prev
      ? `<a class="hb-pager-link is-prev" href="#${prev.id}">` +
        `<span class="hb-pager-label">Previous${prev.module !== curMod ? ' · ' + escapeHtml(prev.moduleTitle) : ''}</span>` +
        `<span class="hb-pager-title">${escapeHtml(prev.title)}</span></a>`
      : '<span></span>';
    const nextHtml = next
      ? `<a class="hb-pager-link is-next" href="#${next.id}">` +
        `<span class="hb-pager-label">Next${next.module !== curMod ? ' · ' + escapeHtml(next.moduleTitle) : ''}</span>` +
        `<span class="hb-pager-title">${escapeHtml(next.title)}</span></a>`
      : '<span></span>';
    pagerEl.innerHTML = prevHtml + nextHtml;
  }

  function scrollToTarget(anchor, pageChanged) {
    if (anchor) {
      const target = document.getElementById('hb-h-' + anchor) || document.getElementById(anchor);
      if (target) {
        target.scrollIntoView({ behavior: pageChanged ? 'instant' : 'smooth', block: 'start' });
        return;
      }
    }
    if (pageChanged) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  function updateScrollSpy() {
    const edge = headerEl.offsetHeight + (mobileMQ.matches ? mobileToggle.offsetHeight : 0) + 42;
    let activeId = headingNodes.length > 0 ? headingNodes[0].dataset.headingId : null;
    for (let i = 1; i < headingNodes.length; i++) {
      if (headingNodes[i].getBoundingClientRect().top <= edge) {
        activeId = headingNodes[i].dataset.headingId;
      } else {
        break;
      }
    }
    if (headingNodes.length > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2) {
      activeId = headingNodes[headingNodes.length - 1].dataset.headingId;
    }

    document.querySelectorAll('.hb-toc-link, .hb-subtoc a').forEach(link => {
      link.classList.toggle('is-current', link.dataset.anchor === activeId);
    });

    if (footerEl && teamNavLink) {
      const rect = footerEl.getBoundingClientRect();
      const atFooter = rect.top < innerHeight * 0.65 || innerHeight + scrollY >= document.documentElement.scrollHeight - 8;
      if (atFooter) teamNavLink.setAttribute('aria-current', 'location');
      else teamNavLink.removeAttribute('aria-current');
    }
  }

  function renderPage(pageId, anchor, opts = {}) {
    const page = pages[pageId] || pages[defaultPage];
    const prevModule = currentPageId ? pages[currentPageId].module : null;
    const pageChanged = currentPageId !== page.id;

    if (pageChanged) {
      currentPageId = page.id;
      contentEl.innerHTML = page.html;
      const mod = moduleMap[page.module];
      crumbEl.innerHTML =
        `<a href="#${mod.firstPage}">${escapeHtml(page.moduleTitle)}</a>` +
        `<span aria-hidden="true">/</span>` +
        `<span>${escapeHtml(page.title)}</span>`;
      sourceEl.href = `${repoUrl}/blob/main/${page.source}`;
      document.title = page.id === defaultPage ? 'Handbook · TruAgent' : `${page.title} · Handbook · TruAgent`;
      renderToc(page);
      renderPager(page.id);
      headingNodes = [...contentEl.querySelectorAll('h2[data-heading-id], h3[data-heading-id]')];
    }

    const shouldCollapse = opts.collapseOthers !== undefined
      ? Boolean(opts.collapseOthers)
      : Boolean(prevModule && prevModule !== page.module);
    syncSidebar(page, shouldCollapse);
    if (opts.scroll !== false) scrollToTarget(anchor, pageChanged);
    updateScrollSpy();
  }

  function closeMobileMenu() {
    mobileToggle.hidden = !mobileMQ.matches;
    mobileToggle.setAttribute('aria-expanded', 'false');
  }

  function navigateFromHash(opts = {}) {
    const route = parseRoute(location.hash);
    if (route.passthrough) {
      if (!currentPageId) renderPage(defaultPage, null, { scroll: false });
      const target = document.getElementById(route.anchor);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    renderPage(route.pageId, route.anchor, opts);
  }

  // Module header toggle: expand and enter the module's first page when collapsed.
  navEl.addEventListener('click', event => {
    const toggle = event.target.closest('.hb-group-toggle');
    if (toggle) {
      const moduleId = toggle.dataset.moduleToggle;
      const firstPage = toggle.dataset.firstPage;
      const isExpanded = toggle.getAttribute('aria-expanded') === 'true';
      if (!isExpanded) {
        setModuleExpanded(moduleId, true, true);
        if (!currentPageId || pages[currentPageId].module !== moduleId) {
          location.hash = '#' + firstPage;
        }
      } else {
        setModuleExpanded(moduleId, false, false);
      }
      return;
    }
    if (event.target.closest('a')) {
      closeMobileMenu();
    }
  });

  // Mobile drawer toggle.
  mobileToggle.addEventListener('click', () => {
    const next = mobileToggle.getAttribute('aria-expanded') !== 'true';
    mobileToggle.setAttribute('aria-expanded', String(next));
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && mobileToggle.getAttribute('aria-expanded') === 'true') {
      closeMobileMenu();
      mobileToggle.focus();
    }
  });

  // Copy button inside fenced code blocks & diagram lightbox.
  contentEl.addEventListener('click', event => {
    const copyBtn = event.target.closest('.hb-copy');
    if (copyBtn) {
      const code = copyBtn.closest('.hb-code')?.querySelector('pre code')?.textContent || '';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(() => {
          copyBtn.textContent = 'Copied';
          copyBtn.classList.add('is-copied');
          setTimeout(() => {
            copyBtn.textContent = 'Copy';
            copyBtn.classList.remove('is-copied');
          }, 1500);
        });
      }
      return;
    }
    const diagram = event.target.closest('.hb-diagram');
    if (diagram && lightbox) {
      lightboxImg.src = diagram.currentSrc || diagram.src;
      lightboxImg.alt = diagram.alt || '';
      lightbox.classList.remove('zoomed');
      lightbox.showModal();
    }
  });
  contentEl.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const diagram = event.target.closest('.hb-diagram');
    if (diagram) {
      event.preventDefault();
      diagram.click();
    }
  });
  if (lightbox) {
    lightboxClose.addEventListener('click', () => lightbox.close());
    lightboxImg.addEventListener('click', () => lightbox.classList.toggle('zoomed'));
    lightbox.addEventListener('click', event => {
      if (event.target === lightbox) lightbox.close();
    });
  }

  let spyScheduled = false;
  function scheduleSpy() {
    if (spyScheduled) return;
    spyScheduled = true;
    requestAnimationFrame(() => {
      spyScheduled = false;
      updateScrollSpy();
    });
  }

  // Re-scroll when clicking a TOC or in-page anchor link whose hash is already active.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link) return;
    if (link.getAttribute('href') === location.hash) {
      const route = parseRoute(location.hash);
      if (route.passthrough) {
        const target = document.getElementById(route.anchor);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (route.anchor) {
        scrollToTarget(route.anchor, false);
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  });

  window.addEventListener('hashchange', () => navigateFromHash());
  window.addEventListener('scroll', scheduleSpy, { passive: true });
  window.addEventListener('resize', () => {
    closeMobileMenu();
    scheduleSpy();
  });

  // Initial mount: collapse non-active modules so Guide starts expanded by default.
  closeMobileMenu();
  navigateFromHash({ collapseOthers: true });
})();
