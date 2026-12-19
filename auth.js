/*
 * Client-side password gate.
 *
 * This keeps the UI behind a password, but it is NOT a server-side access
 * control: a static site's source code is public. The personal sleep data is
 * only stored in this browser's localStorage, so other visitors never receive
 * a copy of it. See README.md for real access-control options.
 */
(function (root) {
  'use strict';

  var SALT = 'sleep-site-v1';
  var ITERATIONS = 210000;
  // PBKDF2-HMAC-SHA256, salt = sleep-site-v1, 210000 iterations, 32 bytes.
  // Only the derived hash is stored; the password itself is not in the source.
  var PASSWORD_HASH = '77c1ca75f7dd64828d9dbaaa91bd20ec19b89d7c35c524ffb41993f549ca2351';
  var SESSION_KEY = 'myspace.session.v1';
  var memoryUnlocked = false;

  function toHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 1) {
      out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
      return false;
    }
    var diff = 0;
    for (var i = 0; i < a.length; i += 1) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  async function derivePasswordHash(password) {
    if (!root.crypto || !root.crypto.subtle) {
      throw new Error('This browser does not support secure verification (Web Crypto unavailable).');
    }
    var encoder = new TextEncoder();
    var keyMaterial = await root.crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    var bits = await root.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: encoder.encode(SALT),
        iterations: ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      256
    );
    return toHex(new Uint8Array(bits));
  }

  async function verifyPassword(password) {
    if (typeof password !== 'string' || password.length === 0) {
      return false;
    }
    var actualHash = await derivePasswordHash(password);
    return constantTimeEqual(actualHash, PASSWORD_HASH);
  }

  function isUnlocked() {
    if (memoryUnlocked) {
      return true;
    }
    try {
      return root.sessionStorage.getItem(SESSION_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  function unlockSession() {
    memoryUnlocked = true;
    try {
      root.sessionStorage.setItem(SESSION_KEY, '1');
    } catch (error) {
      // sessionStorage can be unavailable; the in-memory flag still works
      // for this page load.
    }
  }

  function lockSession() {
    memoryUnlocked = false;
    try {
      root.sessionStorage.removeItem(SESSION_KEY);
    } catch (error) {
      // Nothing else to clear.
    }
  }

  var api = {
    verifyPassword: verifyPassword,
    isUnlocked: isUnlocked,
    unlockSession: unlockSession,
    lockSession: lockSession,
    SESSION_KEY: SESSION_KEY
  };

  root.SleepAuth = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
