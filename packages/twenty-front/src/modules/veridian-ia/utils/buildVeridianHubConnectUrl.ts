// « Connecter Claude » (VER-278, CONTRAT-HUB §5.24.2) : le parcours est celui du Hub, jamais un parcours local.
// La base du Hub vient du serveur (HUB_URL), jamais d'une adresse écrite dans le front.
const APP_CRM = 'crm';

const buildHubIaUrl = ({
  hubUrl,
  query,
  retour,
}: {
  hubUrl: string;
  query: string;
  retour: string;
}): string =>
  `${hubUrl.replace(/\/+$/, '')}/dashboard/ia?${query}&app=${APP_CRM}&retour=${encodeURIComponent(retour)}`;

export const buildVeridianHubConnectUrl = (args: {
  hubUrl: string;
  retour: string;
}): string => buildHubIaUrl({ ...args, query: 'connecter=claude' });

export const buildVeridianHubApiKeyUrl = (args: {
  hubUrl: string;
  retour: string;
}): string => buildHubIaUrl({ ...args, query: 'cle=1' });
