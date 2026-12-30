export interface Env {
  ROOM: DurableObjectNamespace;
  USER: DurableObjectNamespace;
  /** Files and pictures of shared documents. */
  FILES: R2Bucket;
  GOOGLE_CLIENT_ID: string;
  APP_ORIGINS: string;
  /** Secret: signs session tokens. */
  SESSION_SECRET: string;
  AI_PROVIDER: string;
  AI_MODEL: string;
  AI_MONTHLY_TOKENS: string;
  /** Secret: the owner's default AI key. Unset means the default key is off. */
  AI_API_KEY?: string;
  /** Secret: Resend key that sends invite emails. Unset means the app offers Gmail instead. */
  RESEND_API_KEY?: string;
  MAIL_FROM: string;
  /** Local development only: a stand-in for Resend. */
  RESEND_URL?: string;
  /** Local development only (`worker/.dev.vars`): lets tests sign in without Google. */
  DEV_AUTH?: string;
}
