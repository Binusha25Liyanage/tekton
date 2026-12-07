/* ApiClient — wraps window.pywebview.api so every call goes through one place.
 * Usage: TK.api.rows()  (any Bridge method name works). */
(() => {
  'use strict';
  const TK = window.TK;

  class ApiClient {
    static create() {
      const client = new ApiClient();
      return new Proxy(client, {
        get: (target, name) => (name in target ? target[name] : (...args) => target.call(name, ...args)),
      });
    }

    get ready() {
      return !!(window.pywebview && window.pywebview.api);
    }

    async call(name, ...args) {
      const fn = window.pywebview.api[name];
      if (typeof fn !== 'function') throw new Error(`Unknown API method: ${name}`);
      try {
        return await fn(...args);
      } catch (err) {
        console.error(`API ${name} failed`, err);
        TK.Toast.show(`${name}: ${err.message || err}`, 'error', 5000);
        throw err;
      }
    }
  }

  TK.ApiClient = ApiClient;
  TK.api = ApiClient.create();
})();
