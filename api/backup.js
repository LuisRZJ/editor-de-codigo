// api/backup.js — Servidor sin servidor (Vercel Serverless Function)

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  // Manejo de CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Backup-Password');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // 1. Obtener y validar la contraseña de autenticación
  const clientPassword = req.headers['x-backup-password'] || 
                         (req.headers['authorization'] && req.headers['authorization'].split(' ')[1]);

  const serverPassword = process.env.BACKUP_PASSWORD;

  if (!serverPassword) {
    return res.status(500).json({ error: "La variable de entorno BACKUP_PASSWORD no está configurada en Vercel." });
  }

  if (clientPassword !== serverPassword) {
    return res.status(401).json({ error: "Contraseña incorrecta. No autorizado." });
  }

  // 2. Verificar configuración de GitHub en las variables de entorno
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  const pat = process.env.GITHUB_PAT;

  if (!owner || !repo || !pat) {
    return res.status(500).json({ 
      error: "Falta configuración de GitHub. Configura GITHUB_OWNER, GITHUB_REPO y GITHUB_PAT en Vercel." 
    });
  }

  const { action } = req.query;

  try {
    // Acción: Validar Conexión
    if (action === 'test') {
      const url = `https://api.github.com/repos/${owner}/${repo}`;
      const ghRes = await fetch(url, {
        headers: {
          'Authorization': `token ${pat}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'Vercel-Serverless-Backup'
        }
      });

      if (!ghRes.ok) {
        const err = await ghRes.json().catch(() => ({}));
        return res.status(ghRes.status).json({ 
          error: `Error de conexión a GitHub: ${err.message || ghRes.statusText}` 
        });
      }

      return res.status(200).json({ success: true, message: "Conexión a GitHub validada con éxito." });
    }

    // Acción: Descargar Respaldo (GET)
    if (req.method === 'GET') {
      const url = `https://api.github.com/repos/${owner}/${repo}/contents/backup.enc`;
      const ghRes = await fetch(url, {
        headers: {
          'Authorization': `token ${pat}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'Vercel-Serverless-Backup'
        }
      });

      if (ghRes.status === 404) {
        return res.status(404).json({ error: "No se encontró ningún archivo de respaldo backup.enc en el repositorio." });
      }

      if (!ghRes.ok) {
        const err = await ghRes.json().catch(() => ({}));
        return res.status(ghRes.status).json({ 
          error: `Error al descargar de GitHub: ${err.message || ghRes.statusText}` 
        });
      }

      const data = await ghRes.json();
      const sha = data.sha;
      let content = "";

      // Si el archivo tiene un tamaño considerable o GitHub decide no retornar el contenido base64 directo,
      // descargamos el contenido bruto solicitándolo como raw.
      if (data.content && data.content.trim() !== "") {
        content = Buffer.from(data.content.replace(/\s/g, ''), 'base64').toString('utf-8');
      } else {
        const rawRes = await fetch(url, {
          headers: {
            'Authorization': `token ${pat}`,
            'Accept': 'application/vnd.github.v3.raw',
            'User-Agent': 'Vercel-Serverless-Backup'
          }
        });
        if (rawRes.ok) {
          content = await rawRes.text();
        } else {
          return res.status(rawRes.status).json({ 
            error: `Error al descargar el contenido bruto de GitHub: ${rawRes.statusText}` 
          });
        }
      }
      
      return res.status(200).json({ content, sha });
    }

    // Acción: Subir Respaldo (POST)
    if (req.method === 'POST') {
      const { content, sha } = req.body || {};
      if (!content) {
        return res.status(400).json({ error: "Falta el contenido del respaldo en el cuerpo de la petición." });
      }

      const url = `https://api.github.com/repos/${owner}/${repo}/contents/backup.enc`;
      const body = {
        message: 'Cloud backup updated from Code Editor (Serverless API)',
        content: Buffer.from(content).toString('base64')
      };
      if (sha) {
        body.sha = sha;
      }

      const ghRes = await fetch(url, {
        method: 'PUT',
        headers: {
          'Authorization': `token ${pat}`,
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json',
          'User-Agent': 'Vercel-Serverless-Backup'
        },
        body: JSON.stringify(body)
      });

      if (!ghRes.ok) {
        const err = await ghRes.json().catch(() => ({}));
        return res.status(ghRes.status).json({ 
          error: `Error al subir a GitHub: ${err.message || ghRes.statusText}` 
        });
      }

      const data = await ghRes.json();
      return res.status(200).json({ success: true, sha: data.content.sha });
    }

    return res.status(405).json({ error: `Método ${req.method} no permitido.` });

  } catch (err) {
    console.error("Error en la ejecución de la función sin servidor:", err);
    return res.status(500).json({ error: `Error interno del servidor: ${err.message}` });
  }
};
