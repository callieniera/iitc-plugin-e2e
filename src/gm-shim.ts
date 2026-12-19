export interface UserscriptMetadata {
  readonly name: string;
  readonly version: string;
  readonly namespace: string;
  readonly description: string;
  readonly author: string;
  readonly id?: string;
}

export interface GmShimOptions {
  readonly script?: Partial<UserscriptMetadata>;
  readonly initialValues?: Readonly<Record<string, unknown>>;
}

const DEFAULT_SCRIPT_METADATA: UserscriptMetadata = {
  name: 'IITC Userscript',
  version: '0.0.0',
  namespace: 'https://github.com/IITC-CE/ingress-intel-total-conversion',
  description: '',
  author: '',
};

const HEADER_TAG_RE = /^\/\/\s*@([a-zA-Z0-9_-]+)\s+(.+?)\s*$/gm;

/**
 * Parses standard Greasemonkey/Tampermonkey `// @key value` metadata headers
 * from a userscript source string.
 */
export function parseUserscriptMetadata(code: string): UserscriptMetadata {
  const tags: Record<string, string> = {};
  for (const match of code.matchAll(HEADER_TAG_RE)) {
    const key = match[1];
    const value = match[2];
    if (key && value && !(key in tags)) {
      tags[key] = value;
    }
  }
  return {
    name: tags.name ?? DEFAULT_SCRIPT_METADATA.name,
    version: tags.version ?? DEFAULT_SCRIPT_METADATA.version,
    namespace: tags.namespace ?? DEFAULT_SCRIPT_METADATA.namespace,
    description: tags.description ?? DEFAULT_SCRIPT_METADATA.description,
    author: tags.author ?? DEFAULT_SCRIPT_METADATA.author,
    ...(tags.id ? { id: tags.id } : {}),
  };
}

function serializeForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * Generates a browser-side initialization script implementing standard
 * Greasemonkey / Tampermonkey `GM_*` and async `GM.*` APIs so unmodified
 * `.user.js` IITC plugins run cleanly in Playwright.
 */
