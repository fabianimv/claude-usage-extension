'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const Parser = require(path.join(ROOT_DIR, 'shared', 'parser.js'));

test('normalizeUsagePayload normalizes a full real claude.ai usage payload', () => {
  const futureFiveHour = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  const futureSevenDay = new Date(Date.now() + 4 * 24 * 3600 * 1000).toISOString();
  const asOf = new Date().toISOString();

  const rawUsage = {
    five_hour: {
      utilization: 42.4,
      resets_at: futureFiveHour
    },
    seven_day: {
      utilization: 68.0,
      resets_at: futureSevenDay
    },
    seven_day_sonnet: {
      utilization: 19.6,
      resets_at: futureSevenDay
    },
    seven_day_opus: {
      utilization: 5.2,
      resets_at: futureSevenDay
    },
    seven_day_cowork: null,
    seven_day_oauth_apps: null,
    seven_day_omelette: null,
    limits: [
      {
        kind: 'session',
        percent: 42.4,
        resets_at: futureFiveHour
      },
      {
        kind: 'weekly_all',
        percent: 68.0,
        resets_at: futureSevenDay
      },
      {
        kind: 'seven_day_sonnet',
        percent: 19.6,
        resets_at: futureSevenDay
      },
      {
        kind: 'seven_day_artifacts',
        display_name: 'Artifacts (Weekly)',
        percent: 12.3,
        resets_at: futureSevenDay
      }
    ],
    seven_day_breakdown: {
      as_of: asOf,
      window_started_at: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
      rows: [
        {
          key: 'claude_code',
          display_name: 'Claude Code',
          percent: 54.1,
          percent_of_limit: 36.8
        },
        {
          key: 'chats',
          display_name: 'Chats',
          percent: 45.9,
          percent_of_limit: 31.2
        }
      ]
    },
    extra_usage: {
      is_enabled: true,
      monthly_limit: 5000,
      used_credits: 1250,
      currency: 'usd',
      utilization: 25
    },
    spend: {
      enabled: true,
      used: { amount_minor: 1250, currency: 'USD' },
      limit: { amount_minor: 5000, currency: 'USD' },
      percent: 25
    }
  };

  const orgInfo = {
    uuid: 'org-1111-2222-3333',
    name: 'Acme Engineering',
    capabilities: ['chat', 'claude_max']
  };

  const before = Date.now();
  const result = Parser.normalizeUsagePayload(rawUsage, orgInfo, 'page-hook');
  const after = Date.now();

  assert.ok(result.updatedAt >= before && result.updatedAt <= after);
  assert.equal(result.source, 'page-hook');
  assert.deepEqual(result.org, {
    uuid: 'org-1111-2222-3333',
    name: 'Acme Engineering',
    planLabel: 'Max'
  });

  assert.equal(result.fiveHour.utilization, 42.4);
  assert.equal(result.fiveHour.resetsAt, futureFiveHour);
  assert.equal(typeof result.fiveHour.resetText, 'string');
  assert.match(result.fiveHour.resetText, /^Resets\s/);

  assert.equal(result.sevenDay.utilization, 68);
  assert.equal(result.sevenDay.resetsAt, futureSevenDay);
  assert.match(result.sevenDay.resetText, /^Resets\s/);

  assert.equal(result.extraLimits.length, 3);
  assert.deepEqual(
    result.extraLimits.map((x) => ({ key: x.key, label: x.label, utilization: x.utilization })),
    [
      { key: 'seven_day_sonnet', label: 'Sonnet (Weekly)', utilization: 19.6 },
      { key: 'seven_day_opus', label: 'Opus (Weekly)', utilization: 5.2 },
      { key: 'seven_day_artifacts', label: 'Artifacts (Weekly)', utilization: 12.3 }
    ]
  );

  assert.equal(result.breakdown.asOf, asOf);
  assert.equal(result.breakdown.rows.length, 2);
  assert.deepEqual(result.breakdown.rows[0], {
    key: 'claude_code',
    displayName: 'Claude Code',
    percent: 54.1,
    percentOfLimit: 36.8
  });

  assert.deepEqual(result.extraUsage, {
    isEnabled: true,
    usedMinor: 1250,
    limitMinor: 5000,
    currency: 'USD',
    utilization: 25
  });
});

