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
  // Valida las credenciales intentando obtener la información del repositorio
  async function testCredentials(owner, repo, pat) {
    const url = `https://api.github.com/repos/${owner}/${repo}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'Authorization': `token ${pat}`,
        'Accept': 'application/vnd.github.v3+json'
      }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Error de conexión: ${res.status}`);
    }
    return true;
  }

  // Descarga el archivo de respaldo 'backup.enc' de GitHub
  async function getBackupFile(owner, repo, pat) {
    const url = `https://api.github.com/repos/${owner}/${repo}/contents/backup.enc`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'Authorization': `token ${pat}`,
        'Accept': 'application/vnd.github.v3+json'
      }
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Error al descargar: ${res.status}`);
    }
    const data = await res.json();
    
    let content;
    // Si el archivo es mayor de 1MB (hasta 100MB), GitHub no incluye "content" en la respuesta del contents API
    if (data.content === undefined || data.content === null || data.content.trim() === '') {
      const blobUrl = `https://api.github.com/repos/${owner}/${repo}/git/blobs/${data.sha}`;
      const blobRes = await fetch(blobUrl, {
        cache: 'no-store',
        headers: {
          'Authorization': `token ${pat}`,
          'Accept': 'application/vnd.github.v3.raw'
        }
      });
      if (!blobRes.ok) {
        throw new Error(`Error al descargar contenido grande del repositorio (${blobRes.status})`);
      }
      content = await blobRes.text();
    } else {
      // Decodificar Base64 binario de manera segura soportando UTF-8
      content = _b64ToUtf8(data.content.replace(/\s/g, ''));
    }
    
    return { content, sha: data.sha };
  }

  // Sube o actualiza el archivo 'backup.enc' en GitHub
  async function saveBackupFile(owner, repo, pat, content, sha = null) {
    const url = `https://api.github.com/repos/${owner}/${repo}/contents/backup.enc`;
    const body = {
      message: 'Cloud backup updated from Code Editor',
      content: _utf8ToB64(content)
    };
    if (sha) {
      body.sha = sha;
    }
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'Authorization': `token ${pat}`,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Error al guardar: ${res.status}`);
    }
    const data = await res.json();
    return data.content.sha;
  }

  // Helpers para manejo de Base64 de forma compatible con caracteres UTF-8 extendidos
  function _utf8ToB64(str) {
    return btoa(encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, function(match, p1) {
      return String.fromCharCode('0x' + p1);
    }));
  }

  function _b64ToUtf8(str) {
    return decodeURIComponent(Array.prototype.map.call(atob(str), function(c) {
      return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));
  }

  return { testCredentials, getBackupFile, saveBackupFile };
})();

window.BackupCrypto = BackupCrypto;
window.GitHubSync = GitHubSync;