export function createGmShimScript(options?: GmShimOptions): string {
  const scriptMeta: UserscriptMetadata = {
    ...DEFAULT_SCRIPT_METADATA,
    ...options?.script,
  };
  const initialValues = options?.initialValues ?? {};

  return `(function () {
  if (window.__iitcE2eGmShimInstalled) {
    return;
  }
  window.__iitcE2eGmShimInstalled = true;

  var store = Object.assign(Object.create(null), ${serializeForScript(initialValues)});
  var calls = {
    clipboard: [],
    openInTab: [],
    menuCommands: [],
  };

  window.__iitcE2eGmStore = store;
  window.__iitcE2eGmCalls = calls;
  window.unsafeWindow = window;

  var gmInfo = {
    script: ${serializeForScript(scriptMeta)},
    scriptHandler: 'iitc-plugin-e2e',
    version: '0.1.0',
  };
  window.GM_info = gmInfo;

  function cloneValue(value) {
    if (value === null || value === undefined || typeof value !== 'object') {
      return value;
    }
    if (typeof structuredClone === 'function') {
      try {
        return structuredClone(value);
      } catch (_err) {
        // Fall through to JSON clone for non-cloneable values
      }
    }
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_err) {
      return value;
    }
  }

  function GM_getValue(key, defaultValue) {
    return Object.prototype.hasOwnProperty.call(store, key)
      ? cloneValue(store[key])
      : cloneValue(defaultValue);
  }

  function GM_setValue(key, value) {
    store[key] = cloneValue(value);
  }

  function GM_deleteValue(key) {
    delete store[key];
  }

  function GM_listValues() {
    return Object.keys(store);
  }

  function GM_addStyle(css) {
    var style = document.createElement('style');
    style.type = 'text/css';
    style.textContent = String(css);
    var parent = document.head || document.documentElement;
    if (parent) {
      parent.appendChild(style);
    }
    return style;
  }

  function GM_xmlhttpRequest(details) {
    var opts = details || {};
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var aborted = false;
    var method = opts.method ? String(opts.method).toUpperCase() : 'GET';
    var fetchInit = {
      method: method,
      headers: opts.headers || undefined,
      signal: controller ? controller.signal : undefined,
    };
    if (opts.data !== undefined && method !== 'GET' && method !== 'HEAD') {
      fetchInit.body = opts.data;
    }

    var promise = window
      .fetch(String(opts.url || ''), fetchInit)
      .then(function (response) {
        return response.text().then(function (text) {
          var headersText = '';
          response.headers.forEach(function (val, key) {
            headersText += key + ': ' + val + '\\r\\n';
          });
          var parsedResponse = text;
          if (opts.responseType === 'json') {
            try {
              parsedResponse = JSON.parse(text);
            } catch (_err) {
              parsedResponse = null;
            }
          }
          var result = {
            readyState: 4,
            status: response.status,
            statusText: response.statusText,
            responseHeaders: headersText,
            responseText: text,
            response: parsedResponse,
            finalUrl: response.url || String(opts.url || ''),
            context: opts.context,
          };
          if (typeof opts.onreadystatechange === 'function') {
            opts.onreadystatechange(result);
          }
          if (typeof opts.onload === 'function') {
            opts.onload(result);
          }
          if (typeof opts.onloadend === 'function') {
            opts.onloadend(result);
          }
          return result;
        });
      })
      .catch(function (err) {
        var isAbort = aborted || Boolean(err && err.name === 'AbortError');
        var errorResult = {
          readyState: 4,
          status: 0,
          statusText: isAbort
            ? 'Aborted'
            : err && err.message
              ? String(err.message)
              : 'Network error',
          responseHeaders: '',
          responseText: '',
          response: opts.responseType === 'json' ? null : '',
          finalUrl: String(opts.url || ''),
          context: opts.context,
          error: err,
        };
        if (isAbort) {
          if (typeof opts.onabort === 'function') {
            opts.onabort(errorResult);
          }
        } else if (typeof opts.onerror === 'function') {
          opts.onerror(errorResult);
        }
        if (typeof opts.onloadend === 'function') {
          opts.onloadend(errorResult);
        }
        return errorResult;
      });

    return {
      abort: function () {
        aborted = true;
        if (controller) {
          controller.abort();
        }
      },
      then: promise.then.bind(promise),
      catch: promise.catch.bind(promise),
    };
  }

  function GM_setClipboard(data, info) {
    calls.clipboard.push({ data: data, info: info });
  }

  function GM_openInTab(url, openInBackground) {
    calls.openInTab.push({ url: url, openInBackground: openInBackground });
    return { closed: false, close: function () {} };
  }

  function GM_registerMenuCommand(name, fn, accessKey) {
    var id = calls.menuCommands.length + 1;
    calls.menuCommands.push({ id: id, name: name, fn: fn, accessKey: accessKey });
    return id;
  }

  window.GM_getValue = GM_getValue;
  window.GM_setValue = GM_setValue;
  window.GM_deleteValue = GM_deleteValue;
  window.GM_listValues = GM_listValues;
  window.GM_addStyle = GM_addStyle;
  window.GM_xmlhttpRequest = GM_xmlhttpRequest;
  window.GM_setClipboard = GM_setClipboard;
  window.GM_openInTab = GM_openInTab;
  window.GM_registerMenuCommand = GM_registerMenuCommand;

  window.GM = {
    info: gmInfo,
    getValue: function (key, defaultValue) {
      return Promise.resolve(GM_getValue(key, defaultValue));
    },
    setValue: function (key, value) {
      GM_setValue(key, value);
      return Promise.resolve();
    },
    deleteValue: function (key) {
      GM_deleteValue(key);
      return Promise.resolve();
    },
    listValues: function () {
      return Promise.resolve(GM_listValues());
    },
    addStyle: function (css) {
      return Promise.resolve(GM_addStyle(css));
    },
    xmlHttpRequest: GM_xmlhttpRequest,
    setClipboard: function (data, info) {
      GM_setClipboard(data, info);
      return Promise.resolve();
    },
    openInTab: GM_openInTab,
    registerMenuCommand: function (name, fn, accessKey) {
      return Promise.resolve(GM_registerMenuCommand(name, fn, accessKey));
    },
  };
})();
`;
}

/**
 * Wraps a userscript source string so it executes with its own parsed `GM_info`
 * metadata while sharing the page's global `GM_*` store and APIs.
 */
export function wrapUserscriptWithMetadata(
  code: string,
  overrideName?: string,
): string {
  const parsed = parseUserscriptMetadata(code);
  const metadata: UserscriptMetadata = overrideName
    ? { ...parsed, name: overrideName }
    : parsed;
  const serializedMeta = serializeForScript(metadata);
  return `(function () {
  var GM_info = {
    script: ${serializedMeta},
    scriptHandler: 'iitc-plugin-e2e',
    version: '0.1.0',
  };
  var GM = Object.assign({}, window.GM, { info: GM_info });
  var unsafeWindow = window;
  window.GM_info = GM_info;
${code}
})();
`;
}
