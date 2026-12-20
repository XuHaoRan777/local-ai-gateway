import type { Page } from 'playwright-core';

export async function navigate(page: Page, name: string, group?: '工作台' | '历史' | '设置') {
  const open = page.getByRole('button', { name: '打开导航' });
  if (await open.isVisible()) await open.click();
  const nav = page.getByRole('navigation', { name: '主导航' });
  await nav.getByRole('button', { name: group ?? name, exact: true }).click();
  await page.getByRole('dialog', { name: '导航' }).waitFor({ state: 'hidden' });
  if (group) {
    await page
      .getByRole('navigation', { name: group + '类别' })
      .getByRole('button', { name, exact: true })
      .click();
  }
}
