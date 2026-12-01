declare const __APP_VERSION__: string | undefined;

/** Release version baked in at build time from CHANGELOG.md (see vite.config.ts); 'dev' when not built by Vite. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