test('normalizeUsagePayload handles 0%, 100%, out-of-range clamping, and spend fallback', () => {
  const zeroAndMax = Parser.normalizeUsagePayload(
    {
      five_hour: { utilization: 0, resets_at: null },
      seven_day: { utilization: 100, resets_at: null },
      seven_day_sonnet: { utilization: 112.7, resets_at: null },
      seven_day_opus: { utilization: -4, resets_at: null },
      extra_usage: {
        is_enabled: true,
        monthly_limit: 2000,
        used_credits: 500,
        currency: 'EUR',
        utilization: null
      },
      spend: {
        enabled: true,
        limit: 2000,
        percent: 25
      }
    },
    null
  );

  assert.equal(zeroAndMax.source, 'api-fetch');
  assert.deepEqual(zeroAndMax.org, { uuid: null, name: null, planLabel: null });
  assert.deepEqual(zeroAndMax.fiveHour, {
    utilization: 0,
    resetsAt: null,
    resetText: null
  });
  assert.deepEqual(zeroAndMax.sevenDay, {
    utilization: 100,
    resetsAt: null,
    resetText: null
  });
  assert.equal(zeroAndMax.extraLimits[0].utilization, 100);
  assert.equal(zeroAndMax.extraLimits[1].utilization, 0);
  assert.deepEqual(zeroAndMax.extraUsage, {
    isEnabled: true,
    usedMinor: 500,
    limitMinor: 2000,
    currency: 'EUR',
    utilization: 25
  });
});

test('normalizeUsagePayload falls back to limits array when top-level five_hour/seven_day are absent', () => {
  const resetIso = new Date(Date.now() + 90 * 60 * 1000).toISOString();
  const result = Parser.normalizeUsagePayload(
    {
      five_hour: null,
      seven_day: null,
      limits: [
        { kind: 'session', percent: 0, resets_at: resetIso },
        { kind: 'weekly_all', percent: 23.44, resets_at: resetIso },
        { kind: 'seven_day_cowork', percent: 50 }
      ]
    },
    { uuid: 'org-fallback', display_name: 'Personal', plan_display_label: 'Claude Pro' },
    'sw-fetch'
  );

  assert.equal(result.source, 'sw-fetch');
  assert.equal(result.org.name, 'Personal');
  assert.equal(result.org.planLabel, 'Pro');
  assert.equal(result.fiveHour.utilization, 0);
  assert.equal(result.fiveHour.resetsAt, resetIso);
  assert.equal(result.sevenDay.utilization, 23.4);
  assert.equal(result.extraLimits.length, 1);
  assert.equal(result.extraLimits[0].key, 'seven_day_cowork');
  assert.equal(result.extraLimits[0].label, 'Cowork');
  assert.equal(result.extraLimits[0].utilization, 50);
  assert.equal(result.breakdown, null);
  assert.equal(result.extraUsage, null);
});

test('extractPlanLabel derives plan names accurately', () => {
  assert.equal(Parser.extractPlanLabel(null), null);
  assert.equal(Parser.extractPlanLabel({}), null);
  assert.equal(Parser.extractPlanLabel({ capabilities: ['chat', 'claude_max'] }), 'Max');
  assert.equal(Parser.extractPlanLabel({ capabilities: ['claude_pro'] }), 'Pro');
  assert.equal(Parser.extractPlanLabel({ analytics_subscription_plan: 'team_annual' }), 'Team');
  assert.equal(Parser.extractPlanLabel({ plan_display_name: 'Enterprise Plan' }), 'Enterprise');
  assert.equal(Parser.extractPlanLabel({ capabilities: ['chat_free'] }), 'Free');
  assert.equal(Parser.extractPlanLabel({ plan_display_label: 'Custom Tier' }), 'Custom Tier');
});

