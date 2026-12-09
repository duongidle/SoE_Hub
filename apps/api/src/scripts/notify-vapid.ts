import webpush from "web-push";

/**
 * Prints a new VAPID key pair for Web Push (design module6 8). Put the three lines in `.env` (never in git) and restart the api and the worker.
 *   pnpm --filter @soe/api notify:vapid
 * Changing the keys later makes every device register again.
 */
const k = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\nVAPID_SUBJECT=mailto:admin@your-domain.example`);
