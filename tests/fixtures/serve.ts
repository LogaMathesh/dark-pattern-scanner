import { startShop } from './shop.js';
for (const k of ['clean', 'deceptive'] as const) console.log(k, (await startShop(k)).url);
