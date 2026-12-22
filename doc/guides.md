---
aside: false
---

<script setup>
import { useData, withBase } from 'vitepress'
const { theme } = useData()
</script>

# All guides

New to Trackarr? [Install a tracker](/guide/getting-started), [set up your community](/guide/admin) or [download your first torrent](/guide/members).

<div class="directory">
  <section v-for="group in theme.sidebar" :key="group.text">
    <h2>{{ group.text }}</h2>
    <template v-for="item in group.items" :key="item.link">
      <a v-if="item.link !== '/guides'" :href="withBase(item.link + '.html')">{{ item.text }}</a>
    </template>
  </section>
</div>

<style scoped>
.directory { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(245px, 100%), 1fr)); gap: 16px 32px; }
.directory a { display: block; margin-block: 10px; text-decoration: none; }
.directory a:hover { text-decoration: underline; }
.directory section h2 { margin: 24px 0 20px; font-size: 22px; }
</style>
