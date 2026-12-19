import type { Page } from 'playwright-core';

// Scope repeated labels to their parent menu on both desktop and narrow screens.
export async function navigate(page: Page, name: string, group?: '工作台' | '历史' | '设置') {
  const open = page.getByRole('button', { name: '打开导航' });
  if (await open.isVisible()) await open.click();
  const nav = page.getByRole('navigation', { name: '主导航' });
  const menu = group ? nav.getByRole('group', { name: group }) : nav;
  await menu.getByRole('button', { name, exact: true }).click();
  await page.getByRole('dialog', { name: '导航' }).waitFor({ state: 'hidden' });
}
