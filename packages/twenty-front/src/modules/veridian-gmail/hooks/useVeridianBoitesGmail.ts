import { useApolloClient } from '@apollo/client/react';
import { i18n } from '@lingui/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SESSION_COOKIE_OPT_IN_HEADER_NAME } from 'twenty-shared/constants';
import { useToast } from 'twenty-ui/components/feedback';

import { REACT_APP_SERVER_BASE_URL } from '~/config';

// Boîtes Gmail reliées au Hub (VER-296) : le serveur les inscrit comme comptes d'envoi natifs, le compositeur de Twenty
// les propose donc dans « Envoyer depuis », et l'envoi part par le Hub (gmail.send seul, jeton Google jamais dans le CRM).
type EtatBoites = { configure: boolean; hub: string | null; limite: number | null; boites: { email: string }[] };

const serveur = () => REACT_APP_SERVER_BASE_URL.replace(/\/$/, '');

const MESSAGES_RETOUR: Record<string, string> = {
  connected: 'Boîte Gmail reliée : elle apparaît dans « Envoyer depuis ».',
  limit_reached: 'Limite de boîtes Gmail atteinte pour votre offre.',
  deja_relie: 'Cette boîte Gmail est déjà reliée par une autre personne.',
  denied: 'Autorisation refusée chez Google : aucune boîte reliée.',
  expired: 'La demande a expiré avant votre accord chez Google. Relancez « Relier une boîte Gmail ».',
};

// Le Hub transmet `hl` à Google ; sans lui, l'écran de consentement s'ouvre en anglais.
const adresseConnexion = (hub: string, retour: string) => {
  const url = new URL('/api/gmail/connect', hub);

  url.searchParams.set('return', retour);
  if (i18n.locale.startsWith('fr')) url.searchParams.set('hl', 'fr');

  return url.toString();
};

export const synchroniserBoitesGmail = async (): Promise<EtatBoites | null> => {
  const r = await fetch(`${serveur()}/rest/veridian-gmail/synchroniser`, {
    method: 'POST',
    credentials: 'include',
    headers: { [SESSION_COOKIE_OPT_IN_HEADER_NAME]: '1' },
  }).catch(() => null);

  return r?.ok ? ((await r.json()) as EtatBoites) : null;
};

export const useVeridianBoitesGmail = ({ synchroniserAuMontage = true } = {}) => {
  const apolloClient = useApolloClient();
  const { enqueueToast } = useToast();
  const [etat, setEtat] = useState<EtatBoites | null>(null);
  const nettoyage = useRef<() => void>(() => {});

  const rafraichir = useCallback(async () => {
    const e = await synchroniserBoitesGmail();

    setEtat(e);
    await apolloClient.refetchQueries({ include: ['MyConnectedAccounts'] }).catch(() => undefined);

    return e;
  }, [apolloClient]);

  useEffect(() => {
    if (synchroniserAuMontage) void rafraichir();

    return () => nettoyage.current();
  }, [rafraichir, synchroniserAuMontage]);

  // Google refuse son consentement dans un cadre : fenêtre surgissante, ouverte dans le clic (sinon bloquée).
  const connecter = useCallback(() => {
    if (!etat?.configure || !etat.hub) {
      enqueueToast({ status: 'error', children: "L'envoi par Gmail n'est pas disponible pour le moment." });
      void rafraichir();

      return;
    }
    const retour = `${serveur()}/veridian/gmail/retour`;
    const fenetre = window.open(
      adresseConnexion(etat.hub, retour),
      'veridian-gmail',
      'popup,width=520,height=720',
    );

    if (!fenetre) {
      enqueueToast({ status: 'error', children: 'Autorisez les fenêtres surgissantes pour relier Gmail.' });

      return;
    }
    const origineRetour = new URL(retour).origin;
    let fini = false;
    const terminer = async (statut: string | null) => {
      if (fini) return;
      fini = true;
      nettoyage.current();
      await rafraichir();
      if (statut) {
        enqueueToast({
          status: statut === 'connected' ? 'success' : 'error',
          children: MESSAGES_RETOUR[statut] ?? 'La connexion Gmail a échoué, réessayez.',
        });
      }
    };
    const surMessage = (ev: MessageEvent) => {
      if (ev.origin !== origineRetour || typeof ev.data?.veridianGmail !== 'string') return;
      void terminer(ev.data.veridianGmail);
    };
    const veille = window.setInterval(() => {
      if (fenetre.closed) void terminer(null);
    }, 700);

    window.addEventListener('message', surMessage);
    nettoyage.current = () => {
      window.clearInterval(veille);
      window.removeEventListener('message', surMessage);
    };
  }, [etat, enqueueToast, rafraichir]);

  return { etat, connecter, rafraichir };
};
