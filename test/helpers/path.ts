import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function dirnameFromMetaUrl(metaUrl: string): string {
  return path.dirname(fileURLToPath(metaUrl))
}
