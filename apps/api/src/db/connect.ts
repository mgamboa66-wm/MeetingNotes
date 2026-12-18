import { chmod, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import * as schema from './schema'
import type { AppConfig } from '../config'
import { diagnostics } from '../diagnostics/log'

export async function connectDatabase(config: AppConfig) {
  const directoriesStartedAt = Date.now()
  diagnostics.record({ severity: 'info', subsystem: 'filesystem', event: 'storage.directories.started', message: 'Se están preparando los directorios locales de datos.' })
  try {
    await mkdir(config.dataDirectory, { recursive: true, mode: 0o700 })
    await mkdir(config.failedAudioDirectory, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') {
      await chmod(config.dataDirectory, 0o700).catch(() => undefined)
      await chmod(config.failedAudioDirectory, 0o700).catch(() => undefined)
    }
  } catch {
    diagnostics.record({ severity: 'error', subsystem: 'filesystem', event: 'storage.directories.failed', message: 'No se pudieron preparar los directorios locales de datos.', code: 'FILESYSTEM_SETUP_FAILED', phase: 'directory_creation', durationMs: Date.now() - directoriesStartedAt })
    throw new Error('DATABASE_DIRECTORY_SETUP_FAILED')
  }
  diagnostics.record({ severity: 'info', subsystem: 'filesystem', event: 'storage.directories.completed', message: 'Los directorios locales de datos están disponibles.', durationMs: Date.now() - directoriesStartedAt })

  const databaseStartedAt = Date.now()
  diagnostics.record({ severity: 'info', subsystem: 'database', event: 'database.open.started', message: 'Se está abriendo la base de datos local.' })
  let sqlite: Database
  try {
    sqlite = new Database(config.databasePath)
  } catch {
    diagnostics.record({ severity: 'error', subsystem: 'database', event: 'database.open.failed', message: 'No se pudo abrir la base de datos local.', code: 'DATABASE_OPEN_FAILED', durationMs: Date.now() - databaseStartedAt })
    throw new Error('DATABASE_OPEN_FAILED')
  }
  try {
    sqlite.exec('PRAGMA foreign_keys = ON')
    sqlite.exec('PRAGMA journal_mode = WAL')
    sqlite.exec('PRAGMA synchronous = FULL')
  } catch {
    sqlite.close()
    diagnostics.record({ severity: 'error', subsystem: 'database', event: 'database.configuration.failed', message: 'No se pudo configurar la base de datos local.', code: 'DATABASE_CONFIGURATION_FAILED', durationMs: Date.now() - databaseStartedAt })
    throw new Error('DATABASE_CONFIGURATION_FAILED')
  }
  if (process.platform !== 'win32') {
    await chmod(config.databasePath, 0o600).catch(() => undefined)
  }

  const db = drizzle({ client: sqlite, schema })
  diagnostics.record({ severity: 'info', subsystem: 'database', event: 'database.migrations.started', message: 'Se están aplicando las migraciones locales.' })
  try {
    await migrate(db, { migrationsFolder: join(import.meta.dir, '../../drizzle') })
  } catch {
    sqlite.close()
    diagnostics.record({ severity: 'error', subsystem: 'database', event: 'database.migrations.failed', message: 'No se pudieron aplicar las migraciones locales.', code: 'DATABASE_MIGRATION_FAILED', durationMs: Date.now() - databaseStartedAt })
    throw new Error('DATABASE_MIGRATION_FAILED')
  }
  diagnostics.record({ severity: 'info', subsystem: 'database', event: 'database.ready', message: 'La base de datos local está lista.', durationMs: Date.now() - databaseStartedAt })
  return { sqlite, db }
}

export type AppDatabase = Awaited<ReturnType<typeof connectDatabase>>['db']
