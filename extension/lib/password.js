(function (root) {
  'use strict';

  function bytesToB64(bytes) {
    return root.IGRSA.bytesToB64(bytes);
  }

  async function aesGcmEncrypt(sessionKey, iv, timestamp, password) {
    const key = await crypto.subtle.importKey('raw', sessionKey, 'AES-GCM', false, ['encrypt']);
    const encoded = new TextEncoder().encode(password);
    const aad = new TextEncoder().encode(timestamp);
    const packed = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
        key,
        encoded
      )
    );
    return {
      tag: packed.slice(packed.length - 16),
      ciphertext: packed.slice(0, packed.length - 16),
    };
  }

  async function encryptPassword(password, publicKeyId, publicKey) {
    const sessionKey = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rsaEncrypted = root.IGRSA.encryptPkcs1(publicKey, sessionKey);
    const aes = await aesGcmEncrypt(sessionKey, iv, timestamp, password);
    const sizeBuffer = new Uint8Array(2);
    sizeBuffer[0] = rsaEncrypted.length & 0xff;
    sizeBuffer[1] = (rsaEncrypted.length >> 8) & 0xff;
    const payload = new Uint8Array(
      1 + 1 + iv.length + 2 + rsaEncrypted.length + aes.tag.length + aes.ciphertext.length
    );
    let offset = 0;
    payload[offset++] = 0x01;
    payload[offset++] = Number(publicKeyId) & 0xff;
    payload.set(iv, offset);
    offset += iv.length;
    payload.set(sizeBuffer, offset);
    offset += 2;
    payload.set(rsaEncrypted, offset);
    offset += rsaEncrypted.length;
    payload.set(aes.tag, offset);
    offset += aes.tag.length;
    payload.set(aes.ciphertext, offset);
    return '#PWD_INSTAGRAM:4:' + timestamp + ':' + bytesToB64(payload);
  }

  root.IGCMPassword = { encryptPassword };
})(typeof globalThis !== 'undefined' ? globalThis : self);
