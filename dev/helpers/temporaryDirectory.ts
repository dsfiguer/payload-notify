import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const temporaryDirectory: string = path.join(
  process.env.PAYLOAD_PLUGIN_TMPDIR ?? os.tmpdir(),
  `payload-plugin-${process.pid}`,
)

if (fs.mkdirSync(temporaryDirectory, { recursive: true })) {
  process.once('exit', () => fs.rmSync(temporaryDirectory, { force: true, recursive: true }))
}
