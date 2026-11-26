(function () {
  'use strict';

  const CLAUDE_USAGE_URL = 'https://claude.ai/settings/usage';
  const STORAGE_KEYS = ['claudeUsageData', 'claudeUsageError'];
  const LIVE_TICK_MS = 15000;

  const state = {
    data: null,
    error: null,
    isRefreshing: false,
    tickTimerId: null,
  };

  const els = {};

  function cacheElements() {
    els.planPill = document.getElementById('plan-pill');
    els.orgSubtitle = document.getElementById('org-subtitle');
    els.refreshBtn = document.getElementById('refresh-btn');
    els.openUsageBtn = document.getElementById('open-usage-btn');

    els.warningBanner = document.getElementById('warning-banner');
    els.warningMessage = document.getElementById('warning-message');
    els.warningOpenBtn = document.getElementById('warning-open-btn');

    els.emptyState = document.getElementById('empty-state');
    els.emptyTitle = document.getElementById('empty-title');
    els.emptyMessage = document.getElementById('empty-message');
    els.emptyOpenBtn = document.getElementById('empty-open-btn');

    els.usageContent = document.getElementById('usage-content');

    els.fiveHourCard = document.getElementById('five-hour-card');
    els.fiveHourCountdown = document.getElementById('five-hour-countdown');
    els.fiveHourPct = document.getElementById('five-hour-pct');
    els.fiveHourProgress = document.getElementById('five-hour-progress');
    els.fiveHourBar = document.getElementById('five-hour-bar');
    els.fiveHourReset = document.getElementById('five-hour-reset');
    els.fiveHourStale = document.getElementById('five-hour-stale');

    els.sevenDayCard = document.getElementById('seven-day-card');
    els.sevenDayPct = document.getElementById('seven-day-pct');
    els.sevenDayProgress = document.getElementById('seven-day-progress');
    els.sevenDayBar = document.getElementById('seven-day-bar');
    els.sevenDayReset = document.getElementById('seven-day-reset');
    els.sevenDayStale = document.getElementById('seven-day-stale');

    els.extraLimitsSection = document.getElementById('extra-limits-section');
    els.extraLimitsList = document.getElementById('extra-limits-list');

    els.breakdownSection = document.getElementById('breakdown-section');
    els.breakdownAsOf = document.getElementById('breakdown-asof');
    els.breakdownList = document.getElementById('breakdown-list');

    els.extraUsageSection = document.getElementById('extra-usage-section');
    els.extraUsageAmount = document.getElementById('extra-usage-amount');
    els.extraUsageProgress = document.getElementById('extra-usage-progress');
    els.extraUsageBar = document.getElementById('extra-usage-bar');
    els.extraUsageMeta = document.getElementById('extra-usage-meta');
    els.extraUsagePctLabel = document.getElementById('extra-usage-pct-label');

    els.updatedAt = document.getElementById('updated-at');
    els.syncSource = document.getElementById('sync-source');
  }

  function getParser() {
    return typeof globalThis.ClaudeUsageParser === 'object' &&
      globalThis.ClaudeUsageParser !== null
      ? globalThis.ClaudeUsageParser
      : null;
  }

  function clampPercent(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.max(0, Math.min(100, num));
  }

  function formatPercent(value) {
    return `${Math.round(clampPercent(value))}%`;
  }

  function getTierClass(utilization) {
    const pct = clampPercent(utilization);
    const parser = getParser();

    if (parser && typeof parser.getStatusColor === 'function') {
      try {
        const raw = String(parser.getStatusColor(pct) || '').toLowerCase();
        if (
          raw === '#e5484d' ||
          raw === '#dc2626' ||
          raw === 'red' ||
          raw === 'danger' ||
          raw === 'critical'
        ) {
          return 'tier-red';
        }
        if (
          raw === '#e06a45' ||
          raw === '#d97706' ||
          raw === 'amber' ||
          raw === 'yellow' ||
          raw === 'warning'
        ) {
          return 'tier-amber';
        }
        if (
          raw === '#d97757' ||
          raw === '#2563eb' ||
          raw === 'claude' ||
          raw === 'blue' ||
          raw === 'ok' ||
          raw === 'normal'
        ) {
          return 'tier-claude';
        }
      } catch (_err) {
        // Fall through to deterministic thresholds
      }
    }

    if (pct >= 90) return 'tier-red';
    if (pct >= 80) return 'tier-amber';
    return 'tier-claude';
  }

  function applyProgressBar(barEl, progressEl, utilization) {
    const pct = clampPercent(utilization);
    const tierClass = getTierClass(pct);

    barEl.style.width = `${pct}%`;
    barEl.classList.remove('tier-claude', 'tier-blue', 'tier-amber', 'tier-red');
    barEl.classList.add(tierClass);

    if (progressEl) {
      progressEl.setAttribute('aria-valuenow', String(Math.round(pct)));
    }
    return tierClass;
  }

  function parseResetTimestamp(resetsAtIso) {
    if (!resetsAtIso || typeof resetsAtIso !== 'string') return null;
    const ms = Date.parse(resetsAtIso);
    return Number.isFinite(ms) ? ms : null;
  }

  function isResetPast(resetsAtIso) {
    const ms = parseResetTimestamp(resetsAtIso);
    return ms !== null && ms <= Date.now();
  }

  function safeFormatResetTime(resetsAtIso, fallbackText) {
    const parser = getParser();
    let formatted = '';

    if (parser && typeof parser.formatResetTime === 'function') {
      try {
        const res = parser.formatResetTime(resetsAtIso || null, fallbackText || null);
        if (typeof res === 'string' && res.trim()) {
          formatted = res.trim();
        }
      } catch (_err) {
        formatted = '';
      }
    }

    if (!formatted) {
      const ms = parseResetTimestamp(resetsAtIso);
      if (ms !== null) {
        const date = new Date(ms);
        const now = new Date();
        const sameDay =
          date.getFullYear() === now.getFullYear() &&
          date.getMonth() === now.getMonth() &&
          date.getDate() === now.getDate();

        if (sameDay) {
          const timeStr = new Intl.DateTimeFormat(undefined, {
            hour: 'numeric',
            minute: '2-digit',
          }).format(date);
          formatted = `Resets at ${timeStr}`;
        } else {
          const dayTimeStr = new Intl.DateTimeFormat(undefined, {
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          }).format(date);
          formatted = `Resets ${dayTimeStr}`;
        }
      } else if (typeof fallbackText === 'string' && fallbackText.trim()) {
        formatted = fallbackText.trim();
      }
    }

    if (!formatted) return '';
    return /^resets?\b/i.test(formatted) ? formatted : `Resets ${formatted}`;
  }

  function safeFormatCountdown(resetsAtIso) {
    const ms = parseResetTimestamp(resetsAtIso);
    if (ms === null) return null;

    const diffMs = ms - Date.now();
    if (diffMs <= 0) return null;

    const parser = getParser();
    if (parser && typeof parser.formatCountdown === 'function') {
      try {
        const res = parser.formatCountdown(resetsAtIso);
        if (typeof res === 'string' && res.trim()) {
          const trimmed = res.trim();
          return /^in\s+/i.test(trimmed) ? trimmed : `in ${trimmed}`;
        }
      } catch (_err) {
        // Fall back to local countdown formatter
      }
    }

    const totalMinutes = Math.floor(diffMs / 60000);
    if (totalMinutes < 1) return 'in <1m';

    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const minutes = totalMinutes % 60;

    if (days > 0) {
      return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
    }
    if (hours > 0) {
      return minutes > 0 ? `in ${hours}h ${minutes}m` : `in ${hours}h`;
    }
    return `in ${minutes}m`;
  }

  function formatRelativeTime(timestampMs) {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) return 'Waiting for sync…';

    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 10) return 'Updated just now';
    if (diffSec < 60) return `Updated ${diffSec}s ago`;

    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `Updated ${diffMin}m ago`;

    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `Updated ${diffHours}h ago`;

    const diffDays = Math.floor(diffHours / 24);
    return `Updated ${diffDays}d ago`;
  }

  function formatCurrencyMinor(minorAmount, currencyCode) {
    const amount = Number(minorAmount);
    if (!Number.isFinite(amount)) return null;

    const code =
      typeof currencyCode === 'string' && currencyCode.trim()
        ? currencyCode.trim().toUpperCase()
        : 'USD';

    try {
      const probe = new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: code,
      });
      const fractionDigits = probe.resolvedOptions().maximumFractionDigits;
      const divisor = Math.pow(
        10,
        Number.isFinite(fractionDigits) ? fractionDigits : 2
      );
      return probe.format(amount / divisor);
    } catch (_err) {
      return `${(amount / 100).toFixed(2)} ${code}`;
    }
  }

  function openClaudeUsageTab() {
    if (chrome?.tabs?.create) {
      chrome.tabs.create({ url: CLAUDE_USAGE_URL });
    } else {
      window.open(CLAUDE_USAGE_URL, '_blank', 'noopener,noreferrer');
    }
  }

  function setLoading(loading) {
    state.isRefreshing = Boolean(loading);
    els.refreshBtn.disabled = state.isRefreshing;
    els.refreshBtn.classList.toggle('is-loading', state.isRefreshing);
    els.refreshBtn.setAttribute(
      'aria-busy',
      state.isRefreshing ? 'true' : 'false'
    );
  }

  function renderHeader(data) {
    const planLabel = data?.org?.planLabel;
    if (typeof planLabel === 'string' && planLabel.trim()) {
      els.planPill.textContent = planLabel.trim();
      els.planPill.hidden = false;
    } else {
      els.planPill.textContent = '';
      els.planPill.hidden = true;
    }

    const orgName = data?.org?.name;
    if (typeof orgName === 'string' && orgName.trim()) {
      els.orgSubtitle.textContent = orgName.trim();
      els.orgSubtitle.hidden = false;
    } else {
      els.orgSubtitle.textContent = '';
      els.orgSubtitle.hidden = true;
    }
  }

  function isSessionAuthError(error) {
    const code = String(error?.code || '').toUpperCase();
    const msg = String(error?.message || '').toLowerCase();
    return (
      code.includes('AUTH') ||
      code.includes('NO_SESSION') ||
      code.includes('NO_TAB') ||
      code.includes('UNAUTHORIZED') ||
      msg.includes('sign in') ||
      msg.includes('log in') ||
      msg.includes('session') ||
      msg.includes('claude.ai')
    );
  }

  function renderBannersAndEmptyState(data, error) {
    const hasData = Boolean(
      data &&
        (data.fiveHour ||
          data.sevenDay ||
          (Array.isArray(data.extraLimits) && data.extraLimits.length > 0) ||
          (data.breakdown?.rows && data.breakdown.rows.length > 0) ||
          data.extraUsage?.isEnabled)
    );

    if (!hasData) {
      els.usageContent.hidden = true;
      els.warningBanner.hidden = true;
      els.emptyState.hidden = false;

      if (error && error.message) {
        els.emptyTitle.textContent = 'Unable to sync Claude usage';
        els.emptyMessage.textContent = error.message;
      } else {
        els.emptyTitle.textContent = 'Sync your Claude session';
        els.emptyMessage.textContent =
          'Open claude.ai in Chrome to sync your session and view live usage limits.';
      }
      return false;
    }

    els.emptyState.hidden = true;
    els.usageContent.hidden = false;

    if (error && error.message) {
      els.warningMessage.textContent = error.message;
      els.warningOpenBtn.hidden = !isSessionAuthError(error);
      els.warningBanner.hidden = false;
    } else {
      els.warningMessage.textContent = '';
      els.warningOpenBtn.hidden = true;
      els.warningBanner.hidden = true;
    }

    return true;
  }

  function renderFiveHour(fiveHour) {
    if (!fiveHour) {
      els.fiveHourCard.hidden = true;
      return;
    }

    els.fiveHourCard.hidden = false;
    const pct = clampPercent(fiveHour.utilization);
    els.fiveHourPct.textContent = formatPercent(pct);

    const tierClass = applyProgressBar(
      els.fiveHourBar,
      els.fiveHourProgress,
      pct
    );

    const resetLabel = safeFormatResetTime(
      fiveHour.resetsAt,
      fiveHour.resetText
    );
    els.fiveHourReset.textContent = resetLabel;
    els.fiveHourReset.hidden = !resetLabel;

    const past = isResetPast(fiveHour.resetsAt);
    const countdown = past ? null : safeFormatCountdown(fiveHour.resetsAt);

    els.fiveHourCountdown.classList.remove(
      'tier-claude',
      'tier-blue',
      'tier-amber',
      'tier-red'
    );
    if (countdown) {
      els.fiveHourCountdown.textContent = countdown;
      els.fiveHourCountdown.classList.add(tierClass);
      els.fiveHourCountdown.hidden = false;
    } else {
      els.fiveHourCountdown.textContent = '';
      els.fiveHourCountdown.hidden = true;
    }

    els.fiveHourStale.hidden = !past;
  }

  function renderSevenDay(sevenDay) {
    if (!sevenDay) {
      els.sevenDayCard.hidden = true;
      return;
    }

    els.sevenDayCard.hidden = false;
    const pct = clampPercent(sevenDay.utilization);
    els.sevenDayPct.textContent = formatPercent(pct);
    applyProgressBar(els.sevenDayBar, els.sevenDayProgress, pct);

    const resetLabel = safeFormatResetTime(
      sevenDay.resetsAt,
      sevenDay.resetText
    );
    els.sevenDayReset.textContent = resetLabel;
    els.sevenDayReset.hidden = !resetLabel;

    els.sevenDayStale.hidden = !isResetPast(sevenDay.resetsAt);
  }

  function renderExtraLimits(extraLimits) {
    if (!Array.isArray(extraLimits) || extraLimits.length === 0) {
      els.extraLimitsSection.hidden = true;
      els.extraLimitsList.replaceChildren();
      return;
    }

    els.extraLimitsSection.hidden = false;
    const fragment = document.createDocumentFragment();

    for (const item of extraLimits) {
      if (!item) continue;

      const pct = clampPercent(item.utilization);
      const tierClass = getTierClass(pct);

      const row = document.createElement('div');
      row.className = 'limit-row';

      const head = document.createElement('div');
      head.className = 'limit-row-head';

      const label = document.createElement('span');
      label.className = 'limit-row-label';
      label.textContent = item.label || item.key || 'Limit';

      const pctEl = document.createElement('span');
      pctEl.className = 'limit-row-pct';
      pctEl.textContent = formatPercent(pct);

      head.append(label, pctEl);

      const track = document.createElement('div');
      track.className = 'progress-track progress-track-sm';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', label.textContent);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(Math.round(pct)));

      const fill = document.createElement('div');
      fill.className = `progress-fill ${tierClass}`;
      fill.style.width = `${pct}%`;
      track.appendChild(fill);

      row.append(head, track);

      const resetLabel = safeFormatResetTime(item.resetsAt, item.resetText);
      if (resetLabel) {
        const resetEl = document.createElement('span');
        resetEl.className = 'limit-row-reset';
        resetEl.textContent = resetLabel;
        row.appendChild(resetEl);
      }

      fragment.appendChild(row);
    }

    els.extraLimitsList.replaceChildren(fragment);
  }

  function renderBreakdown(breakdown) {
    const rows = breakdown?.rows;
    if (!Array.isArray(rows) || rows.length === 0) {
      els.breakdownSection.hidden = true;
      els.breakdownList.replaceChildren();
      return;
    }

    els.breakdownSection.hidden = false;
    if (typeof breakdown.asOf === 'string' && breakdown.asOf.trim()) {
      const asOfMs = parseResetTimestamp(breakdown.asOf);
      if (asOfMs !== null) {
        const asOfTime = new Intl.DateTimeFormat(undefined, {
          hour: 'numeric',
          minute: '2-digit',
        }).format(new Date(asOfMs));
        els.breakdownAsOf.textContent = `As of ${asOfTime}`;
      } else {
        els.breakdownAsOf.textContent = breakdown.asOf.trim();
      }
      els.breakdownAsOf.hidden = false;
    } else {
      els.breakdownAsOf.textContent = '';
      els.breakdownAsOf.hidden = true;
    }

    const fragment = document.createDocumentFragment();

    for (const item of rows) {
      if (!item) continue;

      const rawPct =
        item.percent !== null && item.percent !== undefined
          ? item.percent
          : item.percentOfLimit;
      const pct = clampPercent(rawPct);
      const tierClass = getTierClass(pct);

      const row = document.createElement('div');
      row.className = 'breakdown-row';

      const name = document.createElement('span');
      name.className = 'breakdown-name';
      name.textContent = item.displayName || item.key || 'Other';

      const track = document.createElement('div');
      track.className = 'progress-track progress-track-sm';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', name.textContent);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', String(Math.round(pct)));

      const fill = document.createElement('div');
      fill.className = `progress-fill ${tierClass}`;
      fill.style.width = `${pct}%`;
      track.appendChild(fill);

      const pctEl = document.createElement('span');
      pctEl.className = 'breakdown-pct';
      pctEl.textContent = formatPercent(pct);

      if (
        item.percentOfLimit !== null &&
        item.percentOfLimit !== undefined &&
        Number.isFinite(Number(item.percentOfLimit)) &&
        Math.round(Number(item.percentOfLimit)) !== Math.round(pct)
      ) {
        row.title = `${name.textContent}: ${formatPercent(pct)} of usage (${formatPercent(
          item.percentOfLimit
        )} of limit)`;
      }

      row.append(name, track, pctEl);
      fragment.appendChild(row);
    }

    els.breakdownList.replaceChildren(fragment);
  }

  function renderExtraUsage(extraUsage) {
    if (!extraUsage || !extraUsage.isEnabled) {
      els.extraUsageSection.hidden = true;
      return;
    }

    els.extraUsageSection.hidden = false;

    const usedStr = formatCurrencyMinor(
      extraUsage.usedMinor,
      extraUsage.currency
    );
    const limitStr = formatCurrencyMinor(
      extraUsage.limitMinor,
      extraUsage.currency
    );

    if (usedStr && limitStr) {
      els.extraUsageAmount.textContent = `${usedStr} / ${limitStr}`;
    } else if (usedStr) {
      els.extraUsageAmount.textContent = `${usedStr} spent`;
    } else {
      els.extraUsageAmount.textContent = 'Enabled';
    }

    let pctValue = extraUsage.utilization;
    if (
      (pctValue === null || pctValue === undefined) &&
      Number.isFinite(Number(extraUsage.usedMinor)) &&
      Number.isFinite(Number(extraUsage.limitMinor)) &&
      Number(extraUsage.limitMinor) > 0
    ) {
      pctValue =
        (Number(extraUsage.usedMinor) / Number(extraUsage.limitMinor)) * 100;
    }

    if (pctValue !== null && pctValue !== undefined && Number.isFinite(Number(pctValue))) {
      const pct = clampPercent(pctValue);
      els.extraUsageProgress.hidden = false;
      els.extraUsageMeta.hidden = false;
      applyProgressBar(els.extraUsageBar, els.extraUsageProgress, pct);
      els.extraUsagePctLabel.textContent = `${formatPercent(pct)} of monthly spend limit`;
    } else {
      els.extraUsageProgress.hidden = true;
      els.extraUsageMeta.hidden = true;
    }
  }

  function renderFooter(data, error) {
    const timestamp = data?.updatedAt || error?.updatedAt || null;
    if (timestamp) {
      els.updatedAt.textContent = formatRelativeTime(timestamp);
    } else if (state.isRefreshing) {
      els.updatedAt.textContent = 'Syncing with claude.ai…';
    } else {
      els.updatedAt.textContent = 'Not yet synced';
    }

    const source = data?.source;
    if (typeof source === 'string' && source.trim()) {
      const cleanSource = source.trim();
      els.syncSource.textContent = cleanSource.includes('claude.ai')
        ? cleanSource
        : 'claude.ai';
      els.syncSource.title = `Sync source: ${cleanSource}`;
      els.syncSource.hidden = false;
    } else {
      els.syncSource.textContent = '';
      els.syncSource.removeAttribute('title');
      els.syncSource.hidden = true;
    }
  }

  function renderLiveTimeSensitiveParts() {
    if (state.data?.fiveHour) {
      renderFiveHour(state.data.fiveHour);
    }
    if (state.data?.sevenDay) {
      renderSevenDay(state.data.sevenDay);
    }
    renderFooter(state.data, state.error);
  }

  function render() {
    renderHeader(state.data);
    const showUsage = renderBannersAndEmptyState(state.data, state.error);

    if (showUsage) {
      renderFiveHour(state.data.fiveHour);
      renderSevenDay(state.data.sevenDay);
      renderExtraLimits(state.data.extraLimits);
      renderBreakdown(state.data.breakdown);
      renderExtraUsage(state.data.extraUsage);
    }

    renderFooter(state.data, state.error);
  }

  async function loadInitialStorage() {
    if (!chrome?.storage?.local) return;
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS);
      state.data = result.claudeUsageData || null;
      state.error = result.claudeUsageError || null;
      render();
    } catch (_err) {
      render();
    }
  }

  async function triggerRefresh() {
    if (state.isRefreshing || !chrome?.runtime?.sendMessage) return;

    setLoading(true);
    renderFooter(state.data, state.error);

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'REFRESH_USAGE_NOW',
      });

      if (response && typeof response === 'object') {
        if (response.data) {
          state.data = response.data;
        }
        if (response.ok) {
          state.error = null;
        } else if (response.error) {
          state.error = {
            ...response.error,
            updatedAt: response.error.updatedAt || Date.now(),
          };
        }
        render();
      }
    } catch (err) {
      if (!state.data) {
        state.error = {
          message: err?.message || 'Could not reach extension background worker.',
          code: 'RUNTIME_ERROR',
          updatedAt: Date.now(),
        };
        render();
      }
    } finally {
      setLoading(false);
      renderFooter(state.data, state.error);
    }
  }

  function bindEvents() {
    els.refreshBtn.addEventListener('click', triggerRefresh);
    els.openUsageBtn.addEventListener('click', openClaudeUsageTab);
    els.emptyOpenBtn.addEventListener('click', openClaudeUsageTab);
    els.warningOpenBtn.addEventListener('click', openClaudeUsageTab);

    if (chrome?.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        let touched = false;

        if (Object.prototype.hasOwnProperty.call(changes, 'claudeUsageData')) {
          state.data = changes.claudeUsageData.newValue || null;
          touched = true;
        }
        if (Object.prototype.hasOwnProperty.call(changes, 'claudeUsageError')) {
          state.error = changes.claudeUsageError.newValue || null;
          touched = true;
        }

        if (touched) {
          render();
        }
      });
    }

    state.tickTimerId = window.setInterval(
      renderLiveTimeSensitiveParts,
      LIVE_TICK_MS
    );

    window.addEventListener('pagehide', () => {
      if (state.tickTimerId !== null) {
        window.clearInterval(state.tickTimerId);
        state.tickTimerId = null;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    cacheElements();
    bindEvents();
    await loadInitialStorage();
    triggerRefresh();
  });
})();
