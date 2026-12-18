/** Who is looking: the owner (a browser on the PC, or the owner's own Tailscale login) or a view-only guest.
 *  The server enforces view-only; this only hides the buttons a guest can't use. */
export const viewer = { guest: false, name: '' }

/** A visitor on the public link whose 30-day pass ran out goes back to the password page. */
export async function checkAccess() {
  try {
    const r = await fetch('/api/whoami')
    if (r.status === 401) location.replace('/access')
  } catch {
    /* server down: the socket keeps retrying */
  }
}

export async function loadViewer() {
  try {
    const r = await fetch('/api/whoami')
    if (r.status === 401) location.replace('/access')
    if (r.ok) Object.assign(viewer, await r.json())
  } catch {
    /* server not answering yet: show everything; it still refuses guests */
  }
  document.body.classList.toggle('guest', viewer.guest)
}
