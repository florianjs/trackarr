import { createRequire } from 'node:module';

// Use the browser suite's installation, including its matching browser build.
const requireE2E = createRequire(new URL('../../e2e/package.json',import.meta.url));
const playwright: typeof import('../../e2e/node_modules/@playwright/test') = requireE2E('@playwright/test');
export const { chromium, expect } = playwright;
export type { Page } from '../../e2e/node_modules/@playwright/test';
