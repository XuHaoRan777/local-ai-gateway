import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

// 在操作导致浏览器自动滚动之前检查当前视口，宽表只能在自己的区域内横滚。
export async function checkView(page: Page, state: string, root: string, actions = '') {
  const main = page.locator(root);
  await main.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const report = await main.evaluate((el, selector) => {
    const issue: string[] = [];
    const doc = document.documentElement;
    const view = [innerWidth, innerHeight];
    if (doc.scrollWidth > doc.clientWidth || el.scrollWidth > el.clientWidth + 1)
      issue.push('横向溢出');
    const controls = document.querySelectorAll<HTMLElement>(
      'nav button, main:not([hidden]) :is(a,button,select,input,textarea,summary)',
    );
    for (const control of controls) {
      if (!control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const box = control.getBoundingClientRect();
      if (!box.width || !box.height || control.closest('.modelTable, .feeTable')) continue;
      for (let parent = control.parentElement; parent; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX === 'visible') continue;
        const bounds = parent.getBoundingClientRect();
        if (box.left < bounds.left - 1 || box.right > bounds.right + 1) {
          issue.push('操作被裁切 ' + (control.title || control.innerText || control.tagName));
          break;
        }
      }
    }
    if (selector) {
      const targets = [...el.querySelectorAll<HTMLElement>(selector)];
      if (!targets.length) issue.push('关键操作缺失');
      for (const action of targets) {
        const b = action.getBoundingClientRect();
        const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        if (
          !action.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
          b.y < 0 ||
          b.bottom > innerHeight ||
          b.left < 0 ||
          b.right > innerWidth ||
          !action.contains(top)
        )
          issue.push('关键操作被遮挡 ' + action.innerText);
      }
    }
    return {
      path: location.pathname,
      view,
      text: (el as HTMLElement).innerText.trim().length,
      issue,
    };
  }, actions);
  assert.equal(report.path, '/', state);
  assert.deepEqual(report.view, [page.viewportSize()!.width, page.viewportSize()!.height], state);
  assert(report.text > 0, state);
  assert.deepEqual(
    report.issue,
    [],
    state + ' ' + report.view.join('×') + ': ' + report.issue.join(' / '),
  );
}

export function widths(...points: number[]) {
  return [...new Set(points.flatMap((value) => [value - 1, value, value + 1]))];
}
