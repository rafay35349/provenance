/**
 * Copying an invite code.
 *
 * `navigator.clipboard` needs a secure context, and a LAN playtest
 * (`http://192.168.x.x:5173`) is not one, so the async API is tried first and a
 * hidden textarea covers the rest. Returns whether anything was actually copied:
 * a silent failure would leave a "Copied" label lying to the reader.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Denied or unavailable; the legacy path is the fallback.
  }

  try {
    const field = document.createElement('textarea');

    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.top = '0';
    field.style.opacity = '0';

    document.body.append(field);
    field.select();

    const copied = document.execCommand('copy');

    field.remove();

    return copied;
  } catch {
    return false;
  }
}
