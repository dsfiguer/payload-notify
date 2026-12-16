import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export default (): (() => void) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'payload-plugin-test-'))
  process.env.PAYLOAD_PLUGIN_TMPDIR = directory
  return () => fs.rmSync(directory, { force: true, recursive: true })
}
