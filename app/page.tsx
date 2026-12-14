import { redirect } from 'next/navigation';
import { getChatGPTUser, chatGPTSignInPath } from './chatgpt-auth';

export const dynamic = 'force-dynamic';

export default async function Home() {
  if (await getChatGPTUser()) redirect('/workbench.html');
  return <main style={{ maxWidth: 480, margin: '15vh auto', padding: 24 }}>
    <h1>Nexora CI</h1>
    <p>科特迪瓦业务工作台</p>
    <a href={chatGPTSignInPath('/')} target="_top">登录工作台</a>
  </main>;
}
