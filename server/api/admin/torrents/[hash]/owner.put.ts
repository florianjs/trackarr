import { changeTorrentOwner } from '~~/server/utils/torrentOwnerRequest';

export default defineEventHandler(event => changeTorrentOwner(event, 'single'));
