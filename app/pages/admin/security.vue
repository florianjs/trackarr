<template>
  <div class="space-y-6">
    <!-- Installed version, available updates -->
    <AdminSystem />
    <AdminTwoFactorPolicy />

    <!-- Brute force, honeypots, tracker abuse -->
    <AdminSecurityAlerts />

    <!-- Links and images to other sites in descriptions -->
    <AdminDescriptionSecurity />

    <!-- Hateful words filter, multi-account guard -->
    <AdminSafeguards />

    <AdminPanic />
    <AdminAuditLog />
  </div>
</template>
