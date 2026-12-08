import { buildUpdateCatalog } from './updateCatalog';
import type { MailUpdateEntry } from './mailTypes';

/**
 * The catalog compiled into THIS build (MAZER-MSG-001). Every file under content/updates/entries is read at build time
 * (Vite's import.meta.glob, eager) and validated when this module loads; the build plugin in vite.config.ts runs the same
 * validation first so an invalid entry fails `vite build` instead of surfacing at runtime.
 *
 * BOOT BUDGET: this module holds every entry's text. Nothing on the boot path may import it statically. Load it with
 * `import('./bundledUpdateCatalog')` when the menu needs it, so it becomes its own small chunk
 * (tests/ui/mail/update-catalog.test.ts pins that no source file imports it statically).
 */
const files = import.meta.glob('/content/updates/entries/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;

export const BUNDLED_UPDATE_CATALOG: readonly MailUpdateEntry[] = buildUpdateCatalog(files);
