/*
 * The few Sentry browser functions Budget uses, imported by name so the
 * bundler keeps only these. src/lib/sentry-client.ts loads this file on
 * demand; importing "@sentry/nextjs" there directly would pull in the whole
 * SDK (about 450 KB instead of about 170 KB).
 */
export {
  captureException,
  captureRouterTransitionStart,
  init,
} from "@sentry/nextjs";
