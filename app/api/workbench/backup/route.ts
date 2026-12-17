import { getSessionUser } from '../../../auth';
import { exportBackup } from '../../../backup-service';
export const dynamic = 'force-dynamic';
export async function GET() { return exportBackup(await getSessionUser()); }
