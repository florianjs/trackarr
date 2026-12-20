<template>
  <div>
    <AdminSystem v-show="selected === 'system'" />
    <AdminSecurityAlerts v-if="selected === 'alerts'" />
    <div v-show="selected === 'protection'" class="space-y-5">
      <AdminTwoFactorPolicy />
      <AdminSafeguards />
      <AdminDescriptionSecurity />
    </div>
    <AdminAuditLog v-if="selected === 'audit'" />
    <div v-if="selected === 'emergency'" class="space-y-5">
      <AdminCanary />
      <AdminPanic />
      <AdminPanicRemote />
    </div>
  </div>
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
</script>
