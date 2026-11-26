importScripts('shared/parser.js');

var STORAGE_DATA_KEY = 'claudeUsageData';
var STORAGE_ERROR_KEY = 'claudeUsageError';
var ALARM_NAME = 'claude-usage-poll';

/**
 * Draw a crisp circular usage progress icon onto an OffscreenCanvas at the given size.
 * @param {number} size
 * @param {number|null} utilization
 * @param {string} color
 * @returns {ImageData}
 */
function renderProgressIconImageData(size, utilization, color) {
  var canvas = new OffscreenCanvas(size, size);
  var ctx = canvas.getContext('2d');
  var center = size / 2;
  var lineWidth = Math.max(2, Math.round(size * 0.16));
  var radius = center - lineWidth / 2 - (size >= 32 ? 1.5 : 0.75);

  ctx.clearRect(0, 0, size, size);

  // Warm charcoal backdrop circle for contrast on light and dark browser toolbars.
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#1c1917';
  ctx.fill();

  // Base progress track.
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(250, 249, 245, 0.22)';
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  if (typeof utilization === 'number' && Number.isFinite(utilization) && utilization > 0) {
    var clamped = Math.max(0, Math.min(100, utilization));
    var startAngle = -Math.PI / 2;
    var endAngle = startAngle + (Math.PI * 2 * clamped) / 100;

    ctx.beginPath();
    ctx.arc(center, center, radius, startAngle, endAngle);
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // Crisp center 4-point Claude spark matching the status tier.
  var sparkColor = typeof utilization === 'number' ? color : '#78716c';
  var sp = Math.max(2.2, size * 0.19);
  var waist = sp * 0.32;
  ctx.beginPath();
  ctx.moveTo(center, center - sp);
  ctx.lineTo(center + waist, center - waist);
  ctx.lineTo(center + sp, center);
  ctx.lineTo(center + waist, center + waist);
  ctx.lineTo(center, center + sp);
  ctx.lineTo(center - waist, center + waist);
  ctx.lineTo(center - sp, center);
  ctx.lineTo(center - waist, center - waist);
  ctx.closePath();
  ctx.fillStyle = sparkColor;
  ctx.fill();

  return ctx.getImageData(0, 0, size, size);
}

/**
 * Build a multi-line tooltip describing session and weekly usage.
 * @param {Record<string, any>|null} data
 * @param {Record<string, any>|null} error
 * @returns {string}
 */
function buildActionTitle(data, error) {
  if (!data || !data.fiveHour) {
    if (error && error.message) {
      return 'Claude Usage Monitor\n' + error.message;
    }
    return 'Claude Usage Monitor';
  }

  var sessionPct = Math.round(data.fiveHour.utilization);
  var sessionReset =
    data.fiveHour.resetText ||
    ClaudeUsageParser.formatResetTime(data.fiveHour.resetsAt, null);

  var firstLine = 'Claude Session: ' + sessionPct + '% used';
  if (sessionReset) {
    firstLine += ' (' + sessionReset + ')';
  }

  var lines = [firstLine];
  if (data.sevenDay && typeof data.sevenDay.utilization === 'number') {
    lines.push('Weekly: ' + Math.round(data.sevenDay.utilization) + '% used');
  }
  if (error && error.message) {
    lines.push('Sync note: ' + error.message);
  }

  return lines.join('\n');
}

/**
 * Update the browser toolbar icon, badge, and tooltip from current usage state.
 * @param {Record<string, any>|null} data
 * @param {Record<string, any>|null} error
 */
async function updateActionBadgeAndIcon(data, error) {
  var pct =
    data && data.fiveHour && typeof data.fiveHour.utilization === 'number'
      ? data.fiveHour.utilization
      : null;

  var color = ClaudeUsageParser.getStatusColor(pct);
  var badgeText = '';
  if (pct !== null) {
    badgeText = Math.max(0, Math.min(100, Math.round(pct))) + '%';
  } else if (error) {
    badgeText = '?';
  }

  try {
    await chrome.action.setIcon({
      imageData: {
        16: renderProgressIconImageData(16, pct, color),
        32: renderProgressIconImageData(32, pct, color)
      }
    });
  } catch (_err) {
    // Ignore transient icon update errors if browser window is closing.
  }

  await chrome.action.setBadgeText({ text: badgeText });
  await chrome.action.setBadgeBackgroundColor({ color: color });
  if (typeof chrome.action.setBadgeTextColor === 'function') {
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  }
  await chrome.action.setTitle({ title: buildActionTitle(data, error) });
}

/**
 * Persist usage data, clear any stale error, and update the extension action UI.
 * @param {Record<string, any>} payload
 */
async function saveUsageData(payload) {
  await chrome.storage.local.set({ [STORAGE_DATA_KEY]: payload });
  await chrome.storage.local.remove(STORAGE_ERROR_KEY);
  await updateActionBadgeAndIcon(payload, null);
}

/**
 * Persist an error while keeping any last-known cached usage data intact.
 * @param {{ code: string, message: string }} error
 * @returns {Promise<Record<string, any>|null>}
 */
async function saveUsageError(error) {
  var stored = await chrome.storage.local.get([STORAGE_DATA_KEY]);
  var cached = stored[STORAGE_DATA_KEY] || null;
  await chrome.storage.local.set({ [STORAGE_ERROR_KEY]: error });
  await updateActionBadgeAndIcon(cached, error);
  return cached;
}

/**
 * Send FETCH_CLAUDE_USAGE to a tab, injecting content scripts first if needed.
 * @param {number} tabId
 * @returns {Promise<{ ok: boolean, data?: Record<string, any>, error?: { code: string, message: string } }|null>}
 */
async function requestUsageFromTab(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'FETCH_CLAUDE_USAGE' });
  } catch (_err) {
    // Tab may have been open before the extension was installed/reloaded.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['shared/parser.js', 'content.js']
      });
      return await chrome.tabs.sendMessage(tabId, { type: 'FETCH_CLAUDE_USAGE' });
    } catch (_injectErr) {
      return null;
    }
  }
}

