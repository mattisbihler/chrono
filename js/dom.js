// Tiny helpers used by every page.

export const $ = id => document.getElementById(id);
export const role = (name, root = document) => root.querySelector(`[data-role="${name}"]`);
export const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const URL_LIFETIME_MS = 60_000;

export function downloadFile(file) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), URL_LIFETIME_MS);
}
