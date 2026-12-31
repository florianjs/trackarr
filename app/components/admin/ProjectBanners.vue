<template>
  <section>
    <h2 class="panel-title mb-3">{{ t('admin.projects.title') }}</h2>
    <div class="projects">
      <a class="project ownroot" href="https://github.com/florianjs/ownroot" target="_blank" rel="noopener noreferrer">
        <strong dir="ltr">
          <img src="/images/projects/ownroot.svg" alt="" />
          <span>ownroot<span class="dot">.</span></span>
        </strong>
        <span class="pitch">{{ t('admin.projects.ownroot') }}</span>
        <Icon name="ph:arrow-up-right-bold" class="arrow" aria-hidden="true" />
      </a>
      <a class="project seedbox" href="https://seedboxos.com/" target="_blank" rel="noopener noreferrer">
        <strong dir="ltr">
          <img src="/images/projects/seedboxos.svg" alt="" />
          Seedbox OS
        </strong>
        <span class="pitch">{{ t('admin.projects.seedbox') }}</span>
        <Icon name="ph:arrow-up-right-bold" class="arrow" aria-hidden="true" />
      </a>
    </div>
  </section>
</template>

<script setup lang="ts">
const { t } = useI18n();
</script>

<style scoped>
.projects {
  display:grid;
  grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));
  gap:var(--gap);
}
.project {
  container-type:inline-size;
  position:relative;
  isolation:isolate;
  overflow:hidden;
  border-radius:var(--room-radius);
  display:flex;
  flex-direction:column;
  align-items:flex-start;
  justify-content:center;
  padding:7.8% 6%;
  gap:12px;
  font-family:Inter,sans-serif;
}
.ownroot { background:#edf5ff; color:#101930 }
.seedbox { background:#000; color:white }
.project::before {
  content:"";
  position:absolute;
  inset:0;
  z-index:-1;
  background:no-repeat right center / auto 100%;
  mask-image:linear-gradient(to right,transparent 35%,black 61%);
}
.ownroot::before { background-image:url('/images/projects/ownroot.webp') }
.seedbox::before { background-image:url('/images/projects/seedboxos.webp') }
.project strong { display:flex; align-items:center; gap:.25em; font-size:clamp(20px,7cqi,42px); line-height:1; height:clamp(26px,9cqi,54px); letter-spacing:-.05em; font-weight:800 }
.project img { width:1em; height:1em }
.ownroot strong { font-size:clamp(26px,9cqi,54px); letter-spacing:-.06em }
.dot { color:#2855e5 }
.seedbox img { filter:invert(1) }
.pitch { width:54%; min-height:2.7em; text-wrap:balance; font-size:clamp(14px,4.4cqi,23px); line-height:1.35; letter-spacing:-.025em; font-weight:500 }
.arrow { position:absolute; top:7%; inset-inline-end:3%; font-size:clamp(16px,5cqi,24px) }
:dir(rtl).project::before { transform:scaleX(-1) }
:dir(rtl) .arrow { transform:scaleX(-1) }
.project:focus-visible { outline:3px solid var(--site-tone); outline-offset:3px }
.project:hover .pitch { text-decoration:underline; text-underline-offset:.18em }
@container (max-width:290px) {
  .project::before {
    background-position:78% center;
    mask-image:linear-gradient(to right,transparent 48%,black 68%);
  }
  .ownroot strong { font-size:clamp(22px,9cqi,26px) }
}
@media (prefers-reduced-motion:no-preference) {
  .project::before { transition:scale .35s ease }
  .project:hover::before { scale:1.04 }
}
</style>
