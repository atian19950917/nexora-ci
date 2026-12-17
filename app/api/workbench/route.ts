import { getSessionUser } from '../../auth';
import { readWorkbench, writeWorkbench } from '../../workbench-service';
export const dynamic = 'force-dynamic';
export async function GET() { return readWorkbench(await getSessionUser()); }
export async function POST(request: Request) { return writeWorkbench(request,await getSessionUser()); }
