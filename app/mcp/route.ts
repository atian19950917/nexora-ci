import { getSessionUser } from '../auth';
import { runTool } from '../tool-service';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) { return runTool(request,await getSessionUser()); }