/**
 * Fallback direct fetch from the service worker when no claude.ai tab responds.
 * @returns {Promise<{ ok: boolean, data?: Record<string, any>, error?: { code: string, message: string } }>}
 */
async function fetchUsageFromServiceWorker() {
  try {
    var cookie = await chrome.cookies.get({
      url: 'https://claude.ai',
      name: 'lastActiveOrg'
    });
    var preferredUuid = cookie && cookie.value ? cookie.value : null;

    var orgsRes = await fetch('https://claude.ai/api/organizations', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' }
    });

    if (!orgsRes.ok) {
      return {
        ok: false,
        error: {
          code: 'AUTH_OR_TAB_REQUIRED',
          message: 'Open claude.ai in Chrome to sync usage'
        }
      };
    }

    var orgs = await orgsRes.json();
    var orgInfo = ClaudeUsageParser.selectActiveOrganization(orgs, preferredUuid);
    var orgUuid = (orgInfo && orgInfo.uuid) || preferredUuid;

    if (!orgUuid) {
      return {
        ok: false,
        error: {
          code: 'AUTH_OR_TAB_REQUIRED',
          message: 'Open claude.ai in Chrome to sync usage'
        }
      };
    }

    var usageRes = await fetch(
      'https://claude.ai/api/organizations/' + encodeURIComponent(orgUuid) + '/usage',
      {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' }
      }
    );

    if (!usageRes.ok) {
      return {
        ok: false,
        error: {
          code: 'AUTH_OR_TAB_REQUIRED',
          message: 'Open claude.ai in Chrome to sync usage'
        }
      };
    }

    var rawUsage = await usageRes.json();
    var payload = ClaudeUsageParser.normalizeUsagePayload(rawUsage, orgInfo, 'sw-fetch');
    return { ok: true, data: payload };
  } catch (_err) {
    return {
      ok: false,
      error: {
        code: 'AUTH_OR_TAB_REQUIRED',
        message: 'Open claude.ai in Chrome to sync usage'
      }
    };
  }
}

/**
 * Refresh Claude usage via an active/open claude.ai tab or service-worker fallback.
 * @returns {Promise<{ ok: boolean, data: Record<string, any>|null, error: { code: string, message: string }|null }>}
 */
async function refreshUsage() {
  var tabs = await chrome.tabs.query({ url: 'https://claude.ai/*' });
  tabs.sort(function (a, b) {
    return Number(Boolean(b.active)) - Number(Boolean(a.active));
  });

  for (var i = 0; i < tabs.length; i++) {
    var tab = tabs[i];
    if (!tab || typeof tab.id !== 'number') {
      continue;
    }
    var tabResult = await requestUsageFromTab(tab.id);
    if (tabResult && tabResult.ok && tabResult.data) {
      await saveUsageData(tabResult.data);
      return { ok: true, data: tabResult.data, error: null };
    }
  }

  var swResult = await fetchUsageFromServiceWorker();
  if (swResult.ok && swResult.data) {
    await saveUsageData(swResult.data);
    return { ok: true, data: swResult.data, error: null };
  }

  var errorObj = swResult.error || {
    code: 'AUTH_OR_TAB_REQUIRED',
    message: 'Open claude.ai in Chrome to sync usage'
  };
  var cached = await saveUsageError(errorObj);
  return { ok: false, data: cached, error: errorObj };
}

/**
 * Ensure the 1-minute polling alarm exists and restore badge/icon state from storage.
 */
async function initializeWorkerState() {
  var existingAlarm = await chrome.alarms.get(ALARM_NAME);
  if (!existingAlarm) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  }

  var stored = await chrome.storage.local.get([STORAGE_DATA_KEY, STORAGE_ERROR_KEY]);
  await updateActionBadgeAndIcon(
    stored[STORAGE_DATA_KEY] || null,
    stored[STORAGE_ERROR_KEY] || null
  );
}

chrome.runtime.onInstalled.addListener(function () {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  initializeWorkerState().then(refreshUsage);
});

chrome.runtime.onStartup.addListener(function () {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  initializeWorkerState().then(refreshUsage);
});

chrome.alarms.onAlarm.addListener(function (alarm) {
  if (alarm && alarm.name === ALARM_NAME) {
    refreshUsage();
  }
});

chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
  if (!message || typeof message !== 'object') {
    return false;
  }

  if (message.type === 'USAGE_DATA_UPDATE') {
    var payload = message.payload;
    if (!payload || typeof payload !== 'object' || (!payload.fiveHour && !payload.sevenDay)) {
      sendResponse({ ok: false, error: 'Invalid usage payload' });
      return false;
    }

    saveUsageData(payload)
      .then(function () {
        sendResponse({ ok: true });
      })
      .catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : 'Save failed' });
      });
    return true;
  }

  if (message.type === 'REFRESH_USAGE_NOW') {
    refreshUsage()
      .then(function (result) {
        sendResponse(result);
      })
      .catch(function (err) {
        sendResponse({
          ok: false,
          data: null,
          error: {
            code: 'REFRESH_FAILED',
            message: err && err.message ? err.message : 'Refresh failed'
          }
        });
      });
    return true;
  }

  return false;
});

initializeWorkerState();
