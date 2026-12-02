import { createPlatform, type Platform } from '../engine/platform'

/**
 * The machine the main process is running on: config folder, ids, paths.
 *
 * One instance, exported. The IPC registrars import it instead of receiving it
 * from the bootstrap, so moving a handler into its own file does not mean
 * threading the same parameter through every call.
 */
export const platform: Platform = createPlatform()
