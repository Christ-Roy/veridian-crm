// Veridian : l'étiquette « Organization » (cadenas, renvoi vers une offre) est retirée de l'interface.
// Les appels amont restent valides ; le composant ne rend jamais rien.
type OrganizationAdornmentProps = {
  tooltipContent?: string;
  iconOnly?: boolean;
};

export const OrganizationAdornment = (_props: OrganizationAdornmentProps) => {
  return <></>;
};
