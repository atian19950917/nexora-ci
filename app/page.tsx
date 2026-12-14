import { redirect } from 'next/navigation';
import { getSessionUser, signInPath } from './auth';

export const dynamic = 'force-dynamic';

export default async function Home() {
  // 未登录直接进登录页，不再渲染占位页。
  if (!(await getSessionUser())) redirect(signInPath('/workbench'));
  redirect('/workbench');
}
