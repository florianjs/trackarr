/**
 * PUT /api/admin/appearance/publish
 * Publication from the visual editor: same request as PUT .../home, under its
 * own address. A server from before `replaces` and `appearance` would ignore
 * both, so it could delete another admin's image or publish only the home page.
 * Here it answers 404 and changes nothing.
 */
export { default } from './home.put';
