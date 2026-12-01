import { TWO_FACTOR_PAGE } from '~~/shared/utils/twoFactor';

export default defineNuxtRouteMiddleware(() => {
  const { user } = useUserSession();

  if (!user.value?.isAdmin && !user.value?.isModerator) {
    return navigateTo('/');
  }

  // Staff requirement: every staff API would answer 403 until two-factor is
  // on, so go where it is set up instead of showing a panel of errors
  if (user.value?.twoFactorSetup) {
    return navigateTo(TWO_FACTOR_PAGE);
  }
});
