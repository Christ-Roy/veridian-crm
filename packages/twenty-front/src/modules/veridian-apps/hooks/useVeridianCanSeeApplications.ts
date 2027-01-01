import { currentUserState } from '@/auth/states/currentUserState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';

// Veridian (Robert, 01/01/2027) : les intégrations de base arrivent seules, les autres se font par l'IA de l'utilisateur.
// Le catalogue d'apps ne se montre qu'aux administrateurs de l'instance ; les apps installées et leurs données restent.
export const useVeridianCanSeeApplications = (): boolean =>
  useAtomStateValue(currentUserState)?.canAccessFullAdminPanel === true;
