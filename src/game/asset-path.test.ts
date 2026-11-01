import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assetPath } from './racing/assetPath';

test('public assets follow the configured deployment base path', () => {
  const original = process.env.NEXT_PUBLIC_BASE_PATH;
  try {
    delete process.env.NEXT_PUBLIC_BASE_PATH;
    assert.equal(assetPath('/models/car.glb'), '/models/car.glb');
    process.env.NEXT_PUBLIC_BASE_PATH = '/car-game';
    assert.equal(assetPath('/models/car.glb'), '/car-game/models/car.glb');
  } finally {
    if (original === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
    else process.env.NEXT_PUBLIC_BASE_PATH = original;
  }
});
