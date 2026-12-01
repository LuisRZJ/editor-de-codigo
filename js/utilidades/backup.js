/**
 * backup.js — utilidad de cifrado en cliente y sincronización con GitHub API
 */

const BackupCrypto = (() => {
  // Deriva una clave AES-GCM a partir de una contraseña y un salt usando PBKDF2
  async function _deriveKey(password, salt) {
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: salt,
        iterations: 100000,
        hash: "SHA-256"
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  // Cifra texto usando una contraseña con AES-GCM de 256 bits y PBKDF2
  async function encrypt(text, password) {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await _deriveKey(password, salt);

    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      key,
      data
    );

    // Convertir arrays a strings hex
    const saltHex = Array.from(salt).map(b => b.toString(16).padStart(2, '0')).join('');
    const ivHex = Array.from(iv).map(b => b.toString(16).padStart(2, '0')).join('');
    const ciphertextHex = Array.from(new Uint8Array(ciphertext)).map(b => b.toString(16).padStart(2, '0')).join('');

    return JSON.stringify({
      salt: saltHex,
      iv: ivHex,
      ciphertext: ciphertextHex
    });
  }

  // Descifra texto cifrado usando la contraseña
  async function decrypt(encryptedJson, password) {
    const payload = JSON.parse(encryptedJson);
    if (!payload.salt || !payload.iv || !payload.ciphertext) {
      throw new Error("Formato del payload cifrado inválido.");
    }

    const salt = new Uint8Array(payload.salt.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
    const iv = new Uint8Array(payload.iv.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
    const ciphertext = new Uint8Array(payload.ciphertext.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));

    const key = await _deriveKey(password, salt);
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv },
      key,
      ciphertext
    );

    const decoder = new TextDecoder();
    return decoder.decode(decrypted);
  }

  return { encrypt, decrypt };
})();

const GitHubSync = (() => {
  async function request(password, { method = 'GET', action, body, allowMissing = false } = {}) {
    const url = action ? '/api/backup?action=' + action : '/api/backup';
    let response;
    try {
      response = await fetch(url, {
        method,
        cache: 'no-store',
        headers: {
          'X-Backup-Password': password,
          'Accept': 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      throw new Error('Error de red al conectar con el servicio de respaldo.', { cause: error });
    }

    const data = await response.json().catch(() => null);
    if (allowMissing && response.status === 404 && data?.error) return null;
    if (!response.ok || !data) {
      throw new Error(data?.error || 'El servicio de respaldo no está disponible (' + response.status + ').');
    }
    return data;
  }

  async function testCredentials(password) {
    const data = await request(password, { method: 'POST', action: 'test' });
    if (data.success !== true) throw new Error('El servicio no confirmó la conexión.');
    return true;
  }

  async function getBackupFile(password) {
    const data = await request(password, { allowMissing: true });
    if (data && (typeof data.content !== 'string' || typeof data.sha !== 'string')) {
      throw new Error('El servicio devolvió un respaldo inválido.');
    }
    return data;
  }

  async function saveBackupFile(password, content, sha = null) {
    const data = await request(password, { method: 'POST', body: { content, sha } });
    if (typeof data.sha !== 'string') throw new Error('El servicio no confirmó la escritura del respaldo.');
    return data.sha;
  }

  return { testCredentials, getBackupFile, saveBackupFile };
})();

window.BackupCrypto = BackupCrypto;
window.GitHubSync = GitHubSync;
