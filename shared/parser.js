(function (root) {
  'use strict';

  var EXTRA_LIMIT_DEFS = [
    { key: 'seven_day_sonnet', label: 'Sonnet (Weekly)' },
    { key: 'seven_day_opus', label: 'Opus (Weekly)' },
    { key: 'seven_day_cowork', label: 'Cowork (Weekly)' },
    { key: 'seven_day_oauth_apps', label: 'OAuth Apps (Weekly)' },
    { key: 'seven_day_omelette', label: 'Omelette (Weekly)' }
  ];

  var PLAN_PATTERNS = [
    { match: 'enterprise', label: 'Enterprise' },
    { match: 'team', label: 'Team' },
    { match: 'max', label: 'Max' },
    { match: 'pro', label: 'Pro' },
    { match: 'free', label: 'Free' }
  ];

  /**
   * Clamp a numeric utilization percentage onto [0, 100].
   * @param {unknown} value
   * @returns {number|null}
   */
  function normalizePercent(value) {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    var num = Number(value);
    if (!Number.isFinite(num)) {
      return null;
    }
    return Math.max(0, Math.min(100, Math.round(num * 10) / 10));
  }

  /**
   * Parse an ISO timestamp string safely.
   * @param {unknown} iso
   * @returns {Date|null}
   */
  function parseIsoDate(iso) {
    if (typeof iso !== 'string' || !iso.trim()) {
      return null;
    }
    var date = new Date(iso);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  /**
   * Format an ISO reset timestamp into a concise local-time string.
   * @param {string|null|undefined} resetsAtIso
   * @param {string|null|undefined} fallbackText
   * @returns {string|null}
   */
  function formatResetTime(resetsAtIso, fallbackText) {
    var date = parseIsoDate(resetsAtIso);
    if (!date) {
      return fallbackText || null;
    }

    var now = new Date();
    var diffMs = date.getTime() - now.getTime();
    var sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();

    try {
      var timeStr = date.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit'
      });

      if (sameDay || (diffMs > 0 && diffMs < 18 * 3600 * 1000 && date.getDate() === now.getDate())) {
        return 'Resets at ' + timeStr;
      }

      var tomorrow = new Date(now);
      tomorrow.setDate(now.getDate() + 1);
      var isTomorrow =
        date.getFullYear() === tomorrow.getFullYear() &&
        date.getMonth() === tomorrow.getMonth() &&
        date.getDate() === tomorrow.getDate();

      if (isTomorrow) {
        return 'Resets tomorrow ' + timeStr;
      }

      var dayStr = date.toLocaleDateString([], { weekday: 'short' });
      return 'Resets ' + dayStr + ' ' + timeStr;
    } catch (_err) {
      return fallbackText || date.toISOString();
    }
  }

  /**
   * Format a remaining countdown string from an ISO reset timestamp.
   * @param {string|null|undefined} resetsAtIso
   * @returns {string|null}
   */
  function formatCountdown(resetsAtIso) {
    var date = parseIsoDate(resetsAtIso);
    if (!date) {
      return null;
    }

    var diffMs = date.getTime() - Date.now();
    if (diffMs <= 0) {
      return 'Resetting now';
    }

    var totalMinutes = Math.ceil(diffMs / 60000);
    if (totalMinutes < 60) {
      return 'in ' + totalMinutes + 'm';
    }

    var totalHours = Math.floor(totalMinutes / 60);
    var mins = totalMinutes % 60;
    if (totalHours < 24) {
      return mins > 0 ? 'in ' + totalHours + 'h ' + mins + 'm' : 'in ' + totalHours + 'h';
    }

    var days = Math.floor(totalHours / 24);
    var hours = totalHours % 24;
    return hours > 0 ? 'in ' + days + 'd ' + hours + 'h' : 'in ' + days + 'd';
  }

  /**
   * Derive a clean subscription plan label from an organization object.
   * @param {Record<string, any>|null|undefined} orgInfo
   * @returns {string|null}
   */
  function extractPlanLabel(orgInfo) {
    if (!orgInfo || typeof orgInfo !== 'object') {
      return null;
    }

    var candidates = [
      orgInfo.plan_display_label,
      orgInfo.plan_display_name,
      orgInfo.analytics_subscription_plan
    ];

    if (Array.isArray(orgInfo.capabilities)) {
      for (var i = 0; i < orgInfo.capabilities.length; i++) {
        candidates.push(orgInfo.capabilities[i]);
      }
    }

    for (var j = 0; j < candidates.length; j++) {
      var raw = candidates[j];
      if (typeof raw !== 'string' || !raw.trim()) {
        continue;
      }
      var lower = raw.toLowerCase();
      for (var k = 0; k < PLAN_PATTERNS.length; k++) {
        if (lower.indexOf(PLAN_PATTERNS[k].match) !== -1) {
          return PLAN_PATTERNS[k].label;
        }
      }
    }

    var explicit = orgInfo.plan_display_label || orgInfo.plan_display_name;
    if (typeof explicit === 'string' && explicit.trim()) {
      return explicit.trim();
    }

    return null;
  }

  /**
   * Pick the most appropriate active organization from /api/organizations response.
   * @param {Array<Record<string, any>>} orgs
   * @param {string|null|undefined} preferredUuid
   * @returns {Record<string, any>|null}
   */
  function selectActiveOrganization(orgs, preferredUuid) {
    if (!Array.isArray(orgs) || orgs.length === 0) {
      return null;
    }

    if (preferredUuid) {
      for (var i = 0; i < orgs.length; i++) {
        if (orgs[i] && orgs[i].uuid === preferredUuid) {
          return orgs[i];
        }
      }
    }

    var preferredCaps = ['claude_max', 'claude_pro', 'chat'];
    for (var c = 0; c < preferredCaps.length; c++) {
      for (var j = 0; j < orgs.length; j++) {
        var org = orgs[j];
        if (org && Array.isArray(org.capabilities) && org.capabilities.indexOf(preferredCaps[c]) !== -1) {
          return org;
        }
      }
    }

    return orgs[0] || null;
  }

  /**
   * Find an entry inside rawUsage.limits by kind.
   * @param {unknown} limits
   * @param {string} kind
   * @returns {Record<string, any>|null}
   */
  function findLimitByKind(limits, kind) {
    if (!Array.isArray(limits)) {
      return null;
    }
    for (var i = 0; i < limits.length; i++) {
      if (limits[i] && limits[i].kind === kind) {
        return limits[i];
      }
    }
    return null;
  }

  /**
   * Build a normalized primary limit window object.
   * @param {Record<string, any>|null|undefined} primaryObj
   * @param {Record<string, any>|null|undefined} fallbackLimit
   * @returns {{ utilization: number, resetsAt: string|null, resetText: string|null }|null}
   */
  function buildWindowLimit(primaryObj, fallbackLimit) {
    var sourceObj = primaryObj && typeof primaryObj === 'object' ? primaryObj : null;
    var util = sourceObj ? normalizePercent(sourceObj.utilization) : null;
    var resetsAt = sourceObj && typeof sourceObj.resets_at === 'string' ? sourceObj.resets_at : null;

    if (util === null && fallbackLimit && typeof fallbackLimit === 'object') {
      util = normalizePercent(fallbackLimit.percent !== undefined ? fallbackLimit.percent : fallbackLimit.utilization);
      if (!resetsAt && typeof fallbackLimit.resets_at === 'string') {
        resetsAt = fallbackLimit.resets_at;
      }
    }

    if (util === null) {
      return null;
    }

    return {
      utilization: util,
      resetsAt: resetsAt,
      resetText: formatResetTime(resetsAt, null)
    };
  }

  /**
   * Convert a snake_case limit key to a readable title.
   * @param {string} key
   * @returns {string}
   */
  function formatLimitKeyLabel(key) {
    return String(key || 'limit')
      .replace(/^seven_day_/, '')
      .split('_')
      .filter(Boolean)
      .map(function (part) {
        return part.charAt(0).toUpperCase() + part.slice(1);
      })
      .join(' ');
  }

  /**
   * Normalize raw /api/organizations/{uuid}/usage payload into extension state.
   * @param {Record<string, any>} rawUsage
   * @param {Record<string, any>|null|undefined} orgInfo
   * @param {string} [source='api-fetch']
   */
  function normalizeUsagePayload(rawUsage, orgInfo, source) {
    var raw = rawUsage && typeof rawUsage === 'object' ? rawUsage : {};
    var limitsArr = Array.isArray(raw.limits) ? raw.limits : [];

    var fiveHour = buildWindowLimit(raw.five_hour, findLimitByKind(limitsArr, 'session'));
    var sevenDay = buildWindowLimit(raw.seven_day, findLimitByKind(limitsArr, 'weekly_all'));

    var extraLimits = [];
    var seenExtraKeys = Object.create(null);

    for (var i = 0; i < EXTRA_LIMIT_DEFS.length; i++) {
      var def = EXTRA_LIMIT_DEFS[i];
      var entry = raw[def.key];
      if (entry && typeof entry === 'object') {
        var pct = normalizePercent(entry.utilization !== undefined ? entry.utilization : entry.percent);
        if (pct !== null) {
          seenExtraKeys[def.key] = true;
          extraLimits.push({
            key: def.key,
            label: def.label,
            utilization: pct,
            resetsAt: typeof entry.resets_at === 'string' ? entry.resets_at : null
          });
        }
      }
    }

    for (var j = 0; j < limitsArr.length; j++) {
      var lim = limitsArr[j];
      if (!lim || typeof lim !== 'object') {
        continue;
      }
      var kind = lim.kind;
      if (!kind || kind === 'session' || kind === 'weekly_all' || seenExtraKeys[kind]) {
        continue;
      }
      var limPct = normalizePercent(lim.percent !== undefined ? lim.percent : lim.utilization);
      if (limPct === null) {
        continue;
      }
      seenExtraKeys[kind] = true;
      extraLimits.push({
        key: kind,
        label: lim.display_name || lim.label || formatLimitKeyLabel(kind),
        utilization: limPct,
        resetsAt: typeof lim.resets_at === 'string' ? lim.resets_at : null
      });
    }

    var breakdown = null;
    if (raw.seven_day_breakdown && typeof raw.seven_day_breakdown === 'object') {
      var bd = raw.seven_day_breakdown;
      var bdRows = Array.isArray(bd.rows)
        ? bd.rows
            .filter(function (row) {
              return row && typeof row === 'object';
            })
            .map(function (row) {
              return {
                key: row.key || null,
                displayName: row.display_name || formatLimitKeyLabel(row.key),
                percent: normalizePercent(row.percent),
                percentOfLimit: normalizePercent(row.percent_of_limit)
              };
            })
        : [];

      breakdown = {
        asOf: typeof bd.as_of === 'string' ? bd.as_of : null,
        windowStartedAt: typeof bd.window_started_at === 'string' ? bd.window_started_at : null,
        rows: bdRows
      };
    }

    var extraUsage = null;
    var eu = raw.extra_usage && typeof raw.extra_usage === 'object' ? raw.extra_usage : null;
    var spend = raw.spend && typeof raw.spend === 'object' ? raw.spend : null;

    if (eu || spend) {
      var usedMinor = null;
      var limitMinor = null;
      var currency = null;

      if (spend && spend.used && typeof spend.used === 'object') {
        usedMinor = typeof spend.used.amount_minor === 'number' ? spend.used.amount_minor : null;
        currency = spend.used.currency || null;
      }
      if (usedMinor === null && eu && typeof eu.used_credits === 'number') {
        usedMinor = eu.used_credits;
      }

      if (spend && typeof spend.limit === 'number') {
        limitMinor = spend.limit;
      } else if (spend && spend.limit && typeof spend.limit === 'object' && typeof spend.limit.amount_minor === 'number') {
        limitMinor = spend.limit.amount_minor;
      } else if (eu && typeof eu.monthly_limit === 'number') {
        limitMinor = eu.monthly_limit;
      }

      if (!currency && eu && typeof eu.currency === 'string') {
        currency = eu.currency;
      }

      var euUtil = normalizePercent(
        eu && eu.utilization !== undefined && eu.utilization !== null
          ? eu.utilization
          : spend
          ? spend.percent
          : null
      );

      var isEnabled = Boolean(
        (eu && eu.is_enabled) || (spend && spend.enabled)
      );

      extraUsage = {
        isEnabled: isEnabled,
        usedMinor: usedMinor,
        limitMinor: limitMinor,
        currency: currency,
        utilization: euUtil
      };
    }

    var orgUuid = orgInfo && orgInfo.uuid ? orgInfo.uuid : null;
    var orgName = orgInfo ? orgInfo.display_name || orgInfo.name || null : null;

    return {
      updatedAt: Date.now(),
      source: source || 'api-fetch',
      org: {
        uuid: orgUuid,
        name: orgName,
        planLabel: extractPlanLabel(orgInfo)
      },
      fiveHour: fiveHour,
      sevenDay: sevenDay,
      extraLimits: extraLimits,
      breakdown: breakdown,
      extraUsage: extraUsage
    };
  }

  /**
   * Return the status color hex for a 0-100 utilization percentage.
   * @param {number|null|undefined} utilization
   * @returns {string}
   */
  function getStatusColor(utilization) {
    if (typeof utilization !== 'number' || !Number.isFinite(utilization)) {
      return '#6b7280';
    }
    if (utilization >= 85) {
      return '#dc2626';
    }
    if (utilization >= 65) {
      return '#d97706';
    }
    return '#2563eb';
  }

  var ClaudeUsageParser = {
    normalizeUsagePayload: normalizeUsagePayload,
    extractPlanLabel: extractPlanLabel,
    selectActiveOrganization: selectActiveOrganization,
    getStatusColor: getStatusColor,
    formatResetTime: formatResetTime,
    formatCountdown: formatCountdown
  };

  root.ClaudeUsageParser = ClaudeUsageParser;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ClaudeUsageParser;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
