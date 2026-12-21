// Tiny helpers used by every page.

export const $ = id => document.getElementById(id);
export const role = (name, root = document) => root.querySelector(`[data-role="${name}"]`);
export const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
