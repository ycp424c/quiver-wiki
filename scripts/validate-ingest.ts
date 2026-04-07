import { runValidateIngestCli } from '../src/server/cli/validate-ingest'

runValidateIngestCli()
  .then((exitCode) => {
    process.exitCode = exitCode
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
