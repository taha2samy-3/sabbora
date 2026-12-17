// The theme choice is applied before first paint by this inline script (root layout),
// so a dark page never flashes white. Kept apart from theme.ts: server code imports it.
export const THEME_KEY = "sab-theme";

export const THEME_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_KEY}")||"system";var d=p==="dark"||(p==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;
