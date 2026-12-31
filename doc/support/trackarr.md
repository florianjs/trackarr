<script setup>
import { withBase } from 'vitepress'
import ProjectKit from './ProjectKit.vue'
import { projectSupport } from '../../i18n/locales/en/app.json'

const text = key => projectSupport[key]
const asset = file => withBase('/' + file)
</script>

# Support Trackarr

Trackarr is free and open source. If it’s been useful to you, tell other communities how you use it or help cover the cost of testing the next release.

## Share the project

Choose **Original** for the GIF and WebP files, or **Reddit** for a 1280 × 720 GIF or PNG. You can also play the installer animation in a terminal with `bash scripts/install.sh --intro` from the repository.

<ProjectKit section="share" :text="text" :asset="asset" />

## Donate to Trackarr

<ProjectKit section="donate" :text="text" :asset="asset" />

You can also [sponsor Trackarr on GitHub](https://github.com/sponsors/florianjs) or [offer server time on Discord](https://discord.gg/pC5J6aPmsU).