test('selectActiveOrganization prioritizes preferredUuid, then capabilities, then first org', () => {
  assert.equal(Parser.selectActiveOrganization([], null), null);
  assert.equal(Parser.selectActiveOrganization(null, 'x'), null);

  const orgs = [
    { uuid: 'org-free', capabilities: ['chat'] },
    { uuid: 'org-pro', capabilities: ['chat', 'claude_pro'] },
    { uuid: 'org-max', capabilities: ['chat', 'claude_max'] }
  ];

  assert.equal(Parser.selectActiveOrganization(orgs, 'org-free').uuid, 'org-free');
  assert.equal(Parser.selectActiveOrganization(orgs, 'non-existent').uuid, 'org-max');
  assert.equal(
    Parser.selectActiveOrganization(
      [
        { uuid: 'org-1', capabilities: ['chat'] },
        { uuid: 'org-2', capabilities: ['claude_pro'] }
      ],
      null
    ).uuid,
    'org-2'
  );
  assert.equal(
    Parser.selectActiveOrganization([{ uuid: 'org-only', capabilities: [] }], null).uuid,
    'org-only'
  );
});

test('getStatusColor returns expected hex colors across all thresholds', () => {
  assert.equal(Parser.getStatusColor(null), '#6b7280');
  assert.equal(Parser.getStatusColor(undefined), '#6b7280');
  assert.equal(Parser.getStatusColor(Number.NaN), '#6b7280');
  assert.equal(Parser.getStatusColor(0), '#2563eb');
  assert.equal(Parser.getStatusColor(23.4), '#2563eb');
  assert.equal(Parser.getStatusColor(64.9), '#2563eb');
  assert.equal(Parser.getStatusColor(65), '#d97706');
  assert.equal(Parser.getStatusColor(84.9), '#d97706');
  assert.equal(Parser.getStatusColor(85), '#dc2626');
  assert.equal(Parser.getStatusColor(100), '#dc2626');
});

test('formatResetTime handles valid ISO timestamps, past dates, and DOM fallbackText', () => {
  assert.equal(Parser.formatResetTime(null, null), null);
  assert.equal(Parser.formatResetTime(null, 'Resets in 2 hr 15 min'), 'Resets in 2 hr 15 min');
  assert.equal(Parser.formatResetTime('not-a-date', 'Resets at 4:00 PM'), 'Resets at 4:00 PM');

  const now = new Date();
  const sameDayFuture = new Date(now.getTime() + 5 * 60 * 1000);
  if (sameDayFuture.getDate() === now.getDate()) {
    assert.match(Parser.formatResetTime(sameDayFuture.toISOString(), null), /^Resets at /);
  }

  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 14, 30, 0);
  assert.match(Parser.formatResetTime(tomorrow.toISOString(), null), /^Resets tomorrow /);

  const threeDaysOut = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3, 10, 0, 0);
  const threeDaysText = Parser.formatResetTime(threeDaysOut.toISOString(), null);
  assert.match(threeDaysText, /^Resets /);
  assert.ok(!threeDaysText.startsWith('Resets tomorrow '));

  const pastDate = new Date(now.getTime() - 30 * 60 * 1000);
  assert.match(Parser.formatResetTime(pastDate.toISOString(), null), /^Resets /);
});

test('formatCountdown formats future durations and past timestamps', () => {
  assert.equal(Parser.formatCountdown(null), null);
  assert.equal(Parser.formatCountdown('invalid'), null);
  assert.equal(Parser.formatCountdown(new Date(Date.now() - 1000).toISOString()), 'Resetting now');
  assert.equal(Parser.formatCountdown(new Date(Date.now()).toISOString()), 'Resetting now');

  const in15m = new Date(Date.now() + 15 * 60 * 1000 - 1000).toISOString();
  assert.equal(Parser.formatCountdown(in15m), 'in 15m');

  const in2h30m = new Date(Date.now() + (2 * 60 + 30) * 60 * 1000 - 1000).toISOString();
  assert.equal(Parser.formatCountdown(in2h30m), 'in 2h 30m');

  const in2hExact = new Date(Date.now() + 2 * 60 * 60 * 1000 - 1000).toISOString();
  assert.equal(Parser.formatCountdown(in2hExact), 'in 2h');

  const in2d3h = new Date(Date.now() + (51 * 60) * 60 * 1000 - 1000).toISOString();
  assert.equal(Parser.formatCountdown(in2d3h), 'in 2d 3h');
});

