(function () {
  'use strict';

  var PATCH_FLAG = '__claudeUsageMonitorFetchPatched';
  if (window[PATCH_FLAG]) {
    return;
  }
  window[PATCH_FLAG] = true;

  var USAGE_OR_ORG_RE = /\/api\/organizations(?:\/([^/?#]+)\/usage)?(?:\?|$)/;
  var EVENT_NAME = '__claude_usage_monitor__';
  var nativeFetch = window.fetch;

  if (typeof nativeFetch !== 'function') {
    return;
  }

  /**
   * Extract a request URL string from a fetch input argument.
   * @param {RequestInfo|URL} input
   * @returns {string}
   */
  function getRequestUrl(input) {
    if (typeof input === 'string') {
      return input;
    }
    if (input instanceof URL) {
      return input.href;
    }
    if (input && typeof input.url === 'string') {
      return input.url;
    }
    return '';
  }

  /**
   * Inspect a cloned response and emit usage/organization payloads to the isolated world.
   * @param {Response} response
   * @param {string|null} orgUuid
   */
  function emitCapturedResponse(response, orgUuid) {
    if (!response || !response.ok) {
      return;
    }

    var cloned;
    try {
      cloned = response.clone();
    } catch (_err) {
      return;
    }

    cloned
      .json()
      .then(function (data) {
        if (!data || typeof data !== 'object') {
          return;
        }
        window.dispatchEvent(
          new CustomEvent(EVENT_NAME, {
            detail: {
              kind: orgUuid ? 'usage' : 'organizations',
              orgUuid: orgUuid || null,
              data: data
            }
          })
        );
      })
      .catch(function () {
        // Ignore non-JSON or aborted responses without affecting page fetch.
      });
  }

  window.fetch = function wrappedFetch(input, init) {
    var url = getRequestUrl(input);
    var match = url ? url.match(USAGE_OR_ORG_RE) : null;
    var fetchPromise = nativeFetch.call(this, input, init);

    if (match) {
      var orgUuid = match[1] || null;
      fetchPromise.then(
        function (response) {
          emitCapturedResponse(response, orgUuid);
        },
        function () {
          // Never interfere with the caller's rejection handling.
        }
      );
    }

    return fetchPromise;
  };
})();
