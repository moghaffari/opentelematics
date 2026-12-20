/** True only in the browser demo (`apps/demo`), which has no server behind it. */
export const IS_STATIC_DEMO = import.meta.env.VITE_STATIC_DEMO === 'true';

/** Address of the app's own root, which is not `/` when it is served from a subfolder. */
export function appBaseUrl(): string {
  return new URL(import.meta.env.BASE_URL, window.location.href).href;
}
