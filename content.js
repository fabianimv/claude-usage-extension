(function () {
  'use strict';

  if (window.__claudeUsageMonitorInjected) {
    return;
  }
  window.__claudeUsageMonitorInjected = true;

  var EVENT_NAME = '__claude_usage_monitor__';
  var AUTO_FETCH_THROTTLE_MS = 30000;
  var API_DOM_GRACE_MS = 10000;
  var DOM_DEBOUNCE_MS = 350;

  var cachedOrgs = null;
  var cachedOrgInfo = null;
  var lastAutoFetchAt = 0;
  var lastApiSignature = null;
  var lastApiAt = 0;
  var domObserver = null;
  var domDebounceTimer = null;

  /**
   * Read a cookie value from document.cookie by name.
   * @param {string} name
   * @returns {string|null}
   */
  function getCookie(name) {
    var prefix = name + '=';
    var parts = document.cookie ? document.cookie.split(';') : [];
    for (var i = 0; i < parts.length; i++) {
      var item = parts[i].trim();
      if (item.indexOf(prefix) === 0) {
        try {
          return decodeURIComponent(item.slice(prefix.length));
        } catch (_err) {
          return item.slice(prefix.length);
        }
      }
    }
    return null;
  }

  /**
   * Safely send a message to the extension service worker.
   * @param {Record<string, any>} message
   */
  function sendToBackground(message) {
    try {
      if (!chrome || !chrome.runtime || !chrome.runtime.id) {
        return;
      }
      chrome.runtime.sendMessage(message, function () {
        // Consume lastError to avoid unchecked runtime.lastError warnings.
        void chrome.runtime.lastError;
      });
    } catch (_err) {
      // Extension context may have been invalidated after reload.
    }
  }

  /**
   * Build a coarse signature of primary percentages to prevent DOM scraping
   * from overwriting fresher API ISO reset timestamps for identical values.
   * @param {Record<string, any>} payload
   * @returns {string}
   */
  function getUsageSignature(payload) {
    var five = payload && payload.fiveHour ? Math.round(payload.fiveHour.utilization) : 'x';
    var seven = payload && payload.sevenDay ? Math.round(payload.sevenDay.utilization) : 'x';
    return five + ':' + seven;
  }

  /**
   * Fetch /api/organizations and cache the active organization metadata.
   * @param {string|null|undefined} preferredUuid
   * @returns {Promise<{ orgs: Array<any>, orgInfo: Record<string, any>|null }>}
   */
  async function loadOrganizations(preferredUuid) {
    var res = await fetch('/api/organizations', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' }
    });

    if (!res.ok) {
      var err = new Error('Failed to fetch organizations (' + res.status + ')');
      err.status = res.status;
      throw err;
    }

    var orgs = await res.json();
    if (!Array.isArray(orgs) || orgs.length === 0) {
      throw new Error('No Claude organizations returned');
    }

    cachedOrgs = orgs;
    var activeUuid = preferredUuid || getCookie('lastActiveOrg');
    cachedOrgInfo = ClaudeUsageParser.selectActiveOrganization(orgs, activeUuid);
    return { orgs: orgs, orgInfo: cachedOrgInfo };
  }

  /**
   * Resolve organization metadata from cache or network for a given orgUuid.
   * @param {string|null|undefined} orgUuid
   * @returns {Promise<Record<string, any>|null>}
   */
  async function resolveOrgInfo(orgUuid) {
    var targetUuid = orgUuid || getCookie('lastActiveOrg');
    if (cachedOrgs && Array.isArray(cachedOrgs)) {
      var matched = ClaudeUsageParser.selectActiveOrganization(cachedOrgs, targetUuid);
      if (matched) {
        cachedOrgInfo = matched;
        return matched;
      }
    }

    try {
      var result = await loadOrganizations(targetUuid);
      return result.orgInfo;
    } catch (_err) {
      return cachedOrgInfo;
    }
  }

  /**
   * Publish a normalized API usage payload to the background worker and record API freshness.
   * @param {Record<string, any>} rawUsage
   * @param {Record<string, any>|null} orgInfo
   * @param {string} source
   * @returns {Record<string, any>}
   */
  function publishApiUsage(rawUsage, orgInfo, source) {
    var payload = ClaudeUsageParser.normalizeUsagePayload(rawUsage, orgInfo, source);
    lastApiSignature = getUsageSignature(payload);
    lastApiAt = Date.now();
    sendToBackground({ type: 'USAGE_DATA_UPDATE', payload: payload });
    return payload;
  }

  /**
   * Fetch organization + usage data directly from the page's authenticated origin.
   * @returns {Promise<{ ok: boolean, data?: Record<string, any>, error?: { code: string, message: string } }>}
   */
  async function fetchUsageFromPageContext() {
    try {
      var cookieOrgUuid = getCookie('lastActiveOrg');
      var orgInfo = cachedOrgInfo;

      if (!orgInfo || (cookieOrgUuid && orgInfo.uuid !== cookieOrgUuid)) {
        var loaded = await loadOrganizations(cookieOrgUuid);
        orgInfo = loaded.orgInfo;
      }

      var orgUuid = (orgInfo && orgInfo.uuid) || cookieOrgUuid;
      if (!orgUuid) {
        return {
          ok: false,
          error: {
            code: 'NO_ORGANIZATION',
            message: 'Could not determine active Claude organization.'
          }
        };
      }

      var usageRes = await fetch('/api/organizations/' + encodeURIComponent(orgUuid) + '/usage', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });

      if (!usageRes.ok) {
        return {
          ok: false,
          error: {
            code: usageRes.status === 401 || usageRes.status === 403 ? 'AUTH_REQUIRED' : 'HTTP_ERROR',
            message: 'Usage API returned status ' + usageRes.status
          }
        };
      }

      var usageJson = await usageRes.json();
      var payload = publishApiUsage(usageJson, orgInfo, 'api-fetch');
      return { ok: true, data: payload };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'FETCH_FAILED',
          message: err && err.message ? err.message : 'Failed to fetch usage from claude.ai'
        }
      };
    }
  }

  /**
   * Parse a percentage value from meter element attributes.
   * @param {Element} meterEl
   * @returns {number|null}
   */
  function parseMeterPercent(meterEl) {
    var rawNow = meterEl.getAttribute('aria-valuenow');
    if (rawNow !== null && rawNow !== '') {
      var num = Number(rawNow);
      if (Number.isFinite(num)) {
        return Math.max(0, Math.min(100, num));
      }
    }
    var rawText = meterEl.getAttribute('aria-valuetext') || '';
    var match = rawText.match(/(\d+(?:\.\d+)?)\s*%/);
    return match ? Math.max(0, Math.min(100, Number(match[1]))) : null;
  }

  /**
   * Extract sibling label and reset text around a [role="meter"] row.
   * @param {Element} meterEl
   * @returns {{ title: string, resetText: string|null }}
   */
  function extractMeterRowTexts(meterEl) {
    var row =
      meterEl.closest('[data-testid]') ||
      (meterEl.parentElement && meterEl.parentElement.parentElement) ||
      meterEl.parentElement;

    if (!row) {
      return { title: '', resetText: null };
    }

    var texts = [];
    var walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      var value = (node.nodeValue || '').trim();
      if (value && texts.indexOf(value) === -1) {
        texts.push(value);
      }
    }

    var title = '';
    var resetText = null;
    for (var i = 0; i < texts.length; i++) {
      var t = texts[i];
      if (/^resets\b/i.test(t)) {
        resetText = t;
      } else if (!/^\d+(?:\.\d+)?%\s*(?:used)?$/i.test(t) && !title) {
        title = t;
      }
    }

    return { title: title, resetText: resetText };
  }

  /**
   * Read rendered usage bars from the Claude.ai settings/usage DOM as a fallback.
   * @returns {Record<string, any>|null}
   */
  function extractUsageFromDom() {
    var container =
      document.querySelector('[data-usage-bars="usage_page"]') ||
      document.querySelector('[data-testid="usage-page-pace"]');

    if (!container) {
      return null;
    }

    var scopeRoot = container.closest('main, section, [role="main"]') || container.parentElement || document;
    var planLabel = null;
    var heading = scopeRoot.querySelector('h2');
    if (heading && heading.parentElement) {
      var badgeSpan = heading.parentElement.querySelector('span');
      if (badgeSpan && badgeSpan.textContent) {
        planLabel = badgeSpan.textContent.trim() || null;
      }
    }

    var meters = scopeRoot.querySelectorAll('[role="meter"]');
    if (!meters || meters.length === 0) {
      return null;
    }

    var fiveHour = null;
    var sevenDay = null;
    var extraLimits = [];

    for (var i = 0; i < meters.length; i++) {
      var meter = meters[i];
      var pct = parseMeterPercent(meter);
      if (pct === null) {
        continue;
      }

      var info = extractMeterRowTexts(meter);
      var titleLower = info.title.toLowerCase();
      var isSession =
        titleLower.indexOf('current session') !== -1 ||
        titleLower.indexOf('session') !== -1;
      var isWeekly =
        titleLower.indexOf('this week') !== -1 ||
        titleLower.indexOf('weekly') !== -1 ||
        titleLower.indexOf('all models') !== -1;

      if (isSession || (!isWeekly && !fiveHour && i === 0)) {
        fiveHour = {
          utilization: pct,
          resetsAt: null,
          resetText: info.resetText
        };
      } else if (isWeekly) {
        sevenDay = {
          utilization: pct,
          resetsAt: null,
          resetText: info.resetText
        };
      } else {
        extraLimits.push({
          key: titleLower.replace(/[^a-z0-9]+/g, '_') || 'extra_' + i,
          label: info.title || 'Usage Limit',
          utilization: pct,
          resetsAt: null
        });
      }
    }

    if (!fiveHour && !sevenDay) {
      return null;
    }

    return {
      updatedAt: Date.now(),
      source: 'dom',
      org: {
        uuid: (cachedOrgInfo && cachedOrgInfo.uuid) || getCookie('lastActiveOrg'),
        name: cachedOrgInfo ? cachedOrgInfo.display_name || cachedOrgInfo.name || null : null,
        planLabel: planLabel || ClaudeUsageParser.extractPlanLabel(cachedOrgInfo)
      },
      fiveHour: fiveHour,
      sevenDay: sevenDay,
      extraLimits: extraLimits,
      breakdown: null,
      extraUsage: null
    };
  }

  /**
   * Check whether the current URL corresponds to the usage settings page.
   * @returns {boolean}
   */
  function isOnUsagePage() {
    return (
      location.pathname.indexOf('/settings/usage') !== -1 ||
      location.hash.indexOf('settings/usage') !== -1
    );
  }

  /**
   * Attempt DOM fallback scraping without clobbering newer API data.
   */
  function syncFromDomFallback() {
    if (!isOnUsagePage()) {
      return;
    }
    var domPayload = extractUsageFromDom();
    if (!domPayload) {
      return;
    }

    var sig = getUsageSignature(domPayload);
    var recentlyUpdatedByApi = Date.now() - lastApiAt < API_DOM_GRACE_MS;
    if (recentlyUpdatedByApi && sig === lastApiSignature) {
      return;
    }

    sendToBackground({ type: 'USAGE_DATA_UPDATE', payload: domPayload });
  }

  /**
   * Start a debounced MutationObserver for SSR/hydration DOM fallback on usage pages.
   */
  function ensureDomObserver() {
    if (domObserver || !document.body) {
      return;
    }
    domObserver = new MutationObserver(function () {
      if (!isOnUsagePage()) {
        return;
      }
      clearTimeout(domDebounceTimer);
      domDebounceTimer = setTimeout(syncFromDomFallback, DOM_DEBOUNCE_MS);
    });
    domObserver.observe(document.body, { childList: true, subtree: true });
  }

  /**
   * Trigger a throttled automatic fetch of usage data.
   * @param {boolean} [force=false]
   */
  function maybeAutoFetch(force) {
    var now = Date.now();
    if (!force && now - lastAutoFetchAt < AUTO_FETCH_THROTTLE_MS) {
      return;
    }
    lastAutoFetchAt = now;
    fetchUsageFromPageContext();
  }

  // Receive intercepted API responses from MAIN-world page_hook.js.
  window.addEventListener(EVENT_NAME, function (event) {
    var detail = event && event.detail;
    if (!detail || typeof detail !== 'object') {
      return;
    }

    if (detail.kind === 'organizations' && Array.isArray(detail.data)) {
      cachedOrgs = detail.data;
      cachedOrgInfo = ClaudeUsageParser.selectActiveOrganization(
        detail.data,
        getCookie('lastActiveOrg')
      );
      return;
    }

    if (detail.kind === 'usage' && detail.data) {
      resolveOrgInfo(detail.orgUuid).then(function (orgInfo) {
        publishApiUsage(detail.data, orgInfo, 'page-hook');
      });
    }
  });

  // Handle on-demand refresh requests from the background service worker.
  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    if (!message || message.type !== 'FETCH_CLAUDE_USAGE') {
      return false;
    }

    fetchUsageFromPageContext().then(function (result) {
      sendResponse(result);
    });
    return true;
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      maybeAutoFetch(false);
    }
  });

  ensureDomObserver();
  setTimeout(function () {
    maybeAutoFetch(true);
    syncFromDomFallback();
  }, 1200);
})();
