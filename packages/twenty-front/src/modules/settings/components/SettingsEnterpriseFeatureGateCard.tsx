// Veridian : cette carte ne rend plus jamais de verrou ni d'invitation à acheter, même réintroduite par un sync amont.
// Les fonctions Enterprise seront réécrites en clean-room (lot 2) ; l'interface n'affiche plus de carte de verrou.
export type SettingsEnterpriseFeatureGateCardProps = {
  title: string;
  description: string;
  buttonTitle: string;
};

export const SettingsEnterpriseFeatureGateCard = (
  _props: SettingsEnterpriseFeatureGateCardProps,
) => {
  return <></>;
};
