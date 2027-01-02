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

const POSTGRES_LOCK_NOT_AVAILABLE = '55P03';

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

  // Queued, unlike tryAcquire: while it waits, PostgreSQL refuses any new conflicting try-lock.
  async waitForLock(lockName: string, timeoutMs: number): Promise<boolean> {
    await this.connection.query(
      `SET lock_timeout = ${Math.max(1, Math.trunc(timeoutMs))}`,
    );

    try {
      await this.connection.query(
        'SELECT pg_advisory_lock(hashtextextended($1, 0))',
        [lockName],
      );
      this.waitedLockNames.push(lockName);

      return true;
    } catch (error) {
      if ((error as { code?: string }).code === POSTGRES_LOCK_NOT_AVAILABLE) {
        return false;
      }

      this.connectionError ??= toError(error);

      throw error;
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
