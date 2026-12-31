<template>
  <ProjectKit :key="selected" :section="selected === 'donate' ? 'donate' : 'share'" :text="label" :asset="asset" />
</template>

<script setup lang="ts">
import ProjectKit from '~~/doc/support/ProjectKit.vue';
import banner from '~~/doc/public/trackarr.webp';
import bannerGif from '~~/doc/public/trackarr.gif';
import installer from '~~/doc/public/installer-intro.webp';
import installerGif from '~~/doc/public/installer-intro.gif';
import player from '~~/doc/public/player-intro.webp';
import playerGif from '~~/doc/public/player-intro.gif';
import bannerReddit from '~~/doc/public/trackarr-reddit.png';
import bannerRedditGif from '~~/doc/public/trackarr-reddit.gif';
import installerReddit from '~~/doc/public/installer-intro-reddit.png';
import installerRedditGif from '~~/doc/public/installer-intro-reddit.gif';
import playerReddit from '~~/doc/public/player-intro-reddit.png';
import playerRedditGif from '~~/doc/public/player-intro-reddit.gif';
import bitcoin from '~~/doc/public/readme/crypto/bitcoin.svg';
import lightning from '~~/doc/public/readme/crypto/lightning.svg';
import monero from '~~/doc/public/readme/crypto/monero.svg';
import solana from '~~/doc/public/readme/crypto/solana.svg';
import tron from '~~/doc/public/readme/crypto/tron.svg';

const { selected } = useAdminNavigation();
const { t } = useI18n();
const label = (key: string) => t('projectSupport.' + key);
const assets: Record<string, string> = {
  'trackarr.webp': banner, 'trackarr.gif': bannerGif,
  'installer-intro.webp': installer, 'installer-intro.gif': installerGif,
  'player-intro.webp': player, 'player-intro.gif': playerGif,
  'trackarr-reddit.png': bannerReddit, 'trackarr-reddit.gif': bannerRedditGif,
  'installer-intro-reddit.png': installerReddit, 'installer-intro-reddit.gif': installerRedditGif,
  'player-intro-reddit.png': playerReddit, 'player-intro-reddit.gif': playerRedditGif,
  'readme/crypto/bitcoin.svg': bitcoin, 'readme/crypto/lightning.svg': lightning,
  'readme/crypto/monero.svg': monero, 'readme/crypto/solana.svg': solana, 'readme/crypto/tron.svg': tron,
};
const asset = (file: string) => assets[file]!;
</script>
