import { env } from 'cloudflare:workers';

const config = env as typeof env & {
  NEXORA_ADMIN_EMAIL?: string;
  NEXORA_SECOND_ADMIN_EMAIL?: string;
  NEXORA_THIRD_ADMIN_EMAIL?: string;
};

export function isAdminEmail(email: string) {
  return !!email && [config.NEXORA_ADMIN_EMAIL, config.NEXORA_SECOND_ADMIN_EMAIL, config.NEXORA_THIRD_ADMIN_EMAIL]
    .some(address => address?.trim().toLowerCase() === email);
}
