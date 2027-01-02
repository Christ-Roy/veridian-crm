const POSTGRES_DEADLOCK_DETECTED = '40P01';

const isDeadlock = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === POSTGRES_DEADLOCK_DETECTED;

// Filet, pas la correction : le verrou de structure écarte les migrations, pas une écriture directe d'un autre module.
export const retryOnDeadlock = async <T>(
  callback: () => Promise<T>,
  onRetry: (attempt: number) => void,
  maxAttempts = 3,
): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await callback();
    } catch (error) {
      if (!isDeadlock(error) || attempt >= maxAttempts) {
        throw error;
      }

      onRetry(attempt);
    }
  }
};
