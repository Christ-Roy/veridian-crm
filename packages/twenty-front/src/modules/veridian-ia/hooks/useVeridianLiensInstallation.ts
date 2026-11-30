import { useEffect, useState } from 'react';

import { REACT_APP_SERVER_BASE_URL } from '~/config';

// Read through our own server, which validates the Hub links and answers `disponible: false`
// when the Hub is down: the buttons then stay hidden instead of leading nowhere.
export type VeridianAssistant = {
  cle: string;
  libelle: string;
  installation: string;
  etape: string | null;
};

export type VeridianLiensInstallation = {
  url: string;
  assistants: VeridianAssistant[];
  claudeCode: string;
  phrase: string;
};

export type VeridianLiensEtat = 'chargement' | 'indisponible' | 'pret';

export const useVeridianLiensInstallation = () => {
  const [liens, setLiens] = useState<VeridianLiensInstallation | null>(null);
  const [etat, setEtat] = useState<VeridianLiensEtat>('chargement');
  // Base du Hub (HUB_URL côté serveur), servie même quand les liens ne le sont pas (VER-278).
  const [hubUrl, setHubUrl] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    fetch(`${REACT_APP_SERVER_BASE_URL}/veridian/ia/liens`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (isCancelled) {
          return;
        }

        if (typeof body?.hub === 'string' && body.hub !== '') {
          setHubUrl(body.hub);
        }

        if (body?.disponible === true) {
          setLiens(body as VeridianLiensInstallation);
          setEtat('pret');
        } else {
          setEtat('indisponible');
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setEtat('indisponible');
        }
      });

    return () => {
      isCancelled = true;
    };
  }, []);

  return { liens, etat, hubUrl };
};
