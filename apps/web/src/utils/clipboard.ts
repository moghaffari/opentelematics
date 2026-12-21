/**
 * Copies text. False when the browser blocks it: the clipboard API only exists on HTTPS
 * and localhost, and self-hosted servers often run on plain HTTP.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
