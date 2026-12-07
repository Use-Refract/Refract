// Pages loaded on their own chunk, so the project list (and sign-in) open quickly.
// Starting a load early (on idle, or when the menu that leads to the page opens)
// means navigating there doesn't show an empty screen while the code arrives.

/** The project view: editor, PDF viewer and assistant. */
export const loadWorkspace = () => import('./Workspace')

/** Account administration, only for administrators. */
export const loadAdmin = () => import('./Admin')