test('manifest.json and popup.html reference existing files and obey MV3 CSP', () => {
  const manifestPath = path.join(ROOT_DIR, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.background && manifest.background.service_worker);
  assert.ok(
    fs.existsSync(path.join(ROOT_DIR, manifest.background.service_worker)),
    'service_worker file must exist'
  );

  assert.ok(manifest.action && manifest.action.default_popup);
  assert.ok(
    fs.existsSync(path.join(ROOT_DIR, manifest.action.default_popup)),
    'default_popup file must exist'
  );

  for (const iconRel of Object.values(manifest.action.default_icon || {})) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, iconRel)), `Missing action icon: ${iconRel}`);
  }
  for (const iconRel of Object.values(manifest.icons || {})) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, iconRel)), `Missing extension icon: ${iconRel}`);
  }

  for (const cs of manifest.content_scripts || []) {
    for (const jsRel of cs.js || []) {
      assert.ok(fs.existsSync(path.join(ROOT_DIR, jsRel)), `Missing content script: ${jsRel}`);
    }
  }

  const popupHtml = fs.readFileSync(path.join(ROOT_DIR, 'popup.html'), 'utf8');

  // Verify no inline scripts (MV3 default CSP forbids inline scripts)
  const scriptTags = [...popupHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptTags.length >= 2, 'popup.html should load external scripts');
  for (const match of scriptTags) {
    const attrs = match[1];
    const body = match[2];
    const srcMatch = attrs.match(/\bsrc=["']([^"']+)["']/i);
    assert.ok(srcMatch, `Inline <script> without src is forbidden by MV3 CSP: ${match[0]}`);
    assert.equal(body.trim(), '', 'External <script> tag must have empty inline body');
    assert.ok(
      fs.existsSync(path.join(ROOT_DIR, srcMatch[1])),
      `Missing popup script: ${srcMatch[1]}`
    );
  }

  // Verify no inline event handlers like onclick=
  assert.equal(/\son[a-z]+\s*=/i.test(popupHtml), false, 'No inline event handlers allowed');

  // Verify stylesheets and images exist
  for (const linkMatch of popupHtml.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) {
    assert.ok(
      fs.existsSync(path.join(ROOT_DIR, linkMatch[1])),
      `Missing popup stylesheet: ${linkMatch[1]}`
    );
  }
  for (const imgMatch of popupHtml.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    assert.ok(
      fs.existsSync(path.join(ROOT_DIR, imgMatch[1])),
      `Missing popup image: ${imgMatch[1]}`
    );
  }
});

test('message types and storage keys match across extension scripts', () => {
  const contentJs = fs.readFileSync(path.join(ROOT_DIR, 'content.js'), 'utf8');
  const backgroundJs = fs.readFileSync(path.join(ROOT_DIR, 'background.js'), 'utf8');
  const popupJs = fs.readFileSync(path.join(ROOT_DIR, 'popup.js'), 'utf8');

  assert.ok(backgroundJs.includes("type: 'FETCH_CLAUDE_USAGE'"));
  assert.ok(contentJs.includes("message.type !== 'FETCH_CLAUDE_USAGE'"));

  assert.ok(contentJs.includes("type: 'USAGE_DATA_UPDATE'"));
  assert.ok(backgroundJs.includes("message.type === 'USAGE_DATA_UPDATE'"));

  assert.ok(popupJs.includes("type: 'REFRESH_USAGE_NOW'"));
  assert.ok(backgroundJs.includes("message.type === 'REFRESH_USAGE_NOW'"));

  assert.ok(backgroundJs.includes("'claudeUsageData'"));
  assert.ok(backgroundJs.includes("'claudeUsageError'"));
  assert.ok(popupJs.includes("'claudeUsageData'"));
  assert.ok(popupJs.includes("'claudeUsageError'"));
});
