/**
 * Go on to where the user was heading before signing in. The Vue router has
 * no page for the OAuth consent flow (`/oauth/authorize`, `/oauth/consent`
 * are answered by the server), so those need a real page load; everything
 * else is an in-app navigation.
 */
const SERVER_PATHS = ["/oauth/authorize", "/oauth/consent"];

export async function continueTo(target: string): Promise<void> {
  const path = target.split("?")[0] ?? target;
  await navigateTo(target, {
    replace: true,
    external: SERVER_PATHS.includes(path),
  });
}
