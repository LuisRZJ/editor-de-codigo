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
  // Valida las credenciales (la contraseña) llamando a /api/backup?action=test
  async function testCredentials(password) {
    const url = `/api/backup?action=test`;
    console.log("GitHubSync.testCredentials - Iniciando petición de prueba...");
    const res = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'X-Backup-Password': password,
        'Accept': 'application/json'
      }
    });
    
    console.log("GitHubSync.testCredentials - Status:", res.status);
    const text = await res.text();
    console.log("GitHubSync.testCredentials - Respuesta bruta:", text);

    if (!res.ok) {
      let err = {};
      try {
        err = JSON.parse(text);
      } catch(e) {}
      throw new Error(err.error || `Error de conexión: ${res.status}`);
    }
    return true;
  }

  // Descarga el archivo de respaldo 'backup.enc' llamando a GET /api/backup
  async function getBackupFile(password) {
    const url = `/api/backup`;
    console.log("GitHubSync.getBackupFile - Descargando respaldo...");
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'X-Backup-Password': password,
        'Accept': 'application/json'
      }
    });
    
    console.log("GitHubSync.getBackupFile - Status:", res.status);
    if (res.status === 404) {
      console.log("GitHubSync.getBackupFile - El archivo no existe en el repositorio (404).");
      return null;
    }

    const text = await res.text();
    console.log("GitHubSync.getBackupFile - Respuesta bruta (primeros 200 chars):", text.slice(0, 200));

    if (!res.ok) {
      let err = {};
      try {
        err = JSON.parse(text);
      } catch(e) {}
      throw new Error(err.error || `Error al descargar: ${res.status}`);
    }

    const data = JSON.parse(text);
    return { content: data.content, sha: data.sha };
  }

  // Sube o actualiza el archivo 'backup.enc' llamando a POST /api/backup
  async function saveBackupFile(password, content, sha = null) {
    const url = `/api/backup`;
    const body = { content, sha };
    console.log("GitHubSync.saveBackupFile - Subiendo respaldo...");
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'X-Backup-Password': password,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify(body)
    });
    
    console.log("GitHubSync.saveBackupFile - Status:", res.status);
    const text = await res.text();
    console.log("GitHubSync.saveBackupFile - Respuesta bruta:", text);

    if (!res.ok) {
      let err = {};
      try {
        err = JSON.parse(text);
      } catch(e) {}
      throw new Error(err.error || `Error al guardar: ${res.status}`);
    }
    
    const data = JSON.parse(text);
    return data.sha;
  }

  return { testCredentials, getBackupFile, saveBackupFile };
})();

window.BackupCrypto = BackupCrypto;
window.GitHubSync = GitHubSync;
