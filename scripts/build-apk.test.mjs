/**
 * APK 产物命名的测试
 *
 * 历史版本要留着（回退旧版时用），但只认我们自己命名的文件 ——
 * 不能顺手删掉别人放进 .artifacts/apk 的东西。
 */

import { describe, expect, it } from 'vitest';

import { apkName, keepHistorical } from './build-apk.mjs';

describe('apkName', () => {
  it('文件名带版本号', () => {
    expect(apkName('0.1.8')).toBe('whiteboard-0.1.8-debug.apk');
  });
});

describe('keepHistorical', () => {
  it('★ 所有历史版本的 APK 都留着（不再只留最新一个）', () => {
    const names = [
      'whiteboard-0.1.7-debug.apk',
      'whiteboard-0.1.8-debug.apk',
      'whiteboard-0.2.0-debug.apk',
    ];
    expect(keepHistorical(names)).toEqual(names);
  });

  it('只认 whiteboard-*.apk，别人放的文件不碰', () => {
    const names = ['notes.txt', 'whiteboard-0.1.8-debug.apk', 'other.apk'];
    expect(keepHistorical(names)).toEqual(['whiteboard-0.1.8-debug.apk']);
  });

  it('空目录返回空', () => {
    expect(keepHistorical([])).toEqual([]);
  });
});