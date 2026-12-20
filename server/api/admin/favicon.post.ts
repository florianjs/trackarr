import { uploadBrandImage } from '../../utils/brandImage';

export default defineEventHandler(event => uploadBrandImage(event, 'favicon'));
