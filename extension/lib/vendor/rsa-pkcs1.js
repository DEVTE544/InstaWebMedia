/* Local RSAES-PKCS1-v1_5 encryptor for Instagram #PWD_INSTAGRAM:4.
 * No WASM, no eval, no network. */
(function (root) {
  'use strict';

  function b64ToBytes(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  function readLen(buf, offset) {
    const first = buf[offset];
    if (first < 0x80) return { len: first, next: offset + 1 };
    const n = first & 0x7f;
    let len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | buf[offset + 1 + i];
    return { len, next: offset + 1 + n };
  }

  function readNode(buf, offset) {
    const tag = buf[offset];
    const { len, next } = readLen(buf, offset + 1);
    return { tag, start: next, end: next + len, next: next + len };
  }

  function bytesToBigInt(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return BigInt('0x' + (hex || '0'));
  }

  function bigIntToBytes(value, size) {
    let hex = value.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    const raw = new Uint8Array(hex.length / 2);
    for (let i = 0; i < raw.length; i++) raw[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (raw.length === size) return raw;
    if (raw.length > size) return raw.slice(raw.length - size);
    const out = new Uint8Array(size);
    out.set(raw, size - raw.length);
    return out;
  }

  function modPow(base, exp, mod) {
    let result = 1n;
    let b = base % mod;
    let e = exp;
    while (e > 0n) {
      if (e & 1n) result = (result * b) % mod;
      b = (b * b) % mod;
      e >>= 1n;
    }
    return result;
  }

  function decodePemOrDer(input) {
    const text = String(input || '').trim();
    if (text.includes('BEGIN')) {
      const body = text.replace(/-----BEGIN [^-]+-----/, '').replace(/-----END [^-]+-----/, '');
      return b64ToBytes(body);
    }
    try {
      const decoded = b64ToBytes(text);
      const asText = new TextDecoder().decode(decoded);
      if (asText.includes('BEGIN')) return decodePemOrDer(asText);
      return decoded;
    } catch {
      throw new Error('invalid_public_key');
    }
  }

  function parseRsaPublicKey(input) {
    const der = decodePemOrDer(input);
    const spki = readNode(der, 0);
    const alg = readNode(der, spki.start);
    const bitString = readNode(der, alg.next);
    let keyOffset = bitString.start;
    if (der[keyOffset] === 0) keyOffset += 1;
    const rsaSeq = readNode(der, keyOffset);
    const nNode = readNode(der, rsaSeq.start);
    const eNode = readNode(der, nNode.next);
    let nBytes = der.slice(nNode.start, nNode.end);
    if (nBytes[0] === 0) nBytes = nBytes.slice(1);
    const eBytes = der.slice(eNode.start, eNode.end);
    return {
      n: bytesToBigInt(nBytes),
      e: bytesToBigInt(eBytes),
      size: nBytes.length,
    };
  }

  function pkcs1Pad(message, size) {
    if (message.length > size - 11) throw new Error('message_too_long');
    const out = new Uint8Array(size);
    out[0] = 0x00;
    out[1] = 0x02;
    const psLen = size - message.length - 3;
    const ps = new Uint8Array(psLen);
    crypto.getRandomValues(ps);
    for (let i = 0; i < psLen; i++) {
      while (ps[i] === 0) crypto.getRandomValues(ps.subarray(i, i + 1));
      out[2 + i] = ps[i];
    }
    out[2 + psLen] = 0x00;
    out.set(message, 3 + psLen);
    return out;
  }

  function encryptPkcs1(publicKeyInput, messageBytes) {
    const key = parseRsaPublicKey(publicKeyInput);
    const padded = pkcs1Pad(messageBytes, key.size);
    const encrypted = modPow(bytesToBigInt(padded), key.e, key.n);
    return bigIntToBytes(encrypted, key.size);
  }

  root.IGRSA = { encryptPkcs1, parseRsaPublicKey, b64ToBytes, bytesToB64 };
})(typeof globalThis !== 'undefined' ? globalThis : self);
