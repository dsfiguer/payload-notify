/** Puts a path under Payload's admin route. `adminRoute` is `/` when the admin sits at the root. */
export const pathUnderAdmin = (adminRoute: string, path: string): string => {
  const base = adminRoute.replace(/\/+$/, '')
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}
