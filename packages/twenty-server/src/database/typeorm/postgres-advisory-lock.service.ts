import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { type PoolClient } from 'pg';
import { DataSource } from 'typeorm';
import { type PostgresDriver } from 'typeorm/driver/postgres/PostgresDriver';

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export type PostgresAdvisoryLockResult<T> =
  | {
      acquired: false;
    }
  | {
      acquired: true;
      value: T;
    };

export type PostgresAdvisoryLockWaiter = {
  waitForLock(lockName: string, timeoutMs: number): Promise<boolean>;
};

const LOCK_WAIT_SLICE_MS = 500;

// 55P03 lock_not_available, 40P01 deadlock_detected: outside a transaction, the connection stays usable.
const LOCK_WAIT_RETRYABLE_CODES = ['55P03', '40P01'];

@Injectable()
export class PostgresAdvisoryLockService {
  private readonly logger = new Logger(PostgresAdvisoryLockService.name);

  constructor(
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
  ) {}

  async tryWithLock<T>(
    lockName: string,
    callback: (lockSession: PostgresAdvisoryLockWaiter) => Promise<T>,
  ): Promise<PostgresAdvisoryLockResult<T>> {
    const lockSession = await PostgresAdvisoryLockSession.tryAcquire(
      this.coreDataSource,
      lockName,
    );

    if (!lockSession) {
      return {
        acquired: false,
      };
    }

    const callbackResult = await this.captureCallbackResult(() =>
      callback(lockSession),
    );
    const cleanupError = await lockSession.unlockAndClose();

    if (callbackResult.status === 'rejected') {
      if (cleanupError) {
        this.logger.warn(
          `Secondary PostgreSQL advisory lock error for "${lockName}" after callback failure: ${cleanupError}`,
        );
      }

      throw callbackResult.reason;
    }

    if (cleanupError) {
      throw cleanupError;
    }

    return {
      acquired: true,
      value: callbackResult.value,
    };
  }

  private async captureCallbackResult<T>(
    callback: () => Promise<T>,
  ): Promise<PromiseSettledResult<T>> {
    try {
      return {
        status: 'fulfilled',
        value: await callback(),
      };
    } catch (reason) {
      return {
        status: 'rejected',
        reason,
      };
    }
  }
}

class PostgresAdvisoryLockSession {
  private connectionError: Error | undefined;
  private readonly waitedLockNames: string[] = [];

  private readonly handleConnectionError = (error: Error) => {
    this.connectionError ??= error;
  };

  private constructor(
    private readonly connection: PoolClient,
    private readonly releaseConnection: (error?: Error) => void,
    private readonly lockName: string,
  ) {
    this.connection.on('error', this.handleConnectionError);
  }

  static async tryAcquire(
    dataSource: DataSource,
    lockName: string,
  ): Promise<PostgresAdvisoryLockSession | undefined> {
    const [connection, releaseConnection] = (await (
      dataSource.driver as PostgresDriver
    ).obtainMasterConnection()) as [PoolClient, (error?: Error) => void];
    const lockSession = new PostgresAdvisoryLockSession(
      connection,
      releaseConnection,
      lockName,
    );

    let isLockAcquired: boolean;

    try {
      isLockAcquired = await lockSession.tryAcquireLock();
    } catch (error) {
      lockSession.close(toError(error));
      throw error;
    }

    if (!isLockAcquired) {
      const closeError = lockSession.close();

      if (closeError) {
        throw closeError;
      }

      return undefined;
    }

    return lockSession;
  }

  // Queued, unlike tryAcquire: while it waits, PostgreSQL refuses any new conflicting try-lock. In slices shorter than
  // deadlock_timeout (1 s): a CREATE INDEX CONCURRENTLY run under the lock waits for the end of this very statement.
  async waitForLock(lockName: string, timeoutMs: number): Promise<boolean> {
    const slices = Math.max(1, Math.ceil(timeoutMs / LOCK_WAIT_SLICE_MS));

    await this.connection.query(`SET lock_timeout = ${LOCK_WAIT_SLICE_MS}`);

    try {
      for (let slice = 0; slice < slices; slice++) {
        try {
          await this.connection.query(
            'SELECT pg_advisory_lock(hashtextextended($1, 0))',
            [lockName],
          );
          this.waitedLockNames.push(lockName);

          return true;
        } catch (error) {
          if (
            !LOCK_WAIT_RETRYABLE_CODES.includes(
              (error as { code?: string }).code ?? '',
            )
          ) {
            this.connectionError ??= toError(error);

            throw error;
          }
        }
      }

      return false;
    } finally {
      if (!this.connectionError) {
        await this.connection.query('RESET lock_timeout');
      }
    }
  }

  async unlockAndClose(): Promise<Error | undefined> {
    let unlockError: Error | undefined;

    try {
      for (const lockName of [...this.waitedLockNames, this.lockName]) {
        await this.unlock(lockName);
      }
    } catch (error) {
      unlockError = toError(error);
    }

    return this.close(unlockError);
  }

  private async tryAcquireLock(): Promise<boolean> {
    const {
      rows: [result],
    } = await this.connection.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS "acquired"`,
      [this.lockName],
    );

    return result?.acquired === true;
  }

  private async unlock(lockName: string): Promise<void> {
    const {
      rows: [result],
    } = await this.connection.query<{ released: boolean }>(
      `SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS "released"`,
      [lockName],
    );

    if (result?.released !== true) {
      throw new Error(`Could not release PostgreSQL advisory lock ${lockName}`);
    }
  }

  private close(error?: Error): Error | undefined {
    this.connection.removeListener('error', this.handleConnectionError);
    const errorToRelease = error ?? this.connectionError;

    if (errorToRelease) {
      this.releaseConnection(errorToRelease);
    } else {
      this.releaseConnection();
    }

    return errorToRelease;
  }
}
