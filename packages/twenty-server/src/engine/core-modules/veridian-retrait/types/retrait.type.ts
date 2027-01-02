export type RetraitDemande = {
  effacement: 'immediat' | 'differe';
  cause: string | null;
  hubUserId: string | null;
};

export type RetraitMarque = {
  purgeEligibleAt: string;
  cause: string | null;
  hubUserId: string | null;
  etaitSuspendu: boolean;
};
