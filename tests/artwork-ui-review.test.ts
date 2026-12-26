import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);

async function source(path: string) {
  return readFile(new URL(path, root), 'utf8');
}

describe('artwork UI review guards', () => {
  it('refreshes shared branding when public credits change', async () => {
    const enrichment = await source('app/components/admin/Enrichment.vue');
    expect(enrichment).toContain("refreshNuxtData('shared:/api/branding')");
    expect(enrichment).toContain('const creditsChanged =');
  });

  it('discloses the data sent by automatic artwork scans next to their settings', async () => {
    const enrichment = await source('app/components/admin/Enrichment.vue');
    expect(enrichment).toContain("t('enrichment.scanDisclosure')");
  });

  it('waits for the proposed image and keeps an apply control mounted', async () => {
    const [refresh, modal] = await Promise.all([
      source('app/components/ArtworkRefreshButton.vue'),
      source('app/components/EditTorrentModal.vue'),
    ]);
    expect(refresh).toContain(':key="previewUrl"');
    expect(refresh).toContain('@load="markPreviewImage($event, true)"');
    expect(refresh).toContain('!previewImageLoaded');
    expect(refresh).toContain('@error="markPreviewImage($event, false)"');
    expect(refresh).toContain('onBeforeUnmount(() => setApplying(false))');
    expect(modal).toContain('v-show="artworkRefreshAvailable || artworkApplying > 0"');
    expect(modal).toContain(':locked="isSaving || artworkApplying > 0"');
  });

  it('discards a rejected preview and hides a failed scan’s potentially partial artwork count', async () => {
    const [refresh, enrichment] = await Promise.all([
      source('app/components/ArtworkRefreshButton.vue'),
      source('app/components/admin/Enrichment.vue'),
    ]);
    expect(refresh).toMatch(/statusCode\s*===\s*409\)\s*resetPreview\(\)/);
    expect(enrichment).toContain(`v-if="activeScan.state !== 'failed'">{{ t('enrichment.scanStatus.added'`);
  });
});
