// Veridian : avec plusieurs workers, un processus gelé plus longtemps que son verrou voit son job repris par un autre, donc
// joué deux fois. Gel de 20 s mesuré sur un nœud chargé le 27/12/2026, pour un verrou natif de 30 s : plancher à deux minutes.
export const VERIDIAN_LOCK_DURATION_MIN_MS = 120_000;
