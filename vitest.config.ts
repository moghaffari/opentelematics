import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@opentelematics/core': resolve(__dirname, 'packages/core/src/index.ts'),
      '@opentelematics/storage/node': resolve(__dirname, 'packages/storage/src/node.ts'),
      '@opentelematics/storage': resolve(__dirname, 'packages/storage/src/index.ts'),
      '@opentelematics/provider-tesla': resolve(__dirname, 'packages/provider-tesla/src/index.ts'),
      '@opentelematics/provider-smartcar': resolve(
        __dirname,
        'packages/provider-smartcar/src/index.ts',
      ),
      '@opentelematics/provider-volvo': resolve(
        __dirname,
        'packages/provider-volvo/src/index.ts',
      ),
      '@opentelematics/provider-bmw': resolve(__dirname, 'packages/provider-bmw/src/index.ts'),
      '@opentelematics/provider-hyundai': resolve(__dirname, 'packages/provider-hyundai/src/index.ts'),
      '@opentelematics/provider-simulator': resolve(
        __dirname,
        'packages/provider-simulator/src/index.ts',
      ),
      '@opentelematics/provider-conformance': resolve(
        __dirname,
        'packages/provider-conformance/src/index.ts',
      ),
      '@opentelematics/mcp': resolve(__dirname, 'packages/mcp/src/index.ts'),
      '@opentelematics/server': resolve(__dirname, 'packages/server/src/index.ts'),
    },
  },
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'packages/*/tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
    ],
    environment: 'node',
  },
});
