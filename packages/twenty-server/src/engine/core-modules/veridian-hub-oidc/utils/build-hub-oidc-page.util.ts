const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

// Page locale du retour OIDC : jamais de script (même politique que la page de connexion du rebond, VER-265).
export const buildHubOidcPage = ({
  title,
  message,
  buttonUrl,
  buttonLabel,
}: {
  title: string;
  message: string;
  buttonUrl?: string;
  buttonLabel?: string;
}) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#fafafa;color:#333}
main{text-align:center;padding:16px}
a{display:inline-block;margin-top:16px;padding:10px 20px;border-radius:8px;background:#1a56db;color:#fff;text-decoration:none}
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(message)}</p>
${buttonUrl ? `<a href="${escapeHtml(buttonUrl)}">${escapeHtml(buttonLabel ?? 'Se connecter')}</a>` : ''}
</main>
</body>
</html>
`;
