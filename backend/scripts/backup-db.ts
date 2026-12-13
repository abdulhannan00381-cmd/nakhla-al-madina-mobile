/** Manual database backup (the scheduler also runs one daily). Usage: npm run backup */
import 'dotenv/config';
import { runBackup } from '../src/jobs/backup.js';

runBackup()
  .then((file) => console.log(`Backup written: ${file}`))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
