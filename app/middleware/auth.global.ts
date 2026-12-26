/**
 * Global auth middleware
 * Protects all routes except auth pages
 * Redirects to setup if no users exist
 */
export default defineNuxtRouteMiddleware(async (to, from) => {
  const { loggedIn, user, fetch: fetchSession } = useUserSession();

  // Public routes that don't require auth
  const publicRoutes = ['/auth/login', '/auth/register', '/launch'];
  const isPublicRoute = publicRoutes.includes(to.path);

  // Open to everyone, signed in or not: public provider credits, the remote
  // panic page and the warrant canary.
  const openRoutes = ['/credits', '/emergency', '/canary'];
  const isOpenRoute = openRoutes.includes(to.path);

  // Setup state and fresh session stats come from /api/auth/status. On
  // client-side navigation, skip it once setup is done (it never comes back)
  // unless the last refresh is older than a minute.
  const lastStatus = useAuthStatus();
  // Entering the admin or moderation panel refreshes too: a staff member who
  // must set two-factor up first (or was demoted) is turned away at the door
  // by the admin and moderator middleware, not left in a panel of refused
  // requests for up to a minute
  const isStaffArea = (path: string) => /^\/(admin|mod)(\/|$)/.test(path);
  const enteringStaffArea = isStaffArea(to.path) && !isStaffArea(from.path);
  const stale =
    !lastStatus.value ||
    (!loggedIn.value && (to.path === '/' || isPublicRoute)) ||
    lastStatus.value.needsSetup ||
    enteringStaffArea ||
    Date.now() - lastStatus.value.at > 60_000;

  let status = lastStatus.value;
  // The server session plugin already loaded this signed-in member for
  // this render. A member exists, so setup is complete. A bare $fetch on
  // the server would check setup anonymously and then fetch the same session
  // a second time. Client navigation still refreshes roles and transfer totals.
  if (import.meta.server && loggedIn.value && user.value) {
    status = { needsSetup: false, at: Date.now(), transfer: null };
    lastStatus.value = status;
  } else if (import.meta.server || stale) {
    const fresh = await $fetch('/api/auth/status');
    status = {
      needsSetup: Boolean(fresh?.needsSetup),
      launch: fresh?.launch,
      at: Date.now(),
      // Live upload/download, for the meter of the layout
      transfer: fresh?.user
        ? { uploaded: fresh.user.uploaded, downloaded: fresh.user.downloaded }
        : null,
    };
    lastStatus.value = status;

    // Read the session again only when it was revoked or its rights changed
    if (loggedIn.value && sessionOutdated(user.value, fresh?.user)) {
      await fetchSession();
    }
  }

  // If setup is needed, redirect to register (for first admin)
  if (status?.needsSetup) {
    if (to.path !== '/auth/register') {
      return navigateTo('/auth/register');
    }
    return;
  }

  if (isOpenRoute) return;

  if (!loggedIn.value && status?.launch &&
      (to.path === '/' || (to.path === '/auth/register' && !status.launch.reservations))) {
    return navigateTo('/launch');
  }

  // If not authenticated and trying to access protected route
  if (!loggedIn.value && !isPublicRoute) {
    return navigateTo('/auth/login');
  }

  // If authenticated and trying to access auth pages
  if (loggedIn.value && isPublicRoute) {
    return navigateTo('/');
  }

  // Paid registration: a locked account only sees the payment page
  const onPaymentPage = to.path === '/auth/payment';
  if (loggedIn.value && user.value?.paymentPending && !onPaymentPage) {
    return navigateTo('/auth/payment');
  }
  if (loggedIn.value && !user.value?.paymentPending && onPaymentPage) {
    return navigateTo('/');
  }

  // Multi-account guard: a held account only sees the appeal page
  const onAppealPage = to.path === '/auth/appeal';
  if (loggedIn.value && !user.value?.paymentPending && user.value?.ipHold && !onAppealPage) {
    return navigateTo('/auth/appeal');
  }
  if (loggedIn.value && !user.value?.ipHold && onAppealPage) {
    return navigateTo('/');
  }
});
